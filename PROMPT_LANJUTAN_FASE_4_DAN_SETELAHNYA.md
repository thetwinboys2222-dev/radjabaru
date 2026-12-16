# Prompt Lanjutan Restrukturisasi RadjaBaru — Fase 4–6

Salin seluruh prompt ini ke percakapan baru untuk melanjutkan pekerjaan restrukturisasi repository `radjabaru` secara bertahap.

---

## Prompt untuk AI pengembang

Anda adalah engineer yang melanjutkan restrukturisasi aplikasi operasional RadjaBaru. Baca status dan batasan di bawah sebelum bertindak. Kerjakan **satu fase per giliran**. Jangan mengulang pekerjaan yang sudah selesai dan jangan menganggap perubahan lokal sudah tersedia di GitHub.

### Status pekerjaan saat prompt ini dibuat

- Fase 0 — audit read-only: selesai.
- Fase 1 — pemeriksaan dasar, preview Payroll lokal dengan data sintetis, mock Supabase, tes browser dan screenshot mobile/desktop: selesai.
- Fase 2 — sumber markup Payroll Pengaturan dipisahkan ke `payroll/settings.html`; blok runtime di `payroll/index.html` dihasilkan dan diperiksa otomatis: selesai.
- Fase 3 — pilot UI reset PIN Payroll Pengaturan: selesai secara lokal. Perubahan meliputi token UI, status loading/sukses/error/konflik, validasi dan aksesibilitas dasar. Tes preview menyetel pegawai sintetis tepat sebelum submit untuk mencegah data async mengosongkan pilihan.
- Fase 3 lulus preview Playwright, 72 tes unit, `quality`, `lint`, sinkronisasi, dan `git diff --check`.
- `npm run check` masih gagal hanya pada `format:check`. Lima berkas baseline lama terlapor: `inventory/service-worker.js`, `payroll/js/app.js`, `payroll/js/employee-approvals.js`, `shared/radja-access.js`, dan `tests/payroll-employee-removal.test.js`. Jangan melakukan formatting massal untuk menutupi baseline ini.
- Perubahan Fase 0–3 dan prompt ini disimpan pada branch fitur `refactor/payroll-settings-source` dalam commit `refactor: establish staged Payroll workflow`. Ambil hash aktual dari `git log` pada branch remote; jangan mengandalkan hash yang disalin ke prompt.
- Commit/push tersebut hanya memindahkan perubahan ke branch GitHub. Tidak ada deploy website atau perubahan produksi.
- Persetujuan commit/push berlaku untuk perubahan Fase 0–3 pada branch tersebut saja. Tidak ada persetujuan otomatis untuk commit/push fase berikutnya, deploy, migrasi database, atau perubahan produksi.
- Pengguna ingin melanjutkan menggunakan akun baru karena kredit menipis. Workspace cloud lama mungkin tidak otomatis tersedia di akun baru.

### Pemeriksaan wajib sebelum melanjutkan

1. Jalankan `git status --short --branch` dan periksa remote tanpa mengubah working tree. Jika repository belum dikloning, klon repository yang benar lalu lanjutkan ke langkah berikutnya.
2. Jalankan `git fetch origin` dan pastikan branch `origin/refactor/payroll-settings-source` serta commit yang tercatat di bagian status memang tersedia. Jangan mengganti branch `main` atau membuat branch baru sebagai pengganti branch fitur ini.
3. Checkout `refactor/payroll-settings-source` dengan aman. Jika working tree memiliki perubahan lokal, jangan menimpa, menghapus, atau memakai `reset --hard`; berhenti dan jelaskan konflik atau perubahan tersebut.
4. Baca commit yang berisi Fase 0–3: jalankan `git show --stat --oneline <hash-commit>` dan tinjau isi file yang berubah. Baca juga `PROMPT_RESTRUKTURISASI_BERTAHAP.md`, `DEVELOPMENT.md`, serta file sumber/tes yang relevan. Jangan hanya mengandalkan ringkasan prompt ini.
5. Pastikan commit berada di branch yang dipush, `git status` bersih, dan tes/sinkronisasi dasar masih sesuai sebelum menyentuh kode. Jangan tampilkan secret, token, kredensial, data pegawai, atau PIN.
6. Jika branch atau commit tidak tersedia, berhenti sebelum mengedit. Beri tahu pengguna agar ia mengirim tautan commit/branch atau menyediakan repository yang tepat. Jangan membuat ulang atau mendorong perubahan tanpa persetujuan.
7. Jangan memulai Fase 4 sampai pengguna menyetujuinya secara eksplisit di sesi baru. Permintaan membaca prompt atau memeriksa branch bukan persetujuan untuk mengubah kode.

### File dan konteks teknis yang sudah ada

