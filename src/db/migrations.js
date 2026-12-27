import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config/env.js';
import { getPool } from './pool.js';
import {
  DEFAULT_CLINIC_CONTACT_TEL,
  DEFAULT_SLOT_CLINICS,
  DEFAULT_CLINIC_SLOTS,
  encodeClinicForOapp,
} from '../utils/hi-rules.js';

export async function ensureSlotTablesAndSeed(logger = console) {
  const pool = getPool();
  const sqlPath = path.join(ROOT_DIR, 'sql', '001_create_slot_setup.sql');
  const rawSql = fs.readFileSync(sqlPath, 'utf8');

  const cleanedSql = rawSql
    .split(/\r?\n/)
    .filter(line => !line.trim().startsWith('--'))
    .join('\n');

  const statements = cleanedSql
    .split(/;\s*(?:\r?\n|$)/)
    .map(s => s.trim())
    .filter(Boolean);

  for (const stmt of statements) {
    await pool.query(stmt);
  }

  // Ensure slot_clinic.contact_tel column exists on existing installations
  try {
    const [telColRows] = await pool.query(
      `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'slot_clinic'
         AND COLUMN_NAME = 'contact_tel'
       LIMIT 1`
    );
    if (telColRows.length === 0) {
      await pool.query(
        `ALTER TABLE slot_clinic
         ADD COLUMN contact_tel VARCHAR(100) NOT NULL DEFAULT ?
         COMMENT 'เบอร์ติดต่อคลินิก (แสดงในใบนัดและแจ้งเตือน)'
         AFTER clinic_name`,
        [DEFAULT_CLINIC_CONTACT_TEL]
      );
      logger.info?.('[HiSlot] Added contact_tel column to hi.slot_clinic');
    }
  } catch (err) {
    logger.warn?.(`[HiSlot] Skipped slot_clinic.contact_tel migration: ${err.message}`);
  }

  // Seed default 9 clinics into hi.slot_clinic if empty
  const [clinicCount] = await pool.query('SELECT COUNT(*) AS cnt FROM slot_clinic');
  if (Number(clinicCount[0]?.cnt || 0) === 0) {
    for (const item of DEFAULT_SLOT_CLINICS) {
      // Pull real display name from hi.cln if available
      const [clnRows] = await pool.query(
        'SELECT dspname, namecln FROM cln WHERE BINARY cln = ? LIMIT 1',
        [item.cln]
      );
      const clinicName =
        (clnRows[0]?.dspname && clnRows[0].dspname.trim()) ||
        (clnRows[0]?.namecln && clnRows[0].namecln.trim()) ||
        item.clinic_name;

      await pool.query(
        `INSERT IGNORE INTO slot_clinic (cln, oapp_cln_code, clinic_name, sort_order, is_active, updated_by)
         VALUES (?, ?, ?, ?, 1, 'SYSTEM')`,
        [item.cln, encodeClinicForOapp(item.cln), clinicName, item.sort_order]
      );
    }
    logger.info?.('[HiSlot] Seeded default 9 clinics into hi.slot_clinic');
  }

  // Seed default 09:00-14:00 (break 12:00-13:00) slots into hi.slot_setup for any enabled clinic with 0 slots
  const [clinics] = await pool.query('SELECT cln FROM slot_clinic WHERE is_active = 1');
  for (const c of clinics) {
    const [slotCnt] = await pool.query(
      'SELECT COUNT(*) AS cnt FROM slot_setup WHERE BINARY cln = ?',
      [c.cln]
    );
    if (Number(slotCnt[0]?.cnt || 0) === 0) {
      await seedDefaultSlotsForClinic(c.cln, 'SYSTEM');
    }
  }

  // Upgrade legacy default 11:00 and 13:00 slots that had LAB disabled (empty lab_times) to the new hospital LAB presets
  await pool.query(
    `UPDATE slot_setup
        SET allow_lab = 1,
            lab_times = '09:00,09:30,10:00',
            xray_before_mins = 60,
            print_instruction = 'กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด หากมีนัด X-RAY ให้มาก่อนเวลาตรวจ 1 ชม.'
      WHERE is_break = 0
        AND start_time = '11:00:00'
        AND (allow_lab = 0 OR TRIM(COALESCE(lab_times, '')) = '')`
  );
  await pool.query(
    `UPDATE slot_setup
        SET allow_lab = 1,
            lab_times = '11:00',
            xray_before_mins = 60,
            print_instruction = 'กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด หากมีนัด X-RAY ให้มาก่อนเวลาตรวจ 1 ชม.'
      WHERE is_break = 0
        AND start_time = '13:00:00'
        AND (allow_lab = 0 OR TRIM(COALESCE(lab_times, '')) = '')`
  );

  // Seed default HISLOT entry in hi.hi_setup if table exists and entry is missing
  try {
    const [hiSetupRows] = await pool.query(
      "SELECT id FROM hi_setup WHERE common_code = 'HISLOT' LIMIT 1"
    );
    if (hiSetupRows.length === 0) {
      await pool.query(
        `INSERT INTO hi_setup (common_code, value1, value2, cdate, remark, enable_flg)
         VALUES ('HISLOT', 'http://localhost:3080/appoint', '10954', CURDATE(), 'ตั้งค่าลิงก์ระบบนัด HiSlot', 'Y')`
      );
      logger.info?.('[HiSlot] Seeded default HISLOT record into hi.hi_setup');
    }
  } catch (err) {
    logger.warn?.(`[HiSlot] Skipped hi_setup default seed: ${err.message}`);
  }
}

export async function seedDefaultSlotsForClinic(cln, userCode = 'SYSTEM') {
  const pool = getPool();
  for (const s of DEFAULT_CLINIC_SLOTS) {
    await pool.query(
      `INSERT INTO slot_setup
        (cln, slot_no, slot_label, start_time, end_time, futime_int, max_quota, is_break,
         allow_lab, lab_times, allow_xray, xray_before_mins, note_template, print_instruction,
         active_days, is_active, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        cln,
        s.slot_no,
        s.slot_label,
        s.start_time,
        s.end_time,
        s.futime_int,
        s.max_quota,
        s.is_break,
        s.allow_lab,
        s.lab_times,
        s.allow_xray,
        s.xray_before_mins,
        s.note_template,
        s.print_instruction,
        s.active_days,
        userCode,
        userCode,
      ]
    );
  }
}
