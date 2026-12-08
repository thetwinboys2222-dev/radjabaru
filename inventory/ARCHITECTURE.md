# Arsitektur Radja Production

Dokumen ini menjadi acuan refactor bertahap aplikasi vanilla JavaScript. Refactor tidak
mengubah skema database atau perilaku bisnis tanpa keputusan terpisah.

## Kondisi saat ini

`index.html` masih menjadi shell UI, tempat seluruh fungsi aplikasi, state global, query
Supabase, realtime, notifikasi, backup, dan print hidup bersamaan. Tab yang tidak aktif
disembunyikan dari tampilan, tetapi markup dan sebagian besar kode tetap ikut dimuat.

State utama saat ini:

- `masterData`: vendor, brand, model, warna, ukuran.
- `appData`: riwayat input, riwayat transaksi, pelunasan.
- state form dan navigasi tersebar di banyak fungsi global.

Alur startup saat ini mengambil data master, riwayat input beserta item, transaksi beserta
item, pelunasan, dan data beban sebelum loading awal ditutup. Ini adalah titik yang paling
berpengaruh terhadap waktu buka aplikasi.

## Target arsitektur tanpa React

Kode akan dipisahkan berdasarkan tanggung jawab, bukan berdasarkan jenis file HTML:

```text
core/
  app-state.js          # state aplikasi dan invalidasi cache
  app-router.js         # perpindahan tab dan lifecycle tab
  loading-controller.js # status loading startup

data/
  supabase-client.js    # pembuatan client dan konfigurasi
  repositories/         # query dan mapping database
    master-repository.js
    inventory-repository.js
    transaction-repository.js
    payment-repository.js
    expense-repository.js

domain/
  stock-calculator.js   # aturan hitung stok, tanpa DOM dan tanpa Supabase
  transaction-rules.js  # validasi transaksi dan perubahan qty
  payment-rules.js      # aturan pelunasan

features/
  stock/
  input/
  transaction/
  history/
  profit-loss/
  master-data/

integrations/
  realtime.js
  notifications.js
  backup.js
  printing.js

ui/
  dom.js
  modal.js
  toast.js
```

## Aturan dependensi

1. `domain/` tidak boleh mengimpor atau memanggil DOM, Supabase, `localStorage`, atau
   `window`.
2. `data/repositories/` menjadi satu-satunya tempat query tabel database.
3. `features/` mengorkestrasi use case dan memanggil repository/domain; fitur tidak boleh
   mengulang query tabel secara langsung.
4. `ui/` hanya menangani elemen tampilan dan event UI.
5. `core/app-state.js` menjadi sumber state bersama; akses langsung ke variabel global baru
   tidak boleh ditambah.
6. Realtime memperbarui state atau meminta refresh repository, lalu mengirim satu event
   perubahan fitur. Realtime tidak boleh merender banyak tab secara langsung.
7. Data list besar wajib memiliki batas query, pagination, atau aggregate server-side.

## Urutan refactor

### Fase 1 — fondasi dan pengukuran

- Pertahankan perilaku aplikasi.
- Dokumentasikan kontrak state, query, dan render.
- Tambahkan logging waktu startup, waktu query, dan jumlah baris yang dirender.

### Fase 2 — data access

- Ekstrak client Supabase dan helper query.
- Pindahkan query master, inventory, transaksi, pelunasan, dan beban ke repository.
- Pertahankan fungsi global lama sebagai adapter sementara agar UI tidak langsung berubah.

### Fase 3 — domain stok

- Pindahkan `hitungStokBrand`, `hitungStokItem`, dan perhitungan agregat ke modul murni.
- Uji dengan data fixture sebelum fungsi lama dihapus.

### Fase 4 — lifecycle tab dan UI

- Pisahkan render tiap fitur.
- Muat data fitur ketika tab dibuka jika data tersebut tidak dibutuhkan dashboard.
- Kurangi ketergantungan antar-tab dan render ulang yang tidak perlu.

### Fase 5 — optimasi performa

- Pagination riwayat.
- Virtualisasi list jika jumlah kartu besar.
- Lazy-load aset dan modul fitur.
- Ukur ulang dengan perangkat nyata sebelum memutuskan perlu bundler atau migrasi framework.

## Keputusan awal

- React belum digunakan.
- Database dan nama tabel tetap dipertahankan.
- Migrasi dilakukan bertahap dan dapat dibatalkan per fase.
- Artefak runtime tetap self-contained: `index.html` meng-inline modul aplikasi yang
  diperlukan. File di folder `js/` menjadi source modular untuk pemeliharaan, bukan dependency
  `<script src>` yang wajib tersedia saat aplikasi dibuka.
