const fs = require("fs");
const path = require("path");
const express = require("express");
const { z } = require("zod");
const { query } = require("../lib/db");
const { apiOk, apiError, getClientIp, requireApiRoles } = require("../lib/auth");
const {
  STATION_CODE_REGEX,
  validateQrSchema,
  isOutsideOperationalHours,
  formatZodErrors,
} = require("../lib/validators");
const { getStageMode, setStageMode, syncOverdueLoans } = require("../lib/domain-helpers");
const { getOrRotateStationQr } = require("../lib/qr-service");
const { checkRateLimit, recordRateLimitHit } = require("../lib/rate-limit");
const { realtimeBus, broadcastEvent } = require("../lib/realtime");
const { getUploadDir } = require("../lib/watermark");

const router = express.Router();

// GET /api/stations
router.get("/stations", async (_req, res) => {
  try {
    const stageMode = await getStageMode();
    const result = await query(
      `SELECT s.code, s.name, s.latitude, s.longitude, s.is_trial_active, s.is_iot_enabled, s.tablet_status,
              SUM(CASE WHEN b.status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_count
       FROM stations s
       LEFT JOIN bikes b ON b.current_station_code = s.code
       GROUP BY s.code
       ORDER BY s.code ASC`
    );
    const stations = result.rows.map((r) => ({
      ...r,
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      is_trial_active: Boolean(r.is_trial_active),
      is_iot_enabled: Boolean(r.is_iot_enabled),
      available_count: Number(r.available_count || 0),
    }));
    return apiOk(res, { stage_mode: stageMode, stations });
  } catch (err) {
    console.error("[GET /api/stations]", err);
    return apiError(res, "Gagal memuat daftar pos sepeda.", 500);
  }
});

