const express = require("express");
const { withTransaction } = require("../lib/db");
const { apiOk, apiError } = require("../lib/auth");
const { iotTapKtmSchema, formatZodErrors } = require("../lib/validators");
const { generateNextTrxCode, getStageMode } = require("../lib/domain-helpers");
const { broadcastEvent } = require("../lib/realtime");

const router = express.Router();

router.post("/tap-ktm", async (req, res) => {
  const startTime = Date.now();
  const parsed = iotTapKtmSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }
  const { rfid_uid, station_code, bike_unit_code, brake_confirmed } = parsed.data;

  try {
    const outcome = await withTransaction(async (tx) => {
      const stageMode = await getStageMode(tx);
      if (stageMode !== "TAHAP_2") {
        return {
          error: "Tap KTM RFID hanya aktif pada Tahap 2 (Smart-Lock IoT + QR). Aktifkan Tahap 2 atau gunakan Scan QR.",
          status: 403,
        };
      }

      const stRes = await tx.query(`SELECT code, name, is_iot_enabled FROM stations WHERE code = ?`, [station_code]);
      const station = stRes.rows[0];
      if (!station) return { error: "Pos tidak ditemukan.", status: 404 };
      if (!station.is_iot_enabled) {
        return { error: `Pos ${station.code} (${station.name}) belum dilengkapi kit Smart-Lock IoT.`, status: 403 };
      }

      const uRes = await tx.query(
        `SELECT id, full_name, nim_or_nip, account_status, suspended_reason FROM users WHERE rfid_uid = ? FOR UPDATE`,
        [rfid_uid]
      );
      const user = uRes.rows[0];
      if (!user) return { error: `Kartu KTM dengan RFID UID "${rfid_uid}" belum terdaftar.`, status: 404 };
      if (user.account_status === "SUSPENDED") {
        return { error: `Tap KTM ditolak: Akun ${user.nim_or_nip} berstatus SUSPENDED.`, status: 403 };
      }

      const activeRes = await tx.query(
        `SELECT l.id, l.trx_code, l.bike_id, l.status, l.start_station_code, l.borrowed_at,
                s1.name AS start_station_name, b.unit_code
         FROM loans l
         JOIN bikes b ON b.id = l.bike_id
         JOIN stations s1 ON s1.code = l.start_station_code
         WHERE l.user_id = ? AND l.status IN ('ACTIVE', 'OVERDUE', 'PENDING_VERIFICATION')
         FOR UPDATE`,
        [user.id]
      );
      const activeLoan = activeRes.rows[0];
      if (activeLoan && activeLoan.status === "PENDING_VERIFICATION") {
        return { error: `Transaksi ${activeLoan.trx_code} masih menunggu verifikasi fisik satpam.`, status: 409 };
      }

      if (activeLoan) {
        await tx.query(
          `UPDATE loans SET end_station_code = ?, return_method = 'RFID_KTM', status = 'COMPLETED', returned_at = NOW() WHERE id = ?`,
          [station.code, activeLoan.id]
        );
        await tx.query(
          `UPDATE bikes
           SET current_station_code = ?,
               status = CASE WHEN status = 'MAINTENANCE_LOCKED' THEN 'MAINTENANCE_LOCKED' ELSE 'AVAILABLE' END,
               solenoid_state = CASE WHEN status = 'MAINTENANCE_LOCKED' THEN 'MECHANIC_LOCKED' ELSE 'LOCKED_12V' END,
               updated_at = NOW()
           WHERE id = ?`,
          [station.code, activeLoan.bike_id]
        );
        return {
          action: "RETURN",
          trx_code: activeLoan.trx_code,
          unit_code: activeLoan.unit_code,
          startStation: `${activeLoan.start_station_code} — ${activeLoan.start_station_name}`,
          borrowedAt: activeLoan.borrowed_at,
          station,
          user,
        };
      }

      if (!brake_confirmed) return { error: "Konfirmasi kelayakan rem wajib disetujui.", status: 400 };

      const bikeQuery = bike_unit_code
        ? `SELECT id, unit_code, status, has_iot_kit, iot_rfid_status, iot_voltage, solenoid_state
           FROM bikes WHERE unit_code = ? AND current_station_code = ? FOR UPDATE`
        : `SELECT id, unit_code, status, has_iot_kit, iot_rfid_status, iot_voltage, solenoid_state
           FROM bikes
           WHERE current_station_code = ? AND status = 'AVAILABLE' AND has_iot_kit = 1
             AND iot_rfid_status = 'NORMAL' AND iot_voltage >= 11.5 AND solenoid_state = 'LOCKED_12V'
           ORDER BY unit_code ASC LIMIT 1 FOR UPDATE`;

      const bikeRes = await tx.query(bikeQuery, bike_unit_code ? [bike_unit_code, station.code] : [station.code]);
      const bike = bikeRes.rows[0];
      if (!bike) return { error: `Tidak ada unit Smart-Lock IoT sehat & siap pakai di Pos ${station.code}.`, status: 409 };
      if (!bike.has_iot_kit) return { error: `Unit ${bike.unit_code} belum terpasang kit Smart-Lock IoT.`, status: 400 };
      if (bike.solenoid_state === "MECHANIC_LOCKED" || bike.status === "MAINTENANCE_LOCKED") {
        return { error: `Unit ${bike.unit_code} sedang dikunci mekanik (MECHANIC_LOCKED).`, status: 409 };
      }
      if (bike.iot_rfid_status === "OFFLINE" || bike.solenoid_state === "INACTIVE") {
        return { error: `Modul RFID/Solenoid unit ${bike.unit_code} berstatus OFFLINE/INACTIVE.`, status: 503 };
      }
      if (Number(bike.iot_voltage) < 11.5) {
        return { error: `Tegangan Smart-Lock unit ${bike.unit_code} terlalu rendah (${bike.iot_voltage}V < 11.5V).`, status: 503 };
      }
      if (bike.status !== "AVAILABLE") {
        return { error: `Unit ${bike.unit_code} sedang tidak tersedia.`, status: 409 };
      }

      await tx.query(`UPDATE bikes SET status = 'BORROWED', solenoid_state = 'UNLOCKED_ACTIVE', updated_at = NOW() WHERE id = ?`, [bike.id]);
      const trxCode = await generateNextTrxCode(tx);
      const processMs = Math.max(650, Date.now() - startTime);
      await tx.query(
        `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, borrow_method, brake_confirmed, status, borrowed_at, is_overdue, process_ms)
         VALUES (?, ?, ?, ?, 'RFID_KTM', 1, 'ACTIVE', NOW(), 0, ?)`,
        [trxCode, user.id, bike.id, station.code, processMs]
      );
      return { action: "BORROW", trx_code: trxCode, unit_code: bike.unit_code, station, user };
    });

    if ("error" in outcome) return apiError(res, outcome.error, outcome.status);

    broadcastEvent(
      outcome.action === "BORROW" ? "LOAN_CREATED" : "LOAN_RETURNED",
      {
        trx_code: outcome.trx_code,
        user_name: outcome.user.full_name,
        user_nim: outcome.user.nim_or_nip,
        unit_code: outcome.unit_code,
        station_code: outcome.station.code,
        action_label: outcome.action === "BORROW" ? "TAP KTM PINJAM" : "TAP KTM KEMBALI",
      },
      outcome.station.code
    );

    const returnedNow = new Date();
    const receipt =
      outcome.action === "RETURN"
        ? {
            receipt_code: `BUKTI-${outcome.trx_code}`,
            trx_code: outcome.trx_code,
            user_name: outcome.user.full_name,
            user_nim: outcome.user.nim_or_nip,
            unit_code: outcome.unit_code,
            start_station: outcome.startStation,
            end_station: `${outcome.station.code} — ${outcome.station.name}`,
            borrowed_at: outcome.borrowedAt,
            returned_at: returnedNow.toISOString(),
            duration_minutes: Math.max(1, Math.round((returnedNow.getTime() - new Date(outcome.borrowedAt).getTime()) / 60_000)),
            return_method: "RFID_KTM",
            bike_status_label: "READY / SIAP DIPAKAI KEMBALI (AVAILABLE)",
          }
        : undefined;

    return apiOk(res, {
      action: outcome.action,
      trx_code: outcome.trx_code,
      unit_code: outcome.unit_code,
      station: outcome.station,
      ...(receipt ? { receipt } : {}),
      message:
        outcome.action === "BORROW"
          ? `Solenoid 12V terbuka! Unit ${outcome.unit_code} dipinjam via Tap KTM (${outcome.trx_code}).`
          : `Solenoid 12V terkunci otomatis! Unit ${outcome.unit_code} dikembalikan di ${outcome.station.code} (${outcome.trx_code}).`,
    });
  } catch (err) {
    console.error("[POST /api/iot/tap-ktm]", err);
    return apiError(res, "Gagal memproses Tap KTM RFID.", 500);
  }
});

module.exports = router;
