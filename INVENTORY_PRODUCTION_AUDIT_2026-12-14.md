# Audit produksi modul Inventory

Tanggal audit: 14 Desember 2026 10:46 WIB
Repository: `thetwinboys2222-dev/radjabaru`  
Branch: `main`  
Commit: `4603f54` (`security: harden production rpc search paths`)
Supabase: `radjabaru` (`lkguasmeqbucsserqujd`)  
Domain: `https://radjaproduction.web.id/inventory/`

## 1. Verdict Inventory

**Belum layak dinyatakan fully production-ready.** Status yang tepat saat ini adalah **pilot/soft launch dengan risiko keamanan terbuka**, dan pilot sebaiknya dibatasi sampai temuan kritis diperbaiki serta E2E Owner–Employee selesai.

Deployment berhasil dan pemeriksaan source lokal lulus. Status belum dapat dinaikkan karena 17 function `SECURITY DEFINER` masih dapat dieksekusi oleh `authenticated`, leaked-password protection masih nonaktif, multiple permissive policies masih ada, dan E2E dengan akun Owner serta Employee nyata belum dilakukan.

## 2. Perubahan yang dilakukan

Yang dilakukan:

- Repository publik di-clone ke `/home/ubuntu/radjabaru`.
- Dependensi lokal dipasang dengan `npm ci --ignore-scripts` agar pemeriksaan lint dan format dapat dijalankan.
- Source, migration, access SQL, frontend call site, deployment metadata, live route, grants, policy, function, trigger, publication, dan Supabase issues diperiksa.
- Dibuat migration `supabase/migrations/20261214110000_harden_public_catalog_views.sql`.
- Migration resmi diterapkan ke Supabase live dengan nama `harden_public_catalog_views`.
- Dua view katalog publik diubah menjadi `security_invoker`.
- Anon hanya mendapat grant kolom katalog publik pada `brand` dan `model`; `harga_modal` tetap ditolak.
- Grant anon pada `radja_model_catalog` dicabut.
- Ditambahkan regression test untuk view, policy, dan grant katalog.
- Dilakukan audit read-only atas 17 function `SECURITY DEFINER` yang dapat dipanggil `authenticated`.
- Tidak ada function yang dicabut karena seluruhnya masih dipakai frontend, policy/helper SQL, atau maintenance flow yang belum diganti.
- Dibuat migration `supabase/migrations/20261214114500_harden_production_rpc_search_paths.sql`.
- Tiga RPC produksi diubah ke `search_path = pg_catalog, public, pg_temp` tanpa mengubah grant.
- Migration resmi diterapkan ke Supabase live dengan nama `harden_production_rpc_search_paths`.
- Tidak ada row bisnis yang dibuat, diubah, dihapus, atau di-reset.
- Commit source remediation RPC sudah dipush dan deployment Pages berhasil.

Tidak ada row bisnis yang dibuat, diubah, dihapus, atau di-reset.

## 3. Temuan sebelum dan sesudah audit

### Temuan keamanan yang masih terbuka

| Severity | Temuan | Status setelah audit |
|---|---|---|
| Critical | `public.radja_public_brand_catalog` masih berupa security-definer view | Diperbaiki; live sekarang `security_invoker=true` |
| Critical | `public.radja_public_model_catalog` masih berupa security-definer view | Diperbaiki; live sekarang `security_invoker=true` |
| Warning | 17 function security-definer dapat dieksekusi oleh `authenticated` | Terbuka; audit call-site mengklasifikasikan semuanya sebagai masih dibutuhkan frontend, policy/helper SQL, atau maintenance flow. Belum ada revoke yang aman tanpa pengganti dan E2E |
| Warning | Leaked-password protection Supabase nonaktif | Terbuka |
| Warning | Multiple permissive policies | Terbuka; belum digabung karena sebagian memisahkan Owner, Employee, dan Buyer |
| Info | RLS aktif tanpa policy pada `app_access_accounts` dan `radja_access_rate_limits` | Terbuka; tabel tersebut memang tidak memberi akses table API ke `authenticated` |

Supabase issues terverifikasi sebagai status pemeriksaan lengkap untuk security, performance, dan health. Advisor URL yang relevan:

