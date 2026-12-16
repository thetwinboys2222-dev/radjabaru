# Pengembangan lokal RadjaBaru

## Persiapan

Gunakan Node.js 22 dan npm 10. Dari direktori root repository, pasang dependensi root dan Inventory dari lockfile:

```sh
npm ci
npm --prefix inventory ci
```

Playwright memakai Chromium sistem (`/usr/bin/chromium`) bila tersedia, lalu menggunakan browser bawaan Playwright bila tidak. CI memasang browser dan dependency dengan `npx playwright install --with-deps chromium` dari direktori `inventory`. Di Linux lain, set `PLAYWRIGHT_EXECUTABLE_PATH` bila perlu memakai Chromium dari lokasi khusus.

## Pemeriksaan

```sh
npm test
npm run quality
npm run lint
npm run format:check
```

`npm run check` menjalankan empat pemeriksaan tersebut berurutan. Baseline terbaru: 80 tes lulus, quality lulus, dan lint lulus. `format:check` masih gagal pada empat berkas lama: `inventory/service-worker.js`, `payroll/js/app.js`, `payroll/js/employee-approvals.js`, dan `tests/payroll-employee-removal.test.js`. Jangan jalankan format massal untuk menutupi baseline itu; format hanya berkas yang memang menjadi bagian perubahan dan telah ditinjau.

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

Workflow `.github/workflows/ci.yml` berjalan pada pull request serta push ke `main`, `refactor/**`, `feature/**`, dan `fix/**`. Workflow ini hanya memvalidasi commit yang diuji; tidak mem-publish GitHub Pages dan tidak men-deploy Supabase. Pemeriksaan meliputi instalasi dari dua lockfile, tes unit, quality/sinkronisasi, lint, smoke browser, format check, dan `git diff --check`.

### Smoke test halaman publik

`npm run test:smoke` menjalankan smoke test Playwright pada viewport mobile (390×844) dan desktop (1440×1000). Tes membuka halaman utama/login serta route Payroll, Pegawai, Inventory, dan Pesanan; memeriksa status/judul halaman dan daftar eksplisit asset shell utama, mendeteksi 404 same-origin, serta menganggap JavaScript `pageerror` dan `console.error` same-origin sebagai kegagalan. Service worker diblokir dan storage state dikosongkan agar hasil tes deterministik.

Secara default tes memakai preview statis lokal Playwright pada `http://127.0.0.1:4173`. Semua request ke `*.supabase.co` diintersep di browser dan diganti fixture kosong/sesi sintetis; tidak ada kredensial, request baca/tulis, atau data produksi. CI memasang Chromium Playwright lalu menjalankan command yang sama, sehingga tes aman untuk pull request.

Untuk pemeriksaan read-only setelah publish, jalankan terhadap domain yang dirilis:

```sh
RADJABARU_SMOKE_BASE_URL=https://radjaproduction.web.id npm run test:smoke
```

Mode itu memeriksa isi yang disajikan domain publik tanpa storage state; request Supabase tetap dimock. Jika halaman tidak memiliki marker build/commit, hasil tes sendiri tidak membuktikan commit tertentu sudah ter-publish. Catat SHA yang diharapkan, status GitHub Pages, waktu `Last-Modified`, hasil Actions, dan URL yang diperiksa secara terpisah. Periksa juga status/fingerprint service worker dan asset utama. Jangan memasukkan storage state, PIN, atau secret produksi. Rollback perubahan Fase 7 dengan mengembalikan commit yang menambahkan smoke test, konfigurasi CI dan dokumentasinya; tidak ada perubahan backend atau database.

`tools/check-format-baseline.js` membuat status format transparan. Empat berkas baseline lama boleh dilaporkan sebagai warning, tetapi berkas baru yang tidak sesuai format akan membuat CI gagal. Jika baseline berubah atau salah satu file lama tidak lagi terlapor, pemeriksaan juga gagal agar pengecualian tidak diam-diam meluas.

## Pilot aplikasi Pegawai

Untuk aplikasi Pegawai, edit JavaScript hanya di `pegawai/js/app.js`. Runtime inline di `pegawai/index.html` dibangun dengan `npm run sync:pegawai` dan diverifikasi dengan `npm run check:pegawai`. Quality check root ikut memeriksa source/runtime Pegawai agar perubahan pada source tidak tertinggal di halaman yang dikirim ke browser.

