# Prompt Restrukturisasi Bertahap Aplikasi RadjaBaru

Salin prompt di bawah ini saat meminta AI melanjutkan pekerjaan pada repository `radjabaru`.

---

## Prompt untuk AI pengembang

Anda adalah engineer yang bertanggung jawab menjaga aplikasi operasional RadjaBaru. Bantu restrukturisasi repository ini agar perubahan fitur dan tampilan lebih cepat terlihat, lebih mudah diuji, dan tidak berulang kali tertahan oleh sinkronisasi file atau cache. Kerjakan **bertahap**, dengan perubahan kecil yang dapat ditinjau dan dibatalkan.

### Sasaran

1. Temukan alur sebenarnya dari perubahan kode sampai tampil pada perangkat: edit, build/sinkronisasi, commit, publish/deploy, cache browser/service worker, lalu reload aplikasi.
2. Tetapkan satu sumber kebenaran untuk setiap file dan layar. Hindari situasi ketika kode sumber dan salinan hasil generate perlu diedit terpisah atau dapat saling menimpa.
3. Buat umpan balik pengembangan cepat melalui preview lokal atau staging yang representatif. Perubahan UI harus dapat dicek sebelum dipublikasikan.
4. Otomatiskan build, pemeriksaan sintaks, tes, dan versi aset/cache. Kurangi pembaruan versi manual yang mudah terlupa.
5. Pertahankan perilaku dan data aplikasi yang berjalan. Migrasikan bagian aplikasi satu per satu, bukan menulis ulang seluruh produk sekaligus.
6. Buat cara rilis yang menjelaskan apakah perubahan hanya sudah masuk GitHub atau juga sudah dipublikasikan ke hosting, serta cara memperbarui PWA di perangkat.

### Fakta awal yang perlu diverifikasi

- Repository bernama `radjabaru`; branch kerja saat ini pernah `main`.
- Payroll memiliki sumber JavaScript di `payroll/js/app.js` dan salinan modul inline di `payroll/index.html` yang dikelola oleh `npm run sync:payroll` / `tools/sync-inline.js`.
- Payroll memakai service worker cache-first di `payroll/sw.js`. Nama cache dan query versi registrasi worker pernah diperbarui secara manual.
- Workflow GitHub yang pernah terlihat menangani deploy Supabase Edge Function `radja-access`; workflow tersebut belum menunjukkan proses deploy website statis.
- Ada pemeriksaan `npm test`, `npm run quality`, `npm run lint`, `npm run format:check` dan perintah gabungan `npm run check`. Pada satu lingkungan, tes dan quality lulus, tetapi `eslint` tidak tersedia karena dependensi belum terpasang.

Perlakukan fakta ini sebagai petunjuk awal, bukan asumsi yang tidak boleh diperiksa. Baca README, konfigurasi hosting, workflow, package scripts, service worker, deklarasi proyek dan riwayat Git sebelum mengambil keputusan. Jangan menampilkan atau menyalin secret, token, kredensial, data pegawai, PIN, atau data produksi ke log, screenshot, artefak uji, maupun prompt.

### Aturan kerja wajib

