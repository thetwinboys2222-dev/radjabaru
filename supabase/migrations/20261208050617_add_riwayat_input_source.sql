-- Bedakan sumber penambahan stok secara eksplisit.
-- NULL dipertahankan untuk data lama agar label lama tetap bisa dikenali
-- dari keterangan/kode batch sebagai fallback.
alter table public.riwayat_input
  add column if not exists sumber text;
