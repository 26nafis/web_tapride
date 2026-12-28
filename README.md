<p align="center">
  <img src="assets/icon.svg" width="96" height="96" alt="Logo TapRide UMY">
</p>

# TapRide UMY — Aplikasi Android (Kotlin + Rust), Web Admin Vercel & PWA

Sistem peminjaman sepeda kampus **TapRide UMY** berbasis **1 QR Dinamis Pos (30 detik & sekali pakai)** dan **Smart-Lock IoT modular (Tahap 2)**.

Dirancang dengan **1 aplikasi terpadu** untuk **Mahasiswa** dan **Petugas Pos**: yang membedakan tampilan hanyalah **akun yang login**. Petugas pos tidak dapat menampilkan kode QR pos di HP-nya sebelum **disetujui (granted) oleh Admin melalui Web Control Panel di Vercel**.

---

## Arsitektur

| Komponen | Lokasi | Peran |
| :--- | :--- | :--- |
| **Core Engine & JNI (Rust)** | `rust/tapride-core`, `rust/tapride-jni` | Logika bisnis tunggal (login, anti-replay QR, validasi rem, verifikasi fisik, tiket mekanik, kontrol grant petugas admin-only) dikompilasi ke `libtapride_core.so` |
| **Aplikasi Android Native (Kotlin)** | `android/` | Jetpack Compose Material 3, CameraX + ZXing QR scanner/display, live photo return ber-watermark, Adaptive Icon custom logo TapRide UMY |
| **Web Admin Control Panel & Sync API** | `src/`, `api/state.js`, `vercel.json` | Panel kontrol Admin (tab **`Akses Pos`** untuk Grant/Ubah Pos/Cabut perangkat petugas, KPI, log, tiket mekanik, IoT), mode `Aplikasi HP`, `Demo Sinkron`, dan endpoint `/api/state` di Vercel |
| **PWA Android & Demo Statis** | `public/manifest.webmanifest`, `public/sw.js` | Bisa langsung di-install ke layar utama Android dari Chrome HTTPS (`GitHub Pages` / `Vercel`) |
| **Logo Aplikasi** | `assets/icon.svg`, `public/icons/`, `android/app/src/main/res/drawable/` | Lambang sepeda putih geometris, sudut bidik QR & gelombang tap emas UMY (`#F7B800`) di atas perisai hijau tua UMY (`#014028` → `#0F5C3A`) |

---

## Alur Login Tunggal & Grant Perangkat Pos

1. **Mahasiswa** (`@mail.umy.ac.id`) membuka aplikasi Android / PWA → langsung masuk ke layar Mahasiswa (`Cek Sepeda`, `Scan QR`, `Riwayat`, `Lapor Rem`).
2. **Calon Petugas Pos** (`@umy.ac.id` atau akun yang mengajukan perangkat lewat menu *Ajukan Perangkat Ini sebagai Pos Penjaga*) → masuk ke layar **Menunggu Persetujuan Admin Web**. **Kode QR pos masih terkunci.**
3. **Admin Kampus** membuka **Web Control Panel (Vercel)** → tab **`Akses Pos`** → memilih pos (`P1`–`P9`) → klik **`Grant Akses Pos`** (atau tambah langsung lewat email).
4. **HP Petugas Pos** otomatis membuka **Mode Perangkat Pos Penjaga** dengan tampilan QR dinamis besar khusus pos yang diberikan, antrean verifikasi foto fisik, daftar peminjaman aktif, dan riwayat.
5. Jika Admin menekan **`Cabut Akses`**, layar QR di perangkat petugas langsung terkunci kembali.

---

## Instalasi di HP Android

### Opsi 1 — Unduh APK Native (Kotlin + Rust)
1. Buka tab **Actions** pada repo GitHub `kaiser-114/tapride-umy`.
2. Pilih workflow **`Build Android APK (Kotlin + Rust JNI)`** terbaru yang berwarna hijau.
3. Unduh artifact **`TapRide-UMY-Android-APK`**, ekstrak, lalu install `app-debug.apk` di HP Android.

### Opsi 2 — Install Langsung via Chrome (PWA)
1. Buka URL produksi (**Vercel** atau **GitHub Pages** `https://kaiser-114.github.io/tapride-umy/?view=mobile`) di Chrome Android.
2. Ketuk menu Chrome `⋮` → **Tambahkan ke layar utama / Install app**.
3. Logo TapRide UMY akan muncul di home screen seperti aplikasi native.

---

## Menjalankan & Menguji Lokal

### Web / PWA & Admin Control Panel
```powershell
npm install
npm run dev          # http://127.0.0.1:5173
npm run typecheck    # tsc --noEmit
npm test             # Vitest unit tests
npm run build        # Build produksi dist/
```

Parameter URL cepat:
- `/?view=mobile` — Mode Aplikasi HP (Login Tunggal)
- `/?view=split` — Demo Sinkron (Mahasiswa + Petugas berdampingan)
- `/?view=admin` — Panel Admin Web (Kontrol Akses Pos)
- `/?view=officer` — Konsol Petugas Pos
- `/?view=student` — Aplikasi Mahasiswa
- Tambahkan `&phase=iot` untuk mode Tahap 2 (`Smart-Lock IoT + QR`) atau `&sync=https://DOMAIN-VERCEL` untuk sinkron cloud lintas perangkat.

### Server Sinkron LAN (Laptop + HP di 1 Wi-Fi)
```powershell
npm run build
npm run demo:lan     # Port 4175 + SSE real-time
```

### Rust Core Engine
```powershell
cargo test --manifest-path rust/Cargo.toml
```

### Prototipe Lama
Prototipe HTML awal tetap disimpan di [`public/legacy-prototype.html`](public/legacy-prototype.html).

---

## Lisensi & Kontributor
Proyek ini dirilis di bawah lisensi **MIT** — lihat [`LICENSE`](LICENSE).

Kontributor: `kaiser-114` & `26nafis`.
