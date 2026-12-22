const express = require("express");
const { query, withTransaction } = require("../lib/db");
const { apiOk, apiError, getClientIp, requireApiRoles } = require("../lib/auth");
const {
  borrowLoanSchema,
  returnQrSchema,
  returnPhotoSchema,
  verifyLoanSchema,
  haversineMeters,
  isOutsideOperationalHours,
  formatZodErrors,
} = require("../lib/validators");
const { generateNextTrxCode, getStageMode, syncOverdueLoans } = require("../lib/domain-helpers");
const { consumeSingleUseToken } = require("../lib/qr-service");
const { validateAndWatermarkPhoto } = require("../lib/watermark");
const { checkRateLimit, recordRateLimitHit, resetRateLimit } = require("../lib/rate-limit");
const { broadcastEvent } = require("../lib/realtime");

const router = express.Router();

// GET /api/loans
router.get("/", requireApiRoles(["MAHASISWA", "PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const user = req.actor;
  try {
    await syncOverdueLoans();
    const statusFilter = String(req.query.status || "");
    const stationFilter = String(req.query.station || "");
    const search = String(req.query.search || "").trim().toLowerCase();
    const overdueOnly = req.query.overdue === "true";
    const dateFrom = String(req.query.date_from || "").trim();
    const dateTo = String(req.query.date_to || "").trim();

    const conditions = [];
    const params = [];

    if (user.role === "MAHASISWA") {
      conditions.push(`l.user_id = ?`);
      params.push(user.id);
    }
    if (statusFilter) {
      conditions.push(`l.status = ?`);
      params.push(statusFilter);
    }
    if (stationFilter) {
      conditions.push(`(l.start_station_code = ? OR l.end_station_code = ?)`);
      params.push(stationFilter, stationFilter);
    }
    if (overdueOnly) {
      conditions.push(`(l.is_overdue = 1 OR l.status = 'OVERDUE')`);
    }
    if (search) {
      const like = `%${search}%`;
      conditions.push(
        `(LOWER(l.trx_code) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.nim_or_nip) LIKE ? OR LOWER(b.unit_code) LIKE ?)`
      );
      params.push(like, like, like, like);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      conditions.push(`DATE(l.borrowed_at) >= ?`);
      params.push(dateFrom);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      conditions.push(`DATE(l.borrowed_at) <= ?`);
      params.push(dateTo);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await query(
      `SELECT l.*, u.full_name AS user_name, u.nim_or_nip AS user_nim, u.email AS user_email,
              b.unit_code, s1.name AS start_station_name, s2.name AS end_station_name
       FROM loans l
       JOIN users u ON u.id = l.user_id
       JOIN bikes b ON b.id = l.bike_id
       JOIN stations s1 ON s1.code = l.start_station_code
       LEFT JOIN stations s2 ON s2.code = l.end_station_code
       ${where}
       ORDER BY l.borrowed_at DESC
       LIMIT 200`,
      params
    );
    const loans = result.rows.map((r) => ({
      ...r,
      brake_confirmed: Boolean(r.brake_confirmed),
      location_soft_flag: Boolean(r.location_soft_flag),
      is_overdue: Boolean(r.is_overdue),
    }));
    return apiOk(res, { loans, outside_operational_hours: isOutsideOperationalHours() });
  } catch (err) {
    console.error("[GET /api/loans]", err);
    return apiError(res, "Gagal memuat data transaksi peminjaman.", 500);
  }
});

// POST /api/loans
router.post("/", requireApiRoles(["MAHASISWA", "ADMIN_MEKANIK"]), async (req, res) => {
  const startTime = Date.now();
  const user = req.actor;
  const rateKey = `qr-fail:${user.id}:${getClientIp(req)}`;
  const rateCheck = checkRateLimit(rateKey, 5, 60_000);
  if (!rateCheck.allowed) {
    return apiError(res, `Terlalu banyak percobaan token QR gagal. Coba lagi dalam ${rateCheck.retryAfterSec} detik.`, 429);
  }

  const parsed = borrowLoanSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }

  const { token_code, station_code: requestedStationCode, bike_id, borrow_method, latitude, longitude } = parsed.data;

  try {
    const outcome = await withTransaction(async (tx) => {
      const userRes = await tx.query(
        `SELECT id, full_name, nim_or_nip, account_status, suspended_reason FROM users WHERE id = ? FOR UPDATE`,
        [user.id]
      );
      const lockedUser = userRes.rows[0];
      if (!lockedUser) return { error: "Akun pengguna tidak ditemukan.", status: 404 };
      if (lockedUser.account_status === "SUSPENDED") {
        return {
          error: `Transaksi diblokir: Akun Anda berstatus SUSPENDED. Alasan: ${
            lockedUser.suspended_reason || "Pelanggaran verifikasi."
          } Silakan hubungi Bagian Kemahasiswaan/Admisi UMY.`,
          status: 403,
        };
      }

      const activeCheck = await tx.query(
        `SELECT trx_code, status FROM loans WHERE user_id = ? AND status IN ('ACTIVE', 'PENDING_VERIFICATION', 'OVERDUE') LIMIT 1`,
        [lockedUser.id]
      );
      if (activeCheck.rows[0]) {
        return {
          error: `Anda masih memiliki sesi peminjaman ${activeCheck.rows[0].trx_code} (${activeCheck.rows[0].status}). Selesaikan terlebih dahulu sebelum meminjam lagi.`,
          status: 409,
        };
      }

      const consumed = await consumeSingleUseToken(tx, token_code, lockedUser.id);
      if ("error" in consumed) {
        return { error: consumed.error, status: consumed.status, countRateLimit: true };
      }
      const stationCode = requestedStationCode || consumed.station_code;

      const stageMode = await getStageMode(tx);
      const stRes = await tx.query(
        `SELECT code, name, latitude, longitude, is_trial_active FROM stations WHERE code = ?`,
        [stationCode]
      );
      const station = stRes.rows[0];
      if (!station) return { error: "Pos tidak ditemukan.", status: 404 };
      if (stageMode === "TAHAP_1" && !station.is_trial_active) {
        return { error: `Pos ${station.code} (${station.name}) belum aktif di Tahap 1.`, status: 403 };
      }

      const bikeUpdate = await tx.query(
        `UPDATE bikes SET status = 'BORROWED', solenoid_state = 'UNLOCKED_ACTIVE', updated_at = NOW()
         WHERE id = ? AND current_station_code = ? AND status = 'AVAILABLE'`,
        [bike_id, stationCode]
      );
      if (bikeUpdate.rowCount === 0) {
        return {
          error: "Unit sepeda sudah tidak tersedia, sedang dipinjam orang lain, atau terkunci mekanik.",
          status: 409,
        };
      }
      const bikeSel = await tx.query(`SELECT id, unit_code FROM bikes WHERE id = ?`, [bike_id]);
      const bike = bikeSel.rows[0];

      let locationSoftFlag = 0;
      let locationFlagNote = null;
      if (typeof latitude === "number" && typeof longitude === "number") {
        const dist = haversineMeters(latitude, longitude, Number(station.latitude), Number(station.longitude));
        if (dist > 50) {
          locationSoftFlag = 1;
          locationFlagNote = `Jarak GPS ${dist} meter dari titik pos ${station.code} (> 50m, audit non-pemblokir).`;
        }
      } else {
        locationSoftFlag = 1;
        locationFlagNote = "GPS perangkat tidak aktif/izin ditolak (audit non-pemblokir).";
      }

      const trxCode = await generateNextTrxCode(tx);
      const processMs = Math.max(850, Date.now() - startTime);
      const ins = await tx.query(
        `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, borrow_method, brake_confirmed, status, borrow_lat, borrow_lng, location_soft_flag, location_flag_note, borrowed_at, is_overdue, process_ms)
         VALUES (?, ?, ?, ?, ?, 1, 'ACTIVE', ?, ?, ?, ?, NOW(), 0, ?)`,
        [trxCode, lockedUser.id, bike.id, stationCode, borrow_method, latitude ?? null, longitude ?? null, locationSoftFlag, locationFlagNote, processMs]
      );
      const loanSel = await tx.query(`SELECT * FROM loans WHERE id = ?`, [ins.insertId]);

      return { loan: loanSel.rows[0], bike, station, user: lockedUser, locationSoftFlag: Boolean(locationSoftFlag), locationFlagNote };
    });

    if ("error" in outcome) {
      if (outcome.countRateLimit) recordRateLimitHit(rateKey, 60_000);
      return apiError(res, outcome.error, outcome.status);
    }

    resetRateLimit(rateKey);
    broadcastEvent(
      "LOAN_CREATED",
      {
        trx_code: outcome.loan.trx_code,
        user_name: outcome.user.full_name,
        user_nim: outcome.user.nim_or_nip,
        unit_code: outcome.bike.unit_code,
        station_code: outcome.station.code,
        action_label: "PEMINJAMAN",
        location_soft_flag: outcome.locationSoftFlag,
        location_flag_note: outcome.locationFlagNote,
      },
      outcome.station.code
    );
    broadcastEvent("QR_ROTATED", { station_code: outcome.station.code }, outcome.station.code);

    return apiOk(
      res,
      {
        loan: outcome.loan,
        unit_code: outcome.bike.unit_code,
        station_name: outcome.station.name,
        outside_operational_hours: isOutsideOperationalHours(),
      },
      201
    );
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY" || err?.errno === 1062) {
      return apiError(res, "Transaksi ditolak oleh constraint database: pinjaman ganda atau unit sedang dipinjam.", 409);
    }
    console.error("[POST /api/loans]", err);
    return apiError(res, "Gagal memproses peminjaman sepeda.", 500);
  }
});

