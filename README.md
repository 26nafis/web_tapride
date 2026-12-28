<p align="center">
  <img src="assets/icon.svg" width="96" height="96" alt="Logo TapRide UMY">
</p>

# TapRide UMY — Aplikasi Web & PWA Peminjaman Sepeda Kampus

Sistem peminjaman sepeda kampus **TapRide UMY** berbasis **1 QR Dinamis Pos (30 detik & sekali pakai)** dan **Smart-Lock IoT modular (Tahap 2)**, dibangun sebagai **Web App & Progressive Web App (PWA)** yang bisa langsung di-install di Android, iOS, maupun Desktop.

Dirancang dengan **1 aplikasi terpadu** untuk **Mahasiswa** dan **Petugas Pos**: yang membedakan tampilan hanyalah **akun yang login**. Petugas pos tidak dapat menampilkan kode QR pos sebelum **disetujui (granted) oleh Admin melalui Panel Admin Web**.

---

## Arsitektur

| Komponen | Lokasi | Peran |
| :--- | :--- | :--- |
| **Core Engine & State** | `src/core/engine.ts`, `src/core/qr.ts`, `src/core/seed.ts` | Logika bisnis (login, anti-replay QR, validasi rem, verifikasi fisik, tiket mekanik, kontrol grant petugas admin-only) |
| **UI Web & PWA (React + TypeScript)** | `src/components/`, `src/styles/` | Tampilan Mahasiswa (`Cek Sepeda`, `Scan QR`, `Riwayat`), Konsol Petugas Pos, dan Panel Admin Web (`Akses Pos`, KPI, log, tiket mekanik, IoT) |
| **Serverless API (Vercel)** | `api/state.js`, `api/admin-auth.js`, `vercel.json` | Sinkronisasi state cloud (`/api/state`) dan autentikasi Admin (`/api/admin-auth` via Vercel Environment Variables) |
| **PWA Manifest & Service Worker** | `public/manifest.webmanifest`, `public/sw.js`, `public/icons/` | Installable Web App mode `standalone` di Chrome Android / Safari iOS / Desktop |
| **Logo Aplikasi** | `assets/icon.svg`, `public/assets/icon.svg`, `public/icons/` | Lambang sepeda putih geometris, sudut bidik QR & gelombang tap emas UMY (`#F7B800`) di atas perisai hijau tua UMY (`#014028` → `#0F5C3A`) |

---

## Install Sebagai Aplikasi (PWA)

1. Buka URL produksi (**`https://tapride-umy.vercel.app/`**) di Chrome Android / Safari iOS / Desktop.
2. Di Chrome Android: ketuk menu `⋮` → **Tambahkan ke layar utama / Install app**.
3. Di Safari iOS: ketuk ikon **Share** → **Add to Home Screen**.
4. TapRide UMY akan terpasang dengan ikon aplikasi dan berjalan full-screen (`standalone`) sama persis seperti tampilan web.

---

## Menjalankan & Build Lokal (PWA)

```powershell
npm install
npm run dev          # http://127.0.0.1:5173
npm run typecheck    # tsc --noEmit
npm test             # Vitest unit tests
npm run build        # Build produksi PWA di dist/
npm run demo:lan     # Server sinkron LAN port 4175
```

---

## Lisensi & Kontributor
Proyek ini dirilis di bawah lisensi **MIT** — lihat [`LICENSE`](LICENSE).

Kontributor: `kaiser-114` & `26nafis`.
