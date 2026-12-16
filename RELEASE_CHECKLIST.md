# Checklist rilis RadjaBaru

Dokumen ini menerapkan Fase 11: rilis harus dapat ditelusuri, diverifikasi, dan dikembalikan tanpa mengubah schema atau data database.

## Arti status

- **Lokal**: perubahan ada di working tree dan telah diuji secara lokal.
- **Commit**: perubahan tersimpan dalam Git.
- **Push**: commit tersedia di GitHub.
- **CI**: workflow validasi GitHub Actions selesai.
- **Preview**: halaman diuji pada server lokal atau lingkungan preview dengan mock.
- **Publish Pages**: GitHub Pages sudah menyajikan commit tertentu.
- **Produksi**: URL publik dan asset utama sudah diverifikasi setelah publish.

Push ke GitHub tidak sama dengan publish produksi.

## Sebelum publish

1. Pastikan `git status --short` kosong dan branch sudah diperiksa.
2. Jalankan `npm ci` dan `npm ci --prefix inventory` dari lockfile.
3. Jalankan `npm test`, `npm run quality`, `npm run lint`, dan `node tools/check-format-baseline.js`.
4. Jalankan pemeriksaan source/runtime Pegawai dan Payroll yang relevan.
5. Jalankan preview mobile dan desktop dengan mock sintetis.
6. Jalankan `npm run test:release-marker` dan `npm run test:release-smoke`.
7. Tinjau `git diff --check`, diff, risiko, dan rencana rollback.
8. Jangan memasukkan secret, token, PIN, data pegawai, response bisnis, atau kredensial ke artifact.
9. Catat SHA commit yang akan dipublikasikan. Field `tested_commit` pada `release.json` harus menunjuk ke commit aplikasi yang benar-benar diuji.

## Setelah publish

1. Catat SHA commit dan URL workflow GitHub Actions.
2. Periksa URL berikut dengan `curl -I` atau browser:
   - `/`
   - `/login.html`
   - `/payroll/`
   - `/pegawai/`
   - `/inventory/`
   - `/Pesanan/`
3. Pastikan setiap URL mengembalikan HTTP 2xx dan asset utama tidak 404.
4. Ambil `release.json` dari URL publik dan cocokkan `tested_commit` dengan commit yang dirilis.
5. Periksa marker service worker dan fingerprint asset yang digunakan aplikasi PWA.
6. Simpan hasil smoke test tanpa menyimpan cookie, token, PIN, atau data bisnis.
7. Nyatakan secara terpisah apakah pengguna perlu memilih **Update** pada PWA.
8. Jangan menyatakan produksi terverifikasi jika Pages masih menyajikan commit lama atau CI gagal pada pemeriksaan wajib.

## Rollback tanpa database

Rollback website dilakukan dengan mengembalikan branch `main` ke commit aplikasi terakhir yang telah diverifikasi melalui proses review normal. Jangan memakai force-push dan jangan menjalankan migration sebagai bagian dari rollback website.

Prosedur:

```sh
git fetch origin main
git log --oneline --decorate --max-count=10 origin/main
# buat revert normal terhadap commit rilis yang bermasalah
git revert <sha-rilis>
npm test
npm run quality
npm run lint
node tools/check-format-baseline.js
git diff --check
git push origin main
```

Setelah push revert, tunggu workflow Pages selesai, lalu ulangi pemeriksaan URL, asset, `release.json`, dan service worker. Jika masalah berasal dari cache PWA, gunakan mekanisme **Update** aplikasi; pembersihan cache manual hanya langkah pemulihan terakhir.

Rollback ini tidak menyentuh Supabase schema, migration, row bisnis, role, RLS, PIN, atau kontrak API.

## Batas Fase 11

Fase ini tidak mengaktifkan deployment backend, tidak mengubah konfigurasi GitHub Pages, tidak mengubah database, dan tidak memakai kredensial produksi. Smoke test CI berjalan pada server lokal dari checkout commit yang diuji.
