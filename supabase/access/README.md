# Radja access dan RLS

Portal login tunggal memakai Edge Function `radja-access` pada dua project: Inventory `lkguasmeqbucsserqujd` dan Payroll `zekapkummftbpgyfcemr`. Fungsi membaca URL, anon key, dan service-role key dari environment project masing-masing. Jangan menyalin key ke frontend atau repo.

## Hak akses

- Owner masuk ke Inventory dan Payroll dengan UUID akun yang sama dan dapat memakai seluruh aplikasi.
- Buyer hanya masuk ke Inventory. Ia dapat membaca katalog yang aman, stok ringkas, metadata produk, serta membuat dan melihat pesanan. Buyer tidak membaca data transaksi, harga modal, atau Payroll.
- Pegawai mendaftar pada satu formulir, lalu menunggu persetujuan Owner di Pengaturan Payroll. Setelah disetujui, pegawai hanya memakai Input Pegawai. Entri input, pinjaman, pembayaran, dan tambahan Payroll terikat ke pemiliknya.
- Batch produksi boleh dibaca lintas bagian agar alur berlanjut. Cutting, Jahit, Packing, dan stage linked memiliki kolom tulis yang berbeda. Riwayat dan log terikat pada akun pembuat.

Route guard hanya menyaring navigasi di browser. RLS, trigger, RPC, dan pemeriksaan server pada Edge Function adalah batas keamanan sebenarnya.

## Skema dan deployment

Jalankan `schema.sql` satu kali pada masing-masing project sebelum fungsi di-deploy. Skema membuat `app_access_accounts`, rate-limit, dan RPC autentikasi bcrypt. Tabel akun dan RPC lookup/registrasi hanya dapat dipakai `service_role`. RLS Payroll dan Inventory memvalidasi role serta status aktif terhadap registry tersebut.

Untuk database yang sudah memakai skema ini, jalankan `migrations/20261211000000_reset_employee_pin.sql` satu kali pada masing-masing project sebelum mengaktifkan action reset PIN. Migrasi menambahkan RPC reset pegawai yang terkunci atomik terhadap RPC registrasi dan hanya dapat dipanggil `service_role`.

Setelah bootstrap akun dan migrasi yang diperlukan, deploy `supabase/functions/radja-access/index.ts` dengan nama `radja-access` di kedua project. Gunakan `verify_jwt=false` karena endpoint login belum memiliki JWT; semua aksi Owner tetap memverifikasi Bearer token dan `app_metadata.role` di dalam fungsi. Deploy dari file lokal yang sama, tetapi biarkan environment secrets tetap berasal dari project tujuan.

Untuk mempercepat login pada database yang sudah berjalan, terapkan `migrations/20261222010000_indexed_pin_lookup.sql` satu kali pada **masing-masing** project. Sebelum mendeploy Edge Function setelah migration, buat secret Edge Function `RADJA_PIN_LOOKUP_SECRET` dengan nilai acak yang sama-sama kuat dan panjang minimal 32 karakter pada Inventory dan Payroll. Jangan commit nilai secret. Migration menambahkan lookup HMAC terindeks, tetapi `pin_hash` bcrypt tetap menjadi verifikasi akhir. Akun lama yang belum memiliki lookup key tetap dapat login melalui fallback bcrypt dan akan diisi lookup key secara otomatis setelah login berhasil. Terapkan migration terlebih dahulu pada kedua project, kemudian deploy function ke kedua project.

Terapkan `migrations/20261214150000_cross_project_archive_saga.sql` di **kedua** project. Set secret Edge Function `RADJA_ARCHIVE_INTERNAL_SECRET` dengan nilai acak yang sama dan `RADJA_PEER_ACCESS_URL` ke endpoint `radja-access` project lawan. Frontend hanya memanggil coordinator Payroll dengan satu `operation_id`; coordinator menyimpan snapshot, mengarsipkan Payroll, memanggil Inventory melalui header internal, lalu melakukan commit atau kompensasi. Histori transaksi tidak disentuh. Status ledger `needs_recovery` wajib ditindaklanjuti sebelum operasi ditutup.

Deployment production wajib dijalankan melalui `.github/workflows/deploy-radja-access.yml` dengan SHA commit penuh dan konfirmasi `DEPLOY_RADJA_ACCESS`. Workflow membuat manifest SHA source/artifact dan mendeploy source commit yang sama ke kedua project. Jangan deploy ulang dari branch `main` yang berubah atau hanya ke salah satu project.

Terapkan `rls_payroll.sql` hanya ke Payroll setelah skema akun dan Edge Function tersedia. Terapkan `rls_inventory.sql` hanya ke Inventory. Kebijakan menghapus policy lama yang permisif, mengunci seluruh tabel, menambahkan actor/creator tepercaya, dan membatasi RPC yang dapat melewati RLS. Payroll input, pinjaman, pembayaran, dan tambahan dibatasi ke `auth.uid()` pemilik baris; baris lama tanpa pemilik hanya terlihat Owner. Owner tetap memakai RPC dashboard melalui wrapper yang memeriksa role.

