-- RadjaBaru development schema
-- Derived from inventory/index.html and radjaproduction/Pesanan/index.html.
-- Safe to re-run where statements use IF NOT EXISTS / IF EXISTS.

-- RADJA Konveksi — Pesanan + Sinkron Stok Inventory (jalankan sekali)
create table if not exists public.produksi_orders (
  id bigint generated always as identity primary key,
  order_code text unique not null,
  items jsonb not null default '[]',
  stage int not null default 0,
  status_bayar text not null default 'belum_lunas',
  created_at timestamptz not null default now()
);
alter table public.produksi_orders enable row level security;
-- Jaga-jaga kalau tabel produksi_orders sudah ada sebelumnya (dibuat sebelum fitur status pembayaran ini):
alter table public.produksi_orders add column if not exists status_bayar text not null default 'belum_lunas';
-- Fitur catat nama/WA/alamat pelanggan sengaja TIDAK dipakai (kurang efisien untuk alur kerja saat ini) —
-- hapus kolomnya kalau masih ada dari versi sebelumnya:
alter table public.produksi_orders drop column if exists customer_name;
alter table public.produksi_orders drop column if exists whatsapp;
alter table public.produksi_orders drop column if exists address;
-- Kolom catatan vendor (request/permintaan khusus saat checkout), muncul sebagai notifikasi di Admin:
alter table public.produksi_orders add column if not exists note text;
-- Kolom prioritas item: array key item yang ditandai URGENT oleh customer (dibaca app Inventory untuk badge notifikasi):
alter table public.produksi_orders add column if not exists priority_items jsonb default '[]'::jsonb;
-- Kolom penghubung di sisi app Inventory (transaksi.order_code) supaya pelunasan di Inventory
-- otomatis meng-update status_bayar pesanan ini. Ditambahkan di sini juga (dengan IF EXISTS)
-- supaya SQL ini aman dijalankan di urutan manapun terhadap SQL app Inventory.
do $$
begin
  if exists (select 1 from information_schema.tables where table_name = 'transaksi') then
    alter table transaksi add column if not exists order_code text;
  end if;
end $$;
drop policy if exists "ord insert" on public.produksi_orders;
create policy "ord insert" on public.produksi_orders for insert with check (true);
drop policy if exists "ord read" on public.produksi_orders;
create policy "ord read" on public.produksi_orders for select using (true);
drop policy if exists "ord update" on public.produksi_orders;
create policy "ord update" on public.produksi_orders for update using (true);
drop policy if exists "ord delete" on public.produksi_orders;
create policy "ord delete" on public.produksi_orders for delete using (true);

-- Tabel metadata tampilan produk milik PESANAN saja (gambar, deskripsi, dst).
-- TIDAK menyentuh tabel Inventory (brand/model/warna/ukuran/riwayat_input*/transaksi*).
create table if not exists public.pesanan_produk_meta (
  model_id bigint primary key,
  gambar_url text,
  gambar_warna jsonb default '{}'::jsonb,
  auto_tint boolean default false,
  overlay_url text,
  overlay_mode text default 'over',
  overlay_size numeric default 40,
  overlay_x numeric default 50,
  overlay_y numeric default 50,
  overlay_invert boolean default true,
  overlay_invert_warna jsonb,
  kategori text,
  deskripsi text,
  min_order int default 1,
  estimasi_hari text,
  badge text,
  aktif boolean default true,
  updated_at timestamptz default now()
);
alter table public.pesanan_produk_meta disable row level security;
-- Jaga-jaga kalau tabel pesanan_produk_meta sudah ada sebelumnya (dibuat sebelum fitur gambar per-warna & auto-warna ini):
alter table public.pesanan_produk_meta add column if not exists gambar_warna jsonb default '{}'::jsonb;
alter table public.pesanan_produk_meta add column if not exists auto_tint boolean default false;
-- Gambar Tambahan (overlay/print) di atas Gambar Utama — posisi layer, ukuran & letak diatur admin:
alter table public.pesanan_produk_meta add column if not exists overlay_url text;
alter table public.pesanan_produk_meta add column if not exists overlay_mode text default 'over';
alter table public.pesanan_produk_meta add column if not exists overlay_size numeric default 40;
alter table public.pesanan_produk_meta add column if not exists overlay_x numeric default 50;
alter table public.pesanan_produk_meta add column if not exists overlay_y numeric default 50;
alter table public.pesanan_produk_meta add column if not exists overlay_invert boolean default true;
-- Daftar nama warna (array JSON) yang gambar tambahannya di-invert — dipilih manual oleh admin lewat checklist,
-- menggantikan deteksi otomatis gelap/terang. NULL (belum pernah disimpan/produk lama) = invert SEMUA warna
-- (kompatibel dengan perilaku lama) sampai admin menyimpan pilihannya sendiri lewat panel admin.
alter table public.pesanan_produk_meta add column if not exists overlay_invert_warna jsonb;

