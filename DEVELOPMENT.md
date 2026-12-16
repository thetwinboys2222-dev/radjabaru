# Pengembangan lokal RadjaBaru

## Persiapan

Gunakan Node.js 22 dan npm 10. Dari direktori root repository, pasang dependensi root dan Inventory dari lockfile:

```sh
npm ci
npm --prefix inventory ci
```

Playwright memakai Chromium sistem (`/usr/bin/chromium`) pada konfigurasi repository saat ini. Di Linux lain, set `PLAYWRIGHT_EXECUTABLE_PATH` ke lokasi Chromium yang tersedia.

## Pemeriksaan

```sh
npm test
npm run quality
npm run lint
npm run format:check
```

`npm run check` menjalankan empat pemeriksaan tersebut berurutan. Baseline terbaru: 72 tes lulus, quality lulus, dan lint lulus. `format:check` masih gagal pada lima berkas lama: `inventory/service-worker.js`, `payroll/js/app.js`, `payroll/js/employee-approvals.js`, `shared/radja-access.js`, dan `tests/payroll-employee-removal.test.js`. Jangan jalankan format massal untuk menutupi baseline itu; format hanya berkas yang memang menjadi bagian perubahan dan telah ditinjau.

## Sumber markup Pengaturan Payroll

Edit markup layar Pengaturan hanya di `payroll/settings.html`. File ini adalah sumber kebenaran untuk fragmen Pengaturan. `payroll/index.html` tetap menjadi halaman yang dikirim ke browser, tetapi isi di antara marker `BEGIN/END GENERATED PAYROLL SETTINGS` adalah hasil build dan tidak boleh diedit langsung.

Bangun ulang halaman setelah mengubah sumber:

```sh
npm run sync:payroll-settings
```

Atau gunakan `npm run sync:payroll` untuk sekaligus menyalin modul Payroll `payroll/js/app.js` ke marker inline dan membangun markup Pengaturan. `npm run quality` dan `npm run check` memverifikasi bahwa blok runtime sama persis dengan sumber. Jika bloknya berbeda, pemeriksaan gagal dan memberi tahu command sinkronisasi.

Untuk memeriksa hanya kesesuaian markup Pengaturan, jalankan `npm run check:payroll-settings`.

Atribut `data-inline-*` pada markup tetap dipakai oleh runtime Payroll. Logika interaksi dan sebagian besar CSS masih berada di `payroll/index.html`.

## Pola UI reset PIN

Reset PIN menjadi pilot pertama untuk gaya field, fokus, error, dan status proses. Kelas `setting-pin-input` memakai token `--rp-setting-control-*` untuk latar, border, teks, fokus, error, dan radius. PIN tetap berukuran besar agar mudah digunakan pada ponsel.

Input memiliki `aria-invalid` dan `aria-describedby`. Fokus keyboard diberi outline yang jelas. Pesan memakai `role="status"`, `aria-live="polite"`, dan `aria-atomic="true"`. Atribut `data-state` membedakan `idle`, `loading`, `success`, `validation-error`, `server-error`, dan `conflict`. Tombol nonaktif serta memakai `aria-busy` selama penyimpanan. Animasi loading berhenti pada pengaturan reduced motion.

Pola ini hanya diterapkan pada reset PIN. Belum ada migrasi kontrol lain pada Pengaturan atau aplikasi lain. Perluasan pola menunggu persetujuan setelah evaluasi pilot.

## Preview aman Pengaturan Payroll

Jalankan dari root repository:

```sh
npm --prefix inventory run preview:payroll
```

Tes menjalankan server statis lokal di `http://127.0.0.1:4173`, memakai pegawai sintetis `PEGAWAI UJI`, memblokir service worker, dan mengganti request ke host `*.supabase.co` dengan respons kosong. Tes memeriksa state validasi panjang PIN dan fokus input tanpa mengirim perubahan ke backend. Screenshot tersimpan di `/tmp/radjabaru-payroll-preview/payroll-settings-mobile.png`, `/tmp/radjabaru-payroll-preview/payroll-settings-reset-pin-error.png`, dan `/tmp/radjabaru-payroll-preview/payroll-settings-desktop.png`. Lokasi dapat diubah lewat `PAYROLL_PREVIEW_DIR`.

Preview ini cocok untuk memeriksa pemuatan halaman, susunan layar Pengaturan, dan tampilan dasar pada viewport 390×844 serta 1440×1000. Data backend kosong; alur yang membutuhkan autentikasi sungguhan atau respons data nyata tidak tercakup. Untuk pengujian tersebut, gunakan backend staging yang terpisah dan disetujui. Jangan membuka Payroll pada server statis biasa untuk interaksi sebelum request backend diganti dengan mock atau diarahkan ke staging.

## Versi dan pembaruan PWA Payroll

Versi cache Payroll tidak dinaikkan manual. `npm run sync:payroll-pwa` menghitung fingerprint dari halaman, modul Payroll, markup Pengaturan, manifest, helper bersama, service worker, dan aset shell yang tersedia. Fingerprint yang sama ditulis ke nama cache serta query registrasi `sw.js`; `npm run check:payroll-pwa` gagal jika keduanya tidak sinkron. `npm run sync:payroll` dan `npm run sync` menjalankan sinkronisasi ini setelah membangun artefak Payroll.

