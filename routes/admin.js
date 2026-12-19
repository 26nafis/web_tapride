const express = require("express");
const bcrypt = require("bcryptjs");
const { query, withTransaction } = require("../lib/db");
const { apiOk, apiError, requireApiRoles } = require("../lib/auth");
const { createStaffSchema, unsuspendUserSchema, formatZodErrors } = require("../lib/validators");
const { getStageMode, syncOverdueLoans } = require("../lib/domain-helpers");
const { broadcastEvent } = require("../lib/realtime");

const router = express.Router();
router.use(requireApiRoles(["ADMIN_MEKANIK"]));

router.get("/summary", async (_req, res) => {
  try {
    await syncOverdueLoans();
    const stageMode = await getStageMode();
    const kpiRes = await query(
      `SELECT
         (SELECT COUNT(*) FROM loans) AS total_loans,
         (SELECT AVG(process_ms) FROM loans) AS avg_process_ms,
         (SELECT COUNT(*) FROM maintenance_tickets WHERE status IN ('OPEN', 'IN_PROGRESS')) AS open_tickets,
         (SELECT COUNT(*) FROM users WHERE account_status = 'SUSPENDED') AS suspended_users,
         (SELECT COUNT(*) FROM loans WHERE status IN ('ACTIVE', 'OVERDUE')) AS active_loans,
         (SELECT COUNT(*) FROM loans WHERE status = 'PENDING_VERIFICATION') AS pending_verifications,
         (SELECT COUNT(*) FROM loans WHERE status = 'OVERDUE' OR is_overdue = 1) AS overdue_loans`
    );
    const utilRes = await query(
      `SELECT s.code, s.name, s.is_trial_active, COUNT(l.id) AS loan_count,
              (SELECT COUNT(*) FROM bikes b WHERE b.current_station_code = s.code AND b.status = 'AVAILABLE') AS available_bikes
       FROM stations s
       LEFT JOIN loans l ON l.start_station_code = s.code OR l.end_station_code = s.code
       GROUP BY s.code ORDER BY s.code ASC`
    );
    const k = kpiRes.rows[0];
    return apiOk(res, {
      stage_mode: stageMode,
      kpi: {
        total_loans: Number(k.total_loans || 0),
        target_month_1: 100,
        avg_process_seconds: Number((Number(k.avg_process_ms || 3200) / 1000).toFixed(1)),
        open_tickets: Number(k.open_tickets || 0),
        suspended_users: Number(k.suspended_users || 0),
        active_loans: Number(k.active_loans || 0),
        pending_verifications: Number(k.pending_verifications || 0),
        overdue_loans: Number(k.overdue_loans || 0),
      },
      station_utilization: utilRes.rows.map((r) => ({
        code: r.code,
        name: r.name,
        is_trial_active: Boolean(r.is_trial_active),
        loan_count: Number(r.loan_count || 0),
        available_bikes: Number(r.available_bikes || 0),
      })),
    });
  } catch (err) {
    console.error("[GET /api/admin/summary]", err);
    return apiError(res, "Gagal memuat ringkasan dashboard admin.", 500);
  }
});

router.get("/users", async (req, res) => {
  try {
    const usersRes = await query(
      `SELECT id, nim_or_nip, full_name, email, role, rfid_uid, account_status, suspended_reason, suspended_at, created_at
       FROM users ORDER BY role ASC, created_at DESC`
    );
    const escConds = [];
    const escParams = [];
    const dateFrom = String(req.query.date_from || "").trim();
    const dateTo = String(req.query.date_to || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      escConds.push(`DATE(e.created_at) >= ?`);
      escParams.push(dateFrom);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      escConds.push(`DATE(e.created_at) <= ?`);
      escParams.push(dateTo);
    }
    const escWhere = escConds.length > 0 ? `WHERE ${escConds.join(" AND ")}` : "";
    const escRes = await query(
      `SELECT e.*, u.full_name AS user_name, u.nim_or_nip AS user_nim, u.email AS user_email,
              u.account_status, u.suspended_reason, l.trx_code
       FROM audit_escalations e
       JOIN users u ON u.id = e.user_id
       JOIN loans l ON l.id = e.loan_id
       ${escWhere}
       ORDER BY e.created_at DESC`,
      escParams
    );
    return apiOk(res, { users: usersRes.rows, escalations: escRes.rows });
  } catch (err) {
    console.error("[GET /api/admin/users]", err);
    return apiError(res, "Gagal memuat data pengguna & eskalasi.", 500);
  }
});

router.post("/users", async (req, res) => {
  const parsed = createStaffSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }
  const { full_name, nim_or_nip, email, role, password } = parsed.data;
  try {
    const dup = await query(`SELECT id FROM users WHERE nim_or_nip = ? OR LOWER(email) = ?`, [nim_or_nip, email]);
    if (dup.rows[0]) return apiError(res, "NIP/ID atau email staf sudah terdaftar.", 409);

    const hash = await bcrypt.hash(password, 10);
    const ins = await query(
      `INSERT INTO users (nim_or_nip, full_name, email, password_hash, role, account_status)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE')`,
      [nim_or_nip, full_name, email, hash, role]
    );
    const userSel = await query(
      `SELECT id, nim_or_nip, full_name, email, role, account_status, created_at FROM users WHERE id = ?`,
      [ins.insertId]
    );
    return apiOk(res, { user: userSel.rows[0], message: `Akun ${role} berhasil ditambahkan.` }, 201);
  } catch (err) {
    console.error("[POST /api/admin/users]", err);
    return apiError(res, "Gagal menambahkan akun staf.", 500);
  }
});

