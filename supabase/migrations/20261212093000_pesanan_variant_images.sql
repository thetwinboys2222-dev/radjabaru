alter table public.pesanan_produk_meta
  add column if not exists gambar_varian jsonb not null default '{}'::jsonb;

comment on column public.pesanan_produk_meta.gambar_varian is
  'URL gambar override per varian warna dan ukuran. Key aplikasi: WARNA||UKURAN; fallback tetap ke gambar_warna lalu gambar_url.';
