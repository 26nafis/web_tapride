require("dotenv").config();
const http = require("http");
const https = require("https");
const path = require("path");
const { URL } = require("url");
const express = require("express");
const cookieParser = require("cookie-parser");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const BACKEND_URL = (process.env.BACKEND_URL || "http://127.0.0.1:4000").replace(/\/$/, "");

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  next();
});

app.use(cookieParser());

// Static assets & local jsQR vendor
app.use("/public", express.static(path.join(__dirname, "public")));
app.get("/vendor/jsqr.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "node_modules", "jsqr", "dist", "jsQR.js"));
});

// Transparent reverse proxy untuk semua /api/* (termasuk SSE /api/events, JSON, & gambar /api/uploads/*)
app.use("/api", (req, res) => {
  const target = new URL(req.originalUrl, BACKEND_URL);
  const client = target.protocol === "https:" ? https : http;

  const headers = { ...req.headers, host: target.host };
  const proxyReq = client.request(
    {
      hostname: target.hostname,
      port: target.port || (target.protocol === "https:" ? 443 : 80),
      path: target.pathname + target.search,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode || 502);
      Object.entries(proxyRes.headers).forEach(([k, v]) => {
        if (v !== undefined) res.setHeader(k, v);
      });
      proxyRes.pipe(res);
    }
  );

  proxyReq.on("error", (err) => {
    console.error("[Frontend Proxy Error]", err.message);
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: `Backend API tidak dapat dijangkau di ${BACKEND_URL}. Pastikan server backend (port 4000) sudah menyala.`,
      });
    }
  });

  req.pipe(proxyReq);
});

// Helper: cek sesi login dari Backend API (tanpa koneksi DB di Frontend)
async function fetchSessionFromBackend(req) {
  try {
    const r = await fetch(`${BACKEND_URL}/api/auth/me`, {
      headers: { cookie: req.headers.cookie || "" },
    });
    if (!r.ok) return null;
    const json = await r.json();
    return json.ok ? json.data : null;
  } catch {
    return null;
  }
}

function requireFrontendRoles(allowedRoles) {
  return async (req, res, next) => {
    const session = await fetchSessionFromBackend(req);
    if (!session?.user) {
      return res.redirect(`/login?redirect=${encodeURIComponent(req.originalUrl)}`);
    }
    const { user, stageMode } = session;
    if (!allowedRoles.includes(user.role)) {
      if (user.role === "ADMIN_MEKANIK") return res.redirect("/admin?denied=1");
      if (user.role === "PETUGAS") return res.redirect("/petugas?denied=1");
      return res.redirect("/mahasiswa?denied=1");
    }
    req.user = user;
    req.stageMode = stageMode || "TAHAP_1";
    next();
  };
}

// Halaman EJS
app.get("/", async (req, res) => {
  const session = await fetchSessionFromBackend(req);
  if (!session?.user) return res.redirect("/login");
  if (session.user.role === "ADMIN_MEKANIK") return res.redirect("/admin");
  if (session.user.role === "PETUGAS") return res.redirect("/petugas");
  return res.redirect("/mahasiswa");
});

app.get("/login", async (req, res) => {
  const session = await fetchSessionFromBackend(req);
  if (session?.user) {
    if (session.user.role === "ADMIN_MEKANIK") return res.redirect("/admin");
    if (session.user.role === "PETUGAS") return res.redirect("/petugas");
    return res.redirect("/mahasiswa");
  }
  res.render("login", { title: "Login — TapRide UMY" });
});

app.get("/register", async (req, res) => {
  const session = await fetchSessionFromBackend(req);
  if (session?.user) return res.redirect("/");
  res.render("register", { title: "Registrasi Mahasiswa — TapRide UMY" });
});

app.get("/mahasiswa", requireFrontendRoles(["MAHASISWA", "ADMIN_MEKANIK"]), (req, res) => {
  res.render("mahasiswa", {
    title: "Aplikasi Mahasiswa — TapRide UMY",
    user: req.user,
    stageMode: req.stageMode,
    demoMode: false,
  });
});

app.get("/petugas", requireFrontendRoles(["PETUGAS", "ADMIN_MEKANIK"]), (req, res) => {
  res.render("petugas", {
    title: "Konsol Petugas Pos — TapRide UMY",
    user: req.user,
    stageMode: req.stageMode,
    demoMode: false,
  });
});

app.get("/admin", requireFrontendRoles(["ADMIN_MEKANIK"]), (req, res) => {
  res.render("admin", {
    title: "Panel Admin & Mekanik — TapRide UMY",
    user: req.user,
    stageMode: req.stageMode,
    demoMode: false,
  });
});

app.get("/demo-sinkron", requireFrontendRoles(["ADMIN_MEKANIK"]), async (req, res) => {
  let students = [];
  try {
    const r = await fetch(`${BACKEND_URL}/api/admin/users`, {
      headers: { cookie: req.headers.cookie || "" },
    });
    const j = await r.json();
    if (j.ok) students = (j.data.users || []).filter((u) => u.role === "MAHASISWA");
  } catch {
    students = [];
  }
  res.render("demo-sinkron", {
    title: "Mode Demo Sinkron 3 Peran — TapRide UMY",
    user: req.user,
    stageMode: req.stageMode,
    students,
    demoMode: true,
  });
});

app.use((_req, res) => res.redirect("/login"));

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`[TapRide UMY Frontend] EJS Server berjalan di http://localhost:${PORT} -> Backend ${BACKEND_URL}`);
  });
}

module.exports = app;
