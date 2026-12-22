const express = require("express");
const { query, withTransaction } = require("../lib/db");
const { apiOk, apiError, requireApiRoles } = require("../lib/auth");
const { createTicketSchema, updateTicketSchema, formatZodErrors } = require("../lib/validators");
const { generateNextTicketCode } = require("../lib/domain-helpers");
const { broadcastEvent } = require("../lib/realtime");

const router = express.Router();

router.get("/", requireApiRoles(["MAHASISWA", "PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const user = req.actor;
  try {
    const conditions = [];
    const params = [];
    if (user.role === "MAHASISWA") {
      conditions.push(`t.reported_by_user_id = ?`);
      params.push(user.id);
    }
    const dateFrom = String(req.query.date_from || "").trim();
    const dateTo = String(req.query.date_to || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      conditions.push(`DATE(t.created_at) >= ?`);
      params.push(dateFrom);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      conditions.push(`DATE(t.created_at) <= ?`);
      params.push(dateTo);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await query(
      `SELECT t.*, b.unit_code, b.current_station_code AS station_code, l.trx_code,
              u.full_name AS reporter_name, u.nim_or_nip AS reporter_nim
       FROM maintenance_tickets t
       JOIN bikes b ON b.id = t.bike_id
       LEFT JOIN loans l ON l.id = t.loan_id
       JOIN users u ON u.id = t.reported_by_user_id
       ${where}
       ORDER BY CASE t.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END, t.created_at DESC`,
      params
    );
    return apiOk(res, { tickets: result.rows });
  } catch (err) {
    console.error("[GET /api/tickets]", err);
    return apiError(res, "Gagal memuat daftar tiket mekanik.", 500);
  }
});

router.post("/", requireApiRoles(["MAHASISWA", "ADMIN_MEKANIK"]), async (req, res) => {
  const user = req.actor;
  const parsed = createTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }
  const { loan_id, issue_type, description } = parsed.data;

  try {
    const outcome = await withTransaction(async (tx) => {
      const loanRes = await tx.query(
        `SELECT l.id, l.trx_code, l.user_id, l.bike_id, b.unit_code, b.current_station_code
         FROM loans l JOIN bikes b ON b.id = l.bike_id WHERE l.id = ?`,
        [loan_id]
      );
      const loan = loanRes.rows[0];
      if (!loan) return { error: "Transaksi TRX tidak ditemukan.", status: 404 };
      if (user.role === "MAHASISWA" && loan.user_id !== user.id) {
        return { error: "Akses ditolak: Anda hanya dapat melaporkan kendala dari transaksi TRX milik Anda sendiri.", status: 403 };
      }

      const dupRes = await tx.query(
        `SELECT ticket_code FROM maintenance_tickets WHERE loan_id = ? AND issue_type = ? AND status IN ('OPEN', 'IN_PROGRESS') LIMIT 1`,
        [loan.id, issue_type]
      );
      if (dupRes.rows[0]) {
        return { error: `Laporan kendala identik sudah terdaftar pada tiket ${dupRes.rows[0].ticket_code}.`, status: 409 };
      }

      const ticketCode = await generateNextTicketCode(tx);
      const ins = await tx.query(
        `INSERT INTO maintenance_tickets (ticket_code, loan_id, bike_id, reported_by_user_id, issue_type, description, status)
         VALUES (?, ?, ?, ?, ?, ?, 'OPEN')`,
        [ticketCode, loan.id, loan.bike_id, user.id, issue_type, description]
      );
      const tSel = await tx.query(`SELECT * FROM maintenance_tickets WHERE id = ?`, [ins.insertId]);

      await tx.query(
        `UPDATE bikes SET status = 'MAINTENANCE_LOCKED', solenoid_state = 'MECHANIC_LOCKED', updated_at = NOW() WHERE id = ?`,
        [loan.bike_id]
      );

      return { ticket: tSel.rows[0], loan };
    });

    if ("error" in outcome) return apiError(res, outcome.error, outcome.status);

    broadcastEvent(
      "TICKET_CREATED",
      { ticket_code: outcome.ticket.ticket_code, unit_code: outcome.loan.unit_code, issue_type },
      outcome.loan.current_station_code
    );

    return apiOk(
      res,
      {
        ticket: outcome.ticket,
        unit_code: outcome.loan.unit_code,
        message: `Tiket ${outcome.ticket.ticket_code} terkirim ke mekanik. Unit ${outcome.loan.unit_code} otomatis dikunci (MAINTENANCE_LOCKED).`,
      },
      201
    );
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY" || err?.errno === 1062) {
      return apiError(res, "Tiket kerusakan identik sudah terbuka untuk transaksi ini.", 409);
    }
    console.error("[POST /api/tickets]", err);
    return apiError(res, "Gagal membuat laporan kendala unit.", 500);
  }
});

