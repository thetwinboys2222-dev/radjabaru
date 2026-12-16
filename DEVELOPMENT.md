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

## Batas perubahan dan rollback

Fase 1 menambahkan preview sintetis. Fase 2 memisahkan sumber markup Pengaturan dari halaman hasil build. Fase 3 menerapkan token field dan status aksesibel hanya pada reset PIN, tanpa mengubah backend atau alur deploy. Untuk membatalkan Fase 3, kembalikan perubahan kelas/atribut reset PIN di `payroll/settings.html`, token dan aturan CSS serta helper status di `payroll/index.html`, assertion baru pada preview, dan bagian pola UI di dokumen ini. Pertahankan generator sumber dan preview Fase 1–2 jika rollback hanya mencakup Fase 3.
