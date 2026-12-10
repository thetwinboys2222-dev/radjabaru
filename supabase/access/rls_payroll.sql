-- Payroll access hardening for project zekapkummftbpgyfcemr.
-- Apply only after schema.sql and radja-access are deployed.
-- All employee-owned payroll rows are bound to the local authenticated user.

begin;

do $$ begin
  if to_regclass('public.app_access_accounts') is null then
    raise exception 'Install supabase/access/schema.sql before rls_payroll.sql';
  end if;
end $$;

-- Resolve role and identity against the live registry so deactivated accounts
-- stop accessing Payroll even while an old JWT remains valid.
create or replace function public.rls_app_role()
returns text language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_id text := auth.jwt()->'app_metadata'->>'access_account_id';
  v_claim_role text := auth.jwt()->'app_metadata'->>'role';
  v_role text;
  v_status text;
  v_employee_id text;
begin
  if coalesce(v_id,'') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return null; end if;
  select a.role,a.status,a.employee_id into v_role,v_status,v_employee_id
    from public.app_access_accounts a where a.id=v_id::uuid;
  if not found or v_status<>'active' or v_role not in ('owner','buyer','employee') or v_claim_role is distinct from v_role then return null; end if;
  if v_role='employee' and auth.jwt()->'app_metadata'->>'employee_id' is distinct from v_employee_id then return null; end if;
  return v_role;
end $$;

create or replace function public.rls_access_account_id()
returns uuid language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if public.rls_app_role() is null then return null; end if;
  return (auth.jwt()->'app_metadata'->>'access_account_id')::uuid;
end $$;

create or replace function public.rls_employee_id()
returns uuid language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$ select case when public.rls_app_role()='employee' then public.rls_access_account_id() else null end $$;

-- Return only non-secret profile fields. Never expose the account row or PIN digest.
create or replace function public.rls_employee_profile()
returns jsonb language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object('id',a.id,'name',a.name,'bagian',a.bagian,'kelompok_form',a.kelompok_form)
    from public.app_access_accounts a
   where public.rls_app_role()='employee'
     and a.id=public.rls_access_account_id()
     and a.role='employee' and a.status='active'
   limit 1
$$;

revoke all on function public.rls_app_role() from public,anon;
revoke all on function public.rls_access_account_id() from public,anon;
revoke all on function public.rls_employee_id() from public,anon;
revoke all on function public.rls_employee_profile() from public,anon;
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public,anon,authenticated;
  end if;
end $$;
grant execute on function public.rls_app_role() to authenticated;
grant execute on function public.rls_access_account_id() to authenticated;
grant execute on function public.rls_employee_id() to authenticated;
grant execute on function public.rls_employee_profile() to authenticated;

-- Remove every pre-existing policy on protected tables, including broad legacy policies.
do $$
declare p record;
begin
  for p in
    select schemaname, tablename, policyname from pg_policies
     where schemaname='public' and tablename = any(array[
       'app_access_accounts','payroll_master','payroll_harga','payroll_input',
       'payroll_pinjaman','payroll_bayar','tambahan'
     ])
  loop
    execute format('drop policy %I on %I.%I',p.policyname,p.schemaname,p.tablename);
  end loop;
end $$;

alter table public.app_access_accounts enable row level security;
revoke all on public.app_access_accounts from public, anon, authenticated;

-- Employees need only their approved profile plus shared section/master lookups.
alter table public.payroll_master enable row level security;
alter table public.payroll_harga enable row level security;
alter table public.payroll_input add column if not exists created_by uuid default auth.uid();
alter table public.payroll_input enable row level security;
alter table public.payroll_pinjaman add column if not exists created_by uuid default auth.uid();
alter table public.payroll_pinjaman enable row level security;
alter table public.payroll_bayar add column if not exists created_by uuid default auth.uid();
alter table public.payroll_bayar enable row level security;
alter table public.tambahan add column if not exists created_by uuid default auth.uid();
alter table public.tambahan enable row level security;

