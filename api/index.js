require("dotenv").config();
const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");

const { ensureSchemaInitialized, query } = require("../backend/lib/db");
const { getSessionUser, requirePageRoles } = require("../backend/lib/auth");
const { getStageMode } = require("../backend/lib/domain-helpers");

const authRoutes = require("../backend/routes/auth");
const stationRoutes = require("../backend/routes/stations");
const loanRoutes = require("../backend/routes/loans");
const ticketRoutes = require("../backend/routes/tickets");
const adminRoutes = require("../backend/routes/admin");
const iotRoutes = require("../backend/routes/iot");

const app = express();

app.set("trust proxy", 1);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "..", "frontend", "views"));

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Static assets dari folder frontend/public & vendor jsQR
app.use("/public", express.static(path.join(__dirname, "..", "frontend", "public")));
app.get("/vendor/jsqr.js", (_req, res) => {
  res.sendFile(require.resolve("jsqr/dist/jsQR.js"));
});

// Health check
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "tapride-umy-vercel", timestamp: new Date().toISOString() });
});

// Pastikan skema MySQL terinisialisasi sebelum request API/halaman
app.use(async (_req, res, next) => {
  try {
    await ensureSchemaInitialized();
    next();
  } catch (err) {
    console.error("[Vercel DB Init Error]", err.message || err);
    if (_req.path.startsWith("/api/")) {
      return res.status(503).json({
        ok: false,
        error: "Database MySQL belum terhubung. Periksa Environment Variables DB_HOST/DB_USER/DB_PASSWORD/DB_NAME di Vercel.",
      });
    }
    return res.status(503).send("Database MySQL belum terhubung. Periksa Environment Variables di Vercel.");
  }
});

// Backend API Routes
app.use("/api/auth", authRoutes);
app.use("/api", stationRoutes);
app.use("/api/loans", loanRoutes);
app.use("/api/tickets", ticketRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/iot", iotRoutes);

// Frontend EJS Page Routes
app.get("/", async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) return res.redirect("/login");
  if (user.role === "ADMIN_MEKANIK") return res.redirect("/admin");
  if (user.role === "PETUGAS") return res.redirect("/petugas");
  return res.redirect("/mahasiswa");
});

app.get("/login", async (req, res) => {
  const user = await getSessionUser(req);
  if (user) {
    if (user.role === "ADMIN_MEKANIK") return res.redirect("/admin");
    if (user.role === "PETUGAS") return res.redirect("/petugas");
    return res.redirect("/mahasiswa");
  }
  res.render("login", { title: "Login — TapRide UMY" });
});

app.get("/register", async (req, res) => {
  const user = await getSessionUser(req);
  if (user) return res.redirect("/");
  res.render("register", { title: "Registrasi Mahasiswa — TapRide UMY" });
});

app.get("/mahasiswa", requirePageRoles(["MAHASISWA", "ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  res.render("mahasiswa", {
    title: "Aplikasi Mahasiswa — TapRide UMY",
    user: req.user,
    stageMode,
    demoMode: false,
  });
});

app.get("/petugas", requirePageRoles(["PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  res.render("petugas", {
    title: "Konsol Petugas Pos — TapRide UMY",
    user: req.user,
    stageMode,
    demoMode: false,
  });
});

app.get("/admin", requirePageRoles(["ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  res.render("admin", {
    title: "Panel Admin & Mekanik — TapRide UMY",
    user: req.user,
    stageMode,
    demoMode: false,
  });
});

app.get("/demo-sinkron", requirePageRoles(["ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  const mhsRes = await query(
    `SELECT id, nim_or_nip, full_name, email, role, rfid_uid, account_status, suspended_reason
     FROM users WHERE role = 'MAHASISWA' ORDER BY id ASC`
  );
  res.render("demo-sinkron", {
    title: "Mode Demo Sinkron 3 Peran — TapRide UMY",
    user: req.user,
    stageMode,
    students: mhsRes.rows,
    demoMode: true,
  });
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ ok: false, error: "Endpoint API tidak ditemukan." });
  }
  return res.redirect("/login");
});

app.use((err, req, res, _next) => {
  console.error("[Vercel App Error]", err);
  if (req.path.startsWith("/api/")) {
    return res.status(500).json({ ok: false, error: "Terjadi kesalahan internal server." });
  }
  return res.status(500).send("Terjadi kesalahan internal server.");
});

module.exports = app;