Service worker tidak memanggil `skipWaiting()` saat install. Jika update tersedia, Payroll menampilkan banner **Update tersedia** dan hanya mengaktifkannya setelah pengguna menekan **Update** pada kondisi aman. Form, dialog, popup, dan halaman aktif tidak dipaksa reload. Respons Supabase, manifest, dan ikon tetap diambil langsung dari jaringan; aset shell dapat digunakan offline dan akan diperbarui kembali setelah koneksi pulih.

Pada Android/PWA, buka Payroll secara berkala dan tunggu banner **Update tersedia**. Tekan **Update** ketika tidak sedang mengisi form. Untuk memeriksa versi yang sedang disajikan tanpa menghapus cache, buka informasi halaman/aplikasi di browser dan pastikan URL service worker memuat `sw.js?v=<fingerprint>` yang sama dengan cache key `payroll-radja-v<fingerprint>` pada build. Pembersihan cache manual hanya langkah pemulihan terakhir, bukan prosedur normal.

Jika update tertunda, biarkan aplikasi tetap terbuka sampai banner muncul atau tutup-buka kembali Payroll setelah koneksi tersedia. Jika rilis perlu dibatalkan, kembalikan commit yang mengubah `tools/sync-payroll-pwa.js`, `payroll/sw.js`, `payroll/index.html`, tes, dan dokumentasi; jangan menghapus cache perangkat secara massal. Cache lama akan dibersihkan oleh service worker saat versi yang dikembalikan berhasil diaktifkan.

## CI branch dan pull request

Workflow `.github/workflows/ci.yml` berjalan pada pull request serta push ke `main`, `refactor/**`, `feature/**`, dan `fix/**`. Workflow ini hanya memvalidasi commit yang diuji; tidak mem-publish GitHub Pages dan tidak men-deploy Supabase. Pemeriksaan meliputi instalasi dari dua lockfile, tes unit, quality/sinkronisasi, lint, format check, dan `git diff --check`.

`tools/check-format-baseline.js` membuat status format transparan. Lima berkas baseline lama boleh dilaporkan sebagai warning, tetapi berkas baru yang tidak sesuai format akan membuat CI gagal. Jika baseline berubah atau salah satu file lama tidak lagi terlapor, pemeriksaan juga gagal agar pengecualian tidak diam-diam meluas.

## Pilot aplikasi Pegawai

Untuk aplikasi Pegawai, edit JavaScript hanya di `pegawai/js/app.js`. Runtime inline di `pegawai/index.html` dibangun dengan `npm run sync:pegawai` dan diverifikasi dengan `npm run check:pegawai`. Quality check root ikut memeriksa source/runtime Pegawai agar perubahan pada source tidak tertinggal di halaman yang dikirim ke browser.

Preview aman Pegawai dapat dijalankan dengan `npm --prefix inventory run preview:pegawai`. Tes memakai profil pegawai sintetis, memblokir service worker, mengganti request Supabase dengan respons sintetis, dan menyimpan screenshot pada `/tmp/radjabaru-pegawai-preview/`. Tes mencakup viewport 390×844 dan 1440×1000; tidak membaca atau menulis data produksi.

## Fase 12 — Evaluasi dan penguatan kandidat Inventory

Audit fase 12 memilih **Inventory** sebagai satu-satunya kandidat tambahan. Dasarnya adalah
frekuensi perubahan tertinggi pada histori repository, dampak operasional, 25 modul source yang
disalin ke runtime inline, risiko cache service worker yang masih memakai versi manual, serta
tersedianya fondasi unit test dan preview sintetis. Pesanan tidak disentuh pada fase ini.

Source of truth modul Inventory berada di `inventory/js/**`. Runtime inline pada
`inventory/index.html` adalah artifact hasil `npm --prefix inventory run sync:modules` dan kini dapat
diverifikasi tanpa menulis file dengan:

```sh
npm --prefix inventory run check:source
```

Preview fase ini memakai backend sintetis, memblokir service worker, dan menyimpan screenshot mobile
serta desktop ke `/tmp/radjabaru-inventory-preview/`. Tidak ada request atau write ke Supabase produksi.
Tes kontrak juga memastikan request Supabase tidak masuk cache shell dan versi registration cocok
dengan cache Inventory yang sedang digunakan.

Rollback fase 12: kembalikan perubahan pada `inventory/tools/sync-inline-modules.js`,
`inventory/package.json`, `inventory/tests/phase12-contract.test.js`,
`inventory/tests/phase12-preview.spec.js`, dan bagian fase 12 pada dokumen ini. Rollback tidak
memerlukan migrasi database atau penghapusan cache perangkat.

## Batas perubahan dan rollback

Fase 1 menambahkan preview sintetis. Fase 2 memisahkan sumber markup Pengaturan dari halaman hasil build. Fase 3 menerapkan token field dan status aksesibel hanya pada reset PIN, tanpa mengubah backend atau alur deploy. Untuk membatalkan Fase 3, kembalikan perubahan kelas/atribut reset PIN di `payroll/settings.html`, token dan aturan CSS serta helper status di `payroll/index.html`, assertion baru pada preview, dan bagian pola UI di dokumen ini. Pertahankan generator sumber dan preview Fase 1–2 jika rollback hanya mencakup Fase 3.
