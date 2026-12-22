const jwt = require("jsonwebtoken");
const { query } = require("./db");

const SESSION_COOKIE_NAME = "tapride_session";

function getJwtSecret() {
  return (
    process.env.JWT_SECRET ||
    "tapride-umy-super-secret-jwt-key-2026-production-ready"
  );
}

function signSessionToken(user) {
  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
      email: user.email,
      nim: user.nim_or_nip,
    },
    getJwtSecret(),
    { expiresIn: "12h" }
  );
}

function verifySessionToken(token) {
  try {
    const payload = jwt.verify(token, getJwtSecret());
    if (!payload || !payload.sub || !payload.role) return null;
    return payload;
  } catch {
    return null;
  }
}

function attachSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 1000 * 60 * 60 * 12,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}

async function getSessionUser(req) {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || userId <= 0) return null;

  const res = await query(
    `SELECT id, nim_or_nip, full_name, email, role, account_status, suspended_reason, rfid_uid
     FROM users WHERE id = ?`,
    [userId]
  );
  return res.rows[0] || null;
}

function apiOk(res, data, status = 200) {
  return res.status(status).json({ ok: true, data });
}

function apiError(res, message, status = 400, fieldErrors) {
  return res.status(status).json({
    ok: false,
    error: message,
    ...(fieldErrors ? { fieldErrors } : {}),
  });
}

function getClientIp(req) {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket?.remoteAddress ||
    "127.0.0.1"
  );
}

/**
 * Middleware RBAC untuk API routes.
 * Mendukung header x-demo-user-id KHUSUS bagi ADMIN_MEKANIK untuk /demo-sinkron
 * tanpa melemahkan RBAC MAHASISWA atau PETUGAS.
 */
function requireApiRoles(allowedRoles) {
  return async (req, res, next) => {
    try {
      const authUser = await getSessionUser(req);
      if (!authUser) {
        return apiError(res, "Sesi login tidak ditemukan atau telah berakhir. Silakan login kembali.", 401);
      }

      const demoUserIdHeader = req.headers["x-demo-user-id"];
      if (demoUserIdHeader && authUser.role === "ADMIN_MEKANIK") {
        const demoId = Number(demoUserIdHeader);
        if (Number.isInteger(demoId) && demoId > 0) {
          const target = await query(
            `SELECT id, nim_or_nip, full_name, email, role, account_status, suspended_reason, rfid_uid
             FROM users WHERE id = ?`,
            [demoId]
          );
          if (target.rows[0] && allowedRoles.includes(target.rows[0].role)) {
            req.authUser = authUser;
            req.actor = target.rows[0];
            return next();
          }
        }
      }

      if (!allowedRoles.includes(authUser.role)) {
        return apiError(
          res,
          "Akses ditolak (403 Forbidden). Peran Anda tidak memiliki izin untuk aksi ini.",
          403
        );
      }

      req.authUser = authUser;
      req.actor = authUser;
      return next();
    } catch (err) {
      console.error("[RBAC Middleware]", err);
      return apiError(res, "Terjadi kesalahan otorisasi.", 500);
    }
  };
}

/**
 * Middleware RBAC untuk halaman EJS.
 */
function requirePageRoles(allowedRoles) {
  return async (req, res, next) => {
    try {
      const user = await getSessionUser(req);
      if (!user) {
        return res.redirect(`/login?redirect=${encodeURIComponent(req.originalUrl)}`);
      }
      if (!allowedRoles.includes(user.role)) {
        if (user.role === "ADMIN_MEKANIK") return res.redirect("/admin?denied=1");
        if (user.role === "PETUGAS") return res.redirect("/petugas?denied=1");
        return res.redirect("/mahasiswa?denied=1");
      }
      req.user = user;
      return next();
    } catch {
      return res.redirect("/login");
    }
  };
}

module.exports = {
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
  attachSessionCookie,
  clearSessionCookie,
  getSessionUser,
  apiOk,
  apiError,
  getClientIp,
  requireApiRoles,
  requirePageRoles,
};
