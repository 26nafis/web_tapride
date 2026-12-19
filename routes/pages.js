const express = require("express");
const { getSessionUser, requirePageRoles } = require("../lib/auth");
const { getStageMode } = require("../lib/domain-helpers");
const { query } = require("../lib/db");

const router = express.Router();

router.get("/", async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) return res.redirect("/login");
  if (user.role === "ADMIN_MEKANIK") return res.redirect("/admin");
  if (user.role === "PETUGAS") return res.redirect("/petugas");
  return res.redirect("/mahasiswa");
});

router.get("/login", async (req, res) => {
  const user = await getSessionUser(req);
  if (user) {
    if (user.role === "ADMIN_MEKANIK") return res.redirect("/admin");
    if (user.role === "PETUGAS") return res.redirect("/petugas");
    return res.redirect("/mahasiswa");
  }
  return res.render("login", { title: "Login — TapRide UMY" });
});

router.get("/register", async (req, res) => {
  const user = await getSessionUser(req);
  if (user) return res.redirect("/");
  return res.render("register", { title: "Registrasi Mahasiswa — TapRide UMY" });
});

router.get("/mahasiswa", requirePageRoles(["MAHASISWA", "ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  return res.render("mahasiswa", {
    title: "Aplikasi Mahasiswa — TapRide UMY",
    user: req.user,
    stageMode,
    demoMode: false,
  });
});

router.get("/petugas", requirePageRoles(["PETUGAS", "ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  return res.render("petugas", {
    title: "Konsol Petugas Pos — TapRide UMY",
    user: req.user,
    stageMode,
    demoMode: false,
  });
});

router.get("/admin", requirePageRoles(["ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  return res.render("admin", {
    title: "Panel Admin & Mekanik — TapRide UMY",
    user: req.user,
    stageMode,
    demoMode: false,
  });
});

router.get("/demo-sinkron", requirePageRoles(["ADMIN_MEKANIK"]), async (req, res) => {
  const stageMode = await getStageMode();
  const mhsRes = await query(
    `SELECT id, nim_or_nip, full_name, email, role, rfid_uid, account_status, suspended_reason
     FROM users WHERE role = 'MAHASISWA' ORDER BY id ASC`
  );
  return res.render("demo-sinkron", {
    title: "Mode Demo Sinkron 3 Peran — TapRide UMY",
    user: req.user,
    stageMode,
    students: mhsRes.rows,
    demoMode: true,
  });
});

module.exports = router;
