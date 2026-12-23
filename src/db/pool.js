import mysql from 'mysql2/promise';
import { config } from '../config/env.js';

let pool = null;

function createPoolFromConfig(hisCfg = config.his) {
  const p = mysql.createPool({
    host: hisCfg.host,
    port: Number(hisCfg.port || 3306),
    user: hisCfg.user,
    password: hisCfg.password,
    database: hisCfg.database,
    charset: 'utf8mb4',
    dateStrings: true,
    waitForConnections: true,
    connectionLimit: Number(hisCfg.connectionLimit || 15),
    queueLimit: 0,
    connectTimeout: 8000,
    timezone: '+07:00',
  });
  // Enforce UTF-8 session charset even when MariaDB uses skip-character-set-client-handshake / tis620 default
  p.pool.on('connection', (conn) => {
    conn.query('SET NAMES utf8mb4');
  });
  return p;
}

export function getPool() {
  if (!pool) {
    pool = createPoolFromConfig(config.his);
  }
  return pool;
}

export async function rebuildPool(newHisCfg = config.his) {
  const oldPool = pool;
  pool = createPoolFromConfig(newHisCfg);
  if (oldPool) {
    try {
      await oldPool.end();
    } catch {
      // ignore close error on stale pool
    }
  }
  return pool;
}

export async function closePool() {
  if (!pool) return;
  const oldPool = pool;
  pool = null;
  try {
    await oldPool.end();
  } catch {
    // ignore close error during shutdown
  }
}

export async function query(sql, params = []) {
  const p = getPool();
  const [rows] = await p.query(sql, params);
  return rows;
}

export async function testHisConnection(customCfg = null) {
  const cfg = customCfg
    ? {
        host: customCfg.host || config.his.host,
        port: Number(customCfg.port || config.his.port || 3306),
        user: customCfg.user || config.his.user,
        password: customCfg.password !== undefined ? customCfg.password : config.his.password,
        database: customCfg.database || config.his.database,
      }
    : config.his;

  const started = Date.now();
  const conn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    charset: 'utf8mb4',
    dateStrings: true,
    connectTimeout: 8000,
  });

  try {
    await conn.query('SET NAMES utf8mb4');
    const [verRows] = await conn.query(
      'SELECT VERSION() AS version, DATABASE() AS db, @@character_set_database AS charset, @@collation_database AS collation'
    );
    const [setupRows] = await conn
      .query('SELECT hcode, hi_hsp_nm, hi_chw_nm, addr, tel FROM setup LIMIT 1')
      .catch(() => [[]]);
    const [tblRows] = await conn.query(
      `SELECT TABLE_NAME FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ('dct','cln','oapp','holiday','pt','ovst','lab','xray','prcd','slot_setup','slot_clinic')`,
      [cfg.database]
    );
    const tables = tblRows.map(r => r.TABLE_NAME);

    return {
      ok: true,
      latencyMs: Date.now() - started,
      server: verRows[0] || {},
      hospital: setupRows[0] || null,
      tables: {
        dct: tables.includes('dct'),
        cln: tables.includes('cln'),
        oapp: tables.includes('oapp'),
        holiday: tables.includes('holiday'),
        pt: tables.includes('pt'),
        ovst: tables.includes('ovst'),
        lab: tables.includes('lab'),
        xray: tables.includes('xray'),
        prcd: tables.includes('prcd'),
        slot_setup: tables.includes('slot_setup'),
        slot_clinic: tables.includes('slot_clinic'),
      },
    };
  } finally {
    await conn.end();
  }
}