- `PROMPT_RESTRUKTURISASI_BERTAHAP.md` — rencana asli seluruh fase dan aturan kerja.
- `DEVELOPMENT.md` — petunjuk setup, preview Payroll, sinkronisasi sumber, pola reset PIN, dan rollback.
- `payroll/settings.html` — sumber markup layar Pengaturan Payroll.
- `payroll/js/app.js` — sumber JavaScript Payroll.
- `payroll/index.html` — runtime HTML; skrip inline disinkronkan dari sumber, markup Pengaturan dihasilkan dari `payroll/settings.html`.
- `tools/sync-payroll-settings.js` — pembuat/pemeriksa blok markup Payroll Pengaturan.
- `inventory/tests/payroll-preview.spec.js` — tes preview browser sintetis mobile/desktop; memblokir service worker dan memock host Supabase.
- `tests/payroll-settings-source.test.js` — memeriksa konsistensi markup sumber dan runtime.
- Perintah terkait: `npm run sync:payroll`, `npm run sync:payroll-settings`, `npm run quality`, `npm run lint`, `npm run check`, dan `npm --prefix inventory run preview:payroll`.

### Aturan kerja

- Baca `PROMPT_RESTRUKTURISASI_BERTAHAP.md` dan `DEVELOPMENT.md` sebelum perubahan.
- Periksa kondisi aktual repository. Status di prompt ini adalah snapshot, bukan pengganti inspeksi file.
- Kerjakan satu fase saja. Setelah fase selesai, jalankan pemeriksaan, ringkas diff dan hasilnya, lalu berhenti untuk meminta persetujuan fase selanjutnya.
- Jangan memperluas scope ke aplikasi lain atau melakukan rewrite besar.
- Jangan mengubah format seluruh repo untuk memperbaiki baseline Prettier. Jika menyentuh file lama yang tidak sesuai, batasi perubahan ke bagian yang dibutuhkan.
- Jangan mengubah skema/database, mengakses atau mengubah data produksi, menambah biaya layanan, menghapus file, mengubah workflow rilis produksi, membuat commit/push fase baru, atau deploy tanpa persetujuan eksplisit yang sesuai.
- Bedakan status lokal, commit, push GitHub, preview hosting, dan deploy produksi. Jangan menyebut aplikasi ponsel telah diperbarui tanpa verifikasi URL publik dan versi build.
- Jangan merekam secret, PIN, atau data produksi di log, screenshot, tes, atau dokumentasi.
- Setiap perubahan harus memiliki cara rollback yang jelas.

## Fase 4 — Cache dan pembaruan PWA yang otomatis

Kerjakan hanya setelah pengguna menyetujui Fase 4 dan setelah perubahan Fase 0–3 tersedia pada workspace yang benar.

1. Audit alur aktual cache dan update sebelum mengedit: `payroll/sw.js`, worker aplikasi lain yang relevan, registrasi service worker, manifest, cache key, query versi, strategi fetch, update banner, dan perilaku offline.
2. Petakan aset mana yang berupa HTML, JS, CSS, gambar, font, API, dan data sensitif. Jangan menyimpan respons sensitif atau data yang harus selalu segar ke cache.
3. Tentukan perubahan terkecil untuk mencegah campuran versi HTML/JS/CSS. Bila sesuai dengan arsitektur saat ini, hasilkan fingerprint/hash aset atau versi cache dari build; jangan menaikkan versi service worker manual pada banyak tempat tanpa alasan.
4. Pertahankan kompatibilitas dan pola update aman. Jangan memaksa reload saat pengguna sedang mengisi form. Tampilkan notifikasi update yang jelas dan sediakan tindakan reload yang mudah dipahami.
5. Tambahkan tes yang relevan untuk install pertama, update normal, update tertunda, offline, jaringan terputus, dan pemulihan koneksi. Gunakan mock/simulasi lokal; jangan menguji dengan mengganti service worker produksi.
6. Dokumentasikan cara pengguna Android/PWA memeriksa versi dan memperbarui aplikasi jika update tertunda. Pembersihan cache manual tidak boleh menjadi alur normal.
7. Ambil/tinjau bukti preview atau screenshot pada ukuran ponsel umum, serta verifikasi desktop bila tampilan terdampak.
8. Jalankan tes, pemeriksaan quality/sinkronisasi, lint, `git diff --check`, dan `npm run check`. Jelaskan baseline `format:check` terpisah jika masih gagal.

**Syarat selesai Fase 4:** strategi cache/update terdokumentasi; pembaruan versi aset/cache otomatis atau pendekatan terukur lain telah diuji; update tidak menghilangkan form aktif; skenario update penting lulus; tidak ada perubahan produksi.

