-- RADJA: operasi produksi Inventory atomic.
-- Setiap RPC dijalankan sebagai satu transaksi PostgreSQL. Jika salah satu
-- insert/update gagal, seluruh operasi produksi dibatalkan oleh database.

create or replace function public.rp_create_cutting_production(
  p_batch_code text,
  p_brand text,
  p_model text,
  p_warna text,
  p_cutting_total integer,
  p_catatan text,
  p_history_date text,
  p_history_time text,
  p_items jsonb
)
returns table(batch_id bigint, batch_code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_history public.riwayat_input%rowtype;
  v_item record;
begin
  if public.rls_app_role() <> 'owner' and not public.rls_employee_stage('CUTTING') then
    raise exception 'PRODUCTION_STAGE_FORBIDDEN';
  end if;
  if nullif(trim(coalesce(p_batch_code, '')), '') is null
     or nullif(trim(coalesce(p_brand, '')), '') is null
     or nullif(trim(coalesce(p_model, '')), '') is null
     or nullif(trim(coalesce(p_warna, '')), '') is null
     or coalesce(p_cutting_total, 0) <= 0
     or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'CUTTING_PAYLOAD_INVALID';
  end if;

  insert into public.produksi_batch(
    batch_code, brand, model, warna, status, cutting_total, catatan
  ) values (
    p_batch_code, p_brand, p_model, p_warna, 'cutting', p_cutting_total, p_catatan
  ) returning * into v_batch;

  insert into public.produksi_batch_item(batch_id, ukuran, qty_cutting)
  select v_batch.id, x.ukuran, x.qty
  from jsonb_to_recordset(p_items) as x(ukuran text, qty integer);

  if (select coalesce(sum(qty_cutting), 0) from public.produksi_batch_item where batch_id = v_batch.id) <> p_cutting_total then
    raise exception 'CUTTING_ITEM_TOTAL_MISMATCH';
  end if;

  insert into public.riwayat_input(
    mode, brand, model, keterangan, tanggal, jam
  ) values (
    'masuk', p_brand, p_model,
    'CUTTING ' || p_batch_code || ' | ' || coalesce(p_catatan, ''),
    p_history_date, p_history_time
  ) returning * into v_history;

  insert into public.riwayat_input_item(riwayat_input_id, warna, ukuran, qty)
  select v_history.id, p_warna, x.ukuran, x.qty
  from jsonb_to_recordset(p_items) as x(ukuran text, qty integer);

  return query select v_batch.id, v_batch.batch_code;
end;
$$;

grant execute on function public.rp_create_cutting_production(text,text,text,text,integer,text,text,text,jsonb) to authenticated;

create or replace function public.rp_record_jahit_production(
  p_batch_id bigint,
  p_qty_baik integer,
  p_qty_retur integer,
  p_keterangan text
)
returns table(batch_id bigint, total_jahit integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_total integer;
begin
  if public.rls_app_role() <> 'owner' and not public.rls_employee_stage('JAHIT') then
    raise exception 'PRODUCTION_STAGE_FORBIDDEN';
  end if;
  select * into v_batch from public.produksi_batch where id = p_batch_id for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  if coalesce(p_qty_baik, 0) < 0 or coalesce(p_qty_retur, 0) < 0
     or coalesce(p_qty_baik, 0) + coalesce(p_qty_retur, 0) < 1 then
    raise exception 'JAHIT_PAYLOAD_INVALID';
  end if;

  insert into public.produksi_jahit_log(batch_id, qty_baik, qty_retur, keterangan)
  values (p_batch_id, p_qty_baik, p_qty_retur, p_keterangan);

  v_total := coalesce(v_batch.jahit_baik, 0) + coalesce(v_batch.jahit_retur, 0)
    + p_qty_baik + p_qty_retur;
  update public.produksi_batch
  set status = case when v_total >= cutting_total then 'jahit' else 'cutting' end,
      jahit_baik = coalesce(jahit_baik, 0) + p_qty_baik,
      jahit_retur = coalesce(jahit_retur, 0) + p_qty_retur,
      updated_at = now()
  where id = p_batch_id;

  return query select p_batch_id, v_total;
end;
$$;

grant execute on function public.rp_record_jahit_production(bigint,integer,integer,text) to authenticated;

create or replace function public.rp_record_packing_production(
  p_batch_id bigint,
  p_total_final integer,
  p_items jsonb,
  p_add_stock_history boolean,
  p_history_date text default null,
  p_history_time text default null,
  p_history_note text default null,
  p_warna text default null
)
returns table(batch_id bigint, total_final integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_history public.riwayat_input%rowtype;
  v_item record;
  v_changed integer;
begin
  if public.rls_app_role() <> 'owner' and not public.rls_employee_stage('PACKING') then
    raise exception 'PRODUCTION_STAGE_FORBIDDEN';
  end if;
  select * into v_batch from public.produksi_batch where id = p_batch_id for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  if coalesce(p_total_final, 0) < 0
     or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'PACKING_PAYLOAD_INVALID';
  end if;

  update public.produksi_batch
  set status = 'packing', packing_total = p_total_final, updated_at = now()
  where id = p_batch_id;

  for v_item in
    select x.ukuran, x.qty_final, coalesce(x.retur_packing, 0) as retur_packing
    from jsonb_to_recordset(p_items) as x(ukuran text, qty_final integer, retur_packing integer)
  loop
    update public.produksi_batch_item
    set qty_final = v_item.qty_final,
        retur_packing = v_item.retur_packing
    where batch_id = p_batch_id and ukuran = v_item.ukuran;
    get diagnostics v_changed = row_count;
    if v_changed <> 1 then raise exception 'PACKING_ITEM_NOT_FOUND:%', v_item.ukuran; end if;
  end loop;

  if p_add_stock_history then
    insert into public.riwayat_input(
      mode, brand, model, keterangan, tanggal, jam
    ) values (
      'retur', v_batch.brand, v_batch.model,
      coalesce(p_history_note, 'PACKING batch ' || v_batch.batch_code),
      p_history_date, p_history_time
    ) returning * into v_history;

    insert into public.riwayat_input_item(riwayat_input_id, warna, ukuran, qty)
    select v_history.id, coalesce(p_warna, v_batch.warna), x.ukuran, x.qty
    from jsonb_to_recordset(p_items) as x(ukuran text, qty integer)
    where coalesce(x.qty, 0) > 0;
  end if;

  return query select p_batch_id, p_total_final;
end;
$$;

grant execute on function public.rp_record_packing_production(bigint,integer,jsonb,boolean,text,text,text,text) to authenticated;
