-- The business reset RPC runs behind the Owner-authenticated Edge Function
-- with service_role. History guards must allow that controlled server-side
-- maintenance operation without broadening access for browser roles.
create or replace function public.rls_guard_riwayat()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_actor uuid;
  v_mode text;
  v_parent_id bigint;
begin
  if auth.role() = 'service_role' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if public.rls_app_role() = 'owner' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_table_name = 'riwayat_input' then
    if tg_op = 'INSERT'
       and ((public.rls_employee_stage('CUTTING') and new.mode = 'masuk')
         or (public.rls_employee_stage('PACKING') and new.mode in ('retur', 'packing'))) then
      new.actor_id := public.rls_access_account_id();
      return new;
    end if;
    if tg_op = 'UPDATE'
       and old.actor_id = public.rls_access_account_id()
       and new.mode is not distinct from old.mode
       and ((public.rls_employee_stage('CUTTING') and old.mode = 'masuk')
         or (public.rls_employee_stage('PACKING') and old.mode in ('retur', 'packing'))) then
      new.actor_id := old.actor_id;
      return new;
    end if;
    if tg_op = 'DELETE'
       and old.actor_id = public.rls_access_account_id()
       and old.mode in ('retur', 'packing') then
      return old;
    end if;
  else
    v_parent_id := case when tg_op = 'DELETE' then old.riwayat_input_id else new.riwayat_input_id end;
    select actor_id, mode into v_actor, v_mode
    from public.riwayat_input
    where id = v_parent_id;
    if tg_op = 'DELETE' and not found and old.actor_id = public.rls_access_account_id() then
      return old;
    end if;
    if tg_op = 'INSERT'
       and v_actor = public.rls_access_account_id()
       and ((public.rls_employee_stage('CUTTING') and v_mode = 'masuk')
         or (public.rls_employee_stage('PACKING') and v_mode in ('retur', 'packing'))) then
      new.actor_id := public.rls_access_account_id();
      return new;
    end if;
    if tg_op = 'UPDATE'
       and old.actor_id = public.rls_access_account_id()
       and v_actor = public.rls_access_account_id()
       and ((public.rls_employee_stage('CUTTING') and v_mode = 'masuk')
         or (public.rls_employee_stage('PACKING') and v_mode in ('retur', 'packing'))) then
      new.actor_id := old.actor_id;
      return new;
    end if;
    if tg_op = 'DELETE'
       and old.actor_id = public.rls_access_account_id()
       and v_actor = public.rls_access_account_id()
       and v_mode in ('retur', 'packing') then
      return old;
    end if;
  end if;
  raise exception 'HISTORY_OWNER_OR_STAGE_REQUIRED';
end;
$$;
revoke all on function public.rls_guard_riwayat() from public, anon, authenticated;
