require("dotenv").config();
const express = require("express");
const cookieParser = require("cookie-parser");
const { ensureSchemaInitialized } = require("./lib/db");

const authRoutes = require("./routes/auth");
const stationRoutes = require("./routes/stations");
const loanRoutes = require("./routes/loans");
const ticketRoutes = require("./routes/tickets");
const adminRoutes = require("./routes/admin");
const iotRoutes = require("./routes/iot");

const app = express();
const PORT = Number(process.env.PORT || 4000);
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

app.set("trust proxy", 1);

// CORS & Security Headers untuk Frontend terpisah
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (origin === FRONTEND_URL || origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:"))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-demo-user-id");
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Health check
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "tapride-umy-backend", port: PORT, timestamp: new Date().toISOString() });
});

// Pure REST API & SSE Routes
app.use("/api/auth", authRoutes);
app.use("/api", stationRoutes);
app.use("/api/loans", loanRoutes);
app.use("/api/tickets", ticketRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/iot", iotRoutes);

// 404 & Error handler JSON terstandar
app.use((_req, res) => {
  res.status(404).json({ ok: false, error: "Endpoint API tidak ditemukan." });
});

app.use((err, _req, res, _next) => {
  console.error("[Backend Error]", err);
  res.status(500).json({ ok: false, error: "Terjadi kesalahan internal server backend." });
});

async function start() {
  await ensureSchemaInitialized();
  if (require.main === module) {
    app.listen(PORT, () => {
      console.log(`[TapRide UMY Backend] API Server berjalan di http://localhost:${PORT}`);
    });
  }
}

start().catch((err) => {
  console.error("[Backend Startup Error]", err);
  process.exit(1);
});

module.exports = app;
