require("dotenv").config();
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const {
  borrowLoanSchema,
  createTicketSchema,
  formatTokenInput,
  haversineMeters,
  registerStudentSchema,
  returnPhotoSchema,
  validateQrSchema,
  verifyLoanSchema,
} = require("../lib/validators");
const { checkRateLimit, recordRateLimitHit, resetRateLimit } = require("../lib/rate-limit");
const { closeDb, query, withTransaction } = require("../lib/db");
const { consumeSingleUseToken, generateNewStationToken } = require("../lib/qr-service");
const { validateAndWatermarkPhoto } = require("../lib/watermark");

async function run() {
  let passed = 0;
  const test = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  console.log("=== TapRide UMY (JS + EJS + MySQL Laragon) — Verifikasi Validasi & Keamanan ===\n");

  await test("#1 & #2 Email @mail.umy.ac.id & NIM 11 digit", () => {
    assert(!registerStudentSchema.safeParse({ full_name: "Budi", nim: "20240140099", email: "budi@gmail.com", password: "Password123!" }).success);
    assert(!registerStudentSchema.safeParse({ full_name: "Budi", nim: "202401", email: "budi@mail.umy.ac.id", password: "Password123!" }).success);
    assert(registerStudentSchema.safeParse({ full_name: "Budi Santoso", nim: "20240140099", email: "budi@mail.umy.ac.id", password: "Password123!" }).success);
  });

  await test("#4 UU PDP Minimalisasi Data & Anti Privilege Escalation (.strict())", () => {
    assert(!registerStudentSchema.safeParse({ full_name: "Budi", nim: "20240140099", email: "budi@mail.umy.ac.id", password: "Password123!", role: "ADMIN_MEKANIK" }).success);
    assert(!registerStudentSchema.safeParse({ full_name: "Budi", nim: "20240140099", email: "budi@mail.umy.ac.id", password: "Password123!", nik: "3402123456780001" }).success);
  });

  await test("#5 Format & Auto-Formatter Token QR (P1-84K9)", () => {
    assert.strictEqual(formatTokenInput("p184k9"), "P1-84K9");
    assert(validateQrSchema.safeParse({ token_code: "P1-84K9" }).success);
    assert(!validateQrSchema.safeParse({ token_code: "P0-84K9" }).success);
  });

  await test("#8 Rate Limiting Brute-Force Token (maks 5 gagal/menit)", () => {
    const key = "test-qr-brute";
    resetRateLimit(key);
    for (let i = 0; i < 5; i++) {
      assert(checkRateLimit(key, 5, 60_000).allowed);
      recordRateLimitHit(key, 60_000);
    }
    assert(!checkRateLimit(key, 5, 60_000).allowed);
    resetRateLimit(key);
  });

  await test("#12 Konfirmasi Rem Wajib (brake_confirmed === true)", () => {
    assert(!borrowLoanSchema.safeParse({ token_code: "P1-84K9", bike_id: 1, borrow_method: "DYNAMIC_QR", brake_confirmed: false }).success);
    assert(borrowLoanSchema.safeParse({ token_code: "P1-84K9", bike_id: 1, borrow_method: "DYNAMIC_QR", brake_confirmed: true }).success);
  });

  await test("#14 Haversine GPS Soft-Flag (> 50m)", () => {
    assert(haversineMeters(-7.81145, 110.32185, -7.81148, 110.32188) <= 50);
    assert(haversineMeters(-7.81145, 110.32185, -7.8125, 110.32185) > 50);
  });

  await test("#16 Live Camera-Only menolak sumber galeri", () => {
    assert(!returnPhotoSchema.safeParse({ station_code: "P1", photo_base64: "data:image/jpeg;base64," + "A".repeat(120), capture_source: "GALLERY" }).success);
  });

  await test("#19 Penolakan Verifikasi wajib rejection_reason >= 10 karakter", () => {
    assert(!verifyLoanSchema.safeParse({ decision: "REJECT", rejection_reason: "fiktif" }).success);
    assert(verifyLoanSchema.safeParse({ decision: "REJECT", rejection_reason: "Unit sepeda tidak ada di rak Pos P1 saat cek fisik." }).success);
  });

  await test("#20 & #24 Sanitasi XSS pada Deskripsi Tiket", () => {
    const parsed = createTicketSchema.safeParse({
      loan_id: 1,
      issue_type: "REM_BLONG",
      description: "<script>alert(1)</script>Rem depan blong parah di turunan",
    });
    assert(parsed.success);
    assert(!parsed.data.description.includes("<script>"));
  });

  // Live MySQL 8 InnoDB tests (cleanup after test)
  const testNim = "20249999999";
  await query(`DELETE FROM loans WHERE trx_code IN ('TRX-TEST-001', 'TRX-TEST-002')`);
  await query(`DELETE FROM users WHERE nim_or_nip = ?`, [testNim]);
  await query(`DELETE FROM bikes WHERE unit_code IN ('UMY . 991', 'UMY . 992')`);

  const uIns = await query(
    `INSERT INTO users (nim_or_nip, full_name, email, password_hash, role, account_status)
     VALUES (?, 'Tester MySQL UMY', 'tester.mysql@mail.umy.ac.id', 'hash', 'MAHASISWA', 'ACTIVE')`,
    [testNim]
  );
  const userId = uIns.insertId;
  const b1 = await query(`INSERT INTO bikes (unit_code, current_station_code, status) VALUES ('UMY . 991', 'P1', 'AVAILABLE')`);
  const b2 = await query(`INSERT INTO bikes (unit_code, current_station_code, status) VALUES ('UMY . 992', 'P1', 'AVAILABLE')`);

  await test("#6 & #7 MySQL Atomic Single-Use Nonce QR Token", async () => {
    const tok = await generateNewStationToken("P1");
    const first = await withTransaction((tx) => consumeSingleUseToken(tx, tok.token_code, userId));
    assert(first.station_code === "P1");
    const second = await withTransaction((tx) => consumeSingleUseToken(tx, tok.token_code, userId));
    assert(second.status === 409);
  });

  await test("#9 MySQL Generated Column Unique Index mencegah pinjaman ganda", async () => {
    await query(
      `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, borrow_method, brake_confirmed, status)
       VALUES ('TRX-TEST-001', ?, ?, 'P1', 'DYNAMIC_QR', 1, 'ACTIVE')`,
      [userId, b1.insertId]
    );
    let blocked = false;
    try {
      await query(
        `INSERT INTO loans (trx_code, user_id, bike_id, start_station_code, borrow_method, brake_confirmed, status)
         VALUES ('TRX-TEST-002', ?, ?, 'P1', 'DYNAMIC_QR', 1, 'ACTIVE')`,
        [userId, b2.insertId]
      );
    } catch (err) {
      blocked = err.code === "ER_DUP_ENTRY" || err.errno === 1062;
    }
    assert(blocked);
  });

  await test("#17 Server Auto-Watermark & SHA-256 Anti-Replay Hash", async () => {
    const buf = await sharp({ create: { width: 320, height: 240, channels: 3, background: { r: 23, g: 133, b: 86 } } }).jpeg().toBuffer();
    const wm = await validateAndWatermarkPhoto({
      photoBase64: `data:image/jpeg;base64,${buf.toString("base64")}`,
      stationCode: "P1",
      stationName: "Gedung F",
      unitCode: "UMY . 991",
      userNim: testNim,
      trxCode: "TRX-TEST-WM",
    });
    assert(wm.photoHash.length === 64);
    const createdFile = path.join(process.cwd(), "public", "uploads", path.basename(wm.photoUrl));
    if (fs.existsSync(createdFile)) fs.unlinkSync(createdFile);
  });

  // Cleanup test rows
  await query(`DELETE FROM loans WHERE trx_code IN ('TRX-TEST-001', 'TRX-TEST-002')`);
  await query(`DELETE FROM users WHERE nim_or_nip = ?`, [testNim]);
  await query(`DELETE FROM bikes WHERE unit_code IN ('UMY . 991', 'UMY . 992')`);

  await closeDb();
  console.log(`\n=== SEMUA ${passed} SKENARIO VALIDASI MYSQL LARAGON LULUS 100% ===`);
}

run().catch((err) => {
  console.error("TEST GAGAL:", err.message || err);
  process.exit(1);
});
