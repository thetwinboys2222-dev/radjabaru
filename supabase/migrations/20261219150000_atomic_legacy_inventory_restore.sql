-- Atomic restore for legacy Radja JSON backups.
-- This is an Owner-only data operation. It does not alter RLS policies.
create or replace function public.rp_restore_legacy_inventory(
  p_payload jsonb,
  p_migrate_catalog boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role text := public.rls_app_role();
  v_brand_count bigint;
  v_model_count bigint;
  v_history_count bigint;
  v_history_item_count bigint;
  v_transaction_count bigint;
  v_transaction_item_count bigint;
  v_settlement_count bigint;
  v_settings_count bigint;
  v_catalog_brand_count bigint := 0;
  v_catalog_model_count bigint := 0;
begin
  if v_role is distinct from 'owner' then
    raise exception 'OWNER_REQUIRED';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'INVALID_RESTORE_PAYLOAD';
  end if;
  if jsonb_typeof(p_payload->'vendor') is distinct from 'array'
     or jsonb_typeof(p_payload->'brand') is distinct from 'array'
     or jsonb_typeof(p_payload->'model') is distinct from 'array'
     or jsonb_typeof(p_payload->'warna') is distinct from 'array'
     or jsonb_typeof(p_payload->'ukuran') is distinct from 'array'
     or jsonb_typeof(p_payload->'riwayat_input') is distinct from 'array'
     or jsonb_typeof(p_payload->'riwayat_input_item') is distinct from 'array'
     or jsonb_typeof(p_payload->'transaksi') is distinct from 'array'
     or jsonb_typeof(p_payload->'transaksi_item') is distinct from 'array'
     or jsonb_typeof(p_payload->'pelunasan') is distinct from 'array' then
    raise exception 'INVALID_RESTORE_PAYLOAD_TABLES';
  end if;

  -- The legacy backup is trusted input from the Owner. Disable only user triggers
  -- inside this transaction so historical negative prefixes do not fail validation.
  -- PostgreSQL rolls this DDL back automatically if any insert fails.
  execute 'alter table public.riwayat_input_item disable trigger user';
  execute 'alter table public.transaksi_item disable trigger user';

  delete from public.pelunasan where true;
  delete from public.transaksi_item where true;
  delete from public.transaksi where true;
  delete from public.riwayat_input_item where true;
  delete from public.riwayat_input where true;
  delete from public.model where true;
  delete from public.brand where true;
  delete from public.vendor where true;
  delete from public.warna where true;
  delete from public.ukuran where true;

  insert into public.vendor (id, nama, telp, created_at)
  select id, nama, telp, created_at
    from jsonb_to_recordset(p_payload->'vendor')
      as x(id bigint, nama text, telp text, created_at timestamptz);

  insert into public.brand (id, nama, created_at)
  select id, nama, created_at
    from jsonb_to_recordset(p_payload->'brand')
      as x(id bigint, nama text, created_at timestamptz);

  insert into public.warna (id, nama, kode, created_at)
  select id, nama, kode, created_at
    from jsonb_to_recordset(p_payload->'warna')
      as x(id bigint, nama text, kode text, created_at timestamptz);

  insert into public.ukuran (id, nama, created_at)
  select id, nama, created_at
    from jsonb_to_recordset(p_payload->'ukuran')
      as x(id bigint, nama text, created_at timestamptz);

  insert into public.model (id, brand_id, brand_nama, nama, harga, harga_modal, created_at)
  select id, brand_id, brand_nama, nama, harga, harga_modal, created_at
    from jsonb_to_recordset(p_payload->'model')
      as x(id bigint, brand_id bigint, brand_nama text, nama text, harga integer, harga_modal integer, created_at timestamptz);

  insert into public.riwayat_input (id, mode, brand, model, keterangan, tanggal, jam, created_at)
  select id, mode, brand, model, keterangan, tanggal, jam, created_at
    from jsonb_to_recordset(p_payload->'riwayat_input')
      as x(id bigint, mode text, brand text, model text, keterangan text, tanggal text, jam text, created_at timestamptz);

  insert into public.riwayat_input_item (id, riwayat_input_id, warna, ukuran, qty)
  select id, riwayat_input_id, warna, ukuran, qty
    from jsonb_to_recordset(p_payload->'riwayat_input_item')
      as x(id bigint, riwayat_input_id bigint, warna text, ukuran text, qty integer);

  insert into public.transaksi (id, vendor, brand, model, harga, harga_modal, status, order_code, tanggal, jam, created_at)
  select id, vendor, brand, model, harga, harga_modal, status, order_code, tanggal, jam, created_at
    from jsonb_to_recordset(p_payload->'transaksi')
      as x(id bigint, vendor text, brand text, model text, harga integer, harga_modal integer, status text, order_code text, tanggal text, jam text, created_at timestamptz);

  insert into public.transaksi_item (id, transaksi_id, warna, ukuran, qty, ssk)
  select id, transaksi_id, warna, ukuran, qty, ssk
    from jsonb_to_recordset(p_payload->'transaksi_item')
      as x(id bigint, transaksi_id bigint, warna text, ukuran text, qty integer, ssk text);

  insert into public.pelunasan (id, transaksi_id, vendor, jumlah, keterangan, tanggal, jam, created_at)
  select id, transaksi_id, vendor, jumlah, keterangan, tanggal, jam, created_at
    from jsonb_to_recordset(p_payload->'pelunasan')
      as x(id bigint, transaksi_id bigint, vendor text, jumlah integer, keterangan text, tanggal text, jam text, created_at timestamptz);

  if jsonb_typeof(p_payload->'pengaturan') is distinct from 'array' then
    raise exception 'INVALID_RESTORE_SETTINGS';
  end if;
  insert into public.pengaturan (id, key, value)
  select id, key, value
    from jsonb_to_recordset(p_payload->'pengaturan')
      as x(id bigint, key text, value text)
   where key not in ('pin_login', 'pin_master')
  on conflict (key) do update set value = excluded.value;

  if p_migrate_catalog then
    if to_regclass('public.pesanan_brand_meta') is not null then
      insert into public.pesanan_brand_meta (brand_id, aktif)
      select id, true
        from jsonb_to_recordset(p_payload->'brand') as x(id bigint)
      on conflict (brand_id) do nothing;
      get diagnostics v_catalog_brand_count = row_count;
    end if;
    if to_regclass('public.pesanan_produk_meta') is not null then
      insert into public.pesanan_produk_meta (model_id, aktif)
      select id, true
        from jsonb_to_recordset(p_payload->'model') as x(id bigint)
      on conflict (model_id) do nothing;
      get diagnostics v_catalog_model_count = row_count;
    end if;
  end if;

  execute 'alter table public.riwayat_input_item enable trigger user';
  execute 'alter table public.transaksi_item enable trigger user';

  perform public.radja_internal_fix_id_sequences();

  select count(*) into v_brand_count from jsonb_array_elements(p_payload->'brand');
  select count(*) into v_model_count from jsonb_array_elements(p_payload->'model');
  select count(*) into v_history_count from jsonb_array_elements(p_payload->'riwayat_input');
  select count(*) into v_history_item_count from jsonb_array_elements(p_payload->'riwayat_input_item');
  select count(*) into v_transaction_count from jsonb_array_elements(p_payload->'transaksi');
  select count(*) into v_transaction_item_count from jsonb_array_elements(p_payload->'transaksi_item');
  select count(*) into v_settlement_count from jsonb_array_elements(p_payload->'pelunasan');
  select count(*) into v_settings_count from jsonb_array_elements(p_payload->'pengaturan');

  return jsonb_build_object(
    'brand', v_brand_count,
    'model', v_model_count,
    'riwayat_input', v_history_count,
    'riwayat_input_item', v_history_item_count,
    'transaksi', v_transaction_count,
    'transaksi_item', v_transaction_item_count,
    'pelunasan', v_settlement_count,
    'pengaturan', v_settings_count,
    'catalog_brand_created', v_catalog_brand_count,
    'catalog_model_created', v_catalog_model_count
  );
exception when others then
  -- The surrounding transaction restores trigger state and data automatically.
  raise;
end;
$$;

revoke all on function public.rp_restore_legacy_inventory(jsonb, boolean) from public, anon;
grant execute on function public.rp_restore_legacy_inventory(jsonb, boolean) to authenticated;
