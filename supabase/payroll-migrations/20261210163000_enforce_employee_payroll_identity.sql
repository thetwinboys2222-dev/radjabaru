-- Bind every employee-owned payroll row to the active account profile.
-- Existing rows are not rewritten; identity is enforced on future INSERT/UPDATE.
begin;

create or replace function public.rls_stamp_payroll_owner()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare
  v_profile jsonb;
begin
  if public.rls_app_role()='owner' then return new; end if;
  if public.rls_app_role()<>'employee' then raise exception 'ACTIVE_PAYROLL_ACCOUNT_REQUIRED'; end if;
  v_profile := public.rls_employee_profile();
  if v_profile is null or auth.uid() is null then
    raise exception 'ACTIVE_EMPLOYEE_PROFILE_REQUIRED';
  end if;
  if tg_op='INSERT' then
    new.created_by := auth.uid();
  else
    new.created_by := old.created_by;
  end if;
  new.data := coalesce(new.data,'{}'::jsonb) || jsonb_build_object(
    'nama', v_profile->>'name',
    'bagian', coalesce(v_profile->>'bagian',''),
    'kelompok_form', coalesce(v_profile->>'kelompok_form',''),
    'employee_id', v_profile->>'id'
  );
  return new;
end $$;

revoke all on function public.rls_stamp_payroll_owner() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['payroll_input','payroll_pinjaman','payroll_bayar','tambahan'] loop
    execute format('drop trigger if exists trg_rls_stamp_payroll_owner on public.%I',t);
    execute format('create trigger trg_rls_stamp_payroll_owner before insert or update on public.%I for each row execute function public.rls_stamp_payroll_owner()',t);
  end loop;
end $$;

commit;
