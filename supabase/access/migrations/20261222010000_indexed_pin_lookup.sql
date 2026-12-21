-- Indexed, peppered PIN lookup for radja-access.
-- Apply this migration separately to Inventory and Payroll.
-- Set RADJA_PIN_LOOKUP_SECRET in both Edge Functions before enabling the fast path.
-- Existing rows remain valid: pin_lookup_hash is nullable and login keeps a bcrypt fallback.

alter table public.app_access_accounts
  add column if not exists pin_lookup_hash text;

create index if not exists app_access_accounts_pin_lookup_hash_idx
  on public.app_access_accounts (pin_lookup_hash)
  where pin_lookup_hash is not null;

create or replace function public.radja_access_account_by_lookup_hash(p_pin text, p_lookup_hash text)
returns table(id uuid, name text, bagian text, kelompok_form text, role text, status text, employee_id text, auth_email text)
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select a.id,a.name,a.bagian,a.kelompok_form,a.role,a.status,a.employee_id,a.auth_email
    from public.app_access_accounts a
   where a.pin_lookup_hash = p_lookup_hash
     and extensions.crypt(p_pin, a.pin_hash) = a.pin_hash
   order by a.created_at asc
$$;
revoke all on function public.radja_access_account_by_lookup_hash(text,text) from public, anon, authenticated;
grant execute on function public.radja_access_account_by_lookup_hash(text,text) to service_role;

create or replace function public.radja_access_register_employee(
  p_id uuid, p_name text, p_bagian text, p_kelompok_form text, p_auth_email text, p_pin text,
  p_pin_lookup_hash text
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
     or p_pin is null or p_pin !~ '^[0-9]{6}$'
     or p_pin_lookup_hash is not null and p_pin_lookup_hash !~ '^[0-9a-f]{64}$' then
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

  insert into public.app_access_accounts(id,name,bagian,kelompok_form,role,status,employee_id,auth_email,pin_hash,pin_lookup_hash)
  values (p_id,trim(p_name),trim(p_bagian),trim(p_kelompok_form),'employee','pending',p_id::text,p_auth_email,extensions.crypt(p_pin,extensions.gen_salt('bf',12)),p_pin_lookup_hash);
  return query select p_id,'pending'::text;
end;
$$;
revoke all on function public.radja_access_register_employee(uuid,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.radja_access_register_employee(uuid,text,text,text,text,text,text) to service_role;

create or replace function public.radja_access_reset_employee_pin(p_id uuid, p_pin text, p_pin_lookup_hash text)
returns text
language plpgsql volatile security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_target uuid;
begin
  if p_id is null or p_pin is null or p_pin !~ '^[0-9]{6}$'
     or p_pin_lookup_hash is not null and p_pin_lookup_hash !~ '^[0-9a-f]{64}$' then
    return 'invalid';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_pin, 0));
  select a.id into v_target
    from public.app_access_accounts a
   where a.id = p_id and a.role = 'employee'
   for update;
  if not found then return 'not_found'; end if;

  if exists (
    select 1 from public.app_access_accounts a
     where a.id <> p_id
       and extensions.crypt(p_pin, a.pin_hash) = a.pin_hash
  ) then return 'duplicate'; end if;

  update public.app_access_accounts
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 12)),
         pin_lookup_hash = p_pin_lookup_hash,
         updated_at = now()
   where id = p_id and role = 'employee';
  if not found then return 'not_found'; end if;
  return 'updated';
end;
$$;
revoke all on function public.radja_access_reset_employee_pin(uuid,text,text) from public, anon, authenticated;
grant execute on function public.radja_access_reset_employee_pin(uuid,text,text) to service_role;

comment on column public.app_access_accounts.pin_lookup_hash is
  'HMAC-SHA256 lookup key, computed only by the radja-access Edge Function; nullable for lazy migration.';
