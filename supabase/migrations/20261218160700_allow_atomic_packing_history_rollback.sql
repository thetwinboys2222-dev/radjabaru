begin;

-- The normal Packing write guard must reject edits after stock is saved.
-- Atomic history deletion is the one controlled rollback path that must reset
-- locked item quantities together with the history row.
create or replace function public.rls_guard_batch_item_write()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_creator uuid;
begin
  if public.rls_app_role() = 'owner' then return new; end if;

  if tg_op = 'UPDATE'
     and current_setting('radja.packing_history_delete', true) = '1' then
    return new;
  end if;

  if tg_op = 'INSERT' and public.rls_employee_stage('CUTTING') then
    select created_by into v_creator from public.produksi_batch where id = new.batch_id;
    if v_creator is distinct from public.rls_access_account_id() then raise exception 'NOT_BATCH_CREATOR'; end if;
    new.actor_id := public.rls_access_account_id();
    return new;
  elsif tg_op = 'UPDATE' and public.rls_employee_stage('PACKING') then
    if old.packing_locked_at is not null then raise exception 'PACKING_ITEM_LOCKED:%', old.ukuran; end if;
    if (to_jsonb(new)-array['qty_final','retur_packing','packing_actor_id','packing_locked_at','actor_id']) is distinct from (to_jsonb(old)-array['qty_final','retur_packing','packing_actor_id','packing_locked_at','actor_id']) then
      raise exception 'PACKING_FIELDS_ONLY';
    end if;
    new.actor_id := old.actor_id;
    return new;
  end if;

  raise exception 'STAGE_NOT_AUTHORIZED';
end;
$$;

create or replace function public.rp_delete_packing_history(
  p_batch_id bigint,
  p_history_id bigint default null
)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_account uuid := public.rls_access_account_id();
  v_role text := public.rls_app_role();
  v_batch_code text;
  v_history_id bigint;
  v_actor uuid;
  v_mode text;
begin
  if v_role not in ('employee', 'owner') or v_account is null then
    raise exception 'ACTIVE_ACCOUNT_REQUIRED';
  end if;

  select batch_code into v_batch_code
  from public.produksi_batch
  where id = p_batch_id
  for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;

  select h.id, h.actor_id, h.mode
    into v_history_id, v_actor, v_mode
  from public.riwayat_input h
  where (p_history_id is null or h.id = p_history_id)
    and h.keterangan ilike '%PACKING batch ' || v_batch_code || '%'
    and h.mode in ('retur', 'packing')
    and h.actor_id = v_account
  order by h.id desc
  limit 1
  for update;

  if not found then raise exception 'PACKING_HISTORY_OWNER_REQUIRED'; end if;

  -- Transaction-local marker is only set inside this owner-checked RPC.
  perform set_config('radja.packing_history_delete', '1', true);

  delete from public.riwayat_input where id = v_history_id;

  update public.produksi_batch
  set status = 'jahit', packing_total = null, updated_at = clock_timestamp()
  where id = p_batch_id;

  update public.produksi_batch_item
  set qty_final = null, retur_packing = 0
  where batch_id = p_batch_id;

  return true;
end;
$$;

revoke all on function public.rls_guard_batch_item_write() from public, anon, authenticated;
revoke all on function public.rp_delete_packing_history(bigint, bigint) from public, anon;
grant execute on function public.rp_delete_packing_history(bigint, bigint) to authenticated;

commit;
