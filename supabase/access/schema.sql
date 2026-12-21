-- Install separately in Inventory and Payroll before deploying radja-access.
create extension if not exists pgcrypto;

create table if not exists public.app_access_accounts (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 120),
  bagian text,
  kelompok_form text,
  role text not null default 'employee' check (role in ('owner', 'buyer', 'employee')),
  status text not null default 'pending' check (status in ('pending', 'active', 'rejected')),
  employee_id text,
  auth_email text not null unique,
  pin_hash text not null,
  -- HMAC lookup key; nullable so existing accounts can migrate lazily after login.
  pin_lookup_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists app_access_accounts_pin_lookup_hash_idx
  on public.app_access_accounts (pin_lookup_hash)
  where pin_lookup_hash is not null;
alter table public.app_access_accounts enable row level security;
revoke all on public.app_access_accounts from public, anon, authenticated;
grant all on public.app_access_accounts to service_role;

create table if not exists public.radja_access_rate_limits (
  action text not null,
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  window_start timestamptz not null,
  request_count integer not null default 0,
  primary key (action, key_hash, window_start)
);
alter table public.radja_access_rate_limits enable row level security;
revoke all on public.radja_access_rate_limits from public, anon, authenticated;
grant all on public.radja_access_rate_limits to service_role;

create or replace function public.radja_access_rate_limit(
  p_action text,
  p_key text,
  p_window_seconds integer default 300,
  p_max_requests integer default 8
) returns boolean
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_window timestamptz;
  v_count integer;
begin
  if p_action not in ('login', 'register')
     or p_key !~ '^[0-9a-f]{64}$'
     or p_window_seconds < 1 or p_window_seconds > 86400
     or p_max_requests < 1 or p_max_requests > 1000 then
    return false;
  end if;
  v_window := to_timestamp(floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds);
  insert into public.radja_access_rate_limits(action, key_hash, window_start, request_count)
  values (p_action, p_key, v_window, 1)
  on conflict (action, key_hash, window_start)
  do update set request_count = public.radja_access_rate_limits.request_count + 1
  returning request_count into v_count;
  return v_count <= p_max_requests;
end;
$$;
revoke all on function public.radja_access_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.radja_access_rate_limit(text, text, integer, integer) to service_role;

-- PIN hashes use salted bcrypt (pgcrypto). Raw PINs never enter this table.
create or replace function public.radja_access_account_by_pin(p_pin text)
returns table(id uuid, name text, bagian text, kelompok_form text, role text, status text, employee_id text, auth_email text)
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select a.id,a.name,a.bagian,a.kelompok_form,a.role,a.status,a.employee_id,a.auth_email
    from public.app_access_accounts a
   where extensions.crypt(p_pin, a.pin_hash) = a.pin_hash
   order by a.created_at asc
$$;
revoke all on function public.radja_access_account_by_pin(text) from public, anon, authenticated;
grant execute on function public.radja_access_account_by_pin(text) to service_role;

-- Fast path: the indexed HMAC narrows the candidate before bcrypt verification.
-- The PIN is still checked with bcrypt, so the lookup key is not an auth bypass.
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

-- Atomic employee registration: serialize by PIN to prevent duplicate credentials
-- across simultaneous calls, then either return the exact pending retry or insert once.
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
revoke all on function public.radja_access_register_employee(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.radja_access_register_employee(uuid,text,text,text,text,text) to service_role;
grant execute on function public.radja_access_register_employee(uuid,text,text,text,text,text,text) to service_role;

-- Compatibility wrapper for older trusted callers during rollout.
create or replace function public.radja_access_register_employee(
  p_id uuid, p_name text, p_bagian text, p_kelompok_form text, p_auth_email text, p_pin text
) returns table(id uuid, status text)
language sql security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select * from public.radja_access_register_employee(
    p_id, p_name, p_bagian, p_kelompok_form, p_auth_email, p_pin, null
  )
$$;
revoke all on function public.radja_access_register_employee(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.radja_access_register_employee(uuid,text,text,text,text,text) to service_role;

-- Reset only employee credentials. Share the registration PIN lock so both paths
-- serialize uniqueness checks against simultaneous registration or reset calls.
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
         pin_lookup_hash = p_pin_lookup_hash,
         updated_at = now()
   where id = p_id and role = 'employee';
  if not found then
    return 'not_found';
  end if;
  return 'updated';
end;
$$;
create or replace function public.radja_access_reset_employee_pin(p_id uuid, p_pin text)
returns text
language sql security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select public.radja_access_reset_employee_pin(p_id, p_pin, null)
$$;
revoke all on function public.radja_access_reset_employee_pin(uuid,text) from public, anon, authenticated;
grant execute on function public.radja_access_reset_employee_pin(uuid,text) to service_role;
revoke all on function public.radja_access_reset_employee_pin(uuid,text,text) from public, anon, authenticated;
grant execute on function public.radja_access_reset_employee_pin(uuid,text,text) to service_role;

-- Periodically remove expired counters, e.g. via a scheduled SQL job:
-- delete from public.radja_access_rate_limits where window_start < now() - interval '2 days';
