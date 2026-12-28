import { query, getPool } from '../db/pool.js';
import { requireAuth } from '../plugins/auth.js';
import {
  DEFAULT_CLINIC_CONTACT_TEL,
  getOappMatchCodesForClinic,
  normalizeSqlTime,
  timeStrToInt,
  intToTimeStr,
  subtractMinutesFromTime,
  sanitizeTis620Text,
  toYmd,
  getTodayYmd,
  formatThaiDateBe,
} from '../utils/hi-rules.js';

const ISO_DAY_LABELS_TH = {
  1: 'จ.',
  2: 'อ.',
  3: 'พ.',
  4: 'พฤ.',
  5: 'ศ.',
  6: 'ส.',
  7: 'อา.',
};

function minutesToHhmm(totalMins) {
  const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const mm = String(totalMins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseHhmmToMinutes(hhmm) {
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return -1;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return -1;
  }
  return hh * 60 + mm;
}

function hhmmToMinutes(hhmm) {
  const mins = parseHhmmToMinutes(hhmm);
  return mins >= 0 ? mins : 0;
}

async function getFutureSlotBookings(cln, slotIds) {
  const cleanIds = [...new Set((slotIds || []).map(Number).filter(n => n > 0))];
  if (!cleanIds.length) return [];
  const matchCodes = getOappMatchCodesForClinic(cln);
  if (!matchCodes.length) return [];
  const clnPh = matchCodes.map(() => '?').join(',');
  const slotPh = cleanIds.map(() => '?').join(',');
  const rows = await query(
    `SELECT slot_id,
            DATE_FORMAT(fudate, '%Y-%m-%d') AS fudate,
            (WEEKDAY(fudate) + 1) AS iso_dow,
            COUNT(DISTINCT IF(vn > 0, vn, id)) AS booked_cnt
     FROM oapp
     WHERE fudate >= CURDATE()
       AND BINARY cln IN (${clnPh})
       AND slot_id IN (${slotPh})
     GROUP BY slot_id, fudate
     HAVING booked_cnt > 0
     ORDER BY fudate ASC`,
    [...matchCodes, ...cleanIds]
  );
  return rows.map(r => ({
    slot_id: Number(r.slot_id),
    fudate: String(r.fudate),
    iso_dow: Number(r.iso_dow),
    booked_cnt: Number(r.booked_cnt || 0),
  }));
}

function buildImpactEntry({
  type,
  cln,
  clinicName = '',
  slotId,
  slotLabel,
  currentQuota = 0,
  requestedQuota = 0,
  minRequiredQuota = 0,
  affectedBookings = [],
  message = '',
}) {
  const affectedBookingsTotal = affectedBookings.reduce((sum, bk) => sum + bk.booked_cnt, 0);
  const maxBooked = affectedBookings.reduce((mx, bk) => Math.max(mx, bk.booked_cnt), 0);
  return {
    type,
    cln,
    clinicName,
    slotId: Number(slotId || 0),
    slotLabel: String(slotLabel || ''),
    currentQuota: Number(currentQuota || 0),
    requestedQuota: Number(requestedQuota || 0),
    minRequiredQuota: Number(minRequiredQuota || maxBooked || 0),
    maxBooked,
    affectedDatesCount: affectedBookings.length,
    affectedBookingsTotal,
    sampleDates: affectedBookings.slice(0, 10).map(bk => ({
      date: bk.fudate,
      dateTh: formatThaiDateBe(bk.fudate),
      dayTh: ISO_DAY_LABELS_TH[bk.iso_dow] || '',
      booked: bk.booked_cnt,
    })),
    message,
  };
}

function evaluateSlotChangeImpacts({
  cln,
  clinicName = '',
  curSlot,
  bookings,
  newStartShort,
  newEndShort,
  newMaxQuota,
  newIsBreak,
  newIsActive,
  newActiveDaysStr,
}) {
  if (!bookings || bookings.length === 0) return [];
  const impacts = [];
  const label = curSlot.slot_label || `${String(curSlot.start_time || '').slice(0, 5)} - ${String(curSlot.end_time || '').slice(0, 5)}`;
  const totalBookings = bookings.reduce((s, bk) => s + bk.booked_cnt, 0);
  const maxBookedAll = bookings.reduce((mx, bk) => Math.max(mx, bk.booked_cnt), 0);
  const clinicPrefix = clinicName ? `คลินิก ${clinicName} ` : '';

  if (!newIsActive) {
    impacts.push(buildImpactEntry({
      type: 'SLOT_DEACTIVATED',
      cln,
      clinicName,
      slotId: curSlot.id,
      slotLabel: label,
      currentQuota: curSlot.max_quota,
      requestedQuota: newMaxQuota,
      minRequiredQuota: maxBookedAll,
      affectedBookings: bookings,
      message: `ไม่สามารถปิดใช้งาน Slot "${label}" (${clinicPrefix}รหัส ${cln}) ได้ เนื่องจากมีนัดหมายที่มีอยู่แล้ว ${totalBookings} ราย (${bookings.length} วัน)`,
    }));
    return impacts;
  }

  if (newIsBreak) {
    impacts.push(buildImpactEntry({
      type: 'SLOT_TO_BREAK',
      cln,
      clinicName,
      slotId: curSlot.id,
      slotLabel: label,
      currentQuota: curSlot.max_quota,
      requestedQuota: 0,
      minRequiredQuota: maxBookedAll,
      affectedBookings: bookings,
      message: `ไม่สามารถเปลี่ยน Slot "${label}" (${clinicPrefix}รหัส ${cln}) เป็นช่วงพักเที่ยงได้ เนื่องจากมีนัดหมายที่มีอยู่แล้ว ${totalBookings} ราย (${bookings.length} วัน)`,
    }));
    return impacts;
  }

  if (newMaxQuota > 0) {
    const overDates = bookings.filter(bk => bk.booked_cnt > newMaxQuota);
    if (overDates.length > 0) {
      const maxBooked = overDates.reduce((mx, bk) => Math.max(mx, bk.booked_cnt), 0);
      impacts.push(buildImpactEntry({
        type: 'QUOTA_REDUCED',
        cln,
        clinicName,
        slotId: curSlot.id,
        slotLabel: label,
        currentQuota: curSlot.max_quota,
        requestedQuota: newMaxQuota,
        minRequiredQuota: maxBooked,
        affectedBookings: overDates,
        message: `ไม่สามารถลดโควต้า Slot "${label}" เป็น ${newMaxQuota} รายได้ เนื่องจากมีนัดหมายที่มีอยู่แล้วเกิน ${newMaxQuota} ราย จำนวน ${overDates.length} วัน (สูงสุด ${maxBooked} ราย — ต้องตั้งโควต้าอย่างน้อย ${maxBooked} ราย)`,
      }));
    }
  }

  const newDaysSet = new Set(
    String(newActiveDaysStr || '1,2,3,4,5')
      .split(',')
      .map(s => Number(s.trim()))
      .filter(Boolean)
  );
  const removedDayBookings = bookings.filter(bk => !newDaysSet.has(bk.iso_dow));
  if (removedDayBookings.length > 0) {
    const removedDaysText = [...new Set(removedDayBookings.map(bk => ISO_DAY_LABELS_TH[bk.iso_dow] || String(bk.iso_dow)))].join(', ');
    const removedTotal = removedDayBookings.reduce((s, bk) => s + bk.booked_cnt, 0);
    impacts.push(buildImpactEntry({
      type: 'ACTIVE_DAYS_REMOVED',
      cln,
      clinicName,
      slotId: curSlot.id,
      slotLabel: label,
      currentQuota: curSlot.max_quota,
      requestedQuota: newMaxQuota,
      minRequiredQuota: maxBookedAll,
      affectedBookings: removedDayBookings,
      message: `ไม่สามารถยกเลิกวันทำการ (${removedDaysText}) ของ Slot "${label}" ได้ เนื่องจากมีนัดหมายที่มีอยู่แล้ว ${removedTotal} ราย (${removedDayBookings.length} วัน)`,
    }));
  }

  const curStartShort = String(curSlot.start_time || '').slice(0, 5);
  const curEndShort = String(curSlot.end_time || '').slice(0, 5);
  if ((newStartShort && newStartShort !== curStartShort) || (newEndShort && newEndShort !== curEndShort)) {
    impacts.push(buildImpactEntry({
      type: 'TIME_CHANGED',
      cln,
      clinicName,
      slotId: curSlot.id,
      slotLabel: label,
      currentQuota: curSlot.max_quota,
      requestedQuota: newMaxQuota,
      minRequiredQuota: maxBookedAll,
      affectedBookings: bookings,
      message: `ไม่สามารถเปลี่ยนช่วงเวลา Slot "${label}" (${curStartShort}-${curEndShort} → ${newStartShort}-${newEndShort}) ได้ เนื่องจากมีนัดหมายที่มีอยู่แล้ว ${totalBookings} ราย (${bookings.length} วัน)`,
    }));
  }

  return impacts;
}

function buildGeneratedSlots({
  startTime = '09:00',
  endTime = '14:00',
  breakStart = '12:00',
  breakEnd = '13:00',
  intervalMins = 60,
  maxQuota = 20,
  activeDays = '1,2,3,4,5',
}) {
  const startM = hhmmToMinutes(startTime);
  const endM = hhmmToMinutes(endTime);
  const brkStartM = breakStart ? hhmmToMinutes(breakStart) : -1;
  const brkEndM = breakEnd ? hhmmToMinutes(breakEnd) : -1;
  const step = Math.max(15, Math.min(180, Number(intervalMins || 60)));
  const quota = Math.max(1, Number(maxQuota || 20));

  const generated = [];
  let cursor = startM;
  let slotNo = 1;
  let breakAdded = false;

  while (cursor < endM) {
    // Check if inside break window
    if (brkStartM >= 0 && brkEndM > brkStartM && cursor >= brkStartM && cursor < brkEndM) {
      if (!breakAdded) {
        const bStart = minutesToHhmm(brkStartM);
        const bEnd = minutesToHhmm(brkEndM);
        generated.push({
          slot_no: slotNo++,
          slot_label: `${bStart} - ${bEnd} (พักเที่ยง)`,
          start_time: `${bStart}:00`,
          end_time: `${bEnd}:00`,
          futime_int: timeStrToInt(bStart),
          max_quota: 0,
          is_break: 1,
          allow_lab: 0,
          lab_times: '',
          allow_xray: 0,
          xray_before_mins: 0,
          note_template: 'พักเที่ยง',
          print_instruction: '',
          active_days: activeDays,
        });
        breakAdded = true;
      }
      cursor = brkEndM;
      continue;
    }

    let nextCursor = cursor + step;
    if (brkStartM >= 0 && cursor < brkStartM && nextCursor > brkStartM) {
      nextCursor = brkStartM;
    }
    if (nextCursor > endM) nextCursor = endM;

    const sHhmm = minutesToHhmm(cursor);
    const eHhmm = minutesToHhmm(nextCursor);
    const sDot = sHhmm.replace(':', '.');

    // Smart hospital LAB presets per user specification:
    // 09:00 -> LAB 06:30, 07:00, 07:30 + XRAY 1 hr before
    // 10:00 -> LAB 07:30, 08:00, 08:30 + XRAY 1 hr before
    // 11:00 -> LAB 09:00, 09:30, 10:00 + XRAY 1 hr before
    // 13:00 -> LAB 11:00 + XRAY 1 hr before
    let allowLab = 0;
    let labTimes = '';
    if (sHhmm === '09:00') {
      allowLab = 1;
      labTimes = '06:30,07:00,07:30';
    } else if (sHhmm === '10:00') {
      allowLab = 1;
      labTimes = '07:30,08:00,08:30';
    } else if (sHhmm === '11:00') {
      allowLab = 1;
      labTimes = '09:00,09:30,10:00';
    } else if (sHhmm === '13:00') {
      allowLab = 1;
      labTimes = '11:00';
    } else if (cursor < 10 * 60) {
      allowLab = 1;
      labTimes = '06:30,07:00,07:30';
    }

    // X-RAY lead time: 60 mins (1 hr) before exam
    const xrayBeforeMins = 60;
    const xrayInstr = 'หากมีนัด X-RAY ให้มาก่อนตรวจ 1 ชม.';

    generated.push({
      slot_no: slotNo++,
      slot_label: `${sHhmm} - ${eHhmm}`,
      start_time: `${sHhmm}:00`,
      end_time: `${eHhmm}:00`,
      futime_int: timeStrToInt(sHhmm),
      max_quota: quota,
      is_break: 0,
      allow_lab: allowLab,
      lab_times: labTimes,
      allow_xray: 1,
      xray_before_mins: xrayBeforeMins,
      note_template: `นัดตรวจตามเวลา ${sDot} (กรุณามาตรงเวลานัดหมาย)`,
      print_instruction: allowLab
        ? `กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด ${xrayInstr}`
        : `กรุณามาตรงเวลานัดหมาย ${xrayInstr}`,
      active_days: activeDays,
    });

    cursor = nextCursor;
  }

  return generated;
}

export default async function slotsRoutes(fastify) {
  // Get slot setup list for a clinic (or all clinics)
  fastify.get('/api/slots/setup', async (request) => {
    const cln = String(request.query?.cln || '').trim();
    if (cln) {
      const rows = await query(
        'SELECT * FROM slot_setup WHERE BINARY cln = ? ORDER BY start_time ASC, slot_no ASC',
        [cln]
      );
      return { slots: rows };
    }
    const rows = await query('SELECT * FROM slot_setup ORDER BY cln ASC, start_time ASC, slot_no ASC');
    return { slots: rows };
  });

  // Update per-clinic contact phone number (accessible to authenticated clinic staff)
  fastify.put('/api/slots/clinic-contact', { preHandler: [requireAuth] }, async (request, reply) => {
    const b = request.body || {};
    const cln = String(b.cln || '').trim();
    if (!cln) return reply.code(400).send({ error: 'กรุณาระบุรหัสคลินิก' });

    const rows = await query('SELECT * FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cln]);
    if (!rows.length) return reply.code(404).send({ error: 'ไม่พบคลินิกในระบบ Slot' });

    const rawTel = String(b.contact_tel ?? '').trim().slice(0, 100);
    const contactTel = rawTel || DEFAULT_CLINIC_CONTACT_TEL;

    await query(
      `UPDATE slot_clinic
       SET contact_tel = ?, updated_by = ?
       WHERE BINARY cln = ?`,
      [contactTel, request.user.dct, cln]
    );

    const updated = await query('SELECT * FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cln]);
    return {
      ok: true,
      clinic: updated[0],
      message: `บันทึกเบอร์ติดต่อคลินิก ${updated[0]?.clinic_name || cln} เรียบร้อยแล้ว`,
    };
  });

  // Auto-generate slots for a clinic (or all enabled clinics)
  fastify.post('/api/slots/auto-generate', { preHandler: [requireAuth] }, async (request, reply) => {
    const {
      cln,
      startTime = '09:00',
      endTime = '14:00',
      breakStart = '12:00',
      breakEnd = '13:00',
      intervalMins = 60,
      maxQuota = 20,
      activeDays = '1,2,3,4,5',
      applyToAllClinics = false,
      previewOnly = false,
    } = request.body || {};

    if (!applyToAllClinics && !cln) {
      return reply.code(400).send({ error: 'กรุณาระบุคลินิก' });
    }

    const startMin = parseHhmmToMinutes(startTime);
    const endMin = parseHhmmToMinutes(endTime);
    if (startMin < 0 || endMin < 0 || startMin >= endMin) {
      return reply.code(400).send({ error: `เวลาเริ่ม (${startTime}) ต้องน้อยกว่าเวลาสิ้นสุด (${endTime})` });
    }

    const generated = buildGeneratedSlots({
      startTime,
      endTime,
      breakStart,
      breakEnd,
      intervalMins,
      maxQuota,
      activeDays,
    });

    if (previewOnly) {
      return { ok: true, preview: generated };
    }

    const targetClinics = applyToAllClinics
      ? (await query('SELECT cln FROM slot_clinic WHERE is_active = 1')).map(r => r.cln)
      : [String(cln).trim()];

    // Pre-check: prevent overwriting/reducing/deleting slots that have existing upcoming appointments
    const clinicNameRows = targetClinics.length
      ? await query(
          `SELECT cln, clinic_name FROM slot_clinic WHERE BINARY cln IN (${targetClinics.map(() => '?').join(',')})`,
          targetClinics
        )
      : [];
    const clinicNameMap = new Map(clinicNameRows.map(r => [String(r.cln), String(r.clinic_name || '')]));

    const autoImpacts = [];
    for (const targetCln of targetClinics) {
      const oldSlots = await query(
        'SELECT id, slot_label, start_time, end_time, futime_int, max_quota, is_break, active_days FROM slot_setup WHERE BINARY cln = ? ORDER BY id ASC',
        [targetCln]
      );
      if (!oldSlots.length) continue;

      const allBookings = await getFutureSlotBookings(targetCln, oldSlots.map(o => o.id));
      if (!allBookings.length) continue;

      const bookingsBySlotId = new Map();
      for (const bk of allBookings) {
        if (!bookingsBySlotId.has(bk.slot_id)) bookingsBySlotId.set(bk.slot_id, []);
        bookingsBySlotId.get(bk.slot_id).push(bk);
      }

      const clinicName = clinicNameMap.get(targetCln) || '';
      const remainingOld = [...oldSlots];

      for (const s of generated) {
        const matchIdx = remainingOld.findIndex(
          o => Number(o.futime_int || 0) === Number(s.futime_int) && Boolean(o.is_break) === Boolean(s.is_break)
        );
        if (matchIdx >= 0) {
          const reused = remainingOld.splice(matchIdx, 1)[0];
          const slotBookings = bookingsBySlotId.get(Number(reused.id)) || [];
          if (slotBookings.length > 0) {
            const slotImpacts = evaluateSlotChangeImpacts({
              cln: targetCln,
              clinicName,
              curSlot: reused,
              bookings: slotBookings,
              newStartShort: String(s.start_time || '').slice(0, 5),
              newEndShort: String(s.end_time || '').slice(0, 5),
              newMaxQuota: s.is_break ? 0 : Number(s.max_quota || 0),
              newIsBreak: Boolean(s.is_break),
              newIsActive: true,
              newActiveDaysStr: s.active_days,
            });
            autoImpacts.push(...slotImpacts);
          }
        }
      }

      for (const obsolete of remainingOld) {
        const slotBookings = bookingsBySlotId.get(Number(obsolete.id)) || [];
        if (slotBookings.length > 0) {
          const totalBk = slotBookings.reduce((sum, bk) => sum + bk.booked_cnt, 0);
          const maxBk = slotBookings.reduce((mx, bk) => Math.max(mx, bk.booked_cnt), 0);
          const label = obsolete.slot_label || `${String(obsolete.start_time || '').slice(0, 5)} - ${String(obsolete.end_time || '').slice(0, 5)}`;
          autoImpacts.push(buildImpactEntry({
            type: 'SLOT_DELETED',
            cln: targetCln,
            clinicName,
            slotId: obsolete.id,
            slotLabel: label,
            currentQuota: obsolete.max_quota,
            requestedQuota: 0,
            minRequiredQuota: maxBk,
            affectedBookings: slotBookings,
            message: `ไม่สามารถคำนวณตารางใหม่ได้ เนื่องจาก Slot "${label}" (${clinicName ? `คลินิก ${clinicName}` : targetCln}) จะถูกลบออก แต่มีนัดหมายที่มีอยู่แล้ว ${totalBk} ราย (${slotBookings.length} วัน)`,
          }));
        }
      }
    }

    if (autoImpacts.length > 0) {
      return reply.code(409).send({
        error: autoImpacts.length === 1
          ? autoImpacts[0].message
          : `ไม่สามารถคำนวณตาราง Slot ใหม่ได้ เนื่องจากจะส่งผลกระทบต่อนัดหมายที่มีอยู่แล้ว (${autoImpacts.length} รายการ)`,
        code: 'SLOT_IMPACT_EXISTING_APPOINTMENTS',
        impacts: autoImpacts,
      });
    }

    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      // Map of deleted old slot_setup.id -> replacement new slot_setup.id (only populated when a slot time is actually removed)
      const remapByOldSlotId = new Map();

      for (const targetCln of targetClinics) {
        const [oldSlots] = await conn.query(
          'SELECT id, futime_int, is_break FROM slot_setup WHERE BINARY cln = ? ORDER BY id ASC',
          [targetCln]
        );

        // Reuse existing slot_setup rows in-place when (futime_int, is_break) matches so oapp.slot_id stays valid with zero oapp updates
        const remainingOld = [...oldSlots];
        const newNonBreakSlots = [];

        for (const s of generated) {
          const matchIdx = remainingOld.findIndex(
            o => Number(o.futime_int || 0) === Number(s.futime_int) && Boolean(o.is_break) === Boolean(s.is_break)
          );
          if (matchIdx >= 0) {
            const reused = remainingOld.splice(matchIdx, 1)[0];
            await conn.query(
              `UPDATE slot_setup
               SET slot_no = ?, slot_label = ?, start_time = ?, end_time = ?, futime_int = ?,
                   max_quota = ?, is_break = ?, allow_lab = ?, lab_times = ?, allow_xray = ?,
                   xray_before_mins = ?, note_template = ?, print_instruction = ?,
                   active_days = ?, is_active = 1, updated_by = ?
               WHERE id = ?`,
              [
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
                sanitizeTis620Text(s.note_template, 90),
                s.print_instruction,
                s.active_days,
                request.user.dct,
                Number(reused.id),
              ]
            );
            if (!s.is_break) {
              newNonBreakSlots.push({ id: Number(reused.id), futime_int: Number(s.futime_int) });
            }
          } else {
            const [ins] = await conn.query(
              `INSERT INTO slot_setup
                (cln, slot_no, slot_label, start_time, end_time, futime_int, max_quota, is_break,
                 allow_lab, lab_times, allow_xray, xray_before_mins, note_template, print_instruction,
                 active_days, is_active, created_by, updated_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
              [
                targetCln,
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
                sanitizeTis620Text(s.note_template, 90),
                s.print_instruction,
                s.active_days,
                request.user.dct,
                request.user.dct,
              ]
            );
            if (!s.is_break && ins?.insertId) {
              newNonBreakSlots.push({ id: Number(ins.insertId), futime_int: Number(s.futime_int) });
            }
          }
        }

        // Delete only obsolete slot_setup rows that were not reused
        if (remainingOld.length > 0) {
          const obsoleteIds = remainingOld.map(o => Number(o.id));
          await conn.query(
            `DELETE FROM slot_setup WHERE id IN (${obsoleteIds.map(() => '?').join(',')})`,
            obsoleteIds
          );
          if (newNonBreakSlots.length > 0) {
            for (const old of remainingOld) {
              if (old.is_break) continue;
              const oldFt = Number(old.futime_int || 0);
              const matchedNew =
                newNonBreakSlots.find(ns => ns.futime_int === oldFt) ||
                newNonBreakSlots.reduce((best, ns) =>
                  Math.abs(ns.futime_int - oldFt) < Math.abs(best.futime_int - oldFt) ? ns : best
                , newNonBreakSlots[0]);
              if (matchedNew) {
                remapByOldSlotId.set(Number(old.id), matchedNew.id);
              }
            }
          }
        }
      }

      // If any obsolete slot IDs were removed, remap only recent/future oapp rows via fudate index + PRIMARY KEY (avoids 5M+ row full-table scan)
      if (remapByOldSlotId.size > 0) {
        const oldIds = [...remapByOldSlotId.keys()];
        const [affectedOapp] = await conn.query(
          `SELECT id, slot_id FROM oapp
           WHERE fudate >= DATE_SUB(CURDATE(), INTERVAL 1 MONTH)
             AND slot_id IN (${oldIds.map(() => '?').join(',')})`,
          oldIds
        );
        const idsByNewSlot = new Map();
        for (const row of affectedOapp) {
          const newSid = remapByOldSlotId.get(Number(row.slot_id));
          if (!newSid) continue;
          if (!idsByNewSlot.has(newSid)) idsByNewSlot.set(newSid, []);
          idsByNewSlot.get(newSid).push(Number(row.id));
        }
        for (const [newSid, oappIds] of idsByNewSlot.entries()) {
          await conn.query(
            `UPDATE oapp SET slot_id = ? WHERE id IN (${oappIds.map(() => '?').join(',')})`,
            [newSid, ...oappIds]
          );
        }
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const saved = !applyToAllClinics
      ? await query('SELECT * FROM slot_setup WHERE BINARY cln = ? ORDER BY start_time ASC', [cln])
      : generated;

    return { ok: true, count: generated.length, clinicsUpdated: targetClinics.length, slots: saved };
  });

  // Add manual slot
  fastify.post('/api/slots/setup', { preHandler: [requireAuth] }, async (request, reply) => {
    const b = request.body || {};
    const cln = String(b.cln || '').trim();
    if (!cln) return reply.code(400).send({ error: 'กรุณาระบุรหัสคลินิก' });

    const startTime = normalizeSqlTime(b.start_time || '09:00');
    const endTime = normalizeSqlTime(b.end_time || '10:00');
    const sShort = startTime.slice(0, 5);
    const eShort = endTime.slice(0, 5);
    const startMin = parseHhmmToMinutes(sShort);
    const endMin = parseHhmmToMinutes(eShort);
    if (startMin < 0 || endMin < 0 || startMin >= endMin) {
      return reply.code(400).send({ error: `เวลาเริ่ม (${sShort}) ต้องน้อยกว่าเวลาสิ้นสุด (${eShort})` });
    }
    const isBreak = b.is_break ? 1 : 0;
    const activeDaysStr = String(b.active_days || '1,2,3,4,5');
    const isActiveFlag = b.is_active !== undefined ? (b.is_active ? 1 : 0) : 1;

    // Check overlapping active slots in the same clinic on shared active days
    if (isActiveFlag) {
      const existingSlots = await query(
        'SELECT id, slot_label, start_time, end_time, active_days FROM slot_setup WHERE BINARY cln = ? AND is_active = 1',
        [cln]
      );
      const reqDays = new Set(activeDaysStr.split(',').map(s => s.trim()).filter(Boolean));
      const conflict = existingSlots.find(s => {
        const sStart = parseHhmmToMinutes(String(s.start_time || '').slice(0, 5));
        const sEnd = parseHhmmToMinutes(String(s.end_time || '').slice(0, 5));
        if (sStart < 0 || sEnd < 0) return false;
        const timeOverlap = startMin < sEnd && endMin > sStart;
        if (!timeOverlap) return false;
        const sDays = String(s.active_days || '1,2,3,4,5').split(',').map(x => x.trim()).filter(Boolean);
        return sDays.some(d => reqDays.has(d));
      });
      if (conflict) {
        return reply.code(409).send({
          error: `ช่วงเวลา ${sShort} - ${eShort} ซ้อนทับกับ Slot เดิม (${conflict.slot_label || `${String(conflict.start_time).slice(0, 5)} - ${String(conflict.end_time).slice(0, 5)}`}) ในคลินิกนี้`,
          code: 'SLOT_TIME_OVERLAP',
        });
      }
    }

    const label = b.slot_label || (isBreak ? `${sShort} - ${eShort} (พัก)` : `${sShort} - ${eShort}`);
    const futimeInt = b.futime_int ? Number(b.futime_int) : timeStrToInt(sShort);
    const maxQuota = isBreak ? 0 : Math.max(0, Number(b.max_quota ?? 20));

    const [{ maxNo }] = await query(
      'SELECT COALESCE(MAX(slot_no), 0) AS maxNo FROM slot_setup WHERE BINARY cln = ?',
      [cln]
    );

    const res = await query(
      `INSERT INTO slot_setup
        (cln, slot_no, slot_label, start_time, end_time, futime_int, max_quota, is_break,
         allow_lab, lab_times, allow_xray, xray_before_mins, note_template, print_instruction,
         active_days, is_active, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cln,
        Number(b.slot_no || maxNo + 1),
        label,
        startTime,
        endTime,
        futimeInt,
        maxQuota,
        isBreak,
        b.allow_lab ? 1 : 0,
        String(b.lab_times || '').trim(),
        b.allow_xray !== undefined ? (b.allow_xray ? 1 : 0) : 1,
        Number(b.xray_before_mins ?? 60),
        sanitizeTis620Text(b.note_template || `นัดตรวจตามเวลา ${sShort.replace(':', '.')} (กรุณามาตรงเวลานัดหมาย)`, 90),
        String(b.print_instruction || ''),
        String(b.active_days || '1,2,3,4,5'),
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : 1,
        request.user.dct,
        request.user.dct,
      ]
    );

    const rows = await query('SELECT * FROM slot_setup WHERE id = ?', [res.insertId]);
    return { ok: true, slot: rows[0] };
  });

  // Update manual slot
  fastify.put('/api/slots/setup/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const id = Number(request.params.id);
    const b = request.body || {};
    const existing = await query('SELECT * FROM slot_setup WHERE id = ?', [id]);
    if (!existing.length) return reply.code(404).send({ error: 'ไม่พบรายการ Slot' });

    const cur = existing[0];
    const startTime = b.start_time ? normalizeSqlTime(b.start_time) : cur.start_time;
    const endTime = b.end_time ? normalizeSqlTime(b.end_time) : cur.end_time;
    const sShort = String(startTime).slice(0, 5);
    const eShort = String(endTime).slice(0, 5);
    const startMin = parseHhmmToMinutes(sShort);
    const endMin = parseHhmmToMinutes(eShort);
    if (startMin < 0 || endMin < 0 || startMin >= endMin) {
      return reply.code(400).send({ error: `เวลาเริ่ม (${sShort}) ต้องน้อยกว่าเวลาสิ้นสุด (${eShort})` });
    }
    const isBreak = b.is_break !== undefined ? (b.is_break ? 1 : 0) : cur.is_break;
    const activeDaysStr = String(b.active_days ?? cur.active_days ?? '1,2,3,4,5');
    const isActiveFlag = b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(cur.is_active || 0);

    if (isActiveFlag) {
      const otherSlots = await query(
        'SELECT id, slot_label, start_time, end_time, active_days FROM slot_setup WHERE BINARY cln = ? AND is_active = 1 AND id != ?',
        [cur.cln, id]
      );
      const reqDays = new Set(activeDaysStr.split(',').map(s => s.trim()).filter(Boolean));
      const conflict = otherSlots.find(s => {
        const sStart = parseHhmmToMinutes(String(s.start_time || '').slice(0, 5));
        const sEnd = parseHhmmToMinutes(String(s.end_time || '').slice(0, 5));
        if (sStart < 0 || sEnd < 0) return false;
        const timeOverlap = startMin < sEnd && endMin > sStart;
        if (!timeOverlap) return false;
        const sDays = String(s.active_days || '1,2,3,4,5').split(',').map(x => x.trim()).filter(Boolean);
        return sDays.some(d => reqDays.has(d));
      });
      if (conflict) {
        return reply.code(409).send({
          error: `ช่วงเวลา ${sShort} - ${eShort} ซ้อนทับกับ Slot เดิม (${conflict.slot_label || `${String(conflict.start_time).slice(0, 5)} - ${String(conflict.end_time).slice(0, 5)}`}) ในคลินิกนี้`,
          code: 'SLOT_TIME_OVERLAP',
        });
      }
    }

    const newMaxQuota = isBreak ? 0 : Math.max(0, Number(b.max_quota ?? cur.max_quota));

    // Prevent changes that negatively impact existing upcoming/today appointments in this slot
    const futureBookings = await getFutureSlotBookings(cur.cln, [id]);
    if (futureBookings.length > 0) {
      const clinicRows = await query('SELECT clinic_name FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cur.cln]);
      const clinicName = String(clinicRows[0]?.clinic_name || '');
      const impacts = evaluateSlotChangeImpacts({
        cln: cur.cln,
        clinicName,
        curSlot: cur,
        bookings: futureBookings,
        newStartShort: sShort,
        newEndShort: eShort,
        newMaxQuota,
        newIsBreak: Boolean(isBreak),
        newIsActive: Boolean(isActiveFlag),
        newActiveDaysStr: activeDaysStr,
      });
      if (impacts.length > 0) {
        return reply.code(409).send({
          error: impacts[0].message,
          code: 'SLOT_IMPACT_EXISTING_APPOINTMENTS',
          impacts,
        });
      }
    }

    const futimeInt = b.start_time ? timeStrToInt(startTime.slice(0, 5)) : Number(b.futime_int ?? cur.futime_int);

    await query(
      `UPDATE slot_setup SET
        slot_no = ?, slot_label = ?, start_time = ?, end_time = ?, futime_int = ?,
        max_quota = ?, is_break = ?, allow_lab = ?, lab_times = ?, allow_xray = ?,
        xray_before_mins = ?, note_template = ?, print_instruction = ?,
        active_days = ?, is_active = ?, updated_by = ?
       WHERE id = ?`,
      [
        Number(b.slot_no ?? cur.slot_no),
        String(b.slot_label ?? cur.slot_label),
        startTime,
        endTime,
        futimeInt,
        newMaxQuota,
        isBreak,
        b.allow_lab !== undefined ? (b.allow_lab ? 1 : 0) : cur.allow_lab,
        String(b.lab_times !== undefined ? b.lab_times : cur.lab_times).trim(),
        b.allow_xray !== undefined ? (b.allow_xray ? 1 : 0) : cur.allow_xray,
        Number(b.xray_before_mins ?? cur.xray_before_mins),
        sanitizeTis620Text(b.note_template !== undefined ? b.note_template : cur.note_template, 90),
        String(b.print_instruction !== undefined ? b.print_instruction : cur.print_instruction),
        String(b.active_days ?? cur.active_days),
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : cur.is_active,
        request.user.dct,
        id,
      ]
    );

    const updated = await query('SELECT * FROM slot_setup WHERE id = ?', [id]);
    return { ok: true, slot: updated[0] };
  });

  // Delete manual slot
  fastify.delete('/api/slots/setup/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const id = Number(request.params.id);
    const existing = await query('SELECT * FROM slot_setup WHERE id = ?', [id]);
    if (!existing.length) return reply.code(404).send({ error: 'ไม่พบรายการ Slot' });

    const cur = existing[0];
    const futureBookings = await getFutureSlotBookings(cur.cln, [id]);
    if (futureBookings.length > 0) {
      const clinicRows = await query('SELECT clinic_name FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cur.cln]);
      const clinicName = String(clinicRows[0]?.clinic_name || '');
      const totalBookings = futureBookings.reduce((s, bk) => s + bk.booked_cnt, 0);
      const maxBooked = futureBookings.reduce((mx, bk) => Math.max(mx, bk.booked_cnt), 0);
      const label = cur.slot_label || `${String(cur.start_time || '').slice(0, 5)} - ${String(cur.end_time || '').slice(0, 5)}`;
      const impact = buildImpactEntry({
        type: 'SLOT_DELETED',
        cln: cur.cln,
        clinicName,
        slotId: id,
        slotLabel: label,
        currentQuota: cur.max_quota,
        requestedQuota: 0,
        minRequiredQuota: maxBooked,
        affectedBookings: futureBookings,
        message: `ไม่สามารถลบ Slot "${label}" ได้ เนื่องจากมีนัดหมายที่มีอยู่แล้ว ${totalBookings} ราย (${futureBookings.length} วัน)`,
      });
      return reply.code(409).send({
        error: impact.message,
        code: 'SLOT_IMPACT_EXISTING_APPOINTMENTS',
        impacts: [impact],
      });
    }

    await query('DELETE FROM slot_setup WHERE id = ?', [id]);
    return { ok: true };
  });

  // Live slot availability for a clinic + date (used by Booking & Legacy GET)
  fastify.get('/api/slots/availability', async (request, reply) => {
    const cln = String(request.query?.cln || '').trim();
    const date = toYmd(request.query?.date) || getTodayYmd();
    if (!cln) return reply.code(400).send({ error: 'กรุณาระบุคลินิก' });

    // Fetch holiday, clinic, slot_setup, and oapp counts in parallel to minimize DB round-trips
    const dt = new Date(`${date}T00:00:00`);
    const jsDow = dt.getDay(); // 0=Sun..6=Sat
    const isoDow = jsDow === 0 ? 7 : jsDow; // 1=Mon..7=Sun
    const isWeekend = jsDow === 0 || jsDow === 6;

    const matchCodes = getOappMatchCodesForClinic(cln);
    const placeholders = matchCodes.map(() => '?').join(',');
    // Count Slot-managed appointments for Slot cards + normal (unslotted) appointments for overview (1 VN = 1 Slot)
    const [holRows, clinicRows, slots, oappRows, normalCountRows, labTimeRows] = await Promise.all([
      query(
        `SELECT TRIM(holiname) AS holiname FROM holiday WHERE date = ? LIMIT 1`,
        [date]
      ),
      query(
        'SELECT * FROM slot_clinic WHERE BINARY cln = ? LIMIT 1',
        [cln]
      ),
      query(
        'SELECT * FROM slot_setup WHERE BINARY cln = ? AND is_active = 1 ORDER BY start_time ASC, slot_no ASC',
        [cln]
      ),
      query(
        `SELECT id, vn, hn, futime, slot_id, fuok
         FROM oapp
         WHERE fudate = ? AND BINARY cln IN (${placeholders})
           AND slot_id IS NOT NULL AND slot_id > 0
         ORDER BY id ASC`,
        [date, ...matchCodes]
      ),
      query(
        `SELECT COUNT(DISTINCT IF(vn > 0, vn, id)) AS cnt
         FROM oapp
         WHERE fudate = ? AND BINARY cln IN (${placeholders})
           AND (slot_id IS NULL OR slot_id = 0)`,
        [date, ...matchCodes]
      ),
      // Count distinct patients scheduled for LAB blood draw per draw time on this date (for auto load-balancing)
      query(
        `SELECT futime, COUNT(DISTINCT hn) AS patient_cnt
         FROM oapp
         WHERE fudate = ?
           AND LENGTH(cln) >= 2 AND LEFT(cln, 1) = '7'
           AND futime > 0
         GROUP BY futime`,
        [date]
      ),
    ]);
    const isHoliday = holRows.length > 0;
    const holidayName = holRows[0]?.holiname || '';
    const unslottedCount = Number(normalCountRows[0]?.cnt || 0);

    // Map 'HH:MM' -> distinct LAB patient count
    const labTimeCounts = {};
    for (const r of labTimeRows) {
      const hhmm = intToTimeStr(r.futime);
      if (hhmm) labTimeCounts[hhmm] = (labTimeCounts[hhmm] || 0) + Number(r.patient_cnt || 0);
    }

    // Count booked per slot (by active slot_id, with fallback to matching futime_int if slot_id was orphaned by re-generation)
    const activeNonBreakSlots = slots.filter(s => !s.is_break);
    const activeSlotIds = new Set(activeNonBreakSlots.map(s => Number(s.id)));
    const slotIdByFutime = new Map();
    for (const s of activeNonBreakSlots) {
      const ft = Number(s.futime_int || 0);
      if (ft > 0 && !slotIdByFutime.has(ft)) slotIdByFutime.set(ft, Number(s.id));
    }

    // Count booked per slot: 1 VN = 1 Slot (deduplicate by vn > 0, fallback to id)
    const countBySlotId = new Map();
    const seenSlotVns = new Set();
    let distinctSlotBookings = 0;
    for (const row of oappRows) {
      const vnKey = Number(row.vn || 0) > 0 ? `VN:${row.vn}` : `ID:${row.id}`;
      if (seenSlotVns.has(vnKey)) continue;
      seenSlotVns.add(vnKey);
      distinctSlotBookings += 1;
      let sid = Number(row.slot_id);
      if (!activeSlotIds.has(sid)) {
        const ft = Number(row.futime || 0);
        const fallbackId = slotIdByFutime.get(ft);
        if (fallbackId) sid = fallbackId;
      }
      if (sid > 0 && activeSlotIds.has(sid)) {
        countBySlotId.set(sid, (countBySlotId.get(sid) || 0) + 1);
      }
    }

    const enrichedSlots = slots.map(s => {
      const startShort = String(s.start_time || '').slice(0, 5);
      const endShort = String(s.end_time || '').slice(0, 5);
      const allowedDays = String(s.active_days || '1,2,3,4,5').split(',').map(Number);
      const openToday = allowedDays.includes(isoDow);

      const booked = s.is_break ? 0 : (countBySlotId.get(Number(s.id)) || 0);

      const maxQuota = Number(s.max_quota || 0);
      const remaining = s.is_break ? 0 : Math.max(0, maxQuota - booked);
      let status = 'available';
      if (s.is_break) status = 'break';
      else if (!openToday) status = 'closed';
      else if (maxQuota > 0 && booked >= maxQuota) status = 'full';
      else if (maxQuota > 0 && booked / maxQuota >= 0.75) status = 'warning';

      const labTimeOptions = s.allow_lab && s.lab_times
        ? String(s.lab_times).split(',').map(t => t.trim()).filter(Boolean)
        : [];
      const labQuotaPerTime = labTimeOptions.length > 0 && maxQuota > 0
        ? Math.max(1, Math.ceil(maxQuota / labTimeOptions.length))
        : 0;
      const labLoad = labTimeOptions.map(t => ({
        time: t,
        count: Number(labTimeCounts[t] || 0),
        target: labQuotaPerTime,
      }));
      // Auto-balance: pick the LAB draw time with the fewest scheduled patients (tie-break: earliest time)
      let recommendedLabTime = labTimeOptions[0] || '';
      if (labLoad.length > 0) {
        let best = labLoad[0];
        for (const item of labLoad) {
          if (item.count < best.count) best = item;
        }
        recommendedLabTime = best.time;
      }

      return {
        ...s,
        startShort,
        endShort,
        openToday,
        booked,
        remaining,
        status,
        labTimeOptions,
        labLoad,
        labQuotaPerTime,
        recommendedLabTime,
        xrayRecommendedTime: s.allow_xray
          ? subtractMinutesFromTime(startShort, Number(s.xray_before_mins || 60))
          : '',
      };
    });

    return {
      date,
      cln,
      clinic: clinicRows[0] || null,
      isHoliday,
      holidayName,
      isWeekend,
      isWorkday: !isHoliday && !isWeekend,
      totalClinicAppointments: distinctSlotBookings,
      labTimeCounts,
      unslottedCount,
      slots: enrichedSlots,
    };
  });

  // 12-Month Calendar Overview (holidays + daily clinic booking counts + patient's existing dates)
  fastify.get('/api/slots/calendar-12m', async (request, reply) => {
    const cln = String(request.query?.cln || '').trim();
    if (!cln) return reply.code(400).send({ error: 'กรุณาระบุคลินิก' });

    const hn = request.query?.hn ? Number(request.query.hn) : 0;
    const now = new Date();
    const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const startMonth = /^\d{4}-\d{2}$/.test(String(request.query?.startMonth || ''))
      ? String(request.query.startMonth)
      : defaultStart;

    const [sYear, sMon] = startMonth.split('-').map(Number);
    const startDate = `${sYear}-${String(sMon).padStart(2, '0')}-01`;
    const endDt = new Date(sYear, sMon - 1 + 12, 0); // last day of the 12th month
    const endDate = toYmd(endDt);

    const matchCodes = getOappMatchCodesForClinic(cln);
    const placeholders = matchCodes.map(() => '?').join(',');

    const [quotaRows, holRows, countRows, ptRows] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(CASE WHEN is_break = 0 AND is_active = 1 THEN max_quota ELSE 0 END), 0) AS dailyQuota
         FROM slot_setup WHERE BINARY cln = ?`,
        [cln]
      ),
      query(
        `SELECT DATE_FORMAT(date, '%Y-%m-%d') AS d, TRIM(holiname) AS holiname
         FROM holiday WHERE date BETWEEN ? AND ?`,
        [startDate, endDate]
      ),
      query(
        `SELECT DATE_FORMAT(fudate, '%Y-%m-%d') AS d,
                COUNT(DISTINCT IF(vn > 0, vn, id)) AS total,
                COUNT(DISTINCT CASE WHEN fuok = 0 THEN IF(vn > 0, vn, id) END) AS pending,
                COUNT(DISTINCT CASE WHEN slot_id IS NOT NULL AND slot_id > 0 THEN IF(vn > 0, vn, id) END) AS slotted,
                COUNT(DISTINCT CASE WHEN slot_id IS NULL OR slot_id = 0 THEN IF(vn > 0, vn, id) END) AS normal
         FROM oapp
         WHERE fudate BETWEEN ? AND ?
           AND BINARY cln IN (${placeholders})
         GROUP BY fudate`,
        [startDate, endDate, ...matchCodes]
      ),
      hn > 0
        ? query(
            `SELECT DATE_FORMAT(fudate, '%Y-%m-%d') AS d,
                    COUNT(DISTINCT CONCAT(IF(vn > 0, vn, id), ':', CASE
                      WHEN LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '7' THEN 'LAB'
                      WHEN LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '8' THEN 'XRAY'
                      ELSE TRIM(cln)
                    END)) AS cnt,
                    COUNT(DISTINCT CASE
                      WHEN slot_id IS NOT NULL AND slot_id > 0
                       AND NOT (LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) IN ('7','8','2'))
                      THEN IF(vn > 0, vn, id)
                    END) AS slot_cnt,
                    COUNT(DISTINCT CASE
                      WHEN (slot_id IS NULL OR slot_id = 0)
                       AND NOT (LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) IN ('7','8','2'))
                      THEN IF(vn > 0, vn, id)
                    END) AS other_cnt
             FROM oapp
             WHERE hn = ? AND fudate BETWEEN ? AND ?
             GROUP BY fudate`,
            [hn, startDate, endDate]
          )
        : Promise.resolve([]),
    ]);

    const holidays = {};
    for (const h of holRows) holidays[h.d] = h.holiname;

    const counts = {};
    for (const c of countRows) {
      counts[c.d] = {
        total: Number(c.total || 0),
        pending: Number(c.pending || 0),
        slotted: Number(c.slotted || 0),
        normal: Number(c.normal || 0),
      };
    }

    const patientDates = {};
    const patientDateDetails = {};
    for (const p of ptRows) {
      const cnt = Number(p.cnt || 0);
      const slotCnt = Number(p.slot_cnt || 0);
      const otherCnt = Number(p.other_cnt || 0);
      patientDates[p.d] = cnt;
      patientDateDetails[p.d] = { total: cnt, slotCnt, otherCnt };
    }

    return {
      cln,
      startMonth,
      startDate,
      endDate,
      dailyQuota: Number(quotaRows[0]?.dailyQuota || 80),
      holidays,
      counts,
      patientDates,
      patientDateDetails,
    };
  });

  // Patient overview list for a specific clinic + date (for right-side Selected Day Overview)
  fastify.get('/api/slots/day-patients', async (request, reply) => {
    const cln = String(request.query?.cln || '').trim();
    const date = toYmd(request.query?.date) || getTodayYmd();
    if (!cln) return reply.code(400).send({ error: 'กรุณาระบุคลินิก' });

    const matchCodes = getOappMatchCodesForClinic(cln);
    const placeholders = matchCodes.map(() => '?').join(',');

    const [rows, slotRows] = await Promise.all([
      query(
        `SELECT o.id, o.vn, o.hn, o.dct, o.cln AS oapp_cln, o.dscrptn,
                o.futime, o.fuok, o.slot_id,
                p.pname, p.fname, p.lname
         FROM oapp o
         LEFT JOIN pt p ON p.hn = o.hn
         WHERE o.fudate = ? AND BINARY o.cln IN (${placeholders})
         ORDER BY (o.slot_id IS NOT NULL AND o.slot_id > 0) DESC, o.futime ASC, o.id ASC
         LIMIT 250`,
        [date, ...matchCodes]
      ),
      query('SELECT id, slot_label, futime_int FROM slot_setup WHERE BINARY cln = ? AND is_active = 1', [cln]),
    ]);

    // Enforce 1 VN = 1 appointment row in day-patients (preferring Slot row over Normal if both exist)
    const seenDayVns = new Set();
    const dedupRows = [];
    for (const r of rows) {
      const k = Number(r.vn || 0) > 0 ? `VN:${r.vn}` : `ID:${r.id}`;
      if (seenDayVns.has(k)) continue;
      seenDayVns.add(k);
      dedupRows.push(r);
    }

    const slotById = new Map(slotRows.map(s => [Number(s.id), s]));
    const slotByFutime = new Map();
    for (const s of slotRows) {
      const ft = Number(s.futime_int || 0);
      if (ft > 0 && !slotByFutime.has(ft)) slotByFutime.set(ft, s);
    }

    // Check attached LAB/XRAY/PRCD counts for these patients on this date,
    // separating LABs attached to THIS clinic vs LABs attached to ANOTHER clinic
    const hns = [...new Set(rows.map(r => r.hn).filter(Boolean))];
    const subMap = new Map();
    if (hns.length > 0) {
      const [subRows, slotClinicsAll] = await Promise.all([
        query(
          `SELECT o.hn, TRIM(o.cln) AS cln, LEFT(TRIM(o.cln), 1) AS pfx, o.dscrptn,
                  ss.cln AS slot_cln,
                  ov.cln AS visit_cln
           FROM oapp o
           LEFT JOIN slot_setup ss ON ss.id = o.slot_id
           LEFT JOIN ovst ov ON ov.vn = o.vn AND o.vn > 0
           WHERE o.fudate = ? AND o.hn IN (${hns.map(() => '?').join(',')})
             AND (
               TRIM(o.cln) IN ('0', '00100')
               OR (LENGTH(o.cln) >= 2 AND LEFT(o.cln, 1) IN ('7','8','2'))
             )
           ORDER BY o.id ASC`,
          [date, ...hns]
        ),
        query('SELECT cln, oapp_cln_code, clinic_name FROM slot_clinic'),
      ]);

      const clnNameMap = new Map(slotClinicsAll.map(c => [String(c.cln).trim(), c.clinic_name]));
      const shortToFull = new Map(slotClinicsAll.map(c => [String(c.oapp_cln_code || '').trim(), String(c.cln).trim()]));
      const normCln = (raw) => {
        const s = String(raw || '').trim();
        if (!s) return '';
        if (clnNameMap.has(s)) return s;
        if (shortToFull.has(s)) return shortToFull.get(s);
        if (s.length === 1 && /^[0-9]$/.test(s)) return `${s}0100`;
        return s;
      };

      const targetCanonCln = normCln(cln);
      const unresolvedClns = new Set();
      for (const sr of subRows) {
        if (sr.pfx !== '7') continue;
        const sc = normCln(sr.slot_cln);
        const vc = normCln(sr.visit_cln);
        if (sc && !clnNameMap.has(sc)) unresolvedClns.add(sc);
        if (vc && !clnNameMap.has(vc)) unresolvedClns.add(vc);
      }
      if (unresolvedClns.size > 0) {
        const nmRows = await query(
          `SELECT cln, TRIM(dspname) AS dspname, TRIM(namecln) AS namecln
           FROM cln WHERE BINARY cln IN (${[...unresolvedClns].map(() => '?').join(',')})`,
          [...unresolvedClns]
        );
        for (const nr of nmRows) {
          const code = String(nr.cln || '').trim();
          if (code) clnNameMap.set(code, nr.dspname || nr.namecln || code);
        }
      }

      for (const sr of subRows) {
        if (!subMap.has(sr.hn)) {
          subMap.set(sr.hn, {
            lab: 0,
            ownLab: 0,
            unlinkedLab: 0,
            otherLabsMap: new Map(),
            xray: 0,
            prcd: 0,
            clinic0Notes: [],
          });
        }
        const m = subMap.get(sr.hn);
        const clnCode = String(sr.cln || '').trim();
        if (clnCode === '0' || clnCode === '00100') {
          m.clinic0Notes.push(String(sr.dscrptn || '').trim() || 'รายละเอียดเพิ่มเติม / อื่นๆ');
        } else if (sr.pfx === '7') {
          m.lab += 1;
          const ownerCln = normCln(sr.slot_cln) || normCln(sr.visit_cln) || '';
          if (ownerCln === targetCanonCln) {
            m.ownLab += 1;
          } else if (ownerCln) {
            if (!m.otherLabsMap.has(ownerCln)) {
              m.otherLabsMap.set(ownerCln, {
                cln: ownerCln,
                clinicName: clnNameMap.get(ownerCln) || ownerCln,
                count: 0,
              });
            }
            m.otherLabsMap.get(ownerCln).count += 1;
          } else {
            m.unlinkedLab += 1;
          }
        } else if (sr.pfx === '8') {
          m.xray += 1;
        } else if (sr.pfx === '2') {
          m.prcd += 1;
        }
      }
    }

    return {
      date,
      cln,
      count: dedupRows.length,
      patients: dedupRows.map(r => {
        const sub = subMap.get(r.hn) || {
          lab: 0,
          ownLab: 0,
          unlinkedLab: 0,
          otherLabsMap: new Map(),
          xray: 0,
          prcd: 0,
          clinic0Notes: [],
        };
        const ft = Number(r.futime || 0);
        const ftText = ft > 0 ? `${String(ft).padStart(4, '0').slice(0, 2)}:${String(ft).padStart(4, '0').slice(2, 4)}` : '-';
        const isSlotRow = Boolean(r.slot_id && Number(r.slot_id) > 0);
        const matchedSlot = isSlotRow
          ? ((r.slot_id ? slotById.get(Number(r.slot_id)) : null) || (ft > 0 ? slotByFutime.get(ft) : null))
          : null;
        return {
          id: r.id,
          hn: r.hn,
          patientName: `${r.pname || ''}${r.fname || ''} ${r.lname || ''}`.trim() || `HN ${r.hn}`,
          dct: r.dct || '-',
          fudate: date,
          futime: ft,
          futimeText: ftText,
          slot_id: isSlotRow ? Number(r.slot_id) : null,
          matchedSlotId: matchedSlot ? matchedSlot.id : null,
          slotLabel: isSlotRow
            ? (matchedSlot ? matchedSlot.slot_label : (ft > 0 ? ftText : 'นัด Slot'))
            : (ft > 0 ? `ปกติ (${ftText})` : 'นัดปกติ'),
          fuok: Number(r.fuok || 0),
          dscrptn: r.dscrptn || '',
          labCount: sub.lab,
          ownLabCount: sub.ownLab,
          unlinkedLabCount: sub.unlinkedLab,
          otherClinicLabs: [...sub.otherLabsMap.values()],
          xrayCount: sub.xray,
          prcdCount: sub.prcd,
          clinic0Notes: sub.clinic0Notes || [],
        };
      }),
    };
  });

  // Daily appointment count summary grouped by clinic (public for booking cockpit)
  fastify.get('/api/slots/day-clinic-summary', async (request, reply) => {
    const date = toYmd(request.query?.date) || getTodayYmd();
    if (!date) {
      return reply.code(400).send({ error: 'กรุณาระบุวันที่' });
    }

    const [groupedRows, totalRows, slotClinicRows, hisClnRows, leaveRows] = await Promise.all([
      query(
        `SELECT
           CASE
             WHEN TRIM(COALESCE(o.cln, '')) = '' OR TRIM(o.cln) = '0' THEN 'UNSPECIFIED'
             WHEN LEFT(TRIM(o.cln), 1) = '7' THEN 'LAB'
             WHEN LEFT(TRIM(o.cln), 1) = '8' OR LEFT(TRIM(o.cln), 2) = '08' THEN 'XRAY'
             WHEN LENGTH(TRIM(o.cln)) >= 2 AND LEFT(TRIM(o.cln), 1) = '2' THEN 'PRCD'
             WHEN LENGTH(TRIM(o.cln)) <= 4 AND LEFT(TRIM(o.cln), 1) = '4' THEN '40100'
             WHEN LENGTH(TRIM(o.cln)) = 1 THEN CONCAT(TRIM(o.cln), '0100')
             ELSE TRIM(o.cln)
           END AS cln_key,
           COUNT(*) AS row_count,
           COUNT(DISTINCT o.hn) AS patient_count,
           COUNT(DISTINCT CASE WHEN o.slot_id IS NOT NULL AND o.slot_id > 0 THEN o.hn END) AS slot_count,
           COUNT(DISTINCT CASE WHEN o.slot_id IS NULL OR o.slot_id = 0 THEN o.hn END) AS normal_count
         FROM oapp o
         WHERE o.fudate = ?
         GROUP BY cln_key`,
        [date]
      ),
      query('SELECT COUNT(DISTINCT hn) AS total_patients, COUNT(*) AS total_rows FROM oapp WHERE fudate = ?', [date]),
      query('SELECT TRIM(cln) AS cln, TRIM(oapp_cln_code) AS oapp_cln_code, TRIM(clinic_name) AS clinic_name, is_active FROM slot_clinic'),
      query('SELECT TRIM(cln) AS cln, TRIM(dspname) AS dspname, TRIM(namecln) AS namecln FROM cln'),
      query(
        `SELECT id, DATE_FORMAT(hdate, '%Y-%m-%d') AS hdate, TRIM(remark) AS remark, TRIM(COALESCE(pcode, '')) AS pcode
         FROM psn_dct_la
         WHERE hdate = ? AND TRIM(COALESCE(remark, '')) != ''
         ORDER BY id ASC`,
        [date]
      ).catch(() => []),
    ]);

    const slotClinicMap = new Map();
    for (const sc of slotClinicRows) {
      if (sc.cln) slotClinicMap.set(sc.cln, sc);
      if (sc.oapp_cln_code && sc.oapp_cln_code.length === 1) {
        slotClinicMap.set(`${sc.oapp_cln_code}0100`, sc);
      }
    }
    const hisClnMap = new Map();
    for (const c of hisClnRows) {
      if (c.cln) hisClnMap.set(c.cln, c.dspname || c.namecln || c.cln);
    }

    const clinics = groupedRows.map(r => {
      const key = String(r.cln_key || '').trim();
      let clinicName = key;
      let itemType = 'CLINIC';
      let isSlotClinic = false;
      let canonicalCln = key;

      if (key === 'LAB') {
        clinicName = 'ชันสูตร (LAB)';
        itemType = 'LAB';
      } else if (key === 'XRAY') {
        clinicName = 'X-RAY';
        itemType = 'XRAY';
      } else if (key === 'PRCD') {
        clinicName = 'หัตถการ';
        itemType = 'PRCD';
      } else if (key === 'UNSPECIFIED') {
        clinicName = 'ไม่ระบุคลินิก';
        itemType = 'OTHER';
      } else {
        const sc = slotClinicMap.get(key);
        if (sc) {
          clinicName = sc.clinic_name || hisClnMap.get(key) || key;
          isSlotClinic = Number(sc.is_active) === 1;
          canonicalCln = sc.cln || key;
        } else {
          clinicName = hisClnMap.get(key) || key;
        }
      }

      return {
        clnKey: canonicalCln,
        clinicName,
        itemType,
        isSlotClinic,
        patientCount: Number(r.patient_count || 0),
        rowCount: Number(r.row_count || 0),
        slotCount: Number(r.slot_count || 0),
        normalCount: Number(r.normal_count || 0),
      };
    });

    clinics.sort((a, b) => a.clinicName.localeCompare(b.clinicName, 'th'));

    const totalClinicPatients = clinics
      .filter(c => c.itemType === 'CLINIC')
      .reduce((acc, c) => acc + c.patientCount, 0);

    return {
      date,
      totalPatients: Number(totalRows[0]?.total_patients || 0),
      totalRows: Number(totalRows[0]?.total_rows || 0),
      totalClinicPatients,
      clinics,
      doctorLeaves: (leaveRows || []).map(l => ({
        id: l.id,
        hdate: l.hdate,
        remark: l.remark,
        pcode: l.pcode || '',
      })),
    };
  });
}