// POST /api/loans/return-qr
router.post("/return-qr", requireApiRoles(["MAHASISWA", "ADMIN_MEKANIK"]), async (req, res) => {
  const user = req.actor;
  const rateKey = `qr-fail:${user.id}:${getClientIp(req)}`;
  const rateCheck = checkRateLimit(rateKey, 5, 60_000);
  if (!rateCheck.allowed) {
    return apiError(res, `Terlalu banyak percobaan token QR gagal. Coba lagi dalam ${rateCheck.retryAfterSec} detik.`, 429);
  }

  const parsed = returnQrSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }
  const { token_code, return_method } = parsed.data;

  try {
    const outcome = await withTransaction(async (tx) => {
      const loanRes = await tx.query(
        `SELECT l.id, l.trx_code, l.bike_id, l.start_station_code, l.borrowed_at,
                s1.name AS start_station_name, b.unit_code, b.status AS bike_status
         FROM loans l
         JOIN bikes b ON b.id = l.bike_id
         JOIN stations s1 ON s1.code = l.start_station_code
         WHERE l.user_id = ? AND l.status IN ('ACTIVE', 'OVERDUE')
         FOR UPDATE`,
        [user.id]
      );
      const activeLoan = loanRes.rows[0];
      if (!activeLoan) return { error: "Anda tidak memiliki peminjaman aktif yang perlu dikembalikan.", status: 404 };

      const consumed = await consumeSingleUseToken(tx, token_code, user.id);
      if ("error" in consumed) return { error: consumed.error, status: consumed.status, countRateLimit: true };
      const stationCode = consumed.station_code;

      const stageMode = await getStageMode(tx);
      const stRes = await tx.query(`SELECT code, name, is_trial_active FROM stations WHERE code = ?`, [stationCode]);
      const station = stRes.rows[0];
      if (!station) return { error: "Pos tidak ditemukan.", status: 404 };
      if (stageMode === "TAHAP_1" && !station.is_trial_active) {
        return { error: `Pos ${station.code} (${station.name}) belum aktif pada Tahap 1.`, status: 403 };
      }

      await tx.query(
        `UPDATE loans SET end_station_code = ?, return_method = ?, status = 'COMPLETED', returned_at = NOW()
         WHERE id = ?`,
        [stationCode, return_method, activeLoan.id]
      );
      const updSel = await tx.query(`SELECT * FROM loans WHERE id = ?`, [activeLoan.id]);

      let bikeReady = false;
      if (activeLoan.bike_status !== "MAINTENANCE_LOCKED") {
        await tx.query(
          `UPDATE bikes SET current_station_code = ?, status = 'AVAILABLE', solenoid_state = 'LOCKED_12V', updated_at = NOW() WHERE id = ?`,
          [stationCode, activeLoan.bike_id]
        );
        bikeReady = true;
      } else {
        await tx.query(`UPDATE bikes SET current_station_code = ?, updated_at = NOW() WHERE id = ?`, [
          stationCode,
          activeLoan.bike_id,
        ]);
      }

      return {
        loan: updSel.rows[0],
        station,
        startStationCode: activeLoan.start_station_code,
        startStationName: activeLoan.start_station_name,
        unitCode: activeLoan.unit_code,
        bikeReady,
      };
    });

    if ("error" in outcome) {
      if (outcome.countRateLimit) recordRateLimitHit(rateKey, 60_000);
      return apiError(res, outcome.error, outcome.status);
    }

    resetRateLimit(rateKey);
    broadcastEvent(
      "LOAN_RETURNED",
      {
        trx_code: outcome.loan.trx_code,
        user_name: user.full_name,
        user_nim: user.nim_or_nip,
        unit_code: outcome.unitCode,
        station_code: outcome.station.code,
        action_label: "PENGEMBALIAN",
      },
      outcome.station.code
    );
    broadcastEvent("QR_ROTATED", { station_code: outcome.station.code }, outcome.station.code);

    const borrowedMs = new Date(outcome.loan.borrowed_at).getTime();
    const returnedMs = new Date(outcome.loan.returned_at).getTime();
    const durationMinutes = Math.max(1, Math.round((returnedMs - borrowedMs) / 60_000));

    return apiOk(res, {
      loan: outcome.loan,
      unit_code: outcome.unitCode,
      station_name: outcome.station.name,
      receipt: {
        receipt_code: `BUKTI-${outcome.loan.trx_code}`,
        trx_code: outcome.loan.trx_code,
        user_name: user.full_name,
        user_nim: user.nim_or_nip,
        unit_code: outcome.unitCode,
        start_station: `${outcome.startStationCode} — ${outcome.startStationName}`,
        end_station: `${outcome.station.code} — ${outcome.station.name}`,
        borrowed_at: outcome.loan.borrowed_at,
        returned_at: outcome.loan.returned_at,
        duration_minutes: durationMinutes,
        return_method,
        bike_status_label: outcome.bikeReady
          ? "READY / SIAP DIPAKAI KEMBALI (AVAILABLE)"
          : "DIKUNCI MEKANIK (PERLU PERBAIKAN)",
      },
    });
  } catch (err) {
    console.error("[POST /api/loans/return-qr]", err);
    return apiError(res, "Gagal memproses pengembalian via QR.", 500);
  }
});