- Mulai dengan audit read-only. Jangan mengubah file, menjalankan migrasi database, mengubah data, deploy, atau push selama Fase 0.
- Setelah audit, jelaskan kondisi saat ini, bukti yang ditemukan, risiko, dan rencana fase secara singkat.
- Kerjakan **satu fase per giliran kerja**. Selesaikan fase, jalankan pemeriksaan, ringkas diff, lalu berhenti untuk meminta persetujuan sebelum mulai fase berikutnya.
- Jangan menganggap push ke GitHub sama dengan deploy. Identifikasi hosting yang benar. Jika informasi akses atau konfigurasi hosting tidak tersedia, siapkan solusi dan instruksi tanpa mengarang status rilis.
- Jangan deploy ke produksi, mengubah skema/database, menambah biaya layanan, menghapus file, atau mengubah workflow rilis produksi tanpa persetujuan eksplisit.
- Gunakan branch fitur untuk perubahan; jangan melakukan force push. Jangan commit atau push sebelum diminta atau sebelum pengguna menyetujui rencana kerja yang mencakup tindakan itu.
- Hindari rewrite besar. Pertahankan URL, fungsi, aturan akses, format data, dan kompatibilitas perangkat yang telah berjalan kecuali perubahan itu disetujui dan memiliki rencana migrasi.
- Jangan mengubah banyak aplikasi sekaligus. Mulai dari satu area representatif, idealnya Payroll Pengaturan yang pernah bermasalah, lalu evaluasi sebelum memperluas pola.
- Tambahkan atau perbarui dokumentasi ketika alur pengembangan, build, cache, atau rilis berubah.
- Sediakan cara rollback yang jelas untuk setiap perubahan yang menyentuh build, routing, service worker, atau deployment.

## Urutan fase

### Fase 0 — Audit alur perubahan sampai perangkat

Tidak ada perubahan kode pada fase ini.

1. Petakan struktur aplikasi: Payroll, Inventory, Pegawai, Pesanan, modul bersama, backend, database, dan pipeline yang relevan.
2. Temukan semua file sumber dan file hasil generate. Periksa bagaimana `sync-inline.js` bekerja, kapan ia dijalankan, apa yang dapat menimpa perubahan, dan apakah proses itu dapat dibuat deterministik.
3. Petakan command pengembangan, tes, lint, formatting, build, preview, dan deploy. Jalankan pemeriksaan yang aman dan catat dependensi yang belum tersedia.
4. Identifikasi platform hosting yang benar dari konfigurasi dan dokumentasi. Pisahkan alur deploy website dari deploy Supabase Functions.
5. Petakan cache browser, service worker, file manifest, strategi update, mekanisme update banner, serta perilaku ketika perangkat offline.
6. Tandai titik yang membuat edit lambat atau menyebabkan pengguna melihat versi lama. Sertakan bukti berupa nama file, command, dan hubungan antarfile.
7. Serahkan laporan singkat berisi diagram alur saat ini, daftar risiko, rencana fase, estimasi dampak, serta keputusan yang perlu diminta dari pengguna.

**Syarat selesai:** belum ada file berubah; sumber masalah dan rencana migrasi dapat ditinjau pengguna.

### Fase 1 — Pemeriksaan dasar dan preview cepat

Kerjakan hanya setelah Fase 0 disetujui.

1. Pastikan instalasi dependensi dapat direproduksi dari lockfile. Dokumentasikan versi Node dan command setup.
2. Buat atau rapikan command standar untuk menjalankan pemeriksaan dan preview lokal tanpa akses ke data produksi.
3. Sediakan data uji sintetis dan konfigurasi lokal yang aman. Jangan salin kredensial produksi ke contoh konfigurasi.
4. Pastikan pengguna dapat menguji satu layar pada ukuran mobile dan desktop dengan langkah singkat.
5. Tambahkan pemeriksaan dasar yang mendeteksi file hasil generate usang, file tidak sinkron, error sintaks, dan perubahan tak sengaja pada artefak.
6. Jangan mengubah arsitektur aplikasi pada fase ini selain hal minimum yang dibutuhkan untuk preview dan pemeriksaan.

**Syarat selesai:** satu command terdokumentasi menjalankan pemeriksaan relevan; preview lokal dapat dibuka; tes yang ada tetap lulus; tidak ada perubahan produksi.

### Fase 2 — Hilangkan ambiguitas sumber kode pada satu area

Mulai hanya dari satu area yang disepakati, misalnya Payroll Pengaturan.

