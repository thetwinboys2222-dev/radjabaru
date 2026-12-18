begin;

-- Delete one actor-owned Packing history and roll the linked batch back together.
-- The RPC keeps the operation atomic and does not depend on the current form stage
-- being resolved by the client-side sequence of separate table mutations.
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

revoke all on function public.rp_delete_packing_history(bigint,bigint) from public, anon;
grant execute on function public.rp_delete_packing_history(bigint,bigint) to authenticated;

commit;