// POST /api/loans/return-photo
router.post("/return-photo", requireApiRoles(["MAHASISWA", "ADMIN_MEKANIK"]), async (req, res) => {
  const user = req.actor;
  const parsed = returnPhotoSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }
  const { station_code, photo_base64 } = parsed.data;

  try {
    const outcome = await withTransaction(async (tx) => {
      const loanRes = await tx.query(
        `SELECT l.id, l.trx_code, l.bike_id, b.unit_code
         FROM loans l JOIN bikes b ON b.id = l.bike_id
         WHERE l.user_id = ? AND l.status IN ('ACTIVE', 'OVERDUE')
         FOR UPDATE`,
        [user.id]
      );
      const activeLoan = loanRes.rows[0];
      if (!activeLoan) return { error: "Anda tidak memiliki peminjaman aktif untuk dikembalikan.", status: 404 };

      const stageMode = await getStageMode(tx);
      const stRes = await tx.query(`SELECT code, name, is_trial_active FROM stations WHERE code = ?`, [station_code]);
      const station = stRes.rows[0];
      if (!station) return { error: "Pos tidak ditemukan.", status: 404 };
      if (stageMode === "TAHAP_1" && !station.is_trial_active) {
        return { error: `Pos ${station.code} (${station.name}) belum aktif pada Tahap 1.`, status: 403 };
      }

      let watermarked;
      try {
        watermarked = await validateAndWatermarkPhoto({
          photoBase64: photo_base64,
          stationCode: station.code,
          stationName: station.name,
          unitCode: activeLoan.unit_code,
          userNim: user.nim_or_nip,
          trxCode: activeLoan.trx_code,
        });
      } catch (imgErr) {
        return { error: imgErr.message || "Foto bukti tidak valid.", status: 400 };
      }

      const dupHash = await tx.query(`SELECT trx_code FROM loans WHERE return_photo_hash = ? LIMIT 1`, [
        watermarked.photoHash,
      ]);
      if (dupHash.rows[0]) {
        return {
          error: "Foto ini terdeteksi identik dengan bukti pengembalian sebelumnya (Anti-Replay Hash).",
          status: 409,
        };
      }

      await tx.query(
        `UPDATE loans
         SET end_station_code = ?, return_method = 'LIVE_PHOTO', status = 'PENDING_VERIFICATION',
             return_photo_url = ?, return_photo_hash = ?,
             return_submitted_at = NOW(), verification_deadline_at = DATE_ADD(NOW(), INTERVAL 20 MINUTE)
         WHERE id = ?`,
        [station.code, watermarked.photoUrl, watermarked.photoHash, activeLoan.id]
      );
      const updSel = await tx.query(`SELECT * FROM loans WHERE id = ?`, [activeLoan.id]);

      await tx.query(
        `UPDATE bikes
         SET current_station_code = ?,
             status = CASE WHEN status = 'MAINTENANCE_LOCKED' THEN 'MAINTENANCE_LOCKED' ELSE 'PENDING_VERIFICATION' END,
             updated_at = NOW()
         WHERE id = ?`,
        [station.code, activeLoan.bike_id]
      );

      return { loan: updSel.rows[0], station, unitCode: activeLoan.unit_code, watermarkedAtWib: watermarked.watermarkedAtWib };
    });

    if ("error" in outcome) return apiError(res, outcome.error, outcome.status);

    broadcastEvent(
      "LOAN_PENDING_PHOTO",
      {
        trx_code: outcome.loan.trx_code,
        user_name: user.full_name,
        user_nim: user.nim_or_nip,
        unit_code: outcome.unitCode,
        station_code: outcome.station.code,
      },
      outcome.station.code
    );

    return apiOk(res, {
      loan: outcome.loan,
      watermarked_at_wib: outcome.watermarkedAtWib,
      message:
        "Foto ber-watermark server diterima. Status transaksi PENDING VERIFICATION hingga petugas mengecek fisik unit di rak (SLA 15–30 menit).",
    });
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY" || err?.errno === 1062) {
      return apiError(res, "Foto duplikat terdeteksi oleh constraint anti-replay database.", 409);
    }
    console.error("[POST /api/loans/return-photo]", err);
    return apiError(res, "Gagal memproses foto pengembalian.", 500);
  }
});

