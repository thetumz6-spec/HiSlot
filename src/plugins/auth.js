import { config } from '../config/env.js';
import { query } from '../db/pool.js';

export const AUTH_COOKIE = 'hislot_token';

export async function verifyUserIsAdmin(dctRow) {
  if (!dctRow) return false;
  if (String(dctRow.is_staff || '') === '1') return true;
  if (config.adminDctCodes.includes(String(dctRow.dct || '').trim())) return true;
  return false;
}

export async function checkAdminUnlockPassword(inputPwd) {
  const pwd = String(inputPwd || '').trim();
  if (!pwd) return false;
  if (config.adminPassword && pwd === config.adminPassword) return true;
  // Allow HIS setup.hcode, setup._editpass, or setup.passset
  try {
    const rows = await query('SELECT hcode, _editpass, passset FROM setup LIMIT 1');
    if (rows[0]) {
      const hcode = String(rows[0].hcode || '').trim();
      const editPass = String(rows[0]._editpass || '').trim();
      const passSet = String(rows[0].passset || '').trim();
      if ((hcode && pwd === hcode) || (editPass && pwd === editPass) || (passSet && pwd === passSet)) {
        return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

export async function optionalAuth(request) {
  try {
    const token = request.cookies?.[AUTH_COOKIE];
    if (!token) {
      request.user = null;
      return;
    }
    const decoded = await request.server.jwt.verify(token);
    request.user = decoded;
  } catch {
    request.user = null;
  }
}

export async function requireAuth(request, reply) {
  await optionalAuth(request);
  if (!request.user) {
    return reply.code(401).send({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน', code: 'UNAUTHORIZED' });
  }
}

export function isSuperAdminUser(user) {
  return (
    String(user?.dct || '').trim().toLowerCase() === 'admin' &&
    Number(user?.id) === 0 &&
    user?.providertype === 'ADMIN'
  );
}

export async function requireAdmin(request, reply) {
  await optionalAuth(request);
  if (!request.user) {
    return reply.code(401).send({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน', code: 'UNAUTHORIZED' });
  }
  if (!request.user.isAdmin) {
    return reply.code(403).send({
      error: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถจัดการคลินิกและตั้งค่าสิทธิ์นี้ได้',
      code: 'FORBIDDEN_ADMIN',
    });
  }
}

export async function requireSuperAdmin(request, reply) {
  await optionalAuth(request);
  if (!request.user) {
    return reply.code(401).send({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน', code: 'UNAUTHORIZED' });
  }
  if (!isSuperAdminUser(request.user)) {
    return reply.code(403).send({
      error: 'เฉพาะรหัสผู้ใช้ admin เท่านั้นที่สามารถเข้าถึงการตั้งค่าเชื่อมต่อ HIS ได้',
      code: 'FORBIDDEN_SUPER_ADMIN',
    });
  }
}
