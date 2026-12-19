# TapRide UMY — Sistem Peminjaman Sepeda Kampus Berbasis Dynamic QR & Smart-Lock Modular (JS + EJS + MySQL Laragon)

Aplikasi web full-stack siap produksi untuk **Universitas Muhammadiyah Yogyakarta (UMY)** yang dibangun sepenuhnya dengan **Node.js, Express.js (JavaScript), EJS, Tailwind CSS (Mode Terang & Gelap), dan MySQL 8 InnoDB (Laragon)**.

---

## 1. Tech Stack & Arsitektur

- **Frontend**: **EJS** (`views/`) + **Vanilla JavaScript** (`public/js/`) + **Tailwind CSS** (tema hijau-putih UMY + Mode Gelap/Terang), `BarcodeDetector` + `jsQR` untuk pemindaian QR langsung via kamera.
- **Backend**: **Node.js + Express.js** (`server.js` & `routes/*.js`) dengan autentikasi **JWT HTTP-Only Cookie**, hashing `bcryptjs`, middleware **RBAC**, rate-limiter, validasi ketat **Zod**, server-side Auto-Watermark (`sharp`), dan **Server-Sent Events (SSE)** untuk sinkronisasi real-time.
- **Database SQL (ACID)**: **MySQL 8 InnoDB di Laragon** (`mysql2/promise`, `database/schema.sql`) lengkap dengan Foreign Keys, `CHECK` constraints, `SELECT ... FOR UPDATE`, dan **Generated Stored Column + UNIQUE KEY** (anti pinjaman ganda & anti rebutan unit di level database).

---

## 2. Cara Menjalankan di Laragon

1. **Nyalakan MySQL di Laragon**:
   - Buka aplikasi **Laragon** → klik **Start All** (pastikan service **MySQL** aktif di port `3306`).
2. **Konfigurasi `.env`**:
   ```env
   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=TekniInformasi24
   DB_NAME=tapride_umy
   PORT=3000
   ```
3. **Install, Seed & Jalankan**:
   ```bash
   npm install
   npm run db:seed
   npm start
   ```
   *(Database `tapride_umy` dan seluruh tabel di `database/schema.sql` dibuat otomatis saat `npm run db:seed` atau `npm start`.)*

4. Buka browser ke **http://localhost:3000/login** (atau cek tabel langsung di **HeidiSQL / phpMyAdmin** Laragon pada database `tapride_umy`).

### Perintah Tambahan
```bash
npm run dev               # Mode pengembangan (auto-reload)
npm run db:reset          # Reset & isi ulang seluruh data demo UMY
npm run test:validations  # Jalankan pengujian otomatis validasi & constraint MySQL
```

---

## 3. Daftar Lengkap Semua Akun Pengguna

Semua akun bawaan di bawah ini menggunakan password yang sama: **`TapRideUMY2026!`**

### A. Admin & Mekanik (`ADMIN_MEKANIK`)
| Nama | NIP | Email | Password | Akses |
|---|---|---|---|---|
| Nafis Spalanzani Indiarto | `19900101001` | `admin.tapride@umy.ac.id` | `TapRideUMY2026!` | Panel Admin (`/admin`), Tiket Mekanik, IoT, Manajemen Staf, & `/demo-sinkron` |

### B. Penjaga Pos / Satpam (`PETUGAS`)
| Nama | NIP | Email | Password | Penempatan |
|---|---|---|---|---|
| Bpk. Agus Santoso | `19850101001` | `agus.satpam@umy.ac.id` | `TapRideUMY2026!` | Konsol Petugas Pos (`/petugas`) — Pos P1 Gedung F (Teknik) |
| Bpk. Hendra Wijaya | `19870512002` | `hendra.satpam@umy.ac.id` | `TapRideUMY2026!` | Konsol Petugas Pos (`/petugas`) — Pos P2 Perpustakaan & Admisi |

### C. Mahasiswa (`MAHASISWA`)
| Nama | NIM | Email | Password | RFID KTM (Tahap 2) | Status Awal (Seed) |
|---|---|---|---|---|---|
| Bagas Pratama | `20240140013` | `bagas.pratama@mail.umy.ac.id` | `TapRideUMY2026!` | `KTM-UMY-0013` | `ACTIVE` — Siap pinjam |
| Siti Rahma | `20240140027` | `siti.rahma@mail.umy.ac.id` | `TapRideUMY2026!` | `KTM-UMY-0027` | `ACTIVE` — Sedang meminjam `UMY . 006` |
| Ahmad Fadil | `20240140034` | `ahmad.fadil@mail.umy.ac.id` | `TapRideUMY2026!` | `KTM-UMY-0034` | `ACTIVE` — Antrean verifikasi foto `UMY . 025` |
| Roni Saputra | `20240140191` | `roni.saputra@mail.umy.ac.id` | `TapRideUMY2026!` | `KTM-UMY-0191` | `SUSPENDED` (bisa dipulihkan Admin di tab Tiket & Akun) |
