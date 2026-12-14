# Follow-up Remediation Inventory RadjaBaru

Tanggal: 14 Desember 2026 11:03 WIB  
Repository: `thetwinboys2222-dev/radjabaru`  
Supabase: `radjabaru` (`lkguasmeqbucsserqujd`)  
Domain: <https://radjaproduction.web.id/inventory/>

## Perubahan yang diterapkan

1. Dibuat dan diterapkan migration resmi `20261214040203_audit_maintenance_rpcs` melalui Supabase MCP.
2. Ditambahkan `public.radja_maintenance_audit_log` dengan RLS aktif dan grant table hanya untuk `service_role`. Role `public`, `anon`, dan `authenticated` tidak dapat membaca atau menulis table audit tersebut.
3. `fix_id_sequences()` dan `rp_reset_linked_claims()` tetap memiliki `SECURITY DEFINER`, `search_path = pg_catalog, public, pg_temp`, dan guard `rls_app_role() = 'owner'`.
4. Kedua RPC tetap dapat dieksekusi oleh `authenticated` karena masih dipanggil oleh alur restore/reset Owner. Grant tidak dicabut secara spekulatif.
5. Audit log mencatat hanya operasi maintenance yang berhasil commit, sehingga tidak mengklaim dapat mencatat penolakan/error yang otomatis di-rollback oleh PostgreSQL saat exception dilempar.
6. Source SQL disinkronkan ke `supabase/access/rls_inventory.sql`.
7. Ditambahkan regression test `tests/maintenance-rpc-hardening.test.js`.
8. Source dipush ke `main` pada commit `3621fb9444f3b837f0ebeed6203f5e958073953d`.

## Perubahan yang sengaja tidak diterapkan

- `EXECUTE` untuk `authenticated` pada kedua maintenance RPC belum dicabut karena frontend Owner masih memanggilnya dan E2E Owner belum tersedia.
- Leaked-password protection belum diaktifkan karena tool/configuration resmi Auth yang aman tidak tersedia dalam jalur kerja ini; status tersebut tetap dilaporkan sebagai blocker terbuka, bukan dianggap berhasil.
- Multiple permissive policies belum digabung karena belum ada regression E2E Owner, Employee, dan Buyer yang memadai.
- Tidak ada RPC maintenance yang dipanggil selama verifikasi. Tidak ada order, stok, retur, transaksi, production batch, claim, atau data bisnis test yang dibuat/diubah/dihapus.

## Verifikasi

### Lokal

- `npm test`: lulus, 40/40.
- `npm run quality`: lulus.
- `npm run lint`: lulus.
- `npm run format:check`: lulus.
- `git diff --check`: lulus.

### Supabase live

- Project status: `ACTIVE_HEALTHY`.
- Migration tercatat sebagai `20261214040203_audit_maintenance_rpcs`.
- Kedua function live terverifikasi `SECURITY DEFINER` dengan `search_path = pg_catalog, public, pg_temp`.
- Grant live untuk kedua RPC: `authenticated`, `postgres`, dan `service_role`; tidak ada grant `anon`.
- Audit table live memiliki 0 row setelah deployment, konsisten dengan keputusan untuk tidak menjalankan RPC maintenance.
- Supabase Advisor tetap menunjukkan leaked-password protection, 17 SECURITY DEFINER function yang executable oleh `authenticated`, serta multiple permissive policies. Temuan tersebut belum boleh dianggap selesai.

### Deployment dan route

- Workflow Pages: <https://github.com/thetwinboys2222-dev/radjabaru/actions/runs/49209514327>
- Workflow conclusion: `success`.
- Head SHA: `3621fb9444f3b837f0ebeed6203f5e958073953d`.
- `https://radjaproduction.web.id/inventory/`: HTTP 200.
- `https://radjaproduction.web.id/inventory/index.html`: HTTP 200.

## Rollback plan

Rollback harus dilakukan sebagai migration resmi dan trusted SQL role:

1. Restore body `fix_id_sequences()` dan `rp_reset_linked_claims()` dari commit sebelum `3621fb9` atau dari source migration/access schema sebelumnya.
2. Pertahankan guard Owner dan `search_path` hardened saat memulihkan body.
3. Setelah tidak ada dependensi audit, jalankan migration terpisah yang menghapus index lalu `DROP TABLE public.radja_maintenance_audit_log`.
4. Verifikasi ulang function definition, grants, Advisor, dan route sebelum menyatakan rollback selesai.

Rollback tidak boleh dilakukan dengan reset database atau perubahan row bisnis.

## Risiko tersisa

1. Permukaan `SECURITY DEFINER` yang callable oleh `authenticated` masih terdeteksi Advisor, termasuk dua RPC maintenance. Guard Owner ada, tetapi isolasi server-only/admin-only belum selesai.
2. Leaked-password protection masih disabled.
3. Multiple permissive policies masih ada.
4. E2E authenticated Owner–Employee, actor spoofing, session expiry, realtime refresh, dan console runtime belum diverifikasi menggunakan akun test melalui kanal kredensial aman.
5. Audit table mencatat keberhasilan yang commit; penolakan/error tidak dicatat durable karena exception PostgreSQL me-rollback perubahan dalam transaksi yang sama.