-- View read-only yang menghitung stok bersih per brand+model+warna+ukuran,
-- meniru logika hitungStokItem() di aplikasi Inventory (masuk - retur - keluar).
create or replace view public.v_stok_ringkas as
with masuk as (
  select upper(trim(ri.brand)) brand, upper(trim(ri.model)) model,
         upper(trim(rii.warna)) warna, upper(trim(rii.ukuran)) ukuran,
         case when ri.mode = 'retur' then -rii.qty else rii.qty end as qty_signed,
         0 as qty_keluar
  from riwayat_input ri join riwayat_input_item rii on rii.riwayat_input_id = ri.id
),
keluar as (
  select upper(trim(t.brand)) brand, upper(trim(t.model)) model,
         upper(trim(ti.warna)) warna, upper(trim(ti.ukuran)) ukuran,
         -ti.qty as qty_signed, ti.qty as qty_keluar
  from transaksi t join transaksi_item ti on ti.transaksi_id = t.id
),
gab as (select * from masuk union all select * from keluar)
select brand, model, warna, ukuran,
       sum(qty_signed)::int as stok,
       sum(qty_keluar)::int as terjual
from gab group by brand, model, warna, ukuran;

grant select on public.v_stok_ringkas to anon, authenticated;

-- Realtime (agar Pesanan otomatis update saat stok Inventory berubah)
-- PENTING: semua tabel Inventory yang dipantau di setupRealtimeStok() harus
-- didaftarkan ke publication ini juga, kalau tidak event realtime tidak akan pernah terkirim
-- (transaksi baru dari app Inventory tidak akan muncul otomatis di Pesanan sampai di-refresh manual).
do $$
begin
  begin alter publication supabase_realtime add table pesanan_produk_meta; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table brand; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table model; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table warna; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table ukuran; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table riwayat_input; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table riwayat_input_item; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table transaksi; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table transaksi_item; exception when duplicate_object then null; end;
  -- WAJIB: tanpa baris ini, app Inventory (index.html) yang dengar tabel produksi_orders\n  -- untuk bel/toast/alarm/notifikasi pesanan baru TIDAK AKAN PERNAH menerima event realtime-nya.\n  begin alter publication supabase_realtime add table produksi_orders; exception when duplicate_object then null; end;
end $$;

-- Inventory schema
-- ============================================
-- RADJA PRODUCTION - AUTO SETUP DATABASE
-- Jalankan script ini di Supabase SQL Editor
-- ============================================

CREATE TABLE IF NOT EXISTS pengaturan (
    id bigint generated by default as identity primary key,
    key text unique not null,
    value text
);