// POST /api/loans/:id/verify
router.post("/:id/verify", requireApiRoles(["PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const petugas = req.actor;
  const loanId = Number(req.params.id);
  if (!Number.isInteger(loanId) || loanId <= 0) return apiError(res, "ID transaksi tidak valid.", 400);

  const parsed = verifyLoanSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }
  const { decision, rejection_reason } = parsed.data;

  try {
    const outcome = await withTransaction(async (tx) => {
      const loanRes = await tx.query(
        `SELECT l.id, l.trx_code, l.user_id, l.bike_id, l.status, l.end_station_code,
                b.unit_code, u.full_name AS user_name, u.nim_or_nip AS user_nim
         FROM loans l JOIN bikes b ON b.id = l.bike_id JOIN users u ON u.id = l.user_id
         WHERE l.id = ? FOR UPDATE`,
        [loanId]
      );
      const loan = loanRes.rows[0];
      if (!loan) return { error: "Transaksi tidak ditemukan.", status: 404 };
      if (loan.status !== "PENDING_VERIFICATION") {
        return { error: `Transaksi ${loan.trx_code} tidak dalam antrean verifikasi.`, status: 409 };
      }

      if (decision === "APPROVE") {
        await tx.query(
          `UPDATE loans SET status = 'COMPLETED', verified_by_petugas_id = ?, verified_at = NOW(), returned_at = NOW() WHERE id = ?`,
          [petugas.id, loan.id]
        );
        await tx.query(
          `UPDATE bikes
           SET status = CASE WHEN status = 'MAINTENANCE_LOCKED' THEN 'MAINTENANCE_LOCKED' ELSE 'AVAILABLE' END,
               solenoid_state = CASE WHEN status = 'MAINTENANCE_LOCKED' THEN 'MECHANIC_LOCKED' ELSE 'LOCKED_12V' END,
               updated_at = NOW()
           WHERE id = ?`,
          [loan.bike_id]
        );
        return { decision: "APPROVE", loan };
      }

      await tx.query(
        `UPDATE loans SET status = 'REJECTED_FRAUD', verified_by_petugas_id = ?, verified_at = NOW(), rejection_reason = ? WHERE id = ?`,
        [petugas.id, rejection_reason, loan.id]
      );
      await tx.query(
        `UPDATE users SET account_status = 'SUSPENDED', suspended_reason = ?, suspended_at = NOW() WHERE id = ?`,
        [`Penolakan verifikasi fisik ${loan.trx_code}: ${rejection_reason}`, loan.user_id]
      );
      await tx.query(
        `INSERT INTO audit_escalations (user_id, loan_id, reason, escalation_status)
         VALUES (?, ?, ?, 'SENT_TO_KEMAHASISWAAN')`,
        [
          loan.user_id,
          loan.id,
          `Verifikasi fisik ditolak oleh ${petugas.full_name} (${loan.trx_code}, unit ${loan.unit_code}): ${rejection_reason}`,
        ]
      );
      await tx.query(
        `UPDATE bikes SET status = 'MAINTENANCE_LOCKED', solenoid_state = 'MECHANIC_LOCKED', updated_at = NOW() WHERE id = ?`,
        [loan.bike_id]
      );
      return { decision: "REJECT", loan };
    });

    if ("error" in outcome) return apiError(res, outcome.error, outcome.status);

    broadcastEvent(
      outcome.decision === "APPROVE" ? "LOAN_VERIFIED" : "LOAN_REJECTED",
      { trx_code: outcome.loan.trx_code, unit_code: outcome.loan.unit_code, user_nim: outcome.loan.user_nim },
      outcome.loan.end_station_code || undefined
    );

    return apiOk(res, {
      decision: outcome.decision,
      trx_code: outcome.loan.trx_code,
      message:
        outcome.decision === "APPROVE"
          ? `Verifikasi fisik ${outcome.loan.trx_code} disetujui. Unit ${outcome.loan.unit_code} kembali siap pakai.`
          : `Verifikasi ${outcome.loan.trx_code} ditolak. Akun ${outcome.loan.user_nim} terkena Auto-Suspend & dieskalasi ke Kemahasiswaan.`,
    });
  } catch (err) {
    console.error("[POST /api/loans/:id/verify]", err);
    return apiError(res, "Gagal memproses verifikasi fisik.", 500);
  }
});

