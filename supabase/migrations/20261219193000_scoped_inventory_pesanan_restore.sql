-- Replace only Inventory and Pesanan data from a validated legacy backup.
-- Payroll, employee accounts, operational production batches and settings are untouched.
create or replace function public.rp_replace_legacy_inventory_pesanan(
  p_payload jsonb,
  p_apply boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role text := public.rls_app_role();
  v_table text;
  v_tables text[] := array[
    'vendor',
    'brand',
    'warna',
    'ukuran',
    'model',
    'riwayat_input',
    'riwayat_input_item',
    'transaksi',
    'transaksi_item',
    'pelunasan',
    'pesanan_brand_meta',
    'pesanan_produk_meta',
    'produksi_orders'
  ];
  v_counts jsonb := '[]'::jsonb;
  v_count bigint;
  v_existing_count bigint;
begin
  if v_role is distinct from 'owner' then
    raise exception 'OWNER_REQUIRED';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'INVALID_RESTORE_PAYLOAD';
  end if;

  foreach v_table in array v_tables loop
    if jsonb_typeof(p_payload->v_table) is distinct from 'array' then
      raise exception 'INVALID_RESTORE_TABLE:%', v_table;
    end if;
    execute format('select count(*) from jsonb_array_elements($1->%L)', v_table)
      into v_count
      using p_payload;
    execute format('select count(*) from public.%I', v_table)
      into v_existing_count;
    v_counts := v_counts || jsonb_build_array(jsonb_build_object(
      'table', v_table,
      'incoming', v_count,
      'replaced', v_existing_count
    ));
  end loop;

  if not p_apply then
    return jsonb_build_object('applied', false, 'tables', v_counts);
  end if;

  lock table
    public.pelunasan,
    public.transaksi_item,
    public.transaksi,
    public.riwayat_input_item,
    public.riwayat_input,
    public.produksi_orders,
    public.pesanan_produk_meta,
    public.pesanan_brand_meta,
    public.model,
    public.brand,
    public.vendor,
    public.warna,
    public.ukuran
  in share row exclusive mode;

  execute 'alter table public.riwayat_input_item disable trigger user';
  execute 'alter table public.transaksi_item disable trigger user';
  execute 'alter table public.produksi_orders disable trigger user';

  delete from public.pelunasan where true;
  delete from public.transaksi_item where true;
  delete from public.transaksi where true;
  delete from public.riwayat_input_item where true;
  delete from public.riwayat_input where true;
  delete from public.produksi_orders where true;
  delete from public.pesanan_produk_meta where true;
  delete from public.pesanan_brand_meta where true;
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

  insert into public.transaksi (
    id, vendor, brand, model, harga, harga_modal, status, order_code, tanggal, jam, created_at
  )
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

  insert into public.pesanan_brand_meta (brand_id, aktif, updated_at)
  select brand_id, coalesce(aktif, false), coalesce(updated_at, now())
    from jsonb_to_recordset(p_payload->'pesanan_brand_meta')
      as x(brand_id bigint, aktif boolean, updated_at timestamptz);

  insert into public.pesanan_produk_meta (
    model_id, gambar_url, gambar_warna, gambar_varian, auto_tint, overlay_url,
    overlay_mode, overlay_size, overlay_x, overlay_y, overlay_invert,
    overlay_invert_warna, kategori, deskripsi, min_order, estimasi_hari, badge,
    aktif, updated_at
  )
  select model_id, gambar_url, coalesce(gambar_warna, '{}'::jsonb),
    coalesce(gambar_varian, '{}'::jsonb), coalesce(auto_tint, false), overlay_url,
    coalesce(overlay_mode, 'over'), coalesce(overlay_size, 40),
    coalesce(overlay_x, 50), coalesce(overlay_y, 50),
    coalesce(overlay_invert, true), overlay_invert_warna, kategori, deskripsi,
    coalesce(min_order, 1), estimasi_hari, badge, coalesce(aktif, true),
    coalesce(updated_at, now())
  from jsonb_to_recordset(p_payload->'pesanan_produk_meta')
    as x(
      model_id bigint, gambar_url text, gambar_warna jsonb, gambar_varian jsonb,
      auto_tint boolean, overlay_url text, overlay_mode text, overlay_size numeric,
      overlay_x numeric, overlay_y numeric, overlay_invert boolean,
      overlay_invert_warna jsonb, kategori text, deskripsi text, min_order integer,
      estimasi_hari text, badge text, aktif boolean, updated_at timestamptz
    );

  insert into public.produksi_orders (
    id, order_code, items, stage, status_bayar, created_at, note,
    priority_items, disiapkan_selesai, buyer_account_id
  ) overriding system value
  select id, order_code, coalesce(items, '[]'::jsonb), stage,
    coalesce(status_bayar, 'belum_lunas'), coalesce(created_at, now()),
    note, coalesce(priority_items, '[]'::jsonb),
    coalesce(disiapkan_selesai, false),
    case when exists (
      select 1 from public.app_access_accounts account
      where account.id = x.buyer_account_id
    ) then x.buyer_account_id else null end
  from jsonb_to_recordset(p_payload->'produksi_orders')
    as x(
      id bigint, order_code text, items jsonb, stage integer, status_bayar text,
      created_at timestamptz, note text, priority_items jsonb,
      disiapkan_selesai boolean, buyer_account_id uuid
    )
  where x.stage in (0, 1);

  execute 'alter table public.riwayat_input_item enable trigger user';
  execute 'alter table public.transaksi_item enable trigger user';
  execute 'alter table public.produksi_orders enable trigger user';
  perform public.radja_internal_fix_id_sequences();

  return jsonb_build_object('applied', true, 'tables', v_counts);
exception when others then
  -- The surrounding transaction restores trigger state and data automatically.
  raise;
end;
$$;

revoke all on function public.rp_replace_legacy_inventory_pesanan(jsonb, boolean) from public, anon;
grant execute on function public.rp_replace_legacy_inventory_pesanan(jsonb, boolean) to authenticated;