CREATE TABLE IF NOT EXISTS vendor (
    id bigint generated by default as identity primary key,
    nama text not null,
    telp text,
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS brand (
    id bigint generated by default as identity primary key,
    nama text not null,
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS model (
    id bigint generated by default as identity primary key,
    brand_id bigint references brand(id) on delete cascade,
    brand_nama text,
    nama text not null,
    harga integer default 0,
    harga_modal integer default 0,
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS warna (
    id bigint generated by default as identity primary key,
    nama text not null,
    kode text default '#cccccc',
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS ukuran (
    id bigint generated by default as identity primary key,
    nama text not null,
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS riwayat_input (
    id bigint generated by default as identity primary key,
    mode text default 'masuk',
    brand text,
    model text,
    keterangan text,
    tanggal text,
    jam text,
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS riwayat_input_item (
    id bigint generated by default as identity primary key,
    riwayat_input_id bigint references riwayat_input(id) on delete cascade,
    warna text,
    ukuran text,
    qty integer default 0
);

CREATE TABLE IF NOT EXISTS transaksi (
    id bigint generated by default as identity primary key,
    vendor text,
    brand text,
    model text,
    harga integer default 0,
    harga_modal integer default 0,
    status text default 'lunas',
    order_code text,
    tanggal text,
    jam text,
    created_at timestamptz default now()
);
-- Kolom penghubung ke pesanan di app Pesanan (produksi_orders.order_code), agar saat
-- transaksi ini dilunasi, status pembayaran pesanan terkait ikut ter-update otomatis.
ALTER TABLE transaksi ADD COLUMN IF NOT EXISTS order_code text;
-- Kolom status pembayaran di sisi app Pesanan (tabel ini dibuat oleh app Pesanan, tapi
-- ditambahkan juga di sini dengan IF EXISTS supaya SQL ini aman dijalankan di urutan manapun).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'produksi_orders') THEN
        ALTER TABLE produksi_orders ADD COLUMN IF NOT EXISTS status_bayar text DEFAULT 'belum_lunas';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS transaksi_item (
    id bigint generated by default as identity primary key,
    transaksi_id bigint references transaksi(id) on delete cascade,
    warna text,
    ukuran text,
    qty integer default 0,
    ssk text
);

CREATE TABLE IF NOT EXISTS pelunasan (
    id bigint generated by default as identity primary key,
    transaksi_id bigint references transaksi(id) on delete cascade,
    vendor text,
    jumlah integer default 0,
    keterangan text,
    tanggal text,
    jam text,
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS bayar_sebagian (
    id bigint generated by default as identity primary key,
    vendor text,
    jumlah_bayar integer,
    total_tagihan integer,
    sisa integer,
    keterangan text,
    tanggal text,
    jam text,
    created_at timestamptz default now()
);

CREATE TABLE IF NOT EXISTS beban_operasional (
    id bigint generated by default as identity primary key,
    kategori text not null,
    keterangan text,
    nominal integer default 0,
    tanggal text not null,
    sumber text default 'ADMIN',
    foto text,
    created_at timestamptz default now()
);

-- ============================================
-- DISABLE ROW LEVEL SECURITY (semua tabel)
-- Wajib agar anon key bisa akses data
-- ============================================
ALTER TABLE pengaturan DISABLE ROW LEVEL SECURITY;
ALTER TABLE vendor DISABLE ROW LEVEL SECURITY;
ALTER TABLE brand DISABLE ROW LEVEL SECURITY;
ALTER TABLE model DISABLE ROW LEVEL SECURITY;
ALTER TABLE warna DISABLE ROW LEVEL SECURITY;
ALTER TABLE ukuran DISABLE ROW LEVEL SECURITY;
ALTER TABLE riwayat_input DISABLE ROW LEVEL SECURITY;
ALTER TABLE riwayat_input_item DISABLE ROW LEVEL SECURITY;
ALTER TABLE transaksi DISABLE ROW LEVEL SECURITY;
ALTER TABLE transaksi_item DISABLE ROW LEVEL SECURITY;
ALTER TABLE pelunasan DISABLE ROW LEVEL SECURITY;
ALTER TABLE bayar_sebagian DISABLE ROW LEVEL SECURITY;
ALTER TABLE beban_operasional DISABLE ROW LEVEL SECURITY;

-- ============================================
-- AKTIFKAN REALTIME (wajib, agar sinkron otomatis antar device)
-- ============================================
DO $$
BEGIN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE pengaturan; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE vendor; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE brand; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE model; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE warna; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE ukuran; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE riwayat_input; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE riwayat_input_item; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE transaksi; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE transaksi_item; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE pelunasan; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE beban_operasional; EXCEPTION WHEN duplicate_object THEN NULL; END;
END $$;

-- ============================================
-- PERBAIKAN SEQUENCE ID SETELAH RESTORE (wajib, dipanggil otomatis oleh app tiap
-- selesai RESTORE DATABASE dari Pengaturan) — tanpa ini, transaksi/data baru yang
-- diinput setelah restore bisa gagal simpan dengan error "duplicate key value
-- violates unique constraint ..._pkey" karena sequence auto-increment tidak ikut
-- naik saat restore memasukkan baris dengan id asli dari file backup.
-- ============================================
CREATE OR REPLACE FUNCTION public.fix_id_sequences()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $fn$
BEGIN
    PERFORM setval(pg_get_serial_sequence('vendor','id'), COALESCE((SELECT MAX(id) FROM vendor), 1));
    PERFORM setval(pg_get_serial_sequence('brand','id'), COALESCE((SELECT MAX(id) FROM brand), 1));
    PERFORM setval(pg_get_serial_sequence('warna','id'), COALESCE((SELECT MAX(id) FROM warna), 1));
    PERFORM setval(pg_get_serial_sequence('ukuran','id'), COALESCE((SELECT MAX(id) FROM ukuran), 1));
    PERFORM setval(pg_get_serial_sequence('model','id'), COALESCE((SELECT MAX(id) FROM model), 1));
    PERFORM setval(pg_get_serial_sequence('riwayat_input','id'), COALESCE((SELECT MAX(id) FROM riwayat_input), 1));
    PERFORM setval(pg_get_serial_sequence('riwayat_input_item','id'), COALESCE((SELECT MAX(id) FROM riwayat_input_item), 1));
    PERFORM setval(pg_get_serial_sequence('transaksi','id'), COALESCE((SELECT MAX(id) FROM transaksi), 1));
    PERFORM setval(pg_get_serial_sequence('transaksi_item','id'), COALESCE((SELECT MAX(id) FROM transaksi_item), 1));
    PERFORM setval(pg_get_serial_sequence('pelunasan','id'), COALESCE((SELECT MAX(id) FROM pelunasan), 1));
    PERFORM setval(pg_get_serial_sequence('beban_operasional','id'), COALESCE((SELECT MAX(id) FROM beban_operasional), 1));
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.fix_id_sequences() TO anon, authenticated;

-- Kompatibilitas aplikasi Pesanan: status selesai disiapkan harus tersimpan lintas perangkat.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'produksi_orders') THEN
    ALTER TABLE public.produksi_orders ADD COLUMN IF NOT EXISTS disiapkan_selesai boolean NOT NULL DEFAULT false;
  END IF;
END $$;

