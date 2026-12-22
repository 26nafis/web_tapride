const express = require("express");
const bcrypt = require("bcryptjs");
const { query } = require("../lib/db");
const {
  apiOk,
  apiError,
  attachSessionCookie,
  clearSessionCookie,
  getClientIp,
  getSessionUser,
  signSessionToken,
} = require("../lib/auth");
const { loginSchema, registerStudentSchema, formatZodErrors } = require("../lib/validators");
const { getStageMode } = require("../lib/domain-helpers");
const { checkRateLimit, recordRateLimitHit, resetRateLimit } = require("../lib/rate-limit");

const router = express.Router();

router.post("/login", async (req, res) => {
  try {
    const rateKey = `login:${getClientIp(req)}`;
    const limit = checkRateLimit(rateKey, 15, 60_000);
    if (!limit.allowed) {
      return apiError(res, `Terlalu banyak percobaan login gagal. Coba lagi dalam ${limit.retryAfterSec} detik.`, 429);
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
      return apiError(res, message, 400, fieldErrors);
    }

    const { email, password } = parsed.data;
    const userRes = await query(
      `SELECT id, nim_or_nip, full_name, email, password_hash, role, account_status, suspended_reason, rfid_uid
       FROM users WHERE LOWER(email) = ?`,
      [email]
    );
    const user = userRes.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      recordRateLimitHit(rateKey, 60_000);
      return apiError(res, "Email kampus atau kata sandi tidak sesuai.", 401);
    }

    resetRateLimit(rateKey);
    attachSessionCookie(res, signSessionToken(user));

    const redirectTo =
      user.role === "ADMIN_MEKANIK" ? "/admin" : user.role === "PETUGAS" ? "/petugas" : "/mahasiswa";

    return apiOk(res, {
      user: {
        id: user.id,
        nim_or_nip: user.nim_or_nip,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        account_status: user.account_status,
        suspended_reason: user.suspended_reason,
        rfid_uid: user.rfid_uid,
      },
      redirectTo,
    });
  } catch (err) {
    console.error("[POST /api/auth/login]", err);
    return apiError(res, "Terjadi kesalahan saat memproses login.", 500);
  }
});

router.post("/register", async (req, res) => {
  try {
    if (req.body && typeof req.body === "object" && "role" in req.body) {
      return apiError(
        res,
        "Registrasi publik hanya untuk akun Mahasiswa. Akun Petugas/Admin hanya dibuat oleh Admin Kampus.",
        403
      );
    }

    const parsed = registerStudentSchema.safeParse(req.body);
    if (!parsed.success) {
      const { message, fieldErrors } = formatZodErrors(parsed.error.issues);
      return apiError(res, message, 400, fieldErrors);
    }

    const { full_name, nim, email, password } = parsed.data;
    const existing = await query(
      `SELECT nim_or_nip, email FROM users WHERE nim_or_nip = ? OR LOWER(email) = ?`,
      [nim, email]
    );
    if (existing.rows.length > 0) {
      if (existing.rows[0].nim_or_nip === nim) {
        return apiError(res, "NIM sudah terdaftar di sistem TapRide UMY.", 409, {
          nim: "NIM ini sudah digunakan.",
        });
      }
      return apiError(res, "Email kampus sudah terdaftar di sistem TapRide UMY.", 409, {
        email: "Email ini sudah digunakan.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const ins = await query(
      `INSERT INTO users (nim_or_nip, full_name, email, password_hash, role, account_status)
       VALUES (?, ?, ?, ?, 'MAHASISWA', 'ACTIVE')`,
      [nim, full_name, email, passwordHash]
    );
    const userRes = await query(
      `SELECT id, nim_or_nip, full_name, email, role, account_status, suspended_reason, rfid_uid
       FROM users WHERE id = ?`,
      [ins.insertId]
    );

    const user = userRes.rows[0];
    attachSessionCookie(res, signSessionToken(user));
    return apiOk(res, { user, redirectTo: "/mahasiswa" }, 201);
  } catch (err) {
    console.error("[POST /api/auth/register]", err);
    return apiError(res, "Gagal membuat akun mahasiswa.", 500);
  }
});

router.post("/logout", (_req, res) => {
  clearSessionCookie(res);
  return apiOk(res, { message: "Berhasil keluar dari sesi." });
});

router.get("/me", async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) return apiError(res, "Belum login.", 401);
  const stageMode = await getStageMode();
  return apiOk(res, { user, stageMode });
});

module.exports = router;