Untuk mengaktifkan reset seluruh aplikasi, terapkan migrasi `20261219110000_owner_reset_business_data.sql`, `20261219120000_owner_reset_preserve_employee_accounts.sql`, lalu `20261219130000_owner_only_full_app_reset.sql` pada Inventory dan Payroll (di folder migrasi masing-masing). RPC transaksional hanya dapat dipanggil `service_role`; action Edge Function tetap memverifikasi sesi Owner dan frasa konfirmasi. Reset menghapus data transaksi, stok, master, pengaturan aplikasi, riwayat arsip, batas percobaan login, dan semua akun non-Owner beserta user Auth-nya. Yang dipertahankan hanya akun Owner dan pilihan KELOMPOK FORM bawaan aplikasi. Reset dua project tidak dapat atomik bersama: bila satu project gagal, periksa data Payroll dan Inventory sebelum mengulang. Jangan jalankan action pada project yang bukan target pengembangan.

## Bootstrap Owner dan Buyer

Owner belum dibuat otomatis oleh migrasi. Buat satu UUID acak di lingkungan tepercaya. Masukkan akun Owner sebagai `role='owner'`, `status='active'`, `employee_id=NULL`, dan `auth_email='<uuid>@access.radja.invalid'` ke kedua project memakai UUID yang sama. Buat hash bcrypt secara terpisah di database dengan `extensions.crypt(PIN, extensions.gen_salt('bf', 12))`; jangan menyimpan PIN mentah atau hash PIN di file frontend, migrasi, log, atau commit. Login pertama membuat user Auth lokal untuk tiap project.

Buat tepat satu akun Buyer aktif di Inventory dengan UUID baru dan email sintetis yang sama polanya. Jangan membuat akun Buyer di Payroll. PIN Owner dan Buyer mengikuti nilai yang dipilih pemilik sistem. PIN pegawai harus tepat 6 digit angka dan unik pada masing-masing project.

## Pendaftaran dan persetujuan pegawai

Kolom Bagian pada formulir pendaftaran dimuat dari entri `payroll_master` bertipe `bagian`. Edge Function hanya mengirim nama bagian, lalu memvalidasi pilihan terhadap master Payroll sebelum membuat akun.

Portal mengirim pendaftaran lebih dulu ke Payroll. Payroll membuat UUID dan mengembalikannya; portal memakai UUID yang sama saat mendaftarkan akun Inventory. Pendaftaran menerima kelompok `cutting`, `primary`, `secondary`, `packing`, atau `admin`, dan selalu membuat akun berstatus `pending`. Kelompok `admin` memakai form Payroll standar (Brand–Pekerjaan–Qty) dan tidak mendapat akses alur produksi Inventory, batch, brand/model produksi, atau stok.

Di Pengaturan Payroll, Owner dapat mengubah nama, bagian, dan kelompok form, lalu menyetujui akun. Fungsi menyinkronkan profil pegawai ke `payroll_master` dan mengaktifkan akun. Perubahan identitas, role, atau status tidak dapat dilakukan melalui endpoint edit biasa. Approval lokal dijalankan pada kedua project.

Owner juga dapat menetapkan PIN baru tepat 6 digit untuk akun pegawai yang sudah ada. Action memeriksa keunikan di masing-masing project secara atomik terhadap registrasi dan reset lain, memperbarui hash bcrypt tanpa mengubah role/status/profil, lalu menyinkronkan password Auth project-local. PIN reset dikirim ke Payroll dan Inventory; jika hanya satu project mengonfirmasi berhasil, jangan berikan PIN kepada pegawai: pilih PIN baru lalu ulangi reset agar kedua sisi sinkron.

## PIN dan pembatasan percobaan

PIN disimpan sebagai hash bcrypt bersalt. Raw PIN hanya dipakai sementara saat login atau pendaftaran dan tidak dikirim ke browser untuk pencocokan database. Login mencari kecocokan hash, menolak PIN ambigu, memeriksa status aktif, lalu membuat sesi Auth project-local. Owner dan Buyer memakai PIN yang sudah ditetapkan oleh pemilik sistem; pegawai menentukan PIN saat mendaftar.

RPC rate-limit membatasi login per jendela lima menit dan pendaftaran per jam berdasarkan alamat client dari gateway Supabase. Jangan mengekspos service-role key atau memberi hak langsung pada tabel akun.

## Pemeriksaan setelah penerapan

Pastikan RLS aktif pada seluruh tabel Inventory dan Payroll. Verifikasi tidak ada policy permisif lama atau grant `anon` pada tabel sensitif. Uji login Owner pada kedua project, Buyer hanya pada Inventory, pendaftaran pegawai yang tetap pending sampai disetujui, serta akses Payroll yang hanya menampilkan baris pegawai sendiri. Uji juga bahwa Buyer dan Pegawai tidak dapat membaca tabel transaksi atau `harga_modal` melalui REST API.

E2E access flow tersedia sebagai `npm run test:e2e:access`, tetapi hanya menerima `RADJA_E2E_ENV=test` dan menolak project ID production. Sediakan project Supabase test terpisah, anon keys test, Owner test, dan PIN test melalui environment variables. Flow ini mencakup registrasi pending, approval, login kedua project, arsip terkoordinasi, dan penolakan login setelah arsip; jangan jalankan terhadap data pegawai produksi.