// GET & POST /api/stations/:code/qr
router.get("/stations/:code/qr", requireApiRoles(["PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const stationCode = String(req.params.code || "").toUpperCase();
  if (!STATION_CODE_REGEX.test(stationCode)) return apiError(res, "Kode pos tidak valid (P1–P9).", 400);

  const st = await query(`SELECT code, name, is_trial_active FROM stations WHERE code = ?`, [stationCode]);
  if (!st.rows[0]) return apiError(res, "Pos tidak ditemukan.", 404);

  const qr = await getOrRotateStationQr(stationCode, false);
  return apiOk(res, { station: { ...st.rows[0], is_trial_active: Boolean(st.rows[0].is_trial_active) }, qr });
});

router.post("/stations/:code/qr", requireApiRoles(["PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const stationCode = String(req.params.code || "").toUpperCase();
  if (!STATION_CODE_REGEX.test(stationCode)) return apiError(res, "Kode pos tidak valid (P1–P9).", 400);
  const qr = await getOrRotateStationQr(stationCode, true);
  return apiOk(res, { qr });
});

// POST /api/qr/validate
router.post("/qr/validate", requireApiRoles(["MAHASISWA", "ADMIN_MEKANIK"]), async (req, res) => {
  const user = req.actor;
  try {
    const rateKey = `qr-fail:${user.id}:${getClientIp(req)}`;
    const rateCheck = checkRateLimit(rateKey, 5, 60_000);
    if (!rateCheck.allowed) {
      return apiError(
        res,
        `Terlalu banyak percobaan token QR gagal (maks 5x/menit). Coba lagi dalam ${rateCheck.retryAfterSec} detik.`,
        429
      );
    }

    if (user.account_status === "SUSPENDED") {
      return apiError(
        res,
        `Akun Anda sedang ditangguhkan (SUSPENDED). Alasan: ${
          user.suspended_reason || "Pelanggaran pengembalian."
        } Silakan selesaikan klarifikasi di Bagian Kemahasiswaan/Admisi UMY.`,
        403
      );
    }

    const parsed = validateQrSchema.safeParse(req.body);
    if (!parsed.success) {
      recordRateLimitHit(rateKey, 60_000);
      const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
      return apiError(res, message, 400, fieldErrors);
    }

    const { token_code } = parsed.data;
    const tokenRes = await query(
      `SELECT t.station_code, t.is_used, (t.expires_at <= NOW()) AS expired, t.expires_at,
              s.name AS station_name, s.is_trial_active
       FROM station_qr_tokens t
       JOIN stations s ON s.code = t.station_code
       WHERE t.token_code = ?`,
      [token_code]
    );
    const tok = tokenRes.rows[0];
    if (!tok) {
      recordRateLimitHit(rateKey, 60_000);
      return apiError(res, "Kode token QR tidak dikenali. Periksa kembali layar pos.", 400, {
        token_code: "Token tidak ditemukan.",
      });
    }
    if (tok.is_used) {
      recordRateLimitHit(rateKey, 60_000);
      return apiError(
        res,
        "Token QR sudah pernah dipakai (Single-Use Nonce). Silakan pindai QR terbaru di layar pos.",
        409
      );
    }
    if (tok.expired) {
      recordRateLimitHit(rateKey, 60_000);
      return apiError(res, "Token kedaluwarsa, silakan pindai QR terbaru di layar pos.", 410);
    }

    const stageMode = await getStageMode();
    if (stageMode === "TAHAP_1" && !tok.is_trial_active) {
      return apiError(
        res,
        `Pos ${tok.station_code} (${tok.station_name}) belum aktif pada Tahap 1 (Uji Coba 2 Pos: P1 Gedung F & P2 Perpustakaan).`,
        403
      );
    }

    await syncOverdueLoans();
    const activeLoanRes = await query(
      `SELECT l.id, l.trx_code, l.status, b.unit_code, l.start_station_code, l.borrowed_at
       FROM loans l
       JOIN bikes b ON b.id = l.bike_id
       WHERE l.user_id = ? AND l.status IN ('ACTIVE', 'OVERDUE', 'PENDING_VERIFICATION')
       LIMIT 1`,
      [user.id]
    );
    const activeLoan = activeLoanRes.rows[0] || null;
    if (activeLoan && activeLoan.status === "PENDING_VERIFICATION") {
      return apiError(
        res,
        `Transaksi ${activeLoan.trx_code} masih menunggu verifikasi fisik foto oleh satpam pos. Peminjaman baru dikunci sementara.`,
        409
      );
    }

    if (activeLoan) {
      return apiOk(res, {
        mode: "RETURN",
        token_code,
        station: { code: tok.station_code, name: tok.station_name },
        active_loan: activeLoan,
        outside_operational_hours: isOutsideOperationalHours(),
      });
    }

    const activeStationsRes = await query(
      `SELECT code, name, is_trial_active FROM stations
       WHERE (? = 'TAHAP_2' OR is_trial_active = 1)
       ORDER BY code ASC`,
      [stageMode]
    );
    const allBikesRes = await query(
      `SELECT id, unit_code, current_station_code, status FROM bikes
       WHERE status = 'AVAILABLE'
       ORDER BY current_station_code ASC, unit_code ASC`
    );
    const bikesByStation = {};
    for (const st of activeStationsRes.rows) {
      bikesByStation[st.code] = [];
    }
    for (const b of allBikesRes.rows) {
      if (bikesByStation[b.current_station_code]) {
        bikesByStation[b.current_station_code].push({ id: b.id, unit_code: b.unit_code, status: b.status });
      }
    }

    return apiOk(res, {
      mode: "BORROW",
      token_code,
      station: { code: tok.station_code, name: tok.station_name },
      available_stations: activeStationsRes.rows,
      available_bikes: bikesByStation[tok.station_code] || [],
      available_bikes_by_station: bikesByStation,
      outside_operational_hours: isOutsideOperationalHours(),
    });
  } catch (err) {
    console.error("[POST /api/qr/validate]", err);
    return apiError(res, "Gagal memvalidasi token QR.", 500);
  }
});

// GET & PATCH /api/system/mode
router.get("/system/mode", async (_req, res) => {
  const stage_mode = await getStageMode();
  return apiOk(res, { stage_mode });
});

router.patch("/system/mode", requireApiRoles(["ADMIN_MEKANIK"]), async (req, res) => {
  const parsed = z.object({ stage_mode: z.enum(["TAHAP_1", "TAHAP_2"]) }).safeParse(req.body);
  if (!parsed.success) return apiError(res, "Mode tahap harus TAHAP_1 atau TAHAP_2.", 400);
  await setStageMode(parsed.data.stage_mode);
  broadcastEvent("STAGE_MODE_CHANGED", { stage_mode: parsed.data.stage_mode });
  return apiOk(res, { stage_mode: parsed.data.stage_mode });
});

// GET /api/events (SSE Real-Time Stream)
router.get("/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const send = (event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  send({ type: "CONNECTED", timestamp: new Date().toISOString() });
  realtimeBus.on("tapride_event", send);

  const keepAlive = setInterval(() => {
    res.write(": keepalive\n\n");
  }, 20_000);

  req.on("close", () => {
    clearInterval(keepAlive);
    realtimeBus.off("tapride_event", send);
  });
});

// GET /api/uploads/:filename
router.get("/uploads/:filename", (req, res) => {
  const safeName = path.basename(req.params.filename || "");
  if (safeName === "sample-watermark.svg") {
    const svg = `<svg width="640" height="400" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e6f4ec"/><stop offset="100%" stop-color="#c9e6d5"/></linearGradient></defs>
      <rect width="640" height="400" fill="url(#bg)"/>
      <circle cx="220" cy="215" r="56" fill="none" stroke="#136a46" stroke-width="10"/>
      <circle cx="420" cy="215" r="56" fill="none" stroke="#136a46" stroke-width="10"/>
      <polyline points="220,215 300,145 395,145 420,215 310,215 220,215" fill="none" stroke="#104530" stroke-width="8" stroke-linejoin="round"/>
      <text x="320" y="65" text-anchor="middle" fill="#104530" font-family="Arial, sans-serif" font-size="22" font-weight="bold">BUKTI PARKIR RAK POS P2 (LIVE CAMERA)</text>
      <rect x="0" y="315" width="640" height="85" fill="rgba(16, 69, 48, 0.9)"/>
      <text x="20" y="342" fill="#7cd9ad" font-family="Arial, sans-serif" font-size="13" font-weight="bold">TAPRIDE UMY • AUTO-WATERMARK SERVER (LIVE CAMERA)</text>
      <text x="20" y="366" fill="#ffffff" font-family="Arial, sans-serif" font-size="13" font-weight="bold">2026-12-18 14:22:10 WIB  |  POS: P2 Perpustakaan &amp; Admisi</text>
      <text x="20" y="388" fill="#d6f5e3" font-family="Arial, sans-serif" font-size="12">UNIT: UMY . 025  |  NIM: 20240140034  |  TRX-20261218-0007</text>
    </svg>`;
    res.setHeader("Content-Type", "image/svg+xml");
    return res.send(svg);
  }

  const filePath = path.join(getUploadDir(), safeName);
  if (!fs.existsSync(filePath)) return apiError(res, "Berkas foto tidak ditemukan.", 404);
  return res.sendFile(filePath);
});

module.exports = router;
