-- Atomic reset of Inventory business data. Account/group structure and
-- application configuration are intentionally retained.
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
  delete from public.produksi_batch_linked_claim;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('produksi_batch_linked_claim', deleted_rows);

  delete from public.produksi_batch_item;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('produksi_batch_item', deleted_rows);

  delete from public.produksi_jahit_log;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('produksi_jahit_log', deleted_rows);

  delete from public.produksi_batch;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('produksi_batch', deleted_rows);

  delete from public.riwayat_input_item;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('riwayat_input_item', deleted_rows);

  delete from public.riwayat_input;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('riwayat_input', deleted_rows);

  delete from public.transaksi_item;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('transaksi_item', deleted_rows);

  delete from public.pelunasan;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('pelunasan', deleted_rows);

  delete from public.bayar_sebagian;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('bayar_sebagian', deleted_rows);

  delete from public.transaksi;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('transaksi', deleted_rows);

  delete from public.beban_operasional;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('beban_operasional', deleted_rows);

  delete from public.produksi_orders;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('produksi_orders', deleted_rows);

  delete from public.pesanan_produk_meta;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('pesanan_produk_meta', deleted_rows);

  delete from public.model;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('model', deleted_rows);

  delete from public.brand;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('brand', deleted_rows);

  delete from public.vendor;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('vendor', deleted_rows);

  delete from public.warna;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('warna', deleted_rows);

  delete from public.ukuran;
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('ukuran', deleted_rows);

  delete from public.app_access_accounts where role <> 'owner';
  get diagnostics deleted_rows = row_count;
  deleted_counts := deleted_counts || jsonb_build_object('non_owner_accounts', deleted_rows);

  return jsonb_build_object('deleted', deleted_counts);
end;
$$;

revoke all on function public.radja_reset_business_data() from public, anon, authenticated;
grant execute on function public.radja_reset_business_data() to service_role;
