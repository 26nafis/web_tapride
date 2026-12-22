# TapRide UMY — Arsitektur Backend & Frontend Terpisah (JS + EJS + MySQL Laragon)

Struktur proyek di `E:\SEMESTER 5\TECHNOPREUNERSHIP\WEB`:

```text
WEB/
├── backend/       # Pure REST API + SSE + MySQL Laragon (Port 4000)
│   ├── server.js
│   ├── database/  # schema.sql & seed.js
│   ├── lib/       # db.js, auth.js, validators.js, qr-service.js, watermark.js, realtime.js
│   ├── routes/    # auth.js, stations.js, loans.js, tickets.js, admin.js, iot.js
│   ├── scripts/   # test-validations.js
│   └── uploads/   # Foto bukti pengembalian ber-watermark server
│
└── frontend/      # Pure Frontend EJS + Vanilla JS + Tailwind (Port 3000)
    ├── server.js  # EJS renderer + transparent reverse proxy /api/* -> Backend :4000
    ├── views/     # Semua template .ejs & partials
    └── public/    # css/app.css & js/ (app-common.js, mahasiswa.js, petugas.js, admin.js)
```

---

## Cara Menjalankan (2 Terminal)

Pastikan **MySQL Laragon** sudah aktif (`Start All`).

### Terminal 1 — Jalankan Backend (Port `4000`)
```powershell
cd "E:\SEMESTER 5\TECHNOPREUNERSHIP\WEB\backend"
npm install
npm run db:seed
npm start
```
Backend API aktif di: `http://localhost:4000/api/health`

### Terminal 2 — Jalankan Frontend (Port `3000`)
```powershell
cd "E:\SEMESTER 5\TECHNOPREUNERSHIP\WEB\frontend"
npm install
npm start
```
Buka aplikasi di browser: **http://localhost:3000/login**

---

## Daftar Akun Uji Coba (Password Semua Akun: `TapRideUMY2026!`)

- **Admin & Mekanik**: `admin.tapride@umy.ac.id` (Nafis Spalanzani Indiarto)
- **Petugas Pos P1**: `agus.satpam@umy.ac.id` (Bpk. Agus Santoso)
- **Petugas Pos P2**: `hendra.satpam@umy.ac.id` (Bpk. Hendra Wijaya)
- **Mahasiswa**: `bagas.pratama@mail.umy.ac.id`, `siti.rahma@mail.umy.ac.id`, `ahmad.fadil@mail.umy.ac.id`, `roni.saputra@mail.umy.ac.id`

---

## Deploy ke Vercel

1. **Environment Variables** di Vercel Project Settings → Environment Variables:
   - `DB_HOST` (host MySQL Cloud, mis. TiDB Cloud / Aiven — **bukan** `127.0.0.1`)
   - `DB_PORT` (mis. `4000` untuk TiDB Cloud atau `3306` / port Aiven)
   - `DB_USER`, `DB_PASSWORD`, `DB_NAME` (`tapride_umy`)
   - `DB_SSL=true`
   - `JWT_SECRET` (string acak min. 32 karakter)
2. **Push ke GitHub & Redeploy**:
   ```powershell
   git add .
   git commit -m "Add Vercel serverless config and split backend/frontend"
   git push
   ```