- Sinkronisasi source ke artefak runtime dilakukan dengan `node tools/sync-inline-modules.js`
  sebelum deploy. Script ini bersifat idempotent dan akan gagal jika marker inline hilang.
- Dependency eksternal hanya boleh ditambahkan setelah jalur CDN, fallback, dan strategi cache
  service worker diuji pada URL deployment sebenarnya.
- Perubahan visual dan perubahan aturan bisnis berada di luar refactor arsitektur kecuali
  diperlukan untuk menjaga kontrak modul.

## Progres implementasi

- [x] Kontrak arsitektur dan aturan dependensi didokumentasikan.
- [x] Repository Supabase dibuat sebagai seam data access.
- [x] Query startup dan realtime untuk data master dipindahkan ke repository.
- [x] Query riwayat input, transaksi, pelunasan, dan bayar sebagian dipindahkan ke repository.
- [x] Mapping row database ke bentuk state dipusatkan di data mapper.
- [x] Kalkulator stok dipisahkan ke modul domain tanpa ketergantungan DOM/database.
- [x] Data beban dikeluarkan dari jalur startup dan dimuat on-demand di tab-nya.
- [x] Operasi tambah/hapus/edit master mulai memakai adapter repository.
- [x] Insert header dan item untuk Input Stok serta Transaksi memakai adapter repository.
- [x] Update/delete satu record untuk input item, transaksi item, transaksi, dan pelunasan memakai adapter repository.
- [x] Insert/delete satu record untuk pelunasan dan biaya operasional memakai adapter repository.
- [x] Update multi-kondisi dan delete batch memakai adapter repository.
- [x] Repository aplikasi dibuat sekali setelah koneksi Supabase dan dipakai bersama.
- [x] Penyimpanan pengaturan memakai adapter repository.
- [x] Operasi delete massal dan insert batch restore memakai adapter repository.
- [x] Rollback insert input dan penghapusan riwayat retur memakai adapter repository.
- [x] Instrumentasi durasi startup data dan render awal ditambahkan.
- [x] Query foto/data ringkas beban dan koreksi stok memakai repository.
- [x] RPC aggregate dashboard dan stok varian dipanggil melalui repository.
- [x] RPC beban, cleanup transaksi, dan sinkronisasi sequence dipanggil melalui repository.
- [x] Startup memakai ringkasan dashboard/stok; ledger riwayat lengkap dimuat saat dibutuhkan.
- [x] Guard deduplikasi ID untuk patch realtime transaksi dan refresh cache aggregate setelah mutasi.
- [x] Fallback update/delete item transaksi memakai repository.
- [x] Backup/restore pengaturan memakai repository.
- [x] Pemanggilan langsung ke tabel inventory utama sudah dipusatkan.
- [x] Integrasi Pesanan dan FCM dipisahkan ke external repository.
- [x] Modul repository/domain di-inline ke `index.html` agar kegagalan path file lokal tidak
  dapat menghentikan startup runtime.