router.patch("/users/:id/unsuspend", async (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) return apiError(res, "ID pengguna tidak valid.", 400);

  const parsed = unsuspendUserSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }

  try {
    const outcome = await withTransaction(async (tx) => {
      const uRes = await tx.query(`SELECT id, full_name, nim_or_nip, account_status FROM users WHERE id = ? FOR UPDATE`, [userId]);
      const target = uRes.rows[0];
      if (!target) return { error: "Pengguna tidak ditemukan.", status: 404 };
      if (target.account_status !== "SUSPENDED") return { error: "Akun pengguna tidak dalam status ditangguhkan.", status: 409 };

      await tx.query(`UPDATE users SET account_status = 'ACTIVE', suspended_reason = NULL, suspended_at = NULL WHERE id = ?`, [userId]);
      await tx.query(
        `UPDATE audit_escalations SET escalation_status = 'CLEARED', resolution_note = ?, cleared_at = NOW()
         WHERE user_id = ? AND escalation_status <> 'CLEARED'`,
        [parsed.data.berita_acara, userId]
      );
      return { target };
    });

    if ("error" in outcome) return apiError(res, outcome.error, outcome.status);
    broadcastEvent("ACCOUNT_UNSUSPENDED", { user_id: userId, user_nim: outcome.target.nim_or_nip });
    return apiOk(res, {
      message: `Akun ${outcome.target.full_name} (${outcome.target.nim_or_nip}) berhasil dipulihkan menjadi ACTIVE.`,
    });
  } catch (err) {
    console.error("[PATCH /api/admin/users/:id/unsuspend]", err);
    return apiError(res, "Gagal memulihkan akun pengguna.", 500);
  }
});

router.get("/iot", async (req, res) => {
  try {
    const station = String(req.query.station || "ALL").toUpperCase();
    const status = String(req.query.status || "ALL").toUpperCase();

    const conditions = [];
    const params = [];

    if (station !== "ALL") {
      conditions.push(`b.current_station_code = ?`);
      params.push(station);
    }
    if (status === "INACTIVE") {
      conditions.push(`(b.status = 'INACTIVE' OR b.solenoid_state = 'INACTIVE')`);
    } else if (status === "MECHANIC_LOCKED") {
      conditions.push(`(b.status <> 'INACTIVE' AND b.solenoid_state = 'MECHANIC_LOCKED')`);
    } else if (status === "NEEDS_CHECK") {
      conditions.push(`(b.status <> 'INACTIVE' AND b.solenoid_state <> 'MECHANIC_LOCKED' AND (b.iot_rfid_status = 'NEEDS_CHECK' OR b.iot_voltage < 11.5))`);
    } else if (status === "UNLOCKED_ACTIVE") {
      conditions.push(`(b.status <> 'INACTIVE' AND b.solenoid_state = 'UNLOCKED_ACTIVE' AND b.iot_rfid_status = 'NORMAL' AND b.iot_voltage >= 11.5)`);
    } else if (status === "LOCKED_12V") {
      conditions.push(`(b.status <> 'INACTIVE' AND b.solenoid_state = 'LOCKED_12V' AND b.iot_rfid_status = 'NORMAL' AND b.iot_voltage >= 11.5)`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const stageMode = await getStageMode();
    const result = await query(
      `SELECT b.id, b.unit_code, b.current_station_code, s.name AS station_name, b.status,
              b.has_iot_kit, b.iot_rfid_status, b.iot_voltage, b.solenoid_state,
              CASE
                WHEN b.status = 'INACTIVE' OR b.solenoid_state = 'INACTIVE' THEN 'INACTIVE'
                WHEN b.solenoid_state = 'MECHANIC_LOCKED' THEN 'MECHANIC_LOCKED'
                WHEN b.iot_rfid_status = 'NEEDS_CHECK' OR b.iot_voltage < 11.5 THEN 'NEEDS_CHECK'
                WHEN b.solenoid_state = 'UNLOCKED_ACTIVE' THEN 'UNLOCKED_ACTIVE'
                ELSE 'LOCKED_12V'
              END AS iot_display_category
       FROM bikes b JOIN stations s ON s.code = b.current_station_code
       ${where}
       ORDER BY b.current_station_code ASC, b.unit_code ASC`,
      params
    );

    return apiOk(res, {
      stage_mode: stageMode,
      devices: result.rows.map((r) => ({ ...r, has_iot_kit: Boolean(r.has_iot_kit), iot_voltage: Number(r.iot_voltage) })),
    });
  } catch (err) {
    console.error("[GET /api/admin/iot]", err);
    return apiError(res, "Gagal memuat data monitoring perangkat IoT.", 500);
  }
});

module.exports = router;
