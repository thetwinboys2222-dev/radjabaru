# Audit penghapusan pegawai

**Repository:** `thetwinboys2222-dev/radjabaru`  
**Branch:** `main`  
**Tanggal audit:** 2026-12-14

## Kesimpulan

Penghapusan fisik pegawai tidak aman karena implementasi lama menghapus data berdasarkan nama, menjalankan banyak request delete secara paralel, dan tidak mengelola akun `app_access_accounts` secara terpadu.

Perbaikannya sekarang menggunakan **arsip dan penonaktifan berbasis `account_id`**. Akun Payroll dan Inventory dinonaktifkan, master Payroll diarsipkan, Auth user dicabut, dan transaksi historis dipertahankan.

## Risiko implementasi lama

| ID | Tingkat | Temuan |
|---|---:|---|
| DEL-01 | Kritis | Transaksi, pinjaman, pembayaran, dan tambahan dicocokkan dengan nama. Pegawai dengan nama sama dapat terkena operasi yang sama. |
| DEL-02 | Tinggi | Banyak tabel dihapus lewat request terpisah. Kegagalan di tengah proses menghasilkan data parsial. |
| DEL-03 | Tinggi | Akun login tidak dinonaktifkan dan Auth user tidak dicabut. |
| DEL-04 | Tinggi | Master dihapus lebih dulu, sedangkan transaksi dihapus berdasarkan nama. Master dan transaksi dapat menjadi tidak konsisten. |
| DEL-05 | Tinggi | Tidak ada snapshot, audit log, soft-delete, atau rollback. |
| DEL-06 | Sedang | Retry hanya mengulang pencarian berdasarkan nama. Retry dapat menghapus target yang salah. |

## Data yang terdampak oleh implementasi lama

Implementasi lama dapat menghapus:

- `payroll_master`
- `payroll_input`
- `payroll_pinjaman`
- `payroll_bayar`
- `tambahan`

Implementasi lama tidak mengelola:

- `app_access_accounts`
- Auth user Payroll
- Auth user Inventory
- histori perubahan identitas pegawai

## Solusi production yang diterapkan

### Frontend

`hapusPegawai()` pada `payroll/js/app.js` dan runtime inline `payroll/index.html` sekarang:

1. Membaca daftar akun Owner.
2. Mencocokkan pegawai dengan akun berdasarkan nama tampilan.
3. Mengambil `account_id` dari `app_access_accounts`.
4. Meminta konfirmasi dengan label **Nonaktifkan**.
5. Memanggil action `archive-employee` pada Payroll dan Inventory.
6. Menampilkan error jika salah satu project gagal.
7. Tidak menghapus transaksi.

### Backend

Action Owner `archive-employee` pada `supabase/functions/radja-access/index.ts`:

- memvalidasi session Owner;
- hanya menerima akun dengan role `employee`;
- mencari master Payroll berdasarkan `employee_id`;
- menggunakan fallback nama hanya jika tidak ada identity link dan hanya satu master yang cocok;
- menandai master dengan `archived: true` dan `archived_at`;
- mengubah status akun menjadi `rejected`, yaitu status nonaktif yang sudah tersedia pada schema produksi;
- mencabut Auth user dengan ban duration panjang;
- mengembalikan `transactions_deleted: 0`.

Status `rejected` dipakai sebagai status nonaktif karena sudah tersedia pada schema produksi. Tidak diperlukan migration schema baru.

## Perilaku jika terjadi kegagalan lintas project

Client memanggil Payroll dan Inventory dengan `Promise.allSettled()`. Jika salah satu gagal, pesan error menyatakan bahwa akun mungkin sudah dinonaktifkan sebagian dan transaksi tidak dihapus.

Operasi tidak melakukan rollback otomatis dengan delete. Owner harus memeriksa status kedua project dan mengulangi action dengan `account_id` yang sama.

## Temuan lain

- Penghapusan fisik transaksi tidak lagi dipanggil oleh `hapusPegawai()`.
- Fungsi delete lain untuk harga, pinjaman, pembayaran, dan master referensi tetap ada. Fungsi-fungsi tersebut berada di luar scope arsip pegawai.
- Runtime inline dan `payroll/js/app.js` sudah disamakan.
- Build Edge Function berhasil setelah action `archive-employee` ditambahkan.
- Database produksi dan backup Payroll belum diubah.

## Deployment

Versi Edge Function yang aktif saat audit awal:

- Payroll: `radja-access` v6.
- Inventory: `radja-access` v8.

Action `archive-employee` pada commit terbaru perlu dideploy ke kedua project sebelum tombol **Nonaktifkan** digunakan di production. Deployment Edge Function tidak mengubah data tabel, tetapi mengganti kode backend yang aktif.

## Keputusan operasional

Gunakan **Nonaktifkan dan arsipkan**, bukan hapus fisik. Transaksi historis harus dipertahankan. Penghapusan fisik hanya boleh dibuat sebagai proses terpisah setelah ada snapshot, audit log, RPC transaksional, dan prosedur recovery yang diuji.