- [x] Script sinkronisasi source modular ke blok inline dibuat dan diuji idempotent.
- [x] Adapter storage browser dan boundary app state dibuat serta diuji dengan unit test.
- [x] Cache repository client dibuat sekali per instance Supabase.
- [x] Helper DOM bersama mulai dipakai pada lifecycle loading dan navigasi.
- [x] Boundary fitur stok dibuat dan dipakai sebagai adapter kalkulator stok lama.
- [x] Pemetaan aggregate stok dari RPC dipindahkan ke service stok dan diuji.
- [x] Perhitungan KPI dashboard stok dipindahkan ke service stok dengan fallback lokal.
- [x] View model kartu brand dan ringkasan vendor stok dipindahkan ke modul UI stok.
- [x] Aturan perhitungan qty, nominal, dan status transaksi dipusatkan di domain module.
- [x] Grouping vendor dan metrik riwayat transaksi dipindahkan ke view module transaksi.
- [x] Aturan pembayaran dan saldo hutang dipusatkan di domain payment rules.
- [x] Validasi dan normalisasi input master data dipusatkan di domain master rules.
- [x] Validasi model, warna, dan ukuran memakai aturan master data yang sama.
- [x] Query master data dipanggil melalui facade repository khusus.
- [x] Agregasi dan filter beban operasional dipusatkan di expense rules.
- [x] Mode input stok, normalisasi quantity, dan stock delta dipusatkan di input rules.
- [x] Penggabungan variasi transaksi dan normalisasi quantity memakai domain transaction rules.
- [x] Verifikasi stok transaksi dipindahkan dari handler UI ke transaction repository.
- [x] Query CRUD sinkronisasi transaksi dan penghapusan batch produksi dipindahkan dari UI ke repository.
- [x] Insert transaksi dan item transaksi baru dipindahkan ke transaction repository.
- [x] Edit qty, hapus item, hapus header, dan update status transaksi memakai transaction repository.
- [x] Cleanup dan restore backup dipindahkan ke maintenance repository.
- [x] Cleanup data input/transaksi korup dipindahkan ke repository inventory/transaksi.
- [x] Insert, update, dan rollback input stok dipindahkan ke input repository.
- [x] Seluruh CRUD master data dipindahkan dari UI ke master repository.
- [x] Query dan CRUD beban operasional dipindahkan ke expense repository.
- [x] Query dan CRUD pelunasan dipindahkan ke payment repository.
- [x] Konfigurasi tabel dan grouping realtime dipindahkan ke integration module.
- [x] Event delegation mulai diterapkan pada aksi hapus daftar vendor dan brand.
- [x] Event delegation diperluas ke aksi hapus daftar warna dan ukuran.
- [x] Event delegation diterapkan pada aksi edit dan hapus daftar model.
- [x] Event delegation diterapkan pada tombol hapus baris master dinamis.
- [x] Sinkronisasi metadata produk pesanan dipindahkan ke external repository.
- [x] Navigasi tab, sub-tab riwayat, mode input, dan filter status memakai event delegation.
- [x] Kontrol accordion/pengaturan memakai event delegation.
- [x] Filter sumber beban dan sub-panel laba-rugi memakai event delegation.
- [x] Status pembayaran dan toggle pengaturan notifikasi memakai event delegation.
- [x] Filter stok, filter tanggal, dan filter warna memakai event delegation.
- [x] Input tanggal dan perubahan filter tanggal memakai event delegation.
- [x] Preview dan penyimpanan warna master memakai event delegation.
- [x] Handler input retur, beban, owner, dan restore memakai event delegation.
- [x] Tombol update, cetak, download, setup database, dan konfigurasi memakai event delegation.
- [x] Kontrol input stok, histori input, foto beban, reset filter, dan aksi simpan memakai event delegation.
- [x] Numpad quantity dan penutupan overlay memakai event delegation.
- [x] Selector dan aksi utama input transaksi memakai event delegation.
- [x] Filter riwayat, aksi transaksi terpilih, reload beban, dan select SQL memakai event delegation.
- [x] Filter laba-rugi, input beban owner, dan aksi simpan master memakai event delegation.
- [x] Tombol tambah baris master, backup/restore, pengaturan, dan navigasi riwayat memakai event delegation.
- [x] Popup filter tanggal dan modal SQL memakai event delegation.
- [x] Popup transaksi vendor dan koreksi stok memakai event delegation.
- [x] Kartu detail brand dan chip filter stok dinamis memakai event delegation.
- [x] Aksi simpan/batal edit master dinamis memakai event delegation.
- [x] Baris variasi input dan transaksi memakai event delegation untuk hapus, warna, ukuran, dan quantity.
- [x] Maintenance data korup dan toggle riwayat transaksi lama memakai event delegation.
- [x] Aksi foto/hapus riwayat beban, input masuk, dan retur memakai event delegation.
- [x] Kontrol pagination riwayat memakai event delegation dengan action map terbatas.
- [x] Popup pesanan, lightbox foto, dan PIN laba memakai event delegation.
- [x] Kontrol pembayaran sebagian dan pelunasan terpilih memakai event delegation.
- [x] Penghapusan item pesanan dan koreksi stok dinamis memakai event delegation.
- [x] Kontrol naik/turun quantity pada edit transaksi memakai event delegation.
- [x] Aksi pilih vendor, detail kartu, edit, hapus, dan kembalikan transaksi memakai event delegation.
- [x] Aksi pelunasan individual/vendor, hapus pembayaran, dan pembayaran sebagian memakai event delegation.
- [x] Seluruh inline event handler pada `index.html` sudah dipindahkan ke event delegation.
- [x] Query daftar pesanan aktif dipindahkan ke external repository; query khusus validasi stok dan Payroll tetap ditandai sebagai boundary integrasi.
- [x] Sinkronisasi source module ke `index.html` diverifikasi idempotent.
- [x] Seluruh 27 blok JavaScript inline lolos pemeriksaan sintaks statis.
- [x] Test suite penuh menjalankan 23 unit test; smoke browser tertahan oleh pembatasan sandbox pada binding port.
- [x] Quality check otomatis dibuat untuk memastikan 0 inline handler dan validasi sintaks inline script.
- [x] Quality check diperluas untuk semua atribut event inline, termasuk fallback gambar dan penutupan popup.
- [x] Query riwayat besar memakai chunked range di repository dan pagination di UI; page size divalidasi agar aman.