revoke all on public.payroll_master, public.payroll_harga, public.payroll_input,
 public.payroll_pinjaman, public.payroll_bayar, public.tambahan from public, anon, authenticated;
grant select, insert, update, delete on public.payroll_master, public.payroll_harga, public.payroll_input,
 public.payroll_pinjaman, public.payroll_bayar, public.tambahan to authenticated;

do $$
declare t text;
begin
 foreach t in array array['payroll_master','payroll_harga','payroll_input','payroll_pinjaman','payroll_bayar','tambahan'] loop
   execute format('create policy rls_owner_all on public.%I for all to authenticated using (public.rls_app_role() = ''owner'') with check (public.rls_app_role() = ''owner'')',t);
 end loop;
end $$;

create policy rls_employee_master_read on public.payroll_master for select to authenticated
 using (
   public.rls_app_role()='employee'
   and public.rls_employee_profile() is not null
   and (
     data->>'type'='bagian'
     or (data->>'type'='pegawai' and data->>'employee_id'=public.rls_employee_id()::text)
   )
 );
create policy rls_employee_harga_read on public.payroll_harga for select to authenticated
 using (
   public.rls_app_role()='employee'
   and public.rls_employee_profile() is not null
   and (coalesce(data->>'bagian','')='' or lower(data->>'bagian') = lower(coalesce(public.rls_employee_profile()->>'bagian','')))
 );

-- Stamp employee ownership from auth.uid() and prevent changing it on UPDATE.
create or replace function public.rls_stamp_payroll_owner()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare v_profile jsonb;
begin
  if public.rls_app_role()='owner' then return new; end if;
  if public.rls_app_role()<>'employee' then raise exception 'ACTIVE_PAYROLL_ACCOUNT_REQUIRED'; end if;
  v_profile:=public.rls_employee_profile();
  if v_profile is null or auth.uid() is null then raise exception 'ACTIVE_EMPLOYEE_PROFILE_REQUIRED'; end if;
  if tg_op='INSERT' then new.created_by:=auth.uid(); else new.created_by:=old.created_by; end if;
  new.data:=coalesce(new.data,'{}'::jsonb)||jsonb_build_object(
    'nama',v_profile->>'name',
    'bagian',coalesce(v_profile->>'bagian',''),
    'kelompok_form',coalesce(v_profile->>'kelompok_form',''),
    'employee_id',v_profile->>'id'
  );
  return new;
end $$;
revoke all on function public.rls_stamp_payroll_owner() from public,anon,authenticated;
do $$ declare t text; begin
  foreach t in array array['payroll_input','payroll_pinjaman','payroll_bayar','tambahan'] loop
    execute format('drop trigger if exists trg_rls_stamp_payroll_owner on public.%I',t);
    execute format('create trigger trg_rls_stamp_payroll_owner before insert or update on public.%I for each row execute function public.rls_stamp_payroll_owner()',t);
  end loop;
end $$;

do $$
declare t text;
begin
 foreach t in array array['payroll_input','payroll_pinjaman','payroll_bayar','tambahan'] loop
   execute format('create policy rls_employee_select_own on public.%I for select to authenticated using (public.rls_app_role()=''employee'' and public.rls_employee_profile() is not null and created_by=auth.uid())',t);
   execute format('create policy rls_employee_insert_own on public.%I for insert to authenticated with check (public.rls_app_role()=''employee'' and public.rls_employee_profile() is not null and created_by=auth.uid())',t);
   execute format('create policy rls_employee_update_own on public.%I for update to authenticated using (public.rls_app_role()=''employee'' and public.rls_employee_profile() is not null and created_by=auth.uid()) with check (public.rls_app_role()=''employee'' and public.rls_employee_profile() is not null and created_by=auth.uid())',t);
   execute format('create policy rls_employee_delete_own on public.%I for delete to authenticated using (public.rls_app_role()=''employee'' and public.rls_employee_profile() is not null and created_by=auth.uid())',t);
 end loop;
end $$;

-- Any legacy payroll rows with created_by NULL remain Owner-only.
commit;