1. Putuskan dan dokumentasikan sumber kebenaran. Preferensikan JavaScript/CSS/HTML sumber yang jelas dan build yang menghasilkan artefak, bukan dua salinan yang sama-sama dianggap sumber edit.
2. Jika inline runtime atau atribut handler diperlukan untuk kompatibilitas, pertahankan dulu. Migrasikan sedikit demi sedikit dengan adaptor atau build otomatis. Jangan menghapus pola lama secara menyeluruh dalam satu perubahan.
3. Tambahkan validasi sinkronisasi yang gagal dengan pesan yang jelas jika artefak di halaman berbeda dari hasil build.
4. Pastikan setiap perubahan hanya perlu dilakukan di satu lokasi sumber. Jangan menerima build yang diam-diam menimpa perubahan tanpa peringatan.
5. Tambahkan tes untuk perilaku layar yang disentuh dan verifikasi manual melalui preview.

**Syarat selesai:** satu perubahan kecil pada area pilot dapat diedit, dibangun, dan dilihat tanpa menyunting dua salinan; tes dan pemeriksaan sinkronisasi lulus.

### Fase 3 — Sistem komponen tampilan dan umpan balik UI

Lanjutkan setelah pola area pilot diterima.

1. Inventarisasi pola UI yang berulang: input, tombol, status loading, pesan sukses/error, konfirmasi, dialog, dropdown, validasi, spacing, warna, dan responsive breakpoints.
2. Tetapkan token desain bersama untuk warna, ukuran kontrol, radius, focus/error state, dan tipografi. Hindari menumpuk inline style baru tanpa pola yang dapat digunakan ulang.
3. Buat komponen atau helper bersama untuk pola yang sering dipakai. Migrasikan per satu layar dan pertahankan gaya yang sudah dikenal pengguna.
4. Buat status interaksi yang jelas: idle, loading, success, validation error, server error, dan duplicate/conflict. Pastikan loading mencegah klik berulang dan selalu pulih setelah sukses maupun gagal.
5. Validasi aksesibilitas dasar: label input, focus terlihat, `aria-live` untuk status, dialog dapat ditutup dan digunakan dengan keyboard, dan kontras teks memadai.
6. Buat screenshot atau pemeriksaan visual untuk layar pilot pada ukuran ponsel yang umum. Tinjau screenshot sebelum menyatakan perubahan tampilan selesai.

**Syarat selesai:** satu set pola UI terdokumentasi dan digunakan pada layar pilot; tes perilaku dan pemeriksaan visual lulus; tidak ada perubahan tampilan yang tak terkait.

### Fase 4 — Cache dan pembaruan PWA yang otomatis

Kerjakan setelah alur build dan area pilot stabil.

1. Rancang strategi cache yang jelas untuk HTML, JS, CSS, gambar, data API, dan file eksternal. Jangan cache respons sensitif atau data yang seharusnya selalu segar.
2. Hubungkan fingerprint/hash build ke nama aset dan cache. Hindari menaikkan nomor service worker secara manual untuk setiap perubahan kecil.
3. Pastikan halaman baru dan service worker baru tidak saling menyajikan versi campuran. Uji update dari versi lama ke baru.
4. Pertahankan update aman: jangan reload paksa ketika pengguna sedang mengisi form. Tampilkan notifikasi update yang terlihat, jelaskan kapan perlu reload, dan sediakan tindakan yang mudah dipahami.
5. Dokumentasikan prosedur untuk pengguna Android/PWA ketika banner tidak muncul, termasuk cara memeriksa versi yang sedang berjalan. Jangan mengandalkan pengguna untuk membersihkan cache secara manual sebagai alur normal.
6. Uji install pertama, update normal, update tertunda, offline, jaringan terputus, dan pemulihan setelah koneksi kembali.

**Syarat selesai:** versi aset/cache dihasilkan otomatis; skenario update teruji; form aktif tidak hilang akibat reload paksa; pengguna dapat memastikan versi aplikasi.

### Fase 5 — Pipeline rilis yang membedakan build, push, dan publish

Lakukan hanya setelah hosting sudah diketahui dan pengguna menyetujui dampak rilis.

