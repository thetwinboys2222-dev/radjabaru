-- Leave only the Owner account and the application's built-in form groups.
-- Clear payroll data, settings, non-owner accounts, rate limits, and archive history.
create or replace function public.radja_reset_business_data()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  deleted_counts jsonb := '{}'::jsonb;
  deleted_rows bigint;
begin
  delete from public.payroll_input where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('payroll_input', deleted_rows);

  delete from public.payroll_pinjaman where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('payroll_pinjaman', deleted_rows);

  delete from public.payroll_bayar where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('payroll_bayar', deleted_rows);

  delete from public.tambahan where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('tambahan', deleted_rows);

  delete from public.payroll_harga where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('payroll_harga', deleted_rows);

  delete from public.payroll_master where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('payroll_master', deleted_rows);

  delete from public.radja_archive_operations where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('radja_archive_operations', deleted_rows);

  delete from public.radja_access_rate_limits where true;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('radja_access_rate_limits', deleted_rows);

  delete from public.app_access_accounts where role <> 'owner';
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('non_owner_accounts', deleted_rows);

  return jsonb_build_object('deleted', deleted_counts);
end;
$$;

revoke all on function public.radja_reset_business_data() from public, anon, authenticated;
grant execute on function public.radja_reset_business_data() to service_role;
