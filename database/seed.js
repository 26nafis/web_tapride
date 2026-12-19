require("dotenv").config();
const bcrypt = require("bcryptjs");
const { withTransaction, closeDb } = require("../lib/db");

function toMysqlDatetime(date) {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return wib.toISOString().slice(0, 19).replace("T", " ");
}

async function seed() {
  const isReset = process.argv.includes("--reset");
  console.log(`[Seed] Memulai seeding MySQL Laragon TapRide UMY (reset=${isReset})...`);

  await withTransaction(async (tx) => {
    if (isReset) {
      await tx.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const tbl of [
        "audit_escalations",
        "maintenance_tickets",
        "loans",
        "station_qr_tokens",
        "bikes",
        "stations",
        "users",
        "system_settings",
      ]) {
        await tx.query(`TRUNCATE TABLE \`${tbl}\``);
      }
      await tx.query("SET FOREIGN_KEY_CHECKS = 1");
    }

    await tx.query(
      `INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES
        ('stage_mode', 'TAHAP_1'),
        ('operational_start_wib', '06:00'),
        ('operational_end_wib', '18:00')`
    );

    const stations = [
      { code: "P1", name: "Gedung F (Teknik)", lat: -7.81145, lng: 110.32185, trial: 1, iot: 1 },
      { code: "P2", name: "Perpustakaan & Admisi", lat: -7.81082, lng: 110.32112, trial: 1, iot: 1 },
      { code: "P3", name: "Gedung E / Unires", lat: -7.81235, lng: 110.3224, trial: 0, iot: 0 },
      { code: "P4", name: "Sportorium UMY", lat: -7.81195, lng: 110.3201, trial: 0, iot: 0 },
      { code: "P5", name: "Masjid KH Ahmad Dahlan", lat: -7.8103, lng: 110.3215, trial: 0, iot: 0 },
      { code: "P6", name: "Kantin Boga", lat: -7.8112, lng: 110.3228, trial: 0, iot: 0 },
      { code: "P7", name: "Fakultas Kedokteran", lat: -7.8099, lng: 110.3222, trial: 0, iot: 0 },
      { code: "P8", name: "Gedung AR Fachruddin A", lat: -7.8106, lng: 110.3204, trial: 0, iot: 0 },
      { code: "P9", name: "Gerbang Selatan", lat: -7.8129, lng: 110.3213, trial: 0, iot: 0 },
    ];

    for (const s of stations) {
      await tx.query(
        `INSERT INTO stations (code, name, latitude, longitude, is_trial_active, is_iot_enabled, tablet_status)
         VALUES (?, ?, ?, ?, ?, ?, 'ONLINE')
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           latitude = VALUES(latitude),
           longitude = VALUES(longitude),
           is_trial_active = VALUES(is_trial_active),
           is_iot_enabled = VALUES(is_iot_enabled)`,
        [s.code, s.name, s.lat, s.lng, s.trial, s.iot]
      );
    }

    const hash = await bcrypt.hash("TapRideUMY2026!", 10);
    const users = [
      { nim: "20240140013", name: "Bagas Pratama", email: "bagas.pratama@mail.umy.ac.id", role: "MAHASISWA", rfid: "KTM-UMY-0013", status: "ACTIVE", reason: null },
      { nim: "20240140027", name: "Siti Rahma", email: "siti.rahma@mail.umy.ac.id", role: "MAHASISWA", rfid: "KTM-UMY-0027", status: "ACTIVE", reason: null },
      { nim: "20240140034", name: "Ahmad Fadil", email: "ahmad.fadil@mail.umy.ac.id", role: "MAHASISWA", rfid: "KTM-UMY-0034", status: "ACTIVE", reason: null },
      {
        nim: "20240140191",
        name: "Roni Saputra",
        email: "roni.saputra@mail.umy.ac.id",
        role: "MAHASISWA",
        rfid: "KTM-UMY-0191",
        status: "SUSPENDED",
        reason: "Foto pengembalian tidak sesuai — unit sepeda tidak ditemukan di rak Pos P1 saat verifikasi fisik satpam.",
      },
      { nim: "19850101001", name: "Bpk. Agus Santoso", email: "agus.satpam@umy.ac.id", role: "PETUGAS", rfid: null, status: "ACTIVE", reason: null },
      { nim: "19870512002", name: "Bpk. Hendra Wijaya", email: "hendra.satpam@umy.ac.id", role: "PETUGAS", rfid: null, status: "ACTIVE", reason: null },
      { nim: "19900101001", name: "Nafis Spalanzani Indiarto", email: "admin.tapride@umy.ac.id", role: "ADMIN_MEKANIK", rfid: null, status: "ACTIVE", reason: null },
    ];

    for (const u of users) {
      await tx.query(
        `INSERT IGNORE INTO users (nim_or_nip, full_name, email, password_hash, role, rfid_uid, account_status, suspended_reason, suspended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [u.nim, u.name, u.email, hash, u.role, u.rfid, u.status, u.reason, u.status === "SUSPENDED" ? toMysqlDatetime(new Date()) : null]
      );
    }

    const userMap = new Map();
    const userRows = await tx.query("SELECT id, nim_or_nip FROM users");
    for (const row of userRows.rows) userMap.set(row.nim_or_nip, row.id);

    const plate = (num) => `UMY . ${String(num).padStart(3, "0")}`;
    const bikesToSeed = [];

    for (let i = 1; i <= 22; i++) {
      const code = plate(i);
      if (i === 4) {
        bikesToSeed.push({ unit: code, station: "P1", status: "MAINTENANCE_LOCKED", iot: 1, rfidStatus: "NEEDS_CHECK", voltage: 11.2, solenoid: "MECHANIC_LOCKED" });
      } else if (i === 6) {
        bikesToSeed.push({ unit: code, station: "P1", status: "BORROWED", iot: 1, rfidStatus: "NORMAL", voltage: 12.0, solenoid: "UNLOCKED_ACTIVE" });
      } else {
        bikesToSeed.push({ unit: code, station: "P1", status: "AVAILABLE", iot: 1, rfidStatus: "NORMAL", voltage: i % 5 === 0 ? 12.2 : 12.1, solenoid: "LOCKED_12V" });
      }
    }
    for (let i = 23; i <= 44; i++) {
      const code = plate(i);
      if (i === 25) {
        bikesToSeed.push({ unit: code, station: "P2", status: "PENDING_VERIFICATION", iot: 1, rfidStatus: "NORMAL", voltage: 12.1, solenoid: "LOCKED_12V" });
      } else if (i === 26) {
        bikesToSeed.push({ unit: code, station: "P2", status: "MAINTENANCE_LOCKED", iot: 1, rfidStatus: "NORMAL", voltage: 12.1, solenoid: "MECHANIC_LOCKED" });
      } else if (i === 40) {
        bikesToSeed.push({ unit: code, station: "P2", status: "AVAILABLE", iot: 1, rfidStatus: "NEEDS_CHECK", voltage: 11.3, solenoid: "LOCKED_12V" });
      } else {
        bikesToSeed.push({ unit: code, station: "P2", status: "AVAILABLE", iot: 1, rfidStatus: "NORMAL", voltage: 12.1, solenoid: "LOCKED_12V" });
      }
    }
    for (let i = 45; i <= 48; i++) {
      bikesToSeed.push({ unit: plate(i), station: "P3", status: "INACTIVE", iot: 0, rfidStatus: "OFFLINE", voltage: 0.0, solenoid: "INACTIVE" });
    }

    for (const b of bikesToSeed) {
      await tx.query(
        `INSERT IGNORE INTO bikes (unit_code, current_station_code, status, has_iot_kit, iot_rfid_status, iot_voltage, solenoid_state)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [b.unit, b.station, b.status, b.iot, b.rfidStatus, b.voltage, b.solenoid]
      );
    }

    const bikeMap = new Map();
    const bikeRows = await tx.query("SELECT id, unit_code FROM bikes");
    for (const row of bikeRows.rows) bikeMap.set(row.unit_code, row.id);

    const existingLoans = await tx.query("SELECT COUNT(*) AS count FROM loans");
    if (Number(existingLoans.rows[0].count) === 0) {
      const bagasId = userMap.get("20240140013");
      const sitiId = userMap.get("20240140027");
      const fadilId = userMap.get("20240140034");
      const roniId = userMap.get("20240140191");
      const agusId = userMap.get("19850101001");
      const now = Date.now();

      const completed = [
        { trx: "TRX-20261218-0001", userId: bagasId, unit: "UMY . 001", start: "P1", end: "P2", minsAgo: 320, dur: 18, ms: 2900 },
        { trx: "TRX-20261218-0002", userId: bagasId, unit: "UMY . 023", start: "P2", end: "P1", minsAgo: 250, dur: 22, ms: 3400 },
        { trx: "TRX-20261218-0003", userId: sitiId, unit: "UMY . 002", start: "P1", end: "P2", minsAgo: 210, dur: 15, ms: 3100 },
        { trx: "TRX-20261218-0004", userId: fadilId, unit: "UMY . 024", start: "P2", end: "P1", minsAgo: 180, dur: 25, ms: 4100 },
        { trx: "TRX-20261218-0005", userId: bagasId, unit: "UMY . 005", start: "P1", end: "P1", minsAgo: 120, dur: 30, ms: 3600 },
      ];
      for (const s of completed) {
        const bAt = new Date(now - s.minsAgo * 60_000);
        const rAt = new Date(bAt.getTime() + s.dur * 60_000);
        await tx.query(
          `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, end_station_code, borrow_method, return_method, brake_confirmed, status, borrowed_at, returned_at, is_overdue, process_ms)
           VALUES (?,?,?,?,?,'DYNAMIC_QR','DYNAMIC_QR',1,'COMPLETED',?,?,0,?)`,
          [s.trx, s.userId, bikeMap.get(s.unit), s.start, s.end, toMysqlDatetime(bAt), toMysqlDatetime(rAt), s.ms]
        );
      }

      await tx.query(
        `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, borrow_method, brake_confirmed, status, borrowed_at, is_overdue, process_ms)
         VALUES ('TRX-20261218-0006',?,?,'P1','DYNAMIC_QR',1,'ACTIVE',?,0,3200)`,
        [sitiId, bikeMap.get("UMY . 006"), toMysqlDatetime(new Date(now - 24 * 60_000))]
      );

      const submittedAt = new Date(now - 6 * 60_000);
      const deadlineAt = new Date(submittedAt.getTime() + 20 * 60_000);
      await tx.query(
        `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, end_station_code, borrow_method, return_method, brake_confirmed, status, return_photo_url, return_photo_hash, return_submitted_at, verification_deadline_at, borrowed_at, is_overdue, process_ms)
         VALUES ('TRX-20261218-0007',?,?,'P1','P2','DYNAMIC_QR','LIVE_PHOTO',1,'PENDING_VERIFICATION','/api/uploads/sample-watermark.svg','seed-demo-hash-0007-unique-sha256',?,?,?,0,3800)`,
        [fadilId, bikeMap.get("UMY . 025"), toMysqlDatetime(submittedAt), toMysqlDatetime(deadlineAt), toMysqlDatetime(new Date(now - 45 * 60_000))]
      );

      const rejRes = await tx.query(
        `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, end_station_code, borrow_method, return_method, brake_confirmed, status, return_photo_url, return_photo_hash, return_submitted_at, verified_by_petugas_id, verified_at, rejection_reason, borrowed_at, is_overdue, process_ms)
         VALUES ('TRX-20261218-0008',?,?,'P1','P1','MANUAL_TOKEN','LIVE_PHOTO',1,'REJECTED_FRAUD','/api/uploads/sample-watermark.svg','seed-demo-hash-0008-unique-sha256',?,?,?,?,?,0,4200)`,
        [
          roniId,
          bikeMap.get("UMY . 009"),
          toMysqlDatetime(new Date(now - 140 * 60_000)),
          agusId,
          toMysqlDatetime(new Date(now - 125 * 60_000)),
          "Unit sepeda UMY . 009 tidak ditemukan di rak Pos Gedung F saat pengecekan fisik satpam.",
          toMysqlDatetime(new Date(now - 200 * 60_000)),
        ]
      );

      await tx.query(
        `INSERT INTO audit_escalations (user_id, loan_id, reason, escalation_status)
         VALUES (?, ?, ?, 'SENT_TO_KEMAHASISWAAN')`,
        [roniId, rejRes.insertId, "Penolakan verifikasi fisik foto pengembalian (TRX-20261218-0008): Unit UMY . 009 tidak ada di rak Pos P1."]
      );

      await tx.query(
        `INSERT IGNORE INTO maintenance_tickets (ticket_code, bike_id, reported_by_user_id, issue_type, description, status)
         VALUES
          ('TK-001', ?, ?, 'REM_KURANG_PAKEM', 'Rem depan terasa longgar dan kurang pakem saat turunan Gedung F.', 'OPEN'),
          ('TK-002', ?, ?, 'RANTAI_BERMASALAH', 'Rantai sering lepas ketika perpindahan gigi di area Perpustakaan.', 'IN_PROGRESS')`,
        [bikeMap.get("UMY . 004"), bagasId, bikeMap.get("UMY . 026"), sitiId]
      );
    }
  });

  console.log("[Seed] Seeding MySQL Laragon TapRide UMY selesai dengan sukses!");
  await closeDb();
}

seed().catch((err) => {
  console.error("[Seed] Gagal:", err.message || err);
  process.exit(1);
});