router.patch("/:id", requireApiRoles(["ADMIN_MEKANIK"]), async (req, res) => {
  const admin = req.actor;
  const ticketId = Number(req.params.id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) return apiError(res, "ID tiket tidak valid.", 400);

  const parsed = updateTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
    return apiError(res, message, 400, fieldErrors);
  }
  const { status, resolution_note } = parsed.data;

  try {
    const outcome = await withTransaction(async (tx) => {
      const tRes = await tx.query(
        `SELECT t.id, t.ticket_code, t.bike_id, t.status, b.unit_code, b.current_station_code
         FROM maintenance_tickets t JOIN bikes b ON b.id = t.bike_id WHERE t.id = ? FOR UPDATE`,
        [ticketId]
      );
      const ticket = tRes.rows[0];
      if (!ticket) return { error: "Tiket mekanik tidak ditemukan.", status: 404 };

      if (status === "OPEN" || status === "IN_PROGRESS") {
        await tx.query(
          `UPDATE maintenance_tickets
           SET status = ?,
               resolution_note = COALESCE(?, resolution_note),
               resolved_at = NULL,
               resolved_by_id = NULL
           WHERE id = ?`,
          [status, resolution_note || null, ticket.id]
        );
        await tx.query(
          `UPDATE bikes
           SET status = CASE WHEN status = 'BORROWED' THEN 'BORROWED' ELSE 'MAINTENANCE_LOCKED' END,
               solenoid_state = CASE WHEN status = 'BORROWED' THEN solenoid_state ELSE 'MECHANIC_LOCKED' END,
               updated_at = NOW()
           WHERE id = ?`,
          [ticket.bike_id]
        );
        const updSel = await tx.query(`SELECT * FROM maintenance_tickets WHERE id = ?`, [ticket.id]);
        return { ticket: updSel.rows[0], unitCode: ticket.unit_code, stationCode: ticket.current_station_code };
      }

      await tx.query(
        `UPDATE maintenance_tickets SET status = 'RESOLVED', resolved_by_id = ?, resolution_note = ?, resolved_at = NOW() WHERE id = ?`,
        [admin.id, resolution_note, ticket.id]
      );
      const updSel = await tx.query(`SELECT * FROM maintenance_tickets WHERE id = ?`, [ticket.id]);

      const otherOpen = await tx.query(
        `SELECT COUNT(*) AS count FROM maintenance_tickets WHERE bike_id = ? AND id <> ? AND status IN ('OPEN', 'IN_PROGRESS')`,
        [ticket.bike_id, ticket.id]
      );
      const activeLoan = await tx.query(
        `SELECT COUNT(*) AS count FROM loans WHERE bike_id = ? AND status IN ('ACTIVE', 'PENDING_VERIFICATION', 'OVERDUE')`,
        [ticket.bike_id]
      );

      if (Number(otherOpen.rows[0].count) === 0 && Number(activeLoan.rows[0].count) === 0) {
        await tx.query(
          `UPDATE bikes SET status = 'AVAILABLE', solenoid_state = 'LOCKED_12V', iot_rfid_status = 'NORMAL', iot_voltage = GREATEST(iot_voltage, 12.1), updated_at = NOW() WHERE id = ?`,
          [ticket.bike_id]
        );
      }

      return { ticket: updSel.rows[0], unitCode: ticket.unit_code, stationCode: ticket.current_station_code };
    });

    if ("error" in outcome) return apiError(res, outcome.error, outcome.status);

    broadcastEvent("TICKET_UPDATED", { ticket_code: outcome.ticket.ticket_code, status, unit_code: outcome.unitCode }, outcome.stationCode);
    const msgMap = {
      OPEN: `Status tiket ${outcome.ticket.ticket_code} diubah ke Belum Diproses (OPEN). Unit ${outcome.unitCode} terkunci mekanik.`,
      IN_PROGRESS: `Status tiket ${outcome.ticket.ticket_code} diubah ke Sedang Diproses (IN_PROGRESS).`,
      RESOLVED: `Tiket ${outcome.ticket.ticket_code} selesai diperbaiki. Unit ${outcome.unitCode} kembali ke status Siap Pakai.`,
    };
    return apiOk(res, {
      ticket: outcome.ticket,
      message: msgMap[status] || "Status tiket diperbarui.",
    });
  } catch (err) {
    console.error("[PATCH /api/tickets/:id]", err);
    return apiError(res, "Gagal memperbarui tiket mekanik.", 500);
  }
});

module.exports = router;
