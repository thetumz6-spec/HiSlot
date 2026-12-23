import { config } from '../config/env.js';
import { query } from '../db/pool.js';
import { crc16Hi } from '../utils/hi-rules.js';
import {
  AUTH_COOKIE,
  verifyUserIsAdmin,
  checkAdminUnlockPassword,
  optionalAuth,
  requireAuth,
} from '../plugins/auth.js';

export default async function authRoutes(fastify) {
  // Public info for Login screen and Legacy booking header
  fastify.get('/api/auth/public-info', async () => {
    try {
      const rows = await query('SELECT hcode, hi_hsp_nm, hi_chw_nm, addr, tel FROM setup LIMIT 1');
      return {
        connected: true,
        hospital: rows[0] || { hi_hsp_nm: 'โรงพยาบาล', hcode: '' },
        defaultDctFormat: config.defaultDctFormat,
        allowOtherClinicBooking: config.allowOtherClinicBooking,
      };
    } catch (err) {
      return {
        connected: false,
        error: err.message,
        hospital: { hi_hsp_nm: 'ระบบจัดการนัด Slot Time', hcode: '' },
        defaultDctFormat: config.defaultDctFormat,
        allowOtherClinicBooking: config.allowOtherClinicBooking,
      };
    }
  });

  // Login using admin/hcode OR hi.dct (BINARY dct.dct + CRC16 dct.psswrd)
  fastify.post('/api/auth/login', async (request, reply) => {
    const { username, password } = request.body || {};
    const dctCode = String(username || '').trim();
    const pwd = String(password || '').trim();

    if (!dctCode || !pwd) {
      return reply.code(400).send({ error: 'กรุณากรอกรหัสผู้ใช้ และรหัสผ่าน' });
    }

    // Built-in Admin login: username = "admin", password = hi.setup.hcode
    if (dctCode.toLowerCase() === 'admin') {
      const setupRows = await query('SELECT hcode, hi_hsp_nm FROM setup LIMIT 1');
      const hcode = String(setupRows[0]?.hcode || '').trim();
      if (!hcode || pwd !== hcode) {
        return reply.code(401).send({ error: 'รหัสผ่านผู้ดูแลระบบ (admin) ไม่ถูกต้อง' });
      }
      const payload = {
        id: 0,
        dct: 'admin',
        lcno: '',
        fullName: 'ผู้ดูแลระบบ (Admin)',
        providertype: 'ADMIN',
        isAdmin: true,
      };
      const token = fastify.jwt.sign(payload, { expiresIn: '12h' });
      reply.setCookie(AUTH_COOKIE, token, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 60 * 60 * 12,
      });
      return { ok: true, user: payload };
    }

    const crcPwd = crc16Hi(pwd);
    const rows = await query(
      `SELECT id, dct, lcno, fname, lname, dspname, providertype, statusdct, is_staff
       FROM dct
       WHERE BINARY dct = ? AND TRIM(psswrd) = ?
       LIMIT 1`,
      [dctCode, crcPwd]
    );

    if (!rows.length) {
      return reply.code(401).send({ error: 'รหัสผู้ใช้ (dct) หรือรหัสผ่านไม่ถูกต้อง (กรุณาตรวจสอบตัวพิมพ์เล็ก-ใหญ่)' });
    }

    const userRow = rows[0];
    const isAdmin = await verifyUserIsAdmin(userRow);
    const fullName = `${userRow.fname || ''} ${userRow.lname || ''}`.trim() || userRow.dspname || userRow.dct;

    const payload = {
      id: userRow.id,
      dct: userRow.dct,
      lcno: userRow.lcno || '',
      fullName,
      providertype: userRow.providertype || '',
      isAdmin,
    };

    const token = fastify.jwt.sign(payload, { expiresIn: '12h' });
    reply.setCookie(AUTH_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 60 * 60 * 12,
    });

    return { ok: true, user: payload };
  });

  // Unlock Admin privilege for current logged-in user
  fastify.post('/api/auth/unlock-admin', { preHandler: [requireAuth] }, async (request, reply) => {
    const { adminPassword } = request.body || {};
    const valid = await checkAdminUnlockPassword(adminPassword);
    if (!valid) {
      return reply.code(403).send({ error: 'รหัสผ่านผู้ดูแลระบบ (Admin) ไม่ถูกต้อง' });
    }
    const payload = {
      ...request.user,
      isAdmin: true,
    };
    delete payload.iat;
    delete payload.exp;

    const token = fastify.jwt.sign(payload, { expiresIn: '12h' });
    reply.setCookie(AUTH_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 60 * 60 * 12,
    });

    return { ok: true, user: payload };
  });

  fastify.post('/api/auth/logout', async (request, reply) => {
    reply.clearCookie(AUTH_COOKIE, { path: '/' });
    return { ok: true };
  });

  fastify.get('/api/auth/me', async (request, reply) => {
    await optionalAuth(request);
    if (!request.user) {
      return reply.code(401).send({ authenticated: false });
    }
    return {
      authenticated: true,
      user: request.user,
      defaultDctFormat: config.defaultDctFormat,
    };
  });
}
