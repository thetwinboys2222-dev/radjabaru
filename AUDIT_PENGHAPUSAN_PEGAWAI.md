# Audit penghapusan pegawai

**Repository:** `thetwinboys2222-dev/radjabaru`  
**Branch:** `main`  
**Commit audit:** `2f2c260`  
**Tanggal audit:** 2026-12-14

## Kesimpulan

Penghapusan pegawai **belum aman untuk diaktifkan**. Implementasi lama menghapus data berdasarkan nama, menjalankan banyak operasi delete secara paralel, dan tidak mengelola akun `app_access_accounts` secara terpadu.

Sebagai pengamanan langsung, `hapusPegawai()` sekarang berhenti sebelum membuka konfirmasi atau menjalankan operasi database. Tombol tersebut tidak dapat menghapus data melalui runtime Payroll.

## Implementasi lama yang diaudit

Implementasi lama berada di `payroll/js/app.js` dan disalin ke blok runtime inline `payroll/index.html`.

Alurnya adalah:

1. Mengambil nama dari dropdown pegawai.
2. Menghapus satu record `payroll_master` berdasarkan document ID lokal.
3. Membaca seluruh `payroll_input` dan menghapus record dengan `data.nama === nama`.
4. Membaca seluruh `payroll_pinjaman` dan menghapus record dengan `data.nama === nama`.
5. Membaca seluruh `payroll_bayar` dan menghapus record dengan `data.nama === nama`.
6. Membaca seluruh `tambahan` dan menghapus record dengan `data.nama === nama`.
7. Menjalankan seluruh operasi dengan `Promise.allSettled()`.
8. Membersihkan cache lokal untuk operasi yang dianggap berhasil.

## Temuan audit

| ID | Risiko | Tingkat | Temuan |
|---|---|---:|---|
| DEL-01 | Identitas salah | Kritis | Transaksi, pinjaman, pembayaran, dan tambahan dicocokkan menggunakan nama. Dua pegawai dengan nama sama dapat terkena penghapusan yang sama. |
| DEL-02 | Tidak atomik | Tinggi | Setiap tabel dihapus melalui request terpisah. Kegagalan di tengah proses dapat meninggalkan data parsial. |
| DEL-03 | Akun login tertinggal | Tinggi | Implementasi lama tidak menghapus atau menonaktifkan `app_access_accounts` dan tidak mencabut Auth user. |
| DEL-04 | Master dan transaksi tidak konsisten | Tinggi | `payroll_master` dihapus lebih dulu, sedangkan data transaksi dihapus berdasarkan nama. Kegagalan sebagian dapat membuat master hilang sementara transaksi masih ada. |
| DEL-05 | Tidak ada recovery | Tinggi | Tidak ada snapshot record, audit log, soft-delete, atau transaksi database yang dapat di-rollback. |
| DEL-06 | Cache bukan sumber kebenaran | Sedang | Cache lokal dibersihkan berdasarkan hasil request, tetapi tidak menyediakan jaminan bahwa seluruh data server sudah konsisten. |
| DEL-07 | Pemulihan ulang berbahaya | Sedang | Retry setelah kegagalan hanya mengulang pencarian berdasarkan nama dan dapat melanjutkan penghapusan tanpa verifikasi identitas. |
| DEL-08 | Tampilan memberi kesan aman | Sedang | Pesan lama menyatakan grafik historis aman, tetapi tidak ada jaminan formal bahwa seluruh relasi dan agregat tetap tersedia. |

## Tabel yang terdampak

Implementasi lama dapat menghapus record dari:

- `payroll_master`
- `payroll_input`
- `payroll_pinjaman`
- `payroll_bayar`
- `tambahan`

Implementasi lama tidak mengelola:

- `app_access_accounts`
- Auth user Payroll
- Auth user Inventory
- akun pasangan Inventory
- histori perubahan identitas pegawai

## Pengamanan yang sudah diterapkan

Pada `payroll/js/app.js` dan runtime inline `payroll/index.html`:

```javascript
window.hapusPegawai = async () => {
  showToast('Penghapusan pegawai dinonaktifkan sementara sampai flow akun dan rollback aman selesai dirancang.');
  return;
};
```