Preview aman Pegawai dapat dijalankan dengan `npm --prefix inventory run preview:pegawai`. Tes memakai profil pegawai sintetis, memblokir service worker, mengganti request Supabase dengan respons sintetis, dan menyimpan screenshot pada `/tmp/radjabaru-pegawai-preview/`. Tes mencakup viewport 390×844 dan 1440×1000; tidak membaca atau menulis data produksi.

## Versi dan pembaruan PWA Pegawai

Setelah mengubah halaman, runtime, manifest, ikon, atau aset shell Pegawai, jalankan `npm run sync:pegawai-pwa` (alias `npm run sync:pegawai`) untuk menghitung fingerprint SHA-256 deterministik dan menuliskannya pada cache key `pegawai-radja-v<fingerprint>` serta URL `./sw.js?v=<fingerprint>`. `npm run check:pegawai-pwa` memverifikasi fingerprint dan runtime inline; `npm run quality` juga menjalankan pemeriksaan tersebut. Jangan mengubah nomor versi cache atau URL worker secara manual.

Worker hanya meng-cache daftar aset statis shell yang eksplisit. API, auth, RPC, data dinamis, manifest, dan ikon tidak masuk cache Pegawai. Cache runtime bersifat immutable: aset shell yang gagal diprecache dapat dilayani dari jaringan saat koneksi pulih, tetapi tidak ditulis ke cache versi aktif. Install worker baru dibatalkan bila ada aset shell yang gagal, sehingga cache versi aktif lama tetap dapat digunakan; aktivasi hanya membersihkan cache dengan awalan `pegawai-radja-`, bukan cache Payroll/Inventory atau cache origin lain. Worker tidak mengubah antrean lokal Pegawai di IndexedDB/localStorage.

Pada Android/PWA, buka Pegawai dengan koneksi tersedia dan tunggu banner **Update tersedia**. Simpan atau selesaikan input, tutup modal/panel aktif, lalu tekan **Update**. Update tidak me-reload paksa halaman: setelah banner menyatakan update siap, tutup lalu buka kembali aplikasi Pegawai agar HTML dan runtime baru dimuat bersama worker yang sudah aktif. Jika banner belum muncul, buka ulang halaman setelah koneksi stabil agar pemeriksaan worker berjalan lagi. Shell statis dapat dibaca dari cache saat offline, tetapi autentikasi, modul Supabase dari CDN, API, dan data Pegawai tetap memerlukan jaringan; jangan menganggap aplikasi dapat melakukan sinkronisasi atau menampilkan data baru secara offline.

Jika rilis perlu di-rollback, pulihkan versi halaman/runtime dan aset yang diketahui baik, kemudian jalankan ulang `npm run sync:pegawai-pwa` agar terbentuk fingerprint baru yang konsisten. Pertahankan isolasi cache dan aturan cleanup terbatas pada `pegawai-radja-*`; jangan mengembalikan worker lama tanpa meninjau ulang karena worker Pegawai sebelum migrasi memakai cache tetap dan menghapus cache lain pada origin saat aktivasi. Jangan menghapus seluruh storage/cache browser sebagai langkah rollback—antrean input lokal berada di luar cache service worker dan pembersihan data situs dapat menghapusnya. Untuk pemulihan sementara, tunggu koneksi stabil lalu muat ulang/buka kembali PWA; jangan meminta pegawai menghapus data aplikasi.

Catatan audit aset: dimensi aktual file ikon Pegawai belum cocok dengan deklarasi ukuran pada manifest (ikon 192 terukur 301×301; ikon 512 dan maskable terukur 1001×1001). Migrasi cache ini tidak mengubah manifest atau file ikon; koreksi dimensi perlu ditangani terpisah.

## Batas perubahan dan rollback

Fase 1 menambahkan preview sintetis. Fase 2 memisahkan sumber markup Pengaturan dari halaman hasil build. Fase 3 menerapkan token field dan status aksesibel hanya pada reset PIN, tanpa mengubah backend atau alur deploy. Untuk membatalkan Fase 3, kembalikan perubahan kelas/atribut reset PIN di `payroll/settings.html`, token dan aturan CSS serta helper status di `payroll/index.html`, assertion baru pada preview, dan bagian pola UI di dokumen ini. Pertahankan generator sumber dan preview Fase 1–2 jika rollback hanya mencakup Fase 3.
