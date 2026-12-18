begin;

-- Production quantity invariants must be enforced by the database, not only by
-- the employee browser. This migration preserves the existing partial-packing
-- behavior while rejecting malformed or over-allocated payloads.
create or replace function public.rp_record_jahit_production(
  p_batch_id bigint,
  p_qty_baik integer,
  p_qty_retur integer,
  p_keterangan text
)
returns table(batch_id bigint, total_jahit integer)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_existing integer;
  v_added integer;
  v_total integer;
begin
  if public.rls_app_role() <> 'owner' and not public.rls_employee_stage('JAHIT') then
    raise exception 'PRODUCTION_STAGE_FORBIDDEN';
  end if;

  if coalesce(p_qty_baik, 0) < 0
     or coalesce(p_qty_retur, 0) < 0
     or coalesce(p_qty_baik, 0) + coalesce(p_qty_retur, 0) < 1 then
    raise exception 'JAHIT_PAYLOAD_INVALID';
  end if;

  select * into v_batch
  from public.produksi_batch
  where id = p_batch_id
  for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  if v_batch.status not in ('cutting', 'jahit') then
    raise exception 'BATCH_STAGE_INVALID:%', v_batch.status;
  end if;

  v_existing := coalesce(v_batch.jahit_baik, 0) + coalesce(v_batch.jahit_retur, 0);
  v_added := coalesce(p_qty_baik, 0) + coalesce(p_qty_retur, 0);
  v_total := v_existing + v_added;
  if v_total > coalesce(v_batch.cutting_total, 0) then
    raise exception 'JAHIT_QTY_EXCEEDS_CUTTING:%', v_batch.cutting_total;
  end if;

  insert into public.produksi_jahit_log(batch_id, qty_baik, qty_retur, keterangan)
  values (p_batch_id, p_qty_baik, p_qty_retur, p_keterangan);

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
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_batch public.produksi_batch%rowtype;
  v_item public.produksi_batch_item%rowtype;
  v_history_id bigint;
  v_account uuid := public.rls_access_account_id();
  v_correction integer;
  v_total integer := 0;
  v_payload_total integer := 0;
  v_item_count integer := 0;
  v_size text;
  v_qty_final integer;
  v_retur_packing integer;
begin
  if public.rls_app_role() <> 'owner' and not public.rls_employee_stage('PACKING') then
    raise exception 'PRODUCTION_STAGE_FORBIDDEN';
  end if;
  if coalesce(p_total_final, 0) < 0
     or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'PACKING_PAYLOAD_INVALID';
  end if;

  select * into v_batch
  from public.produksi_batch
  where id = p_batch_id
  for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  if v_batch.status not in ('cutting', 'jahit') then
    raise exception 'BATCH_STAGE_INVALID:%', v_batch.status;
  end if;

  select count(*), coalesce(sum(coalesce(x.qty_final, 0)), 0)::integer
  into v_item_count, v_payload_total
  from jsonb_to_recordset(p_items) as x(ukuran text, qty_final integer, retur_packing integer);
  if v_item_count = 0 or v_payload_total <> coalesce(p_total_final, 0) then
    raise exception 'PACKING_TOTAL_MISMATCH';
  end if;

  for v_size, v_qty_final, v_retur_packing in
    select x.ukuran, x.qty_final, coalesce(x.retur_packing, 0)
    from jsonb_to_recordset(p_items) as x(ukuran text, qty_final integer, retur_packing integer)
  loop
    if nullif(trim(coalesce(v_size, '')), '') is null
       or v_qty_final is null
       or v_qty_final < 0
       or v_retur_packing < 0 then
      raise exception 'PACKING_PAYLOAD_INVALID';
    end if;

    select * into v_item
    from public.produksi_batch_item as item
    where item.batch_id = p_batch_id and item.ukuran = v_size
    for update;
    if not found then raise exception 'PACKING_ITEM_NOT_FOUND:%', v_size; end if;
    if v_item.packing_locked_at is not null then
      raise exception 'PACKING_ITEM_LOCKED:%', v_size;
    end if;
    if v_qty_final + v_retur_packing > v_item.qty_cutting - coalesce(v_item.retur_jahit, 0) then
      raise exception 'PACKING_QTY_EXCEEDS_AVAILABLE:%', v_size;
    end if;

    update public.produksi_batch_item
    set qty_final = v_qty_final,
        retur_packing = v_retur_packing,
        packing_actor_id = v_account,
        packing_locked_at = now()
    where id = v_item.id;

    v_total := v_total + v_qty_final;
    v_correction := greatest(0, v_item.qty_cutting - v_qty_final);
    if p_add_stock_history and v_correction > 0 then
      if v_history_id is null then
        insert into public.riwayat_input(
          mode, brand, model, keterangan, tanggal, jam
        ) values (
          'retur', v_batch.brand, v_batch.model,
          coalesce(p_history_note, 'PACKING batch ' || v_batch.batch_code),
          p_history_date, p_history_time
        ) returning id into v_history_id;
      end if;
      insert into public.riwayat_input_item(riwayat_input_id, warna, ukuran, qty)
      values (v_history_id, coalesce(p_warna, v_batch.warna), v_size, v_correction);
    end if;
  end loop;

  update public.produksi_batch
  set status = 'packing', packing_total = v_total, updated_at = now()
  where id = p_batch_id;

  return query select p_batch_id, v_total;
end;
$$;

grant execute on function public.rp_record_packing_production(bigint,integer,jsonb,boolean,text,text,text,text) to authenticated;

commit;