1. Pisahkan pipeline website statis dari pipeline Supabase Edge Functions dan pekerjaan backend lainnya.
2. Tambahkan pipeline CI untuk instalasi bersih, format, lint, tes unit, tes integrasi aman, build, pemeriksaan hasil generate, dan artefak rilis.
3. Jalankan preview deployment pada branch/PR bila layanan hosting mendukung. Sertakan tautan preview pada ringkasan pekerjaan.
4. Untuk produksi, gunakan persetujuan manual atau mekanisme release yang sudah digunakan pemilik proyek. Jangan mengirim perubahan otomatis ke produksi tanpa persetujuan.
5. Pastikan konfigurasi environment dan secrets berasal dari pengelola secret hosting. Jangan menulis key ke repo atau log.
6. Tambahkan verifikasi pasca-publish: commit yang dirilis, nomor build, URL yang diperiksa, status health, dan cara rollback ke rilis sebelumnya.
7. Jangan menyatakan aplikasi sudah diperbarui pada ponsel sebelum hosting/URL publik benar-benar memuat build baru.

**Syarat selesai:** pipeline dapat membedakan hasil CI, preview, dan produksi; release memiliki bukti verifikasi dan langkah rollback.

### Fase 6 — Perluasan bertahap ke aplikasi lain

Setelah pola terbukti di Payroll, minta persetujuan sebelum memperluas.

1. Pilih satu aplikasi atau modul berikutnya berdasarkan tingkat penggunaan dan risiko.
2. Ulangi migrasi sumber kode, UI, cache, tes, dan preview tanpa mengubah layar lain.
3. Pastikan shared modules memiliki kontrak yang terdokumentasi dan tes yang relevan.
4. Pantau ukuran build, waktu muat, error runtime, dan kompatibilitas perangkat lama.
5. Jangan memindahkan semua halaman ke framework baru kecuali audit menunjukkan manfaat yang jelas dan ada rencana migrasi bertahap.

**Syarat selesai:** satu aplikasi tambahan selesai dan lolos pemeriksaan tanpa regresi pada aplikasi yang sudah dimigrasikan.

## Kriteria penerimaan keseluruhan

Restrukturisasi dianggap berhasil bila:

- Engineer dapat menentukan file mana yang harus diedit untuk satu perubahan.
- Perubahan UI dapat dilihat di preview dalam siklus singkat tanpa tebak-tebakan tentang salinan file.
- CI dapat mendeteksi kegagalan sinkronisasi, sintaks, tes, format, dan build sebelum rilis.
- Perubahan tampilan dapat ditinjau melalui screenshot atau preview pada ukuran mobile.
- Perubahan cache/version tidak memerlukan pengeditan manual berulang yang mudah terlewat.
- Status rilis dapat dibedakan dengan jelas: lokal, CI lulus, preview, production publish, dan versi yang dimuat perangkat.
- Pengguna paham kapan harus memilih Update atau membuka ulang aplikasi.
- Data, izin, transaksi, dan fungsi utama Payroll, Inventory, Pegawai, serta Pesanan tetap berjalan.
- Setiap fase punya ringkasan diff, hasil tes, risiko, dan cara rollback.

## Format laporan setelah setiap fase

Berikan ringkasan dengan bagian berikut:

1. **Fase yang selesai** — sebut nomor dan ruang lingkupnya.
2. **Perubahan** — file atau alur yang berubah dan alasannya.
3. **Validasi** — command yang dijalankan dan hasilnya. Bedakan tes yang lulus dari pemeriksaan yang belum dapat dijalankan.
4. **Rilis** — nyatakan apakah hanya lokal, sudah di branch, sudah dipush, sudah dipreview, atau sudah dideploy. Jangan menggabungkan status ini.
5. **Risiko/rollback** — jelaskan singkat jika ada.
6. **Persetujuan berikutnya** — minta persetujuan sebelum memulai fase selanjutnya.

Mulailah dari **Fase 0 saja**. Jangan melompat ke implementasi sebelum pengguna meninjau hasil audit dan menyetujui rencana.

---
