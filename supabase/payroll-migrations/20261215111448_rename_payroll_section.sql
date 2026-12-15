-- Rename a Payroll section and propagate its label through every Payroll JSON record.
-- The function is intentionally restricted to authenticated Owner sessions.
create or replace function public.rename_payroll_section(
  p_old_name text,
  p_new_name text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_old text := upper(btrim(coalesce(p_old_name, '')));
  v_new text := upper(btrim(coalesce(p_new_name, '')));
  v_section_rows integer := 0;
  v_employee_rows integer := 0;
  v_subbagian_rows integer := 0;
  v_harga_rows integer := 0;
  v_input_rows integer := 0;
  v_pinjaman_rows integer := 0;
  v_bayar_rows integer := 0;
  v_tambahan_rows integer := 0;
  v_account_rows integer := 0;
begin
  if public.rls_app_role() is distinct from 'owner' then
    raise exception using errcode = '42501', message = 'OWNER_REQUIRED';
  end if;

  if v_old = '' or v_new = '' or char_length(v_old) > 120 or char_length(v_new) > 120 then
    raise exception using errcode = '22023', message = 'INVALID_SECTION_NAME';
  end if;
  if v_new like '%<%' or v_new like '%>%' or v_new like '%&%' or v_new like '%`%' or strpos(v_new, chr(92)) > 0 then
    raise exception using errcode = '22023', message = 'INVALID_SECTION_NAME';
  end if;
  if v_old = v_new then
    raise exception using errcode = '22023', message = 'SECTION_NAME_UNCHANGED';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('payroll-section-name-rename', 0));

  if not exists (
    select 1
      from public.payroll_master
     where data->>'type' = 'bagian'
       and upper(btrim(coalesce(data->>'nama', ''))) = v_old
  ) then
    raise exception using errcode = 'P0002', message = 'SECTION_NOT_FOUND';
  end if;

  if exists (
    select 1
      from public.payroll_master
     where data->>'type' = 'bagian'
       and upper(btrim(coalesce(data->>'nama', ''))) = v_new
       and upper(btrim(coalesce(data->>'nama', ''))) <> v_old
  ) then
    raise exception using errcode = '23505', message = 'SECTION_NAME_ALREADY_EXISTS';
  end if;

  update public.payroll_master
     set data = data || jsonb_build_object('nama', v_new)
   where data->>'type' = 'bagian'
     and upper(btrim(coalesce(data->>'nama', ''))) = v_old;
  get diagnostics v_section_rows = row_count;

  update public.payroll_master
     set data = data || jsonb_build_object('bagian', v_new)
   where data->>'type' = 'pegawai'
     and upper(btrim(coalesce(data->>'bagian', ''))) = v_old;
  get diagnostics v_employee_rows = row_count;

  update public.payroll_master
     set data = data || jsonb_build_object('bagianInduk', v_new)
   where data->>'type' = 'subbagian'
     and upper(btrim(coalesce(data->>'bagianInduk', ''))) = v_old;
  get diagnostics v_subbagian_rows = row_count;

  update public.payroll_harga
     set data = data || jsonb_build_object('bagian', v_new)
   where upper(btrim(coalesce(data->>'bagian', ''))) = v_old;
  get diagnostics v_harga_rows = row_count;

  update public.payroll_input
     set data = data
       || case when upper(btrim(coalesce(data->>'bagian', ''))) = v_old
               then jsonb_build_object('bagian', v_new) else '{}'::jsonb end
       || case when upper(btrim(coalesce(data->>'production_stage', ''))) = v_old
               then jsonb_build_object('production_stage', v_new) else '{}'::jsonb end
   where upper(btrim(coalesce(data->>'bagian', ''))) = v_old
      or upper(btrim(coalesce(data->>'production_stage', ''))) = v_old;
  get diagnostics v_input_rows = row_count;

  update public.payroll_pinjaman
     set data = data || jsonb_build_object('bagian', v_new)
   where upper(btrim(coalesce(data->>'bagian', ''))) = v_old;
  get diagnostics v_pinjaman_rows = row_count;

  update public.payroll_bayar
     set data = data || jsonb_build_object('bagian', v_new)
   where upper(btrim(coalesce(data->>'bagian', ''))) = v_old;
  get diagnostics v_bayar_rows = row_count;

  update public.tambahan
     set data = data || jsonb_build_object('bagian', v_new)
   where upper(btrim(coalesce(data->>'bagian', ''))) = v_old;
  get diagnostics v_tambahan_rows = row_count;

  update public.app_access_accounts
     set bagian = v_new,
         updated_at = now()
   where role = 'employee'
     and upper(btrim(coalesce(bagian, ''))) = v_old;
  get diagnostics v_account_rows = row_count;

  return jsonb_build_object(
    'old_name', v_old,
    'new_name', v_new,
    'updated', jsonb_build_object(
      'sections', v_section_rows,
      'employees', v_employee_rows,
      'subsections', v_subbagian_rows,
      'prices', v_harga_rows,
      'payroll_history', v_input_rows,
      'loans', v_pinjaman_rows,
      'payments', v_bayar_rows,
      'additional_payroll', v_tambahan_rows,
      'accounts', v_account_rows
    )
  );
end;
$$;

revoke all on function public.rename_payroll_section(text, text) from public, anon;
grant execute on function public.rename_payroll_section(text, text) to authenticated;
