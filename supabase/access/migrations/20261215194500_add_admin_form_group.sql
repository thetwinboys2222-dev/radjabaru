-- Allow ADMIN employees to use the standard Payroll form without production access.
-- Apply this migration to both Payroll and Inventory access databases.
create or replace function public.radja_access_register_employee(
  p_id uuid, p_name text, p_bagian text, p_kelompok_form text, p_auth_email text, p_pin text
) returns table(id uuid, status text)
language plpgsql volatile security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_existing public.app_access_accounts%rowtype;
begin
  if p_id is null or p_name is null or char_length(trim(p_name)) not between 1 and 120
     or p_bagian is null or char_length(trim(p_bagian)) not between 1 and 120
     or p_kelompok_form is null or p_kelompok_form not in ('cutting','primary','secondary','packing','admin')
     or p_auth_email <> p_id::text || '@access.radja.invalid'
     or p_pin is null or p_pin !~ '^[0-9]{6}$' then
    raise exception 'INVALID_REGISTRATION_FIELDS';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_pin, 0));
  select * into v_existing from public.app_access_accounts a
   where extensions.crypt(p_pin, a.pin_hash) = a.pin_hash
   order by a.created_at asc limit 1;
  if found then
    if v_existing.id=p_id and v_existing.role='employee'
       and v_existing.name=trim(p_name) and v_existing.bagian=trim(p_bagian)
       and v_existing.kelompok_form=trim(p_kelompok_form) then
      return query select v_existing.id,v_existing.status;
      return;
    end if;
    raise exception 'PIN_ALREADY_EXISTS';
  end if;

  select * into v_existing from public.app_access_accounts a where a.id=p_id;
  if found then raise exception 'REGISTRATION_ID_ALREADY_EXISTS'; end if;

  insert into public.app_access_accounts(id,name,bagian,kelompok_form,role,status,employee_id,auth_email,pin_hash)
  values (p_id,trim(p_name),trim(p_bagian),trim(p_kelompok_form),'employee','pending',p_id::text,p_auth_email,extensions.crypt(p_pin,extensions.gen_salt('bf',12)));
  return query select p_id,'pending'::text;
end;
$$;
revoke all on function public.radja_access_register_employee(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.radja_access_register_employee(uuid,text,text,text,text,text) to service_role;