Guard ini berjalan sebelum pembacaan nama, sebelum konfirmasi, dan sebelum request delete. Dengan demikian, jalur UI Payroll tidak lagi dapat menjalankan penghapusan legacy.

## Desain yang diperlukan sebelum penghapusan diaktifkan kembali

### 1. Gunakan `account_id` atau `employee_id`

Setiap data payroll yang dimiliki pegawai harus memiliki identitas stabil. Nama hanya boleh digunakan sebagai tampilan atau pencarian bantu.

Record target harus divalidasi terhadap:

- `app_access_accounts.id`;
- `employee_id` pada `payroll_master.data`;
- `created_by` atau kolom kepemilikan pada transaksi;
- pasangan `account_id` pada project Inventory.

Jika ada lebih dari satu master atau ada data tanpa identitas stabil, proses harus berhenti dan meminta rekonsiliasi manual.

### 2. Gunakan soft-delete sebagai default

Tambahkan status nonaktif atau arsip pada akun dan master. Data transaksi historis tidak boleh langsung dihapus.

Contoh status yang diperlukan:

- akun: `active`, `disabled`, `archived`;
- master: `active`, `archived`;
- alasan pengarsipan;
- `archived_at`;
- `archived_by`.

### 3. Pisahkan penonaktifan akun dari retensi transaksi

Operasi standar seharusnya:

1. Menonaktifkan akun Payroll dan Inventory.
2. Mencabut atau menginvalidasi sesi Auth.
3. Mengarsipkan master pegawai.
4. Mempertahankan transaksi historis.
5. Menyimpan audit log.

Penghapusan fisik hanya boleh menjadi proses khusus dengan persetujuan terpisah.

### 4. Gunakan RPC atau Edge Function terkontrol

Jangan melakukan penghapusan multi-tabel dari browser dengan banyak request terpisah. Gunakan satu RPC atau Edge Function yang:

- memvalidasi Owner;
- menerima `account_id`, bukan nama;
- mengunci target dengan row lock;
- memeriksa jumlah master dan pasangan akun;
- menulis audit log;
- menjalankan perubahan dalam satu transaksi;
- mengembalikan hasil per tabel;
- menolak kondisi ambigu.

### 5. Tambahkan idempotensi dan recovery

Operasi harus memiliki `request_id` unik. Pengulangan request yang sama harus mengembalikan hasil sebelumnya, bukan menghapus ulang.

Sebelum perubahan, simpan snapshot minimal:

- account row;
- master row;
- jumlah dan ID transaksi terkait;
- status Auth yang relevan;
- actor Owner;
- timestamp;
- alasan perubahan.

### 6. Wajibkan konfirmasi eksplisit untuk penghapusan fisik

Jika penghapusan fisik tetap diperlukan, UI harus menampilkan identitas pegawai, `account_id`, jumlah record terdampak, dan daftar tabel. Owner harus mengetik ulang identitas atau kode konfirmasi.

## Hasil pemeriksaan repository

- Tidak ada SQL `DELETE` baru untuk penghapusan pegawai yang ditambahkan.
- Jalur `hapusPegawai()` sudah diguard dan tidak menjalankan delete.
- Runtime inline dan `payroll/js/app.js` identik.
- Fungsi delete lain untuk harga, pinjaman, pembayaran, dan master referensi tetap ada. Audit ini hanya memblokir penghapusan pegawai.
- Backup Payroll tidak disentuh.
- Database produksi tidak diubah.

## Status deployment terkait

Edge Function `radja-access` yang aktif saat audit:

- Payroll: `radja-access` v6.
- Inventory: `radja-access` v8.

Patch guard penghapusan berada di frontend Payroll dan sudah di-commit ke repository. Deployment Edge Function tidak diperlukan untuk guard ini.

## Rekomendasi keputusan

Pertahankan penghapusan pegawai dalam keadaan nonaktif. Implementasikan penonaktifan akun berbasis `account_id` dan arsip transaksi terlebih dahulu. Jangan mengaktifkan kembali delete fisik sebelum RPC transaksional, audit log, snapshot, dan prosedur recovery selesai diuji pada environment non-produksi.
