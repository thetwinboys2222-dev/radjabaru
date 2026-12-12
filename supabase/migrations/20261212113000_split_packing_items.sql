-- RADJA: bagi pekerjaan PACKING per ukuran tanpa overwrite atau koreksi stok ganda.

alter table public.produksi_batch_item
  add column if not exists packing_actor_id uuid,
  add column if not exists packing_locked_at timestamptz;

update public.produksi_batch_item
set packing_locked_at = coalesce(packing_locked_at, now())
where qty_final is not null and packing_locked_at is null;

create or replace function public.rls_guard_batch_item_write()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp
as $$
declare
  v_creator uuid;
begin
  if public.rls_app_role()='owner' then return new; end if;
  if tg_op='INSERT' and public.rls_employee_stage('CUTTING') then
    select created_by into v_creator from public.produksi_batch where id=new.batch_id;
    if v_creator is distinct from public.rls_access_account_id() then raise exception 'NOT_BATCH_CREATOR'; end if;
    new.actor_id:=public.rls_access_account_id(); return new;
  elsif tg_op='UPDATE' and public.rls_employee_stage('PACKING') then
    if old.packing_locked_at is not null then raise exception 'PACKING_ITEM_LOCKED:%', old.ukuran; end if;
    if (to_jsonb(new)-array['qty_final','retur_packing','packing_actor_id','packing_locked_at','actor_id']) is distinct from (to_jsonb(old)-array['qty_final','retur_packing','packing_actor_id','packing_locked_at','actor_id']) then
      raise exception 'PACKING_FIELDS_ONLY';
    end if;
    new.actor_id:=old.actor_id; return new;
  end if;
  raise exception 'STAGE_NOT_AUTHORIZED';
end
$$;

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
  v_item public.produksi_batch_item%rowtype;
  v_history_id bigint;
  v_account uuid := public.rls_access_account_id();
  v_correction integer;
  v_total integer;
  v_size text;
  v_qty_final integer;
  v_retur_packing integer;
begin
  if public.rls_app_role() <> 'owner' and not public.rls_employee_stage('PACKING') then
    raise exception 'PRODUCTION_STAGE_FORBIDDEN';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'PACKING_PAYLOAD_INVALID';
  end if;

  select * into v_batch from public.produksi_batch where id = p_batch_id for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;

  for v_size, v_qty_final, v_retur_packing in
    select x.ukuran, x.qty_final, coalesce(x.retur_packing, 0)
    from jsonb_to_recordset(p_items) as x(ukuran text, qty_final integer, retur_packing integer)
  loop
    select * into v_item
    from public.produksi_batch_item
    where batch_id = p_batch_id and ukuran = v_size
    for update;
    if not found then raise exception 'PACKING_ITEM_NOT_FOUND:%', v_size; end if;
    if v_item.packing_locked_at is not null then
      raise exception 'PACKING_ITEM_LOCKED:%', v_size;
    end if;
    if v_qty_final is null or v_qty_final < 0 or v_retur_packing < 0 then
      raise exception 'PACKING_PAYLOAD_INVALID';
    end if;

    update public.produksi_batch_item
    set qty_final = v_qty_final,
        retur_packing = v_retur_packing,
        packing_actor_id = v_account,
        packing_locked_at = now()
    where id = v_item.id;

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

  select coalesce(sum(qty_final), 0)::integer into v_total
  from public.produksi_batch_item
  where batch_id = p_batch_id;

  update public.produksi_batch
  set status = 'packing', packing_total = v_total, updated_at = now()
  where id = p_batch_id;

  return query select p_batch_id, v_total;
end;
$$;

grant execute on function public.rp_record_packing_production(bigint,integer,jsonb,boolean,text,text,text,text) to authenticated;