- [Security Definer View](https://supabase.com/docs/guides/database/database-linter?lint=0010_security_definer_view)
- [Leaked password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)
- [Authenticated Security Definer Function Executable](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable)
- [Multiple permissive policies](https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies)

### Drift privilege yang ditemukan

Live database sebelumnya memberikan `SELECT` kepada `anon` pada `public.radja_model_catalog`. Drift tersebut sudah diperbaiki.

Definisi view `radja_model_catalog` live tetap `security_invoker=true` dan sekarang `anon_select=false`.

Dua view publik lain memang digunakan oleh payroll melalui REST endpoint anon:

- `payroll/index.html:8813` dan `payroll/js/app.js:3692` memakai `radja_public_brand_catalog`.
- `payroll/index.html:8817` dan `payroll/js/app.js:3696` memakai `radja_public_model_catalog`.

Migration mempertahankan endpoint katalog publik. Smoke test REST menghasilkan HTTP 200 untuk kedua endpoint. Permintaan anon langsung ke `model?select=id,harga_modal` menghasilkan HTTP 401 `permission denied`.

## 4. Test yang lulus dan gagal

| Pemeriksaan | Hasil |
|---|---|
| `npm test` | Lulus, 38/38 |
| `npm run quality` | Lulus |
| `npm run lint` | Lulus |
| `npm run format:check` | Lulus |
| `git diff --check` | Lulus |
| `git ls-remote origin refs/heads/main` sama dengan commit lokal | Lulus |
| Migration history live | Lulus; `harden_public_catalog_views` dan `harden_production_rpc_search_paths` tercatat |
| Public brand catalog REST endpoint | Lulus, HTTP 200 |
| Public model catalog REST endpoint | Lulus, HTTP 200 |
| Anonymous access ke `model.harga_modal` | Ditolak, HTTP 401 |
| E2E Owner | Belum dilakukan |
| E2E Employee | Belum dilakukan |
| Actor spoofing dengan akun test | Belum dilakukan |
| Realtime refresh dengan akun test | Belum dilakukan |
| Console runtime tanpa error | Belum diverifikasi melalui browser authenticated |

Jumlah unit test yang berjalan adalah 38, bukan 31 seperti baseline yang diberikan. Semua test yang tersedia pada commit audit lulus.

## 5. Verifikasi Supabase live

Project `lkguasmeqbucsserqujd` berstatus `ACTIVE_HEALTHY`, PostgreSQL 17.12.

Tabel Inventory dan production yang diperiksa memiliki RLS aktif. Live policy menunjukkan pola berikut:

Katalog publik sekarang memakai `security_invoker=true`. Policy anon hanya ada pada `brand` dan `model` untuk dua proyeksi katalog, dan grant kolom dibatasi pada kolom publik. `harga_modal` tidak dapat dibaca oleh anon.

- Owner memiliki policy `rls_owner_all` pada tabel operasional.
- Employee memiliki policy baca sesuai kebutuhan stage pada batch, item, jahit, dan history.
- Policy insert/update/delete memeriksa stage serta account/actor yang tervalidasi.
- Buyer dibatasi pada order miliknya dan katalog yang diizinkan.
- `produksi_batch_linked_claim` tidak dibuka melalui table API dan diakses melalui RPC.

Function terkait Inventory dan production memakai `SET search_path`. Tiga RPC produksi yang sebelumnya memakai `search_path = public` sekarang live memakai `pg_catalog, public, pg_temp`. Function RPC produksi juga memiliki guard role atau stage dan validasi payload. Namun `EXECUTE` masih diberikan kepada `authenticated` untuk function yang benar-benar dipanggil oleh frontend, antara lain:

- `rp_create_cutting_production`
- `rp_record_jahit_production`
- `rp_record_packing_production`
- `rp_reserve_linked_batch`
- `rp_release_linked_batch`
- `radja_pesanan_stock_summary`
- `cleanup_transaksi_kosong`
- `fix_id_sequences`
- helper `rls_*` yang dipakai oleh aplikasi

Grant tersebut belum boleh dicabut secara massal. Frontend saat ini masih memanggil function-function tersebut dari `Pesanan`, `Inventory`, dan `Pegawai`.

Audit privilege read-only mengklasifikasikan 17 function sebagai berikut:

- **Dipanggil frontend Owner/Employee atau modul lain:** RPC produksi, ringkasan stok Pesanan, dashboard Inventory, dan cleanup yang dipanggil dari alur aplikasi.
- **Dipakai policy atau helper SQL:** `rls_*` serta helper yang menjadi bagian dari evaluasi policy dan RPC.
- **Maintenance/admin tetapi masih terhubung ke frontend:** `fix_id_sequences` dan `rp_reset_linked_claims`. Keduanya belum dicabut karena konfigurasi maintenance masih mengekspos flow tersebut dan belum ada pengganti server-only yang diuji.
- **Kandidat revoke aman saat ini:** tidak ada.

Verifikasi live setelah migration RPC menunjukkan ketiga function tersebut memiliki `proconfig = {"search_path=pg_catalog, public, pg_temp"}`. Tidak ada grant yang diubah dan tidak ada data bisnis yang disentuh.

Realtime publication `supabase_realtime` mencakup tabel marker, history input, transaksi, batch, jahit log, dan order. Trigger marker terpasang pada `riwayat_input`, `riwayat_input_item`, `transaksi`, `transaksi_item`, dan `produksi_orders`. Trigger validasi serta actor stamping juga ditemukan pada tabel production dan history.

## 6. Verifikasi deployment

Deployment Pages terakhir yang ditemukan:

- Workflow: `pages build and deployment`
- Run: [49204819936](https://github.com/thetwinboys2222-dev/radjabaru/actions/runs/49204819936)
- Conclusion: `success`
- Head SHA: `86dce315536c2506f83d0b4ec6f4506530b41145`
- Waktu selesai: `2026-12-14T03:22:27Z`

Route live merespons HTTP 200:

- `https://radjaproduction.web.id/inventory/`
- `https://radjaproduction.web.id/inventory/index.html`

HTML live memuat `shared/route-guard.js`, sehingga pemeriksaan route anonim dilakukan oleh guard client. Browser authenticated tidak tersedia pada audit ini, sehingga redirect anonim dan alur login belum diuji sebagai E2E.

Hash asset berikut identik antara repository dan live:

| Asset | SHA-256 cocok |
|---|---|
| `inventory/index.html` | Ya |
| `shared/route-guard.js` | Ya |
| `shared/radja-access.js` | Ya |

`/inventory/js/app.js` merespons 404 karena Inventory menggunakan script inline/module pada `inventory/index.html`; ini sesuai struktur repository, bukan indikasi asset deployment hilang.

## 7. Risiko yang masih tersisa

1. **Privileged RPC masih exposed ke role authenticated.** Guard internal cukup membatasi berdasarkan account dan stage pada function yang diperiksa, tetapi permukaan API tetap lebih luas dari yang disarankan Advisor.
2. **Leaked-password protection belum aktif.** Ini meningkatkan risiko penggunaan password yang sudah bocor.
3. **Multiple permissive policies belum dirapikan.** Penggabungan yang salah dapat mengubah akses Owner, Employee, atau Buyer.
4. **E2E akun nyata belum dilakukan.** Alur Owner–Employee, penolakan akses lintas role, actor spoofing, session expiry, dan realtime belum terbukti di browser.
5. **Tidak ada bukti console runtime authenticated yang bebas error.** Pemeriksaan source dan static quality tidak menggantikan browser E2E.

## 8. Langkah berikutnya

1. Buat matriks function privilege berdasarkan consumer aktual. Pertahankan `authenticated` pada function yang masih dipanggil Owner atau Employee. Pindahkan operasi administratif yang tidak perlu dipanggil browser ke jalur server-only.
2. Aktifkan leaked-password protection melalui konfigurasi Auth resmi setelah koordinasi dampak login selesai.
3. Uji E2E menggunakan akun test Owner dan Employee yang aman. Jangan membuat transaksi bisnis permanen. Jika test memerlukan row database, minta persetujuan eksplisit dan gunakan data yang dapat di-rollback.
4. Rapikan multiple permissive policies hanya setelah regression test Owner, Employee, dan Buyer tersedia.
5. Hanya setelah seluruh hasil tersebut lulus, tentukan apakah status dapat dinaikkan dari pilot/soft launch menjadi production-ready.

## 9. Commit SHA dan workflow deployment

- Commit source hardening yang sudah dipush ke `main`: `4603f54`.
- Workflow deployment source hardening: [run 49204819936](https://github.com/thetwinboys2222-dev/radjabaru/actions/runs/49204819936).
- Workflow deployment remediation RPC: [run 49207736533](https://github.com/thetwinboys2222-dev/radjabaru/actions/runs/49207736533).
- Status workflow remediation RPC: `success`.
- Migration live: `20261214033635_harden_public_catalog_views`.
- Migration live RPC: `20261214034532_harden_production_rpc_search_paths`.
- Migration diterapkan tanpa perubahan row bisnis.

## 10. Konfirmasi perubahan data bisnis

**Tidak ada data bisnis yang berubah.** Audit hanya membaca repository, endpoint live, GitHub Actions metadata, dan metadata/definisi Supabase. `npm ci --ignore-scripts` hanya memasang dependensi lokal untuk pemeriksaan kualitas dan tidak mengakses atau mengubah database produksi.
