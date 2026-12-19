require("dotenv").config();
const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");
const { ensureSchemaInitialized } = require("./lib/db");

const authRoutes = require("./routes/auth");
const stationRoutes = require("./routes/stations");
const loanRoutes = require("./routes/loans");
const ticketRoutes = require("./routes/tickets");
const adminRoutes = require("./routes/admin");
const iotRoutes = require("./routes/iot");
const pageRoutes = require("./routes/pages");

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Trust proxy untuk Firebase Hosting / Cloud Functions HTTPS cookies & IP
app.set("trust proxy", 1);

// View engine EJS
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// Security headers ringan
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Static assets & local jsQR vendor script
app.use("/public", express.static(path.join(__dirname, "public")));
app.get("/vendor/jsqr.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "node_modules", "jsqr", "dist", "jsQR.js"));
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api", stationRoutes);
app.use("/api/loans", loanRoutes);
app.use("/api/tickets", ticketRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/iot", iotRoutes);

// EJS Page Routes
app.use("/", pageRoutes);

// 404 & Error handler terstandar (tanpa bocorkan stack trace)
app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ ok: false, error: "Endpoint API tidak ditemukan." });
  }
  return res.status(404).redirect("/login");
});

app.use((err, req, res, _next) => {
  console.error("[Express Error]", err);
  if (req.path.startsWith("/api/")) {
    return res.status(500).json({ ok: false, error: "Terjadi kesalahan internal server." });
  }
  return res.status(500).send("Terjadi kesalahan internal server.");
});

async function start() {
  await ensureSchemaInitialized();
  if (require.main === module) {
    app.listen(PORT, () => {
      console.log(`[TapRide UMY] Server Express + EJS berjalan di http://localhost:${PORT}`);
    });
  }
}

start().catch((err) => {
  console.error("[Startup Error]", err);
  process.exit(1);
});

module.exports = app;
