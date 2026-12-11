# INVENTORY UX Redesign

## Rollback checkpoint

Versi sebelum redesain disimpan pada:

- Git branch: `backup/pre-redesign-2026-12-11`
- Git tag: `pre-redesign-2026-12-11`
- Commit dasar: `2dad0a3`

Untuk mengembalikan seluruh repo ke kondisi sebelum redesain, checkout branch backup atau reset branch kerja ke tag tersebut setelah memastikan perubahan baru sudah tidak diperlukan.

## Perubahan v1

- Navigasi utama dibuat selalu terlihat dengan lima tujuan: Stok, Operasional, Riwayat, Keuangan, dan Admin.
- Tombol hamburger/back floating disembunyikan dari permukaan utama; ID dan handler lama tetap dipertahankan untuk kompatibilitas.
- Label KPI dibuat eksplisit: Model Aktif, Stok Tersedia, dan Qty Keluar.
- Label mode input diperjelas: Barang Masuk, Biaya Operasional, Packing, dan Retur.
- Kartu input diberi helper text tentang dampak aktivitasnya.
- Riwayat, Keuangan, dan Master & Pengaturan diberi heading yang lebih mudah dipahami.
- ID, `data-*` attributes, repository, dan kontrak domain tidak dihapus.

## Catatan migrasi

Redesain ini sengaja dimulai dari shell UI, copy, dan CSS. Route riwayat lama, renderer lama, fungsi pembayaran, fungsi maintenance, dan aturan stok tetap dipertahankan agar rollback dan pengujian regresi aman.
