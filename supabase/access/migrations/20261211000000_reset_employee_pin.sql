-- Additive migration for existing Radja access databases.
-- Apply once to both Inventory and Payroll before deploying the updated Edge Function.
create or replace function public.radja_access_reset_employee_pin(p_id uuid, p_pin text)
returns text
language plpgsql volatile security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_target uuid;
begin
  if p_id is null or p_pin is null or p_pin !~ '^[0-9]{6}$' then
    return 'invalid';
  end if;

  -- Keep this lock key identical to employee registration to serialize PIN uniqueness.
  perform pg_advisory_xact_lock(hashtextextended(p_pin, 0));
  select a.id into v_target
    from public.app_access_accounts a
   where a.id = p_id and a.role = 'employee'
   for update;
  if not found then
    return 'not_found';
  end if;

  if exists (
    select 1
      from public.app_access_accounts a
     where a.id <> p_id
       and extensions.crypt(p_pin, a.pin_hash) = a.pin_hash
  ) then
    return 'duplicate';
  end if;

  update public.app_access_accounts
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 12)),
         updated_at = now()
   where id = p_id and role = 'employee';
  if not found then
    return 'not_found';
  end if;
  return 'updated';
end;
$$;
revoke all on function public.radja_access_reset_employee_pin(uuid,text) from public, anon, authenticated;
grant execute on function public.radja_access_reset_employee_pin(uuid,text) to service_role;
