const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

const state = {
  pool: null,
  initPromise: null,
};

function getDbConfig() {
  const useSsl = String(process.env.DB_SSL || "").toLowerCase() === "true";
  return {
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD ?? "",
    database: process.env.DB_NAME || "tapride_umy",
    timezone: "+07:00",
    allowPublicKeyRetrieval: true,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    waitForConnections: true,
    connectionLimit: 15,
    queueLimit: 0,
  };
}

function getPool() {
  if (!state.pool) {
    state.pool = mysql.createPool(getDbConfig());
  }
  return state.pool;
}

async function ensureSchemaInitialized() {
  if (!state.initPromise) {
    state.initPromise = (async () => {
      const cfg = getDbConfig();
      const dbName = cfg.database.replace(/[^a-zA-Z0-9_]/g, "");

      // 1. Buat database otomatis di MySQL Laragon jika belum ada
      const bootstrapConn = await mysql.createConnection({
        host: cfg.host,
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        allowPublicKeyRetrieval: true,
        ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
        multipleStatements: true,
      });
      try {
        try {
          await bootstrapConn.query(
            `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
          );
        } catch {
          // Beberapa layanan MySQL Cloud (mis. Aiven/TiDB) sudah menyediakan database dan membatasi CREATE DATABASE
        }
        await bootstrapConn.query(`USE \`${dbName}\``);
        const schemaPath = path.join(__dirname, "..", "database", "schema.sql");
        const ddl = fs.readFileSync(schemaPath, "utf8");
        await bootstrapConn.query(ddl);
      } finally {
        await bootstrapConn.end();
      }
    })();
  }
  await state.initPromise;
}

function normalizeResult(result) {
  if (Array.isArray(result)) {
    return { rows: result, rowCount: result.length, insertId: 0 };
  }
  return {
    rows: [],
    rowCount: result?.affectedRows ?? 0,
    insertId: result?.insertId ?? 0,
  };
}

async function query(sql, params = []) {
  await ensureSchemaInitialized();
  const [result] = await getPool().execute(sql, params);
  return normalizeResult(result);
}

/**
 * ACID InnoDB Transaction wrapper (START TRANSACTION / COMMIT / ROLLBACK)
 */
async function withTransaction(fn) {
  await ensureSchemaInitialized();
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const tx = {
      async query(sql, params = []) {
        const [result] = await conn.execute(sql, params);
        return normalizeResult(result);
      },
    };
    const out = await fn(tx);
    await conn.commit();
    return out;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function closeDb() {
  if (state.pool) {
    await state.pool.end();
    state.pool = null;
  }
  state.initPromise = null;
}

module.exports = { query, withTransaction, ensureSchemaInitialized, closeDb };
