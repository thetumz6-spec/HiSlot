import { query } from '../db/pool.js';
import { resolveDctNameMap } from './dct-resolver.js';

export function extractClientIp(request) {
  const xff = request?.headers?.['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim().slice(0, 45);
  return String(request?.ip || request?.socket?.remoteAddress || '').slice(0, 45);
}

export function detectItemTypeFromOappCln(oappCln) {
  const s = String(oappCln || '').trim();
  if (s.length >= 2) {
    if (s.startsWith('7')) return 'LAB';
    if (s.startsWith('8')) return 'XRAY';
    if (s.startsWith('2')) return 'PRCD';
  }
  return 'CLINIC';
}

/**
 * Write an audit log row into hi.slot_oapp_log for CREATE / UPDATE / DELETE actions.
 * Resolves staff/doctor names automatically when not explicitly supplied.
 */
export async function writeOappLog(entry = {}) {
  try {
    const dctCode = String(entry.dct || '').trim();
    const actorCode = String(entry.actor_dct || '').trim();
    let dctName = String(entry.dct_name || '').trim();
    let actorName = String(entry.actor_name || '').trim();

    const toResolve = [];
    if (dctCode && !dctName) toResolve.push(dctCode);
    if (actorCode && !actorName && actorCode.toLowerCase() !== 'admin' && actorCode !== 'WEB') {
      toResolve.push(actorCode);
    }

    if (toResolve.length > 0) {
      const map = await resolveDctNameMap(toResolve);
      if (dctCode && !dctName) dctName = map.get(dctCode)?.short || dctCode;
      if (actorCode && !actorName) actorName = map.get(actorCode)?.short || actorCode;
    }
    if (actorCode.toLowerCase() === 'admin' && !actorName) {
      actorName = 'ผู้ดูแลระบบ (Admin)';
    }

    await query(
      `INSERT INTO slot_oapp_log
        (action, oapp_id, hn, vn, cln, oapp_cln, item_type, slot_id, slot_label,
         fudate, futime, dscrptn, dct, dct_name, actor_dct, actor_name,
         source_mode, client_ip, note, old_data, new_data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(entry.action || 'UNKNOWN').toUpperCase().slice(0, 20),
        entry.oapp_id ? Number(entry.oapp_id) : null,
        Number(entry.hn || 0),
        Number(entry.vn || 0),
        String(entry.cln || '').slice(0, 10),
        String(entry.oapp_cln || '').slice(0, 10),
        String(entry.item_type || 'CLINIC').slice(0, 20),
        entry.slot_id ? Number(entry.slot_id) : null,
        String(entry.slot_label || '').slice(0, 60),
        entry.fudate || null,
        Number(entry.futime || 0),
        String(entry.dscrptn || '').slice(0, 120),
        dctCode.slice(0, 10),
        dctName.slice(0, 120),
        actorCode.slice(0, 20),
        actorName.slice(0, 120),
        String(entry.source_mode || 'WEB').slice(0, 20),
        String(entry.client_ip || '').slice(0, 45),
        String(entry.note || '').slice(0, 255),
        entry.old_data ? JSON.stringify(entry.old_data) : null,
        entry.new_data ? JSON.stringify(entry.new_data) : null,
      ]
    );
  } catch (err) {
    console.error('[HiSlot] Failed to write slot_oapp_log:', err.message);
  }
}