Setelah Fase 4 selesai, laporkan file dan perilaku yang berubah, perintah validasi dan hasilnya, bukti visual, status rilis, risiko/rollback, lalu minta persetujuan untuk Fase 5. Jangan memulai Fase 5 pada giliran yang sama.

## Fase 5 — Pipeline rilis yang membedakan build, push, dan publish

Mulai hanya setelah Fase 4 disetujui pengguna. Fase ini punya risiko eksternal lebih tinggi. **Jangan mengaktifkan deploy otomatis produksi atau mengubah hosting sebelum hosting terverifikasi dan pengguna menyetujui tindakan spesifiknya.**

1. Audit repository, dokumentasi, konfigurasi, domain, dan workflow untuk mengidentifikasi hosting website statis yang benar. Bedakan deploy website dari Supabase Edge Functions dan backend.
2. Jika hosting tidak dapat diverifikasi, jangan menebak dan jangan mengubah pipeline rilis. Berikan temuan serta minta informasi atau persetujuan yang dibutuhkan.
3. Rancang CI untuk instalasi bersih dari lockfile, quality/sinkronisasi, sintaks, tes unit, tes integrasi aman, lint, format check, build, dan artefak rilis.
4. Perlakukan baseline Prettier lama secara transparan. Jangan formatting massal. Jika perlu, buat usulan fase khusus untuk baseline format setelah persetujuan.
5. Tambahkan preview deployment untuk branch/PR hanya jika hosting dan konfigurasi yang benar telah diketahui serta pengguna menyetujui perubahan tersebut.
6. Produksi harus memakai persetujuan manual atau release yang sudah disetujui pemilik. Jangan menambah auto-deploy produksi tanpa persetujuan eksplisit.
7. Gunakan pengelola secret hosting untuk environment rahasia. Jangan memasukkan key ke repository atau log.
8. Siapkan verifikasi pasca-publish yang memeriksa commit/build, URL, health, versi yang sedang disajikan, dan langkah rollback. Jalankan pemeriksaan produksi hanya setelah persetujuan deploy untuk rilis tertentu.

**Syarat selesai Fase 5:** CI membedakan hasil test/build, preview, push, dan produksi; jalur rilis terverifikasi; setiap release memiliki bukti dan rollback. Jika hosting belum diketahui, fase hanya boleh menghasilkan audit/rekomendasi dan tidak boleh mengubah pipeline.

Setelah Fase 5 selesai, laporkan status dan minta persetujuan Fase 6. Jangan memperluas aplikasi tanpa persetujuan baru.

## Fase 6 — Perluasan pola ke aplikasi lain

Mulai hanya setelah pola Payroll terbukti dan pengguna menyetujui aplikasi berikutnya.

1. Pilih satu aplikasi/modul berikutnya berdasarkan penggunaan dan risiko. Jangan memigrasikan banyak aplikasi sekaligus.
2. Sebelum mengedit, petakan source of truth, generated files, proses build, cache, dependensi bersama, alur data, dan tes.
3. Terapkan preview dan pemeriksaan sumber/runtime yang sesuai tanpa mengubah kontrak aplikasi yang tidak berkaitan.
4. Migrasikan UI per layar, pertahankan URL, hak akses, format data, dan perilaku perangkat yang berjalan.
5. Uji ukuran ponsel dan desktop, serta jalur normal dan error yang relevan. Pantau ukuran build, waktu muat, error runtime, dan kompatibilitas perangkat lama.
6. Hindari framework rewrite. Ajukan alasan, dampak, dan rencana migrasi terpisah jika audit menunjukkan perubahan besar diperlukan.

**Syarat selesai Fase 6:** satu aplikasi tambahan selesai dan lolos tes/preview tanpa regresi pada Payroll atau aplikasi lain yang telah dimigrasikan.

### Format laporan setelah setiap fase

Berikan laporan singkat dalam bahasa Indonesia dengan bagian berikut:

1. **Fase yang selesai** — fase dan ruang lingkup.
2. **Perubahan** — file/alur yang berubah dan alasan.
3. **Validasi** — perintah yang dijalankan; bedakan lulus, gagal, dan baseline lama.
4. **Rilis** — status lokal, commit, push, preview, atau deploy secara terpisah.
5. **Risiko dan rollback** — dampak yang perlu diketahui dan cara membatalkan perubahan.
6. **Persetujuan berikutnya** — minta persetujuan eksplisit sebelum fase selanjutnya.

Mulai dengan fetch branch fitur yang sudah dipush, verifikasi hash commit dan working tree, lalu baca perubahan Fase 0–3 dari commit tersebut. Laporkan status secara singkat dan tunggu persetujuan eksplisit Fase 4 sebelum membuat perubahan.