// POST /api/loans/:id/return-manual — Pengembalian langsung melalui Petugas Pos
router.post("/:id/return-manual", requireApiRoles(["PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const petugas = req.actor;
  const loanId = Number(req.params.id);
  if (!Number.isInteger(loanId) || loanId <= 0) return apiError(res, "ID transaksi tidak valid.", 400);

  const stationCode = String(req.body?.station_code || "").trim().toUpperCase();
  if (!/^P[1-9]$/.test(stationCode)) {
    return apiError(res, "Pilih pos pengembalian yang valid (P1–P9).", 400);
  }

  try {
    const outcome = await withTransaction(async (tx) => {
      const loanRes = await tx.query(
        `SELECT l.id, l.trx_code, l.bike_id, l.status, b.unit_code, b.status AS bike_status,
                u.full_name AS user_name, u.nim_or_nip AS user_nim
         FROM loans l
         JOIN bikes b ON b.id = l.bike_id
         JOIN users u ON u.id = l.user_id
         WHERE l.id = ?
         FOR UPDATE`,
        [loanId]
      );
      const loan = loanRes.rows[0];
      if (!loan) return { error: "Transaksi tidak ditemukan.", status: 404 };
      if (loan.status !== "ACTIVE" && loan.status !== "OVERDUE") {
        return { error: `Transaksi ${loan.trx_code} sudah tidak aktif (status: ${loan.status}).`, status: 409 };
      }

      const stRes = await tx.query(`SELECT code, name FROM stations WHERE code = ?`, [stationCode]);
      const station = stRes.rows[0];
      if (!station) return { error: "Pos pengembalian tidak ditemukan.", status: 404 };

      await tx.query(
        `UPDATE loans
         SET end_station_code = ?,
             return_method = 'MANUAL_PETUGAS',
             status = 'COMPLETED',
             verified_by_petugas_id = ?,
             verified_at = NOW(),
             returned_at = NOW()
         WHERE id = ?`,
        [station.code, petugas.id, loan.id]
      );

      if (loan.bike_status !== "MAINTENANCE_LOCKED") {
        await tx.query(
          `UPDATE bikes
           SET current_station_code = ?,
               status = 'AVAILABLE',
               solenoid_state = 'LOCKED_12V',
               updated_at = NOW()
           WHERE id = ?`,
          [station.code, loan.bike_id]
        );
      } else {
        await tx.query(`UPDATE bikes SET current_station_code = ?, updated_at = NOW() WHERE id = ?`, [
          station.code,
          loan.bike_id,
        ]);
      }

      return { loan, station };
    });

    if ("error" in outcome) return apiError(res, outcome.error, outcome.status);

    broadcastEvent(
      "LOAN_RETURNED",
      {
        trx_code: outcome.loan.trx_code,
        user_name: outcome.loan.user_name,
        user_nim: outcome.loan.user_nim,
        unit_code: outcome.loan.unit_code,
        station_code: outcome.station.code,
        action_label: `KEMBALI LEWAT PETUGAS (${petugas.full_name})`,
      },
      outcome.station.code
    );

    return apiOk(res, {
      trx_code: outcome.loan.trx_code,
      unit_code: outcome.loan.unit_code,
      message: `Transaksi ${outcome.loan.trx_code} (${outcome.loan.unit_code}) ditandai sudah dikembalikan lewat petugas ${petugas.full_name} di Pos ${outcome.station.code}. Unit kembali siap pakai.`,
    });
  } catch (err) {
    console.error("[POST /api/loans/:id/return-manual]", err);
    return apiError(res, "Gagal memproses pengembalian lewat petugas.", 500);
  }
});

module.exports = router;
