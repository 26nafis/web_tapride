const crypto = require("crypto");
const QRCode = require("qrcode");
const { query } = require("./db");
const { broadcastEvent } = require("./realtime");

const TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const QR_TTL_SECONDS = 300; // 5 menit

function randomSuffix4() {
  const bytes = crypto.randomBytes(4);
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return out;
}

async function generateNewStationToken(stationCode, executor) {
  const run = executor ? executor.query.bind(executor) : query;
  await run(
    `UPDATE station_qr_tokens
     SET expires_at = NOW()
     WHERE station_code = ? AND is_used = 0 AND expires_at > NOW()`,
    [stationCode]
  );

  for (let attempt = 0; attempt < 5; attempt++) {
    const tokenCode = `${stationCode}-${randomSuffix4()}`;
    try {
      const ins = await run(
        `INSERT INTO station_qr_tokens (station_code, token_code, expires_at, is_used)
         VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 5 MINUTE), 0)`,
        [stationCode, tokenCode]
      );
      const sel = await run(
        `SELECT id, station_code, token_code, expires_at FROM station_qr_tokens WHERE id = ?`,
        [ins.insertId]
      );
      return sel.rows[0];
    } catch {
      // retry on unique collision
    }
  }
  throw new Error("Gagal menghasilkan token QR unik.");
}

async function getOrRotateStationQr(stationCode, forceRotate = false) {
  let row = null;
  if (!forceRotate) {
    const existing = await query(
      `SELECT id, station_code, token_code, expires_at, is_used
       FROM station_qr_tokens
       WHERE station_code = ? AND is_used = 0 AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      [stationCode]
    );
    row = existing.rows[0] || null;
  }

  if (!row) {
    const created = await generateNewStationToken(stationCode);
    row = { ...created, is_used: 0 };
    broadcastEvent("QR_ROTATED", { token_code: row.token_code, station_code: stationCode }, stationCode);
  }

  const secondsRemaining = Math.max(
    0,
    Math.ceil((new Date(row.expires_at).getTime() - Date.now()) / 1000)
  );
  const qrDataUrl = await QRCode.toDataURL(row.token_code, {
    width: 300,
    margin: 4,
    errorCorrectionLevel: "M",
    color: { dark: "#000000", light: "#ffffff" },
  });

  return {
    id: row.id,
    station_code: row.station_code,
    token_code: row.token_code,
    expires_at: row.expires_at,
    is_used: Boolean(row.is_used),
    seconds_remaining: secondsRemaining,
    qr_data_url: qrDataUrl,
  };
}

async function consumeSingleUseToken(tx, tokenCode, userId) {
  const updateRes = await tx.query(
    `UPDATE station_qr_tokens
     SET is_used = 1, used_by_user_id = ?, used_at = NOW()
     WHERE token_code = ? AND is_used = 0 AND expires_at > NOW()`,
    [userId, tokenCode]
  );

  if (updateRes.rowCount === 0) {
    const check = await tx.query(
      `SELECT station_code, is_used, (expires_at <= NOW()) AS expired
       FROM station_qr_tokens WHERE token_code = ?`,
      [tokenCode]
    );
    if (!check.rows[0]) {
      return { error: "Kode token QR tidak ditemukan. Pindai QR terbaru di layar pos.", status: 400 };
    }
    if (check.rows[0].is_used) {
      return {
        error: "Token QR sudah pernah dipakai (Single-Use Nonce). Silakan pindai QR terbaru di layar pos.",
        status: 409,
      };
    }
    return {
      error: "Token kedaluwarsa (>5 menit), silakan pindai QR terbaru di layar pos.",
      status: 410,
    };
  }

  const tokRow = await tx.query(
    `SELECT station_code FROM station_qr_tokens WHERE token_code = ?`,
    [tokenCode]
  );
  const stationCode = tokRow.rows[0].station_code;
  await generateNewStationToken(stationCode, tx);
  return { station_code: stationCode };
}

module.exports = { QR_TTL_SECONDS, generateNewStationToken, getOrRotateStationQr, consumeSingleUseToken };