## Verdict

- **Deployed:** Ya — migration live, source pushed, dan Pages workflow sukses.
- **Pilot/soft launch:** Masih sesuai; hardening maintenance bertambah, tetapi risiko Advisor dan E2E tetap terbuka.
- **Fully production-ready:** Belum. Verdict ini sengaja ditahan sampai leaked-password protection ditangani, jalur server-only/admin-only untuk maintenance diuji, dan E2E Owner–Employee/Buyer selesai tanpa data bisnis permanen.


## Phase 2 remediation

Pada fase lanjutan, operasi maintenance `fix_id_sequences()` dan `rp_reset_linked_claims()` dipindahkan ke endpoint `maintenance` pada Edge Function `radja-access`. Endpoint memvalidasi JWT dan `app_metadata.role = owner`, lalu menjalankan RPC menggunakan `service_role`. Frontend Inventory memanggil Edge Function melalui `supabase.functions.invoke`, bukan RPC database langsung.

Migration `20261214112000_isolate_maintenance_rpcs` berhasil diterapkan dan mencabut `EXECUTE` dari `authenticated`, `anon`, dan `public` untuk kedua RPC. Verifikasi live menunjukkan grant tersisa hanya untuk `postgres` dan `service_role`.

Test lokal fase ini: 41/41 lulus, quality lulus, lint lulus, format check lulus, dan diff check lulus.

Leaked-password protection belum dapat diubah melalui Dashboard karena akun Dashboard yang tersedia menampilkan `You do not have access to this project`, walaupun project dapat dikelola melalui koneksi Supabase resmi. Tidak ada perubahan Auth yang diklaim berhasil tanpa akses resmi tersebut.


## Phase 3 verification — authenticated E2E dan live security recheck

Pada verifikasi live terakhir:

- Owner berhasil login dan membuka `https://radjaproduction.web.id/inventory/`; dashboard stok termuat dengan data read-only yang konsisten.
- Profile session Owner terverifikasi `role = owner`.
- Console runtime Owner tidak menampilkan error.
- Tidak ada order, stok, retur, transaksi, production batch, claim, atau data bisnis yang dibuat, diubah, dihapus, atau di-reset.
- Sesi lokal Owner dibersihkan hanya melalui browser storage ketika UI logout tidak tersedia; database dan data server tidak disentuh.
- Employee berhasil login dan diarahkan ke `/pegawai/` dengan profile session `role = employee`.
- Ketika Employee mencoba membuka `/inventory/`, route guard menolak akses dan mengembalikan ke `/login.html`.
- Console runtime saat penolakan route Employee tidak menampilkan error.
- Uji actor spoofing, session expiry, realtime refresh aktif, dan pemanggilan endpoint maintenance tanpa eksekusi operasi belum dapat dianggap terverifikasi penuh pada sesi ini karena tidak dilakukan tindakan yang berpotensi mengubah state atau memerlukan sesi tambahan.

Verifikasi live Supabase setelah deployment:

- Project `lkguasmeqbucsserqujd` tetap `ACTIVE_HEALTHY`.
- Grant `EXECUTE` untuk `fix_id_sequences()` dan `rp_reset_linked_claims()` hanya tersisa pada `postgres` dan `service_role`; tidak ada grant untuk `authenticated`, `anon`, atau `public`.
- `radja_maintenance_audit_log` memiliki 0 row, konsisten dengan kebijakan tidak menjalankan operasi maintenance destruktif selama E2E.
- Advisor masih melaporkan leaked-password protection disabled.
- Advisor masih melaporkan 15 SECURITY DEFINER function yang executable oleh `authenticated`; temuan tersebut mencakup helper, RPC produksi, dan fungsi lain yang masih digunakan oleh aplikasi/policy sehingga belum boleh dicabut tanpa pemetaan dependensi dan regression E2E tambahan.
- Advisor masih melaporkan 3 tabel RLS tanpa policy: `app_access_accounts`, `radja_access_rate_limits`, dan `radja_maintenance_audit_log`. Ketiganya tidak diubah pada fase ini karena desain akses service/server-only perlu dipastikan sebelum menambah policy yang dapat memperluas exposure.

## Verdict terkini

- **Deployed:** Ya — source pada commit `40d7bbe6bfdfbe8959a6cbd382206756191542a8`, migration isolasi live, dan deployment Pages sebelumnya sukses.
- **Pilot/soft launch:** Layak dipertahankan dengan monitoring dan pembatasan perubahan berisiko; Owner dan Employee route guard telah diverifikasi tanpa data bisnis test.
- **Fully production-ready:** **Belum**. Status ditahan terutama karena leaked-password protection masih disabled, 15 SECURITY DEFINER callable findings masih terbuka dan belum seluruhnya dipetakan, serta cakupan E2E realtime/actor-spoof/session-expiry belum lengkap. Tidak ada dasar aman untuk mengklaim fully production-ready.
