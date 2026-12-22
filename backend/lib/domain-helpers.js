const { query } = require("./db");
const { getWibParts, isPastReturnCutoff } = require("./validators");

async function getStageMode(executor) {
  const run = executor ? executor.query.bind(executor) : query;
  const res = await run(`SELECT setting_value FROM system_settings WHERE setting_key = 'stage_mode'`);
  return res.rows[0]?.setting_value === "TAHAP_2" ? "TAHAP_2" : "TAHAP_1";
}

async function setStageMode(mode) {
  await query(
    `INSERT INTO system_settings (setting_key, setting_value, updated_at)
     VALUES ('stage_mode', ?, NOW())
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()`,
    [mode]
  );
}

async function generateNextTrxCode(tx) {
  const wib = getWibParts();
  const pad = (n) => String(n).padStart(2, "0");
  const prefix = `TRX-${wib.year}${pad(wib.month)}${pad(wib.day)}-`;
  const res = await tx.query(`SELECT COUNT(*) AS count FROM loans WHERE trx_code LIKE ?`, [
    `${prefix}%`,
  ]);
  const nextNum = Number(res.rows[0]?.count || 0) + 1;
  return `${prefix}${String(nextNum).padStart(4, "0")}`;
}

async function generateNextTicketCode(tx) {
  const res = await tx.query(`SELECT COALESCE(MAX(id), 0) AS max_id FROM maintenance_tickets`);
  const nextNum = Number(res.rows[0]?.max_id || 0) + 1;
  return `TK-${String(nextNum).padStart(3, "0")}`;
}

async function syncOverdueLoans() {
  const activeRes = await query(`SELECT id, borrowed_at FROM loans WHERE status = 'ACTIVE'`);
  const now = new Date();
  for (const row of activeRes.rows) {
    if (isPastReturnCutoff(new Date(row.borrowed_at), now)) {
      await query(
        `UPDATE loans SET status = 'OVERDUE', is_overdue = 1 WHERE id = ? AND status = 'ACTIVE'`,
        [row.id]
      );
    }
  }
}

module.exports = {
  getStageMode,
  setStageMode,
  generateNextTrxCode,
  generateNextTicketCode,
  syncOverdueLoans,
};
