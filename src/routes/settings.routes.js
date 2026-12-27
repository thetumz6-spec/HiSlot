import { config, updateEnvValues } from '../config/env.js';
import { query, rebuildPool, testHisConnection } from '../db/pool.js';
import { ensureSlotTablesAndSeed, seedDefaultSlotsForClinic } from '../db/migrations.js';
import { requireAuth, requireAdmin, requireSuperAdmin, isSuperAdminUser } from '../plugins/auth.js';
import { DEFAULT_CLINIC_CONTACT_TEL, encodeClinicForOapp, getTodayYmd, toYmd, intToTimeStr, sanitizeTis620Text } from '../utils/hi-rules.js';
import { sendAppointmentMorpromNotify, clearMorpromTokenCache } from '../services/morprom-notify.js';

export default async function settingsRoutes(fastify) {
  // Get current HIS & system config (password masked; HIS DB details strictly for username = admin)
  fastify.get('/api/settings/his', { preHandler: [requireAuth] }, async (request) => {
    const isSuperAdmin = isSuperAdminUser(request.user);
    return {
      his: isSuperAdmin
        ? {
            host: config.his.host,
            port: config.his.port,
            user: config.his.user,
            database: config.his.database,
            hasPassword: Boolean(config.his.password),
          }
        : null,
      defaultDctFormat: config.defaultDctFormat,
      allowOtherClinicBooking: config.allowOtherClinicBooking,
      registerBeforeMins: config.registerBeforeMins,
      adminDctCodes: config.adminDctCodes.join(','),
      isAdmin: Boolean(request.user?.isAdmin),
      isSuperAdmin,
    };
  });

  // Test HIS connection (supports testing unsaved parameters — username = admin only)
  fastify.post('/api/settings/his/test', { preHandler: [requireSuperAdmin] }, async (request, reply) => {
    const b = request.body || {};
    const customCfg = b.host
      ? {
          host: String(b.host).trim(),
          port: Number(b.port || 3306),
          user: String(b.user || '').trim(),
          password: b.password ? String(b.password) : config.his.password,
          database: String(b.database || 'hi').trim(),
        }
      : null;

    try {
      const result = await testHisConnection(customCfg);
      return result;
    } catch (err) {
      return reply.code(400).send({
        ok: false,
        error: `เชื่อมต่อ HIS ไม่สำเร็จ: ${err.message}`,
      });
    }
  });

  // Save HIS settings to .env & reconnect pool (HIS DB fields restricted to username = admin; adminDctCodes allowed for Admin)
  fastify.post('/api/settings/his/save', { preHandler: [requireAdmin] }, async (request, reply) => {
    const b = request.body || {};
    const wantsHisChange = Boolean(
      b.host || b.port || b.user || (b.password && String(b.password).trim() !== '') || b.database || b.defaultDctFormat
    );
    if (wantsHisChange && !isSuperAdminUser(request.user)) {
      return reply.code(403).send({
        error: 'เฉพาะรหัสผู้ใช้ admin เท่านั้นที่สามารถแก้ไขการตั้งค่าเชื่อมต่อ HIS ได้',
        code: 'FORBIDDEN_SUPER_ADMIN',
      });
    }
    const updates = {};
    if (b.host) updates.HIS_HOST = String(b.host).trim();
    if (b.port) updates.HIS_PORT = String(Number(b.port));
    if (b.user) updates.HIS_USER = String(b.user).trim();
    if (b.password && String(b.password).trim() !== '') updates.HIS_PASSWORD = String(b.password);
    if (b.database) updates.HIS_DATABASE = String(b.database).trim();
    if (b.defaultDctFormat) updates.DEFAULT_DCT_FORMAT = String(b.defaultDctFormat).trim();
    if (b.adminDctCodes !== undefined) updates.ADMIN_DCT_CODES = String(b.adminDctCodes).trim();

    // Test before saving
    const testCfg = {
      host: updates.HIS_HOST || config.his.host,
      port: Number(updates.HIS_PORT || config.his.port),
      user: updates.HIS_USER || config.his.user,
      password: updates.HIS_PASSWORD !== undefined ? updates.HIS_PASSWORD : config.his.password,
      database: updates.HIS_DATABASE || config.his.database,
    };

    try {
      await testHisConnection(testCfg);
    } catch (err) {
      return reply.code(400).send({ ok: false, error: `ทดสอบเชื่อมต่อไม่ผ่าน ไม่ได้บันทึกค่า: ${err.message}` });
    }

    updateEnvValues(updates);
    await rebuildPool(config.his);
    await ensureSlotTablesAndSeed(fastify.log);

    return { ok: true, message: 'บันทึกการตั้งค่าและเชื่อมต่อ HIS ใหม่เรียบร้อยแล้ว' };
  });

  // Pull clinic data from hi.cln joined with hi.slot_clinic status (username = admin only)
  fastify.get('/api/settings/his/sync-clinics', { preHandler: [requireSuperAdmin] }, async () => {
    const [hisClinics, slotClinics] = await Promise.all([
      query(`SELECT id, cln, dspname, namecln, specialty, fixdayfu, chronicfu FROM cln WHERE cln IS NOT NULL AND TRIM(cln) != '' ORDER BY cln ASC`),
      query('SELECT * FROM slot_clinic'),
    ]);
    const slotMap = new Map(slotClinics.map(c => [c.cln, c]));

    const merged = hisClinics.map(c => {
      const sc = slotMap.get(c.cln);
      return {
        cln: c.cln,
        oapp_cln_code: encodeClinicForOapp(c.cln),
        dspname: (c.dspname || '').trim(),
        namecln: (c.namecln || '').trim(),
        chronicfu: c.chronicfu || '',
        fixdayfu: c.fixdayfu || '',
        inSlotSystem: Boolean(sc),
        slotActive: sc ? Number(sc.is_active) === 1 : false,
        sort_order: sc ? sc.sort_order : 999,
      };
    });

    return { count: merged.length, clinics: merged };
  });

  // Pull appointment data preview from hi.oapp (username = admin only)
  fastify.get('/api/settings/his/sync-oapp', { preHandler: [requireSuperAdmin] }, async (request) => {
    const date = toYmd(request.query?.date) || getTodayYmd();
    const cln = String(request.query?.cln || '').trim();
    const limit = Math.min(500, Math.max(10, Number(request.query?.limit || 150)));

    const params = [date];
    let clnWhere = '';
    if (cln) {
      const shortCode = encodeClinicForOapp(cln);
      if (shortCode !== cln) {
        clnWhere = ' AND BINARY o.cln IN (?, ?)';
        params.push(shortCode, cln);
      } else {
        clnWhere = ' AND BINARY o.cln = ?';
        params.push(cln);
      }
    }

    const rows = await query(
      `SELECT o.id, o.vn, o.hn, CONCAT(COALESCE(p.pname,''), COALESCE(p.fname,''), ' ', COALESCE(p.lname,'')) AS patient_name,
              DATE_FORMAT(o.vstdate,'%Y-%m-%d') AS vstdate, o.vsttime,
              o.dct, o.cln, o.dscrptn, DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate,
              o.futime, o.fuok, o.slot_id
       FROM oapp o
       LEFT JOIN pt p ON p.hn = o.hn
       WHERE o.fudate = ? ${clnWhere}
       ORDER BY o.futime ASC, o.id DESC
       LIMIT ?`,
      [...params, limit]
    );

    return {
      date,
      count: rows.length,
      appointments: rows.map(r => ({
        ...r,
        futimeText: intToTimeStr(r.futime) || '-',
      })),
    };
  });

  // ================= ADMIN-ONLY hi_setup (HISLOT) SETTINGS =================
  const HI_SETUP_DEFAULTS = {
    common_code: 'HISLOT',
    value1: 'http://localhost:3080/appoint',
    value2: '10954',
    remark: 'ตั้งค่าลิงก์ระบบนัด HiSlot',
    enable_flg: 'Y',
  };

  fastify.get('/api/settings/hi-setup', { preHandler: [requireAdmin] }, async () => {
    try {
      const rows = await query(
        `SELECT id, common_code, value1, value2, value3, DATE_FORMAT(cdate, '%Y-%m-%d') AS cdate, remark, enable_flg
         FROM hi_setup
         WHERE common_code = 'HISLOT'
         ORDER BY id ASC
         LIMIT 1`
      );
      if (rows.length > 0) {
        const r = rows[0];
        return {
          exists: true,
          hiSetup: {
            id: r.id,
            common_code: (r.common_code || HI_SETUP_DEFAULTS.common_code).trim(),
            value1: (r.value1 || '').trim(),
            value2: (r.value2 || '').trim(),
            value3: (r.value3 || '').trim(),
            cdate: r.cdate || '',
            remark: (r.remark || '').trim(),
            enable_flg: r.enable_flg === 'N' ? 'N' : 'Y',
          },
          defaults: HI_SETUP_DEFAULTS,
        };
      }
      return {
        exists: false,
        hiSetup: { ...HI_SETUP_DEFAULTS, value3: '', cdate: '' },
        defaults: HI_SETUP_DEFAULTS,
      };
    } catch (err) {
      return {
        exists: false,
        tableError: err.message,
        hiSetup: { ...HI_SETUP_DEFAULTS, value3: '', cdate: '' },
        defaults: HI_SETUP_DEFAULTS,
      };
    }
  });

  fastify.post('/api/settings/hi-setup/save', { preHandler: [requireAdmin] }, async (request, reply) => {
    const b = request.body || {};
    const commonCode = sanitizeTis620Text(b.common_code || HI_SETUP_DEFAULTS.common_code, 50) || 'HISLOT';
    const value1 = sanitizeTis620Text(b.value1 !== undefined ? b.value1 : HI_SETUP_DEFAULTS.value1, 100);
    const value2 = sanitizeTis620Text(b.value2 !== undefined ? b.value2 : HI_SETUP_DEFAULTS.value2, 100);
    const remark = sanitizeTis620Text(b.remark !== undefined ? b.remark : HI_SETUP_DEFAULTS.remark, 50);
    const enableFlg = b.enable_flg === 'N' || b.enable_flg === false ? 'N' : 'Y';

    if (!value1) {
      return reply.code(400).send({ error: 'กรุณาระบุ value1 (URL เรียกหน้าใบนัด)' });
    }

    try {
      const existing = await query(
        'SELECT id FROM hi_setup WHERE common_code = ? ORDER BY id ASC LIMIT 1',
        [commonCode]
      );
      if (existing.length > 0) {
        await query(
          `UPDATE hi_setup
           SET value1 = ?, value2 = ?, remark = ?, enable_flg = ?, cdate = CURDATE()
           WHERE id = ?`,
          [value1, value2, remark, enableFlg, existing[0].id]
        );
      } else {
        await query(
          `INSERT INTO hi_setup (common_code, value1, value2, cdate, remark, enable_flg)
           VALUES (?, ?, ?, CURDATE(), ?, ?)`,
          [commonCode, value1, value2, remark, enableFlg]
        );
      }

      const [saved] = await query(
        `SELECT id, common_code, value1, value2, DATE_FORMAT(cdate, '%Y-%m-%d') AS cdate, remark, enable_flg
         FROM hi_setup WHERE common_code = ? ORDER BY id ASC LIMIT 1`,
        [commonCode]
      );

      return {
        ok: true,
        message: `บันทึกการตั้งค่า hi_setup (${commonCode}) เรียบร้อยแล้ว`,
        hiSetup: saved || { common_code: commonCode, value1, value2, remark, enable_flg: enableFlg },
      };
    } catch (err) {
      return reply.code(500).send({ error: `บันทึก hi_setup ไม่สำเร็จ: ${err.message}` });
    }
  });

  // ================= ADMIN-ONLY LINE MORPROM NOTIFICATION SETTINGS =================
  fastify.get('/api/settings/morprom', { preHandler: [requireAdmin] }, async () => {
    return {
      morprom: {
        enabled: config.morprom.enabled,
        tokenApiUrl: config.morprom.tokenApiUrl,
        user: config.morprom.user,
        hasPasswordHash: Boolean(config.morprom.passwordHash),
        hospitalCode: config.morprom.hospitalCode,
        sendUrl: config.morprom.sendUrl,
        logoUrl: config.morprom.logoUrl,
        hospName: config.morprom.hospName,
      },
    };
  });

  fastify.post('/api/settings/morprom/save', { preHandler: [requireAdmin] }, async (request) => {
    const b = request.body || {};
    const updates = {
      MORPROM_ENABLED: b.enabled ? '1' : '0',
    };
    if (b.tokenApiUrl !== undefined) updates.MORPROM_TOKEN_API_URL = String(b.tokenApiUrl).trim();
    if (b.user !== undefined) updates.MORPROM_USER = String(b.user).trim();
    if (b.passwordHash !== undefined && String(b.passwordHash).trim() !== '') {
      updates.MORPROM_PASSWORD_HASH = String(b.passwordHash).trim();
    }
    if (b.hospitalCode !== undefined) updates.MORPROM_HOSPITAL_CODE = String(b.hospitalCode).trim();
    if (b.sendUrl !== undefined) updates.MORPROM_SEND_URL = String(b.sendUrl).trim();
    if (b.logoUrl !== undefined) updates.MORPROM_LOGO_URL = String(b.logoUrl).trim();
    if (b.hospName !== undefined) updates.MORPROM_HOSP_NAME = String(b.hospName).trim();

    updateEnvValues(updates);
    clearMorpromTokenCache();

    return {
      ok: true,
      message: 'บันทึกการตั้งค่าแจ้งเตือน LINE หมอพร้อมเรียบร้อยแล้ว',
      morprom: {
        enabled: config.morprom.enabled,
        tokenApiUrl: config.morprom.tokenApiUrl,
        user: config.morprom.user,
        hasPasswordHash: Boolean(config.morprom.passwordHash),
        hospitalCode: config.morprom.hospitalCode,
        sendUrl: config.morprom.sendUrl,
        logoUrl: config.morprom.logoUrl,
        hospName: config.morprom.hospName,
      },
    };
  });

  fastify.post('/api/settings/morprom/test', { preHandler: [requireAdmin] }, async (request, reply) => {
    const b = request.body || {};
    const cid = String(b.cid || '').replace(/\D/g, '');
    if (cid.length !== 13) {
      return reply.code(400).send({ error: 'กรุณากรอกเลขบัตรประชาชน 13 หลักสำหรับทดสอบส่ง' });
    }

    const customCfg = {
      tokenApiUrl: b.tokenApiUrl !== undefined ? String(b.tokenApiUrl).trim() : config.morprom.tokenApiUrl,
      user: b.user !== undefined ? String(b.user).trim() : config.morprom.user,
      passwordHash: b.passwordHash && String(b.passwordHash).trim() !== ''
        ? String(b.passwordHash).trim()
        : config.morprom.passwordHash,
      hospitalCode: b.hospitalCode !== undefined ? String(b.hospitalCode).trim() : config.morprom.hospitalCode,
      sendUrl: b.sendUrl !== undefined ? String(b.sendUrl).trim() : config.morprom.sendUrl,
      logoUrl: b.logoUrl !== undefined ? String(b.logoUrl).trim() : config.morprom.logoUrl,
      hospName: b.hospName !== undefined ? String(b.hospName).trim() : config.morprom.hospName,
    };

    try {
      const result = await sendAppointmentMorpromNotify({
        cid,
        hn: '000000',
        fullName: 'ผู้ป่วยทดสอบระบบ (Test)',
        pttypeName: 'ทดสอบระบบแจ้งเตือนนัด',
        clinicName: 'อายุรกรรม (ทดสอบ Slot Time)',
        doctorName: 'แพทย์ทดสอบ',
        isSlot: true,
        fudate: getTodayYmd(),
        futime: 900,
        slotLabel: '09:00 - 10:00',
        labs: [{ name: 'CBC, FBS (ทดสอบ)', time: '07:00' }],
        xrays: [{ name: 'CXR (ทดสอบ)', time: '08:00' }],
        labTime: '07:00',
        xrayTime: '08:00',
        dscrptn: 'นัดตรวจตามเวลา 09.00 (กรุณามาตรงเวลานัดหมาย) งดอาหาร ดื่มน้ำเปล่าได้',
        printInstruction: 'กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด',
      }, customCfg);

      if (!result.ok) {
        return reply.code(400).send({ ok: false, error: result.reason || 'ส่งทดสอบไม่สำเร็จ' });
      }
      return {
        ok: true,
        message: `ส่งข้อความทดสอบแจ้งเตือนนัดไปยัง LINE หมอพร้อม (CID ${cid}) สำเร็จ`,
        response: result.data,
      };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err.message });
    }
  });

  // ================= ADMIN-ONLY BOOKING POLICY =================
  fastify.post('/api/settings/booking-policy', { preHandler: [requireAdmin] }, async (request, reply) => {
    const b = request.body || {};
    const updates = {};
    const messages = [];

    if (b.allowOtherClinicBooking !== undefined) {
      const allow = Boolean(b.allowOtherClinicBooking);
      updates.ALLOW_OTHER_CLINIC_BOOKING = allow ? '1' : '0';
      messages.push(
        allow
          ? 'เปิดการนัดคลินิกอื่นเรียบร้อยแล้ว'
          : 'ปิดการนัดคลินิกอื่นแล้ว (อนุญาตเฉพาะ Slot คลินิกตัวเอง และ LAB / X-RAY)'
      );
    }

    if (b.registerBeforeMins !== undefined) {
      const raw = Number(b.registerBeforeMins);
      if (!Number.isFinite(raw) || raw < 0 || raw > 180) {
        return reply.code(400).send({ error: 'กรุณาระบุเวลาลงทะเบียนก่อนนัดระหว่าง 0 - 180 นาที' });
      }
      const mins = Math.round(raw);
      updates.REGISTER_BEFORE_MINS = String(mins);
      messages.push(
        mins > 0
          ? `บันทึกเวลาลงทะเบียนก่อนนัด ${mins} นาที เรียบร้อยแล้ว`
          : 'ปิดการแสดงขั้นตอนมาลงทะเบียนในใบนัดเรียบร้อยแล้ว'
      );
    }

    if (Object.keys(updates).length > 0) {
      updateEnvValues(updates);
    }

    return {
      ok: true,
      allowOtherClinicBooking: config.allowOtherClinicBooking,
      registerBeforeMins: config.registerBeforeMins,
      message: messages.join(' • ') || 'บันทึกนโยบายเรียบร้อยแล้ว',
    };
  });

  // ================= ADMIN-ONLY CLINIC MANAGEMENT =================
  fastify.post('/api/settings/clinics', { preHandler: [requireAdmin] }, async (request, reply) => {
    const b = request.body || {};
    const cln = String(b.cln || '').trim();
    if (!cln) return reply.code(400).send({ error: 'กรุณาระบุรหัสคลินิก' });

    const clnRows = await query('SELECT cln, dspname, namecln FROM cln WHERE BINARY cln = ? LIMIT 1', [cln]);
    const clinicName =
      String(b.clinic_name || '').trim() ||
      (clnRows[0]?.dspname || '').trim() ||
      (clnRows[0]?.namecln || '').trim() ||
      cln;

    const oappClnCode = encodeClinicForOapp(cln);
    const sortOrder = Number(b.sort_order || 50);
    const contactTel = String(b.contact_tel || '').trim().slice(0, 100) || DEFAULT_CLINIC_CONTACT_TEL;

    await query(
      `INSERT INTO slot_clinic (cln, oapp_cln_code, clinic_name, contact_tel, sort_order, is_active, updated_by)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON DUPLICATE KEY UPDATE
         clinic_name = VALUES(clinic_name),
         oapp_cln_code = VALUES(oapp_cln_code),
         contact_tel = COALESCE(NULLIF(TRIM(VALUES(contact_tel)), ''), contact_tel),
         sort_order = VALUES(sort_order),
         is_active = 1,
         updated_by = VALUES(updated_by)`,
      [cln, oappClnCode, clinicName, contactTel, sortOrder, request.user.dct]
    );

    // Ensure default 09:00-14:00 slots exist for this clinic
    const [{ cnt }] = await query('SELECT COUNT(*) AS cnt FROM slot_setup WHERE BINARY cln = ?', [cln]);
    if (Number(cnt) === 0) {
      await seedDefaultSlotsForClinic(cln, request.user.dct);
    }

    const saved = await query('SELECT * FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cln]);
    return { ok: true, clinic: saved[0] };
  });

  fastify.put('/api/settings/clinics/:cln', { preHandler: [requireAdmin] }, async (request, reply) => {
    const cln = String(request.params.cln || '').trim();
    const b = request.body || {};
    const rows = await query('SELECT * FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cln]);
    if (!rows.length) return reply.code(404).send({ error: 'ไม่พบคลินิกในระบบ Slot' });

    const cur = rows[0];
    const nextContactTel = b.contact_tel !== undefined
      ? (String(b.contact_tel || '').trim().slice(0, 100) || DEFAULT_CLINIC_CONTACT_TEL)
      : (String(cur.contact_tel || '').trim() || DEFAULT_CLINIC_CONTACT_TEL);
    await query(
      `UPDATE slot_clinic SET clinic_name = ?, contact_tel = ?, sort_order = ?, is_active = ?, updated_by = ?
       WHERE BINARY cln = ?`,
      [
        String(b.clinic_name ?? cur.clinic_name).trim(),
        nextContactTel,
        Number(b.sort_order ?? cur.sort_order),
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : cur.is_active,
        request.user.dct,
        cln,
      ]
    );

    const updated = await query('SELECT * FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cln]);
    return { ok: true, clinic: updated[0] };
  });

  fastify.delete('/api/settings/clinics/:cln', { preHandler: [requireAdmin] }, async (request) => {
    const cln = String(request.params.cln || '').trim();
    await query('UPDATE slot_clinic SET is_active = 0, updated_by = ? WHERE BINARY cln = ?', [request.user.dct, cln]);
    return { ok: true };
  });
}
