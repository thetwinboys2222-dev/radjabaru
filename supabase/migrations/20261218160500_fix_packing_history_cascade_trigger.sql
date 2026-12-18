begin;

-- During ON DELETE CASCADE, PostgreSQL removes riwayat_input_item after the
-- parent row is already gone. The history trigger must therefore allow the
-- actor-owned child row when its parent is no longer visible, otherwise the
-- atomic Packing delete fails with HISTORY_OWNER_OR_STAGE_REQUIRED.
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

    -- The FK CASCADE fires after the parent delete. At that point the parent
    -- lookup above returns no row, but the child still carries its owner.
    -- A missing parent is not possible for a valid standalone child because
    -- riwayat_input_id is protected by the FK constraint.
    if tg_op = 'DELETE'
       and not found
       and old.actor_id = public.rls_access_account_id() then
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

commit;
