import { query, getPool } from '../db/pool.js';
import { optionalAuth, requireAuth } from '../plugins/auth.js';
import { config } from '../config/env.js';
import { generateAppointmentPdfBuffer } from '../services/pdf-appointment.js';
import { sendAppointmentMorpromNotify } from '../services/morprom-notify.js';
import { resolveDctNameMap } from '../utils/dct-resolver.js';
import { writeOappLog, extractClientIp, detectItemTypeFromOappCln } from '../utils/oapp-logger.js';
import {
  DEFAULT_CLINIC_CONTACT_TEL,
  encodeClinicForOapp,
  getOappMatchCodesForClinic,
  encodeLabForOapp,
  encodeXrayForOapp,
  encodePrcdForOapp,
  timeStrToInt,
  intToTimeStr,
  subtractMinutesFromTime,
  sanitizeTis620Text,
  resolveOappDct,
  toYmd,
  getTodayYmd,
  formatThaiDateBe,
  getNowTimeInt,
} from '../utils/hi-rules.js';

function calcAgeText(brthdate) {
  if (!brthdate || String(brthdate).startsWith('0000')) return '-';
  const b = new Date(`${toYmd(brthdate)}T00:00:00`);
  if (Number.isNaN(b.getTime())) return '-';
  const now = new Date();
  let years = now.getFullYear() - b.getFullYear();
  let months = now.getMonth() - b.getMonth();
  if (now.getDate() < b.getDate()) months--;
  if (months < 0) {
    years--;
    months += 12;
  }
  return `${years} ปี ${months} เดือน`;
}

async function resolveDctFullInfo(oappDctCode) {
  const code = String(oappDctCode || '').trim();
  if (!code) return { doctorName: '-', recorderName: '-' };

  if (code.length === 5) {
    const rows = await query('SELECT dct, lcno, fname, lname FROM dct WHERE BINARY lcno = ? LIMIT 1', [code]);
    if (rows[0]) {
      return {
        doctorName: `${rows[0].fname || ''} ${rows[0].lname || ''}`.trim(),
        recorderName: '-',
      };
    }
  } else if (code.length === 4) {
    const nCode = code.slice(0, 2);
    const dCode = code.slice(2, 4);
    const rows = await query('SELECT dct, fname, lname FROM dct WHERE BINARY dct IN (?, ?)', [nCode, dCode]);
    const nRow = rows.find(r => r.dct === nCode);
    const dRow = rows.find(r => r.dct === dCode);
    return {
      doctorName: dRow ? `${dRow.fname || ''} ${dRow.lname || ''}`.trim() : dCode,
      recorderName: nRow ? `${nRow.fname || ''} ${nRow.lname || ''}`.trim() : nCode,
    };
  } else if (code.length === 2) {
    const rows = await query('SELECT dct, fname, lname FROM dct WHERE BINARY dct = ? LIMIT 1', [code]);
    if (rows[0]) {
      return {
        doctorName: `${rows[0].fname || ''} ${rows[0].lname || ''}`.trim(),
        recorderName: `${rows[0].fname || ''} ${rows[0].lname || ''}`.trim(),
      };
    }
  }
  return { doctorName: code, recorderName: '-' };
}

export default async function oappRoutes(fastify) {
  // Patient & Visit context (supports both authenticated UI & Legacy GET ?vn=&hn=&cln= without login)
  fastify.get('/api/oapp/patient-context', async (request, reply) => {
    const hnRaw = String(request.query?.hn || '').trim();
    const vnRaw = String(request.query?.vn || '').trim();
    const clnRaw = String(request.query?.cln || '').trim();

    if (!hnRaw && !vnRaw) {
      return reply.code(400).send({ error: 'กรุณาระบุ HN หรือ VN' });
    }

    let visit = null;
    let hn = hnRaw ? Number(hnRaw) : 0;

    if (vnRaw && Number(vnRaw) > 0) {
      const ovRows = await query(
        `SELECT vn, hn, DATE_FORMAT(vstdttm,'%Y-%m-%d %H:%i:%s') AS vstdttm,
                DATE_FORMAT(vstdttm,'%Y-%m-%d') AS vstdate,
                DATE_FORMAT(vstdttm,'%H%i') AS vsttime_str,
                cln, dct, an, pttype
         FROM ovst WHERE vn = ? LIMIT 1`,
        [Number(vnRaw)]
      );
      if (ovRows[0]) {
        visit = ovRows[0];
        if (!hn) hn = Number(visit.hn);
      }
    }

    if (!hn) {
      return reply.code(404).send({ error: 'ไม่พบข้อมูลผู้ป่วยจาก VN/HN ที่ระบุ' });
    }

    const ptRows = await query(
      `SELECT p.hn, p.pname, p.fname, p.lname, p.pop_id,
              DATE_FORMAT(p.brthdate,'%Y-%m-%d') AS brthdate,
              p.male, p.hometel, p.pttype, pt2.namepttype
       FROM pt p
       LEFT JOIN pttype pt2 ON pt2.pttype = p.pttype
       WHERE p.hn = ? LIMIT 1`,
      [hn]
    );

    if (!ptRows.length) {
      return reply.code(404).send({ error: `ไม่พบข้อมูลผู้ป่วย HN: ${hn}` });
    }

    // If no VN supplied, grab latest visit of this HN
    if (!visit) {
      const latestOv = await query(
        `SELECT vn, hn, DATE_FORMAT(vstdttm,'%Y-%m-%d %H:%i:%s') AS vstdttm,
                DATE_FORMAT(vstdttm,'%Y-%m-%d') AS vstdate,
                DATE_FORMAT(vstdttm,'%H%i') AS vsttime_str,
                cln, dct, an, pttype
         FROM ovst WHERE hn = ? ORDER BY vn DESC LIMIT 1`,
        [hn]
      );
      visit = latestOv[0] || null;
    }

    const todayYmd = getTodayYmd();

    // Fetch all visits of this HN registered TODAY (for multi-clinic/multi-VN today picker)
    const sameDayVisitRows = await query(
      `SELECT o.vn, o.hn,
              DATE_FORMAT(o.vstdttm,'%Y-%m-%d %H:%i:%s') AS vstdttm,
              DATE_FORMAT(o.vstdttm,'%Y-%m-%d') AS vstdate,
              DATE_FORMAT(o.vstdttm,'%H:%i:%s') AS vsttime_full,
              DATE_FORMAT(o.vstdttm,'%H:%i') AS vsttime_text,
              DATE_FORMAT(o.vstdttm,'%H%i') AS vsttime_str,
              TRIM(o.cln) AS cln, o.dct, o.an, o.pttype,
              COALESCE(
                NULLIF(TRIM(sc.clinic_name), ''),
                NULLIF(TRIM(c1.dspname), ''),
                NULLIF(TRIM(c1.namecln), ''),
                NULLIF(TRIM(c2.dspname), ''),
                NULLIF(TRIM(c2.namecln), ''),
                TRIM(o.cln)
              ) AS clinic_name
       FROM ovst o
       LEFT JOIN slot_clinic sc ON BINARY sc.cln = TRIM(o.cln)
       LEFT JOIN cln c1 ON BINARY c1.cln = TRIM(o.cln)
       LEFT JOIN cln c2 ON (LENGTH(TRIM(o.cln)) = 1 OR LEFT(TRIM(o.cln), 1) IN ('1','2','3','4','5','6','7','8','9')) AND BINARY c2.cln = CONCAT(LEFT(TRIM(o.cln), 1), '0100')
       WHERE o.hn = ?
         AND o.vstdttm >= CONCAT(?, ' 00:00:00')
         AND o.vstdttm < DATE_ADD(CONCAT(?, ' 00:00:00'), INTERVAL 1 DAY)
       ORDER BY o.vstdttm DESC, o.vn DESC`,
      [hn, todayYmd, todayYmd]
    );

    // Resolve canonical slot clinic from query cln or visit cln
    const slotClinics = await query('SELECT * FROM slot_clinic WHERE is_active = 1 ORDER BY sort_order ASC');
    const incomingCln = clnRaw || visit?.cln || '';
    let resolvedClinic = null;
    if (incomingCln) {
      resolvedClinic =
        slotClinics.find(c => c.cln === incomingCln) ||
        slotClinics.find(c => c.oapp_cln_code === incomingCln) ||
        slotClinics.find(c => c.oapp_cln_code === encodeClinicForOapp(incomingCln)) ||
        null;
    }

    // Appointments for this patient (upcoming + past 3 months) with clinic name resolved from hi.cln + slot owner clinic
    const allApptRowsDesc = await query(
      `SELECT o.id, o.vn, o.hn, o.cln, o.dct, o.dscrptn,
              DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate, o.futime, o.fuok, o.slot_id,
              o.comname,
              ss.cln AS slot_cln,
              COALESCE(
                NULLIF(TRIM(c_exact.dspname), ''),
                NULLIF(TRIM(c_exact.namecln), ''),
                NULLIF(TRIM(c_short.dspname), ''),
                NULLIF(TRIM(c_short.namecln), ''),
                NULLIF(TRIM(c_pfx.dspname), ''),
                NULLIF(TRIM(c_pfx.namecln), ''),
                o.cln
              ) AS clinic_name
       FROM oapp o
       LEFT JOIN slot_setup ss ON ss.id = o.slot_id
       LEFT JOIN cln c_exact ON BINARY c_exact.cln = o.cln
       LEFT JOIN cln c_short ON LENGTH(o.cln) = 1 AND BINARY c_short.cln = CONCAT(o.cln, '0100')
       LEFT JOIN cln c_pfx   ON LENGTH(o.cln) >= 2 AND LEFT(o.cln, 1) IN ('1','2','3','4','5','6','7','8','9')
                            AND BINARY c_pfx.cln = CONCAT(LEFT(o.cln, 1), '0100')
       WHERE o.hn = ?
         AND o.fudate >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
       ORDER BY o.fudate DESC, o.futime DESC, o.id DESC
       LIMIT 300`,
      [hn]
    );
    const allApptRows = [...allApptRowsDesc].reverse();

    // If a specific VN was requested, resolve its appointment date (fudate) in oapp
    let vnAppointmentDate = null;
    if (vnRaw && Number(vnRaw) > 0) {
      const targetVn = Number(vnRaw);
      let vnOappRows = allApptRows.filter(r => Number(r.vn || 0) === targetVn && r.fudate && !String(r.fudate).startsWith('0000'));
      if (!vnOappRows.length) {
        vnOappRows = await query(
          `SELECT o.id, o.vn, o.cln, o.slot_id,
                  DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate, o.futime
           FROM oapp o
           WHERE o.vn = ?
             AND o.fudate IS NOT NULL
             AND o.fudate > '0000-00-00'
           ORDER BY o.fudate DESC, o.futime ASC, o.id ASC
           LIMIT 30`,
          [targetVn]
        );
      }
      if (vnOappRows.length) {
        const rankRow = (r) => {
          const t = detectItemTypeFromOappCln(r.cln);
          const isClinic = t === 'CLINIC' ? 1 : 0;
          const hasSlot = Number(r.slot_id || 0) > 0 ? 1 : 0;
          const isUpcoming = String(r.fudate || '') >= todayYmd ? 1 : 0;
          return isClinic * 100 + hasSlot * 10 + isUpcoming;
        };
        const sortedVnRows = [...vnOappRows].sort((a, b) => {
          const diffRank = rankRow(b) - rankRow(a);
          if (diffRank !== 0) return diffRank;
          const da = String(a.fudate || '');
          const db = String(b.fudate || '');
          if (da !== db) return da < db ? 1 : -1;
          return Number(a.id || 0) - Number(b.id || 0);
        });
        vnAppointmentDate = sortedVnRows[0]?.fudate || null;
      }
    }

    const upcomingCount = allApptRows.filter(r => r.fudate >= todayYmd).length;
    const past3mCount = allApptRows.filter(r => r.fudate < todayYmd).length;
    const dctMap = await resolveDctNameMap([
      ...allApptRows.map(r => r.dct),
      ...sameDayVisitRows.map(v => v.dct),
    ]);

    const seenVn = new Set();
    const todayVisits = [];
    for (const v of sameDayVisitRows) {
      if (seenVn.has(v.vn)) continue;
      seenVn.add(v.vn);
      const dctCode = String(v.dct || '').trim();
      const resolvedDct = dctMap.get(dctCode);
      const matchedSlotCln =
        slotClinics.find(c => c.cln === v.cln) ||
        slotClinics.find(c => c.oapp_cln_code === v.cln) ||
        slotClinics.find(c => c.oapp_cln_code === encodeClinicForOapp(v.cln)) ||
        null;
      todayVisits.push({
        vn: v.vn,
        hn: v.hn,
        an: v.an || 0,
        vstdttm: v.vstdttm,
        vstdate: v.vstdate,
        vsttime: Number(v.vsttime_str || 0),
        vsttimeText: v.vsttime_text || '',
        vsttimeFull: v.vsttime_full || v.vsttime_text || '',
        cln: v.cln || '',
        slotCln: matchedSlotCln?.cln || '',
        clinicName: String(v.clinic_name || v.cln || '-').trim(),
        dct: dctCode,
        dctName: resolvedDct ? resolvedDct.short : (dctCode || '-'),
        pttype: v.pttype || '',
      });
    }

    const p = ptRows[0];
    return {
      patient: {
        hn: p.hn,
        fullName: `${p.pname || ''}${p.fname || ''} ${p.lname || ''}`.trim(),
        pop_id: p.pop_id || '',
        brthdate: p.brthdate,
        ageText: calcAgeText(p.brthdate),
        sex: p.male === '1' ? 'ชาย' : p.male === '2' ? 'หญิง' : '-',
        hometel: p.hometel || '',
        pttype: p.pttype || '',
        pttypeName: p.namepttype || p.pttype || '-',
      },
      visit: visit
        ? {
            vn: visit.vn,
            an: visit.an || 0,
            vstdttm: visit.vstdttm,
            vstdate: visit.vstdate,
            vsttime: Number(visit.vsttime_str || 0),
            cln: visit.cln || '',
            dct: visit.dct || '',
          }
        : null,
      todayVisits,
      sameDayVisits: todayVisits,
      incomingCln,
      resolvedClinic,
      vnAppointmentDate,
      upcomingCount,
      past3mCount,
      upcomingAppointments: allApptRows.map(r => {
        const dctCode = String(r.dct || '').trim();
        const resolvedDct = dctMap.get(dctCode);
        const itemType = detectItemTypeFromOappCln(r.cln);
        const isHiSlotPrep = String(r.comname || '').trim() === 'HiSlot-Web' &&
          (itemType === 'LAB' || itemType === 'XRAY' || itemType === 'PRCD' || !Number(r.slot_id || 0));
        return {
          ...r,
          itemType,
          isHiSlotPrep,
          clinicName: String(r.clinic_name || r.cln || '').trim(),
          slotCln: String(r.slot_cln || '').trim(),
          dctName: resolvedDct ? resolvedDct.short : (dctCode || '-'),
          dctFullTitle: resolvedDct ? resolvedDct.full : (dctCode || '-'),
          futimeText: intToTimeStr(r.futime),
        };
      }),
    };
  });

  // Lightweight patient appointments on a specific date (used for reschedule conflict & time-overlap warnings)
  fastify.get('/api/oapp/patient/:hn/date-appts', async (request, reply) => {
    const hn = Number(request.params.hn || 0);
    const date = toYmd(request.query?.date);
    const excludeId = Number(request.query?.excludeId || 0);
    if (!hn || !date) {
      return reply.code(400).send({ error: 'กรุณาระบุ HN และวันที่' });
    }
    const rows = await query(
      `SELECT o.id, TRIM(o.cln) AS cln, o.futime, o.slot_id, TRIM(o.dscrptn) AS dscrptn,
              ss.cln AS slot_cln, ss.slot_label,
              COALESCE(sc.clinic_name, c1.dspname, c1.namecln, c2.dspname, c2.namecln, TRIM(o.cln)) AS clinic_name
       FROM oapp o
       LEFT JOIN slot_setup ss ON ss.id = o.slot_id
       LEFT JOIN slot_clinic sc ON BINARY sc.cln = ss.cln OR BINARY sc.oapp_cln_code = TRIM(o.cln)
       LEFT JOIN cln c1 ON BINARY c1.cln = TRIM(o.cln)
       LEFT JOIN cln c2 ON (LENGTH(TRIM(o.cln)) = 1 OR LEFT(TRIM(o.cln), 1) IN ('1','2','3','4','5','6','7','8','9')) AND BINARY c2.cln = CONCAT(LEFT(TRIM(o.cln), 1), '0100')
       WHERE o.hn = ? AND o.fudate = ? ${excludeId > 0 ? 'AND o.id != ?' : ''}
       ORDER BY o.futime ASC, o.id ASC`,
      excludeId > 0 ? [hn, date, excludeId] : [hn, date]
    );
    return {
      ok: true,
      hn,
      date,
      appointments: rows.map(r => ({
        id: r.id,
        cln: r.cln,
        slotCln: r.slot_cln || '',
        slotId: Number(r.slot_id || 0),
        slotLabel: r.slot_label || '',
        clinicName: String(r.clinic_name || r.cln || '').trim(),
        futime: Number(r.futime || 0),
        futimeText: intToTimeStr(r.futime),
        dscrptn: r.dscrptn || '',
        itemType: detectItemTypeFromOappCln(r.cln),
      })),
    };
  });

  // Create appointment(s) in hi.oapp (Clinic + optional LAB 7xxx + XRAY 8xxx + PRCD 2xxx)
  fastify.post('/api/oapp/book', async (request, reply) => {
    await optionalAuth(request);
    const b = request.body || {};

    const hn = Number(b.hn || 0);
    const cln = String(b.cln || '').trim();
    const fudate = toYmd(b.fudate);
    const slotId = b.slot_id ? Number(b.slot_id) : null;

    if (!hn || !cln || !fudate) {
      return reply.code(400).send({ error: 'กรุณาระบุ HN, คลินิก และวันที่นัดให้ครบถ้วน' });
    }

    // Block booking on past dates
    const todayYmd = getTodayYmd();
    if (fudate < todayYmd) {
      return reply.code(400).send({
        error: `ไม่สามารถลงนัดย้อนหลังได้ (วันที่ ${formatThaiDateBe(fudate)} ผ่านมาแล้ว)`,
        code: 'PAST_DATE_NOT_ALLOWED',
      });
    }

    // Strictly block booking on holidays & weekends (no override allowed)
    const holRows = await query('SELECT TRIM(holiname) AS holiname FROM holiday WHERE date = ? LIMIT 1', [fudate]);
    const dt = new Date(`${fudate}T00:00:00`);
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    if (holRows.length > 0 || isWeekend) {
      const reason = holRows[0]?.holiname || (dt.getDay() === 0 ? 'วันอาทิตย์' : 'วันเสาร์');
      return reply.code(409).send({
        error: `วันที่ ${formatThaiDateBe(fudate)} เป็นวันหยุด (${reason}) ไม่สามารถนัดได้`,
        code: 'HOLIDAY_CONFLICT',
        reason,
      });
    }

    // Fetch slot setup if slotId provided
    let slotRow = null;
    if (slotId) {
      const sRows = await query('SELECT * FROM slot_setup WHERE id = ? LIMIT 1', [slotId]);
      slotRow = sRows[0] || null;
      if (slotRow && slotRow.is_break) {
        return reply.code(400).send({ error: 'ไม่สามารถนัดในช่วงเวลาพักเที่ยงได้' });
      }
    }

    // Encode oapp.cln according to HI Legacy rules:
    // 0-9 prefix -> 1 digit; otherwise -> 5 chars
    const encodedClinicCln = encodeClinicForOapp(cln);

    // Determine visit metadata
    const vn = Number(b.vn || 0);
    const an = Number(b.an || 0);
    const vstdate = toYmd(b.vstdate) || getTodayYmd();
    const vsttime = b.vsttime !== undefined && b.vsttime !== '' ? Number(b.vsttime) : getNowTimeInt();
    const vstHhmm = intToTimeStr(vsttime) || '08:00';
    const vstdttm = b.vstdttm || `${vstdate} ${vstHhmm}:00`;

    // Determine futime
    const slotStartShort = slotRow ? String(slotRow.start_time).slice(0, 5) : (b.futimeStr || '09:00');
    const futimeInt = b.futime !== undefined && b.futime !== ''
      ? Number(b.futime)
      : (slotRow ? Number(slotRow.futime_int) : timeStrToInt(slotStartShort));
    const fuHhmm = intToTimeStr(futimeInt) || '09:00';
    const appointDatetime = `${fudate} ${fuHhmm}:00`;

    // Determine dct code (4-char nurse+doctor or 5-char lcno)
    const nurseDct = request.user?.dct || String(b.nurseDct || '').trim();
    const dctValue = resolveOappDct({
      nurseDct,
      doctorDct: b.doctorDct,
      doctorLcno: b.doctorLcno,
      format: b.dctFormat || config.defaultDctFormat || '4',
      explicitDct: b.explicitDct,
    });
    const explicitTrim = String(b.explicitDct || '').trim();
    const fallbackAppointBy = explicitTrim.length === 4 ? explicitTrim.slice(0, 2) : (explicitTrim || 'WEB');
    const appointBy = (request.user?.dct || b.appointBy || fallbackAppointBy).slice(0, 5);
    const dscrptn = sanitizeTis620Text(b.dscrptn || slotRow?.note_template || '', 90);

    const labItems = Array.isArray(b.labItems) ? b.labItems : [];
    const labTimeInt = b.labTime ? timeStrToInt(b.labTime) : 700;
    const labDatetime = `${fudate} ${intToTimeStr(labTimeInt) || '07:00'}:00`;

    const xrayItems = Array.isArray(b.xrayItems) ? b.xrayItems : [];
    const xrayDefaultStr = subtractMinutesFromTime(slotStartShort, Number(slotRow?.xray_before_mins || 60)) || '08:00';
    const xrayTimeInt = b.xrayTime ? timeStrToInt(b.xrayTime) : timeStrToInt(xrayDefaultStr);
    const xrayDatetime = `${fudate} ${intToTimeStr(xrayTimeInt) || '08:00'}:00`;

    const prcdItems = Array.isArray(b.prcdItems) ? b.prcdItems : [];
    const prcdTimeInt = b.prcdTime ? timeStrToInt(b.prcdTime) : futimeInt;
    const prcdDatetime = `${fudate} ${intToTimeStr(prcdTimeInt) || fuHhmm}:00`;

    // Other clinic appointments (legacy non-slot mode: slot_id = NULL)
    const otherClinics = Array.isArray(b.otherClinics) ? b.otherClinics : [];
    const skipMainClinic = Boolean(b.skipMainClinic);

    // Enforce Admin booking policy: when other clinic booking is disabled, allow ONLY own-clinic Slot + 0 (รายละเอียดเพิ่มเติม/อื่นๆ) + LAB (7) + X-RAY (8)
    const disallowedOtherClinics = otherClinics.filter(oc => encodeClinicForOapp(oc.cln) !== '0');
    if (!config.allowOtherClinicBooking && (disallowedOtherClinics.length > 0 || prcdItems.length > 0)) {
      return reply.code(403).send({
        error: 'ผู้ดูแลระบบปิดการนัดคลินิกอื่น อนุญาตให้ลงนัดเฉพาะ Slot คลินิกตัวเอง, 0 (อื่นๆ) และ LAB (7) / X-RAY (8) เท่านั้น',
        code: 'OTHER_CLINIC_DISABLED',
      });
    }

    // Pre-validate LAB / X-RAY / PRCD items within this request (cancelled & in-request duplicates)
    const seenLabClns = new Set();
    const seenXrayClns = new Set();
    const seenPrcdClns = new Set();
    const requestedOrderClns = [];
    const orderLabelByCln = new Map();

    for (const lab of labItems) {
      const labName = String(lab.name || lab.labname || lab.dscrptn || '').trim();
      if (labName.includes('ยกเลิก')) {
        return reply.code(400).send({ error: `ไม่สามารถสั่งรายการ LAB ที่ยกเลิกแล้ว (${labName})` });
      }
      const labCln = encodeLabForOapp(lab.code || lab.labcode);
      if (!labCln) continue;
      if (seenLabClns.has(labCln)) {
        return reply.code(400).send({ error: `ไม่สามารถสั่งรายการ LAB ซ้ำได้ (${labName || labCln})` });
      }
      seenLabClns.add(labCln);
      requestedOrderClns.push(labCln);
      orderLabelByCln.set(labCln, `LAB ${labName || labCln}`);
    }

    for (const xr of xrayItems) {
      const xrName = String(xr.name || xr.xryname || xr.dscrptn || '').trim();
      if (xrName.includes('ยกเลิก')) {
        return reply.code(400).send({ error: `ไม่สามารถสั่งรายการ X-RAY ที่ยกเลิกแล้ว (${xrName})` });
      }
      const xrCln = encodeXrayForOapp(xr.code || xr.xrycode);
      if (!xrCln) continue;
      if (seenXrayClns.has(xrCln)) {
        return reply.code(400).send({ error: `ไม่สามารถสั่งรายการ X-RAY ซ้ำได้ (${xrName || xrCln})` });
      }
      seenXrayClns.add(xrCln);
      requestedOrderClns.push(xrCln);
      orderLabelByCln.set(xrCln, `X-RAY ${xrName || xrCln}`);
    }

    for (const pr of prcdItems) {
      const prName = String(pr.name || pr.nameprcd || pr.dscrptn || '').trim();
      if (prName.includes('ยกเลิก')) {
        return reply.code(400).send({ error: `ไม่สามารถสั่งรายการหัตถการที่ยกเลิกแล้ว (${prName})` });
      }
      const prCln = encodePrcdForOapp(pr.code || pr.codeprcd);
      if (!prCln) continue;
      if (seenPrcdClns.has(prCln)) {
        return reply.code(400).send({ error: `ไม่สามารถสั่งรายการหัตถการซ้ำได้ (${prName || prCln})` });
      }
      seenPrcdClns.add(prCln);
      requestedOrderClns.push(prCln);
      orderLabelByCln.set(prCln, `หัตถการ ${prName || prCln}`);
    }

    const pool = getPool();
    const conn = await pool.getConnection();
    const lockKey = `hislot_oapp_${hn}_${fudate}`;
    let lockAcquired = false;
    const insertedIds = [];
    let mainId = null;
    let conflictReply = null;

    try {
      // Acquire per-(HN, date) advisory lock to prevent concurrent duplicate inserts
      const [[lockRow]] = await conn.query('SELECT GET_LOCK(?, 5) AS got', [lockKey]);
      if (Number(lockRow?.got || 0) !== 1) {
        return reply.code(409).send({
          error: 'ระบบกำลังบันทึกรายการนัดของผู้ป่วยรายนี้อยู่ กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
          code: 'CONCURRENT_BOOKING_LOCK',
        });
      }
      lockAcquired = true;

      await conn.beginTransaction();

      // Strictly prevent duplicate appointment (both Slot and Normal/Legacy) in the SAME clinic on the same date
      if (!skipMainClinic) {
        const ownMatchCodes = getOappMatchCodesForClinic(cln);
        const ownPh = ownMatchCodes.map(() => '?').join(',');
        const [dupSameClinic] = await conn.query(
          `SELECT o.id, o.futime, o.slot_id, TRIM(o.dscrptn) AS dscrptn, ss.slot_label
           FROM oapp o
           LEFT JOIN slot_setup ss ON ss.id = o.slot_id
           WHERE o.hn = ? AND o.fudate = ?
             AND BINARY o.cln IN (${ownPh})
           ORDER BY (o.slot_id IS NOT NULL AND o.slot_id > 0) DESC, o.id ASC
           LIMIT 1`,
          [hn, fudate, ...ownMatchCodes]
        );
        if (dupSameClinic.length > 0) {
          const dup = dupSameClinic[0];
          const isSlotDup = Boolean(dup.slot_id && Number(dup.slot_id) > 0);
          const timeText = intToTimeStr(dup.futime);
          const existingText = isSlotDup
            ? (dup.slot_label || (timeText ? `${timeText} น.` : 'ไม่ระบุเวลา'))
            : [timeText ? `เวลา ${timeText} น.` : 'ไม่ระบุเวลา', dup.dscrptn || ''].filter(Boolean).join(' — ');
          conflictReply = {
            status: 409,
            body: {
              error: isSlotDup
                ? `ผู้ป่วย HN ${hn} มีนัด Slot ของคลินิกนี้ในวันที่ ${formatThaiDateBe(fudate)} (${existingText}) อยู่แล้ว ไม่สามารถลงนัดซ้ำได้`
                : `ผู้ป่วย HN ${hn} มีนัดแบบปกติของคลินิกนี้ในวันที่ ${formatThaiDateBe(fudate)} (${existingText}) อยู่แล้ว ไม่สามารถลงนัดซ้ำได้`,
              code: isSlotDup ? 'DUPLICATE_SAME_CLINIC_SLOT' : 'DUPLICATE_SAME_CLINIC_NORMAL',
            },
          };
        }
      }

      // Prevent duplicate appointments for otherClinics on the same fudate (skip cln '0' free-text notes)
      if (!conflictReply) {
        for (const oc of otherClinics) {
          const ocRaw = String(oc.cln || '').trim();
          if (!ocRaw || encodeClinicForOapp(ocRaw) === '0') continue;
          const ocMatchCodes = getOappMatchCodesForClinic(ocRaw);
          if (!ocMatchCodes.length) continue;
          const ocPh = ocMatchCodes.map(() => '?').join(',');
          const [dupOc] = await conn.query(
            `SELECT o.id, o.futime, o.slot_id, TRIM(o.dscrptn) AS dscrptn
             FROM oapp o
             WHERE o.hn = ? AND o.fudate = ?
               AND BINARY o.cln IN (${ocPh})
             LIMIT 1`,
            [hn, fudate, ...ocMatchCodes]
          );
          if (dupOc.length > 0) {
            const isSlotDup = Boolean(dupOc[0].slot_id && Number(dupOc[0].slot_id) > 0);
            const timeText = intToTimeStr(dupOc[0].futime);
            conflictReply = {
              status: 409,
              body: {
                error: `ผู้ป่วย HN ${hn} มีนัด${isSlotDup ? ' Slot' : 'แบบปกติ'} ของคลินิก ${ocRaw} ในวันที่ ${formatThaiDateBe(fudate)}${timeText ? ` (เวลา ${timeText} น.)` : ''} อยู่แล้ว ไม่สามารถลงนัดซ้ำได้`,
                code: isSlotDup ? 'DUPLICATE_OTHER_CLINIC_SLOT' : 'DUPLICATE_OTHER_CLINIC_NORMAL',
              },
            };
            break;
          }
        }
      }

      // Prevent duplicate LAB / X-RAY / PRCD already booked on the same fudate
      if (!conflictReply && requestedOrderClns.length > 0) {
        const [dupRows] = await conn.query(
          `SELECT cln, TRIM(dscrptn) AS dscrptn
           FROM oapp
           WHERE hn = ? AND fudate = ? AND BINARY cln IN (${requestedOrderClns.map(() => '?').join(',')})`,
          [hn, fudate, ...requestedOrderClns]
        );
        if (dupRows.length > 0) {
          const dupNames = [...new Set(dupRows.map(r => orderLabelByCln.get(r.cln) || `${r.dscrptn || r.cln} (${r.cln})`))];
          conflictReply = {
            status: 409,
            body: {
              error: `ผู้ป่วยมีนัดรายการนี้ในวันที่ ${formatThaiDateBe(fudate)} อยู่แล้ว ไม่สามารถสั่งซ้ำได้: ${dupNames.join(', ')}`,
              code: 'DUPLICATE_ORDER',
            },
          };
        }
      }

      if (conflictReply) {
        await conn.rollback();
        return reply.code(conflictReply.status).send(conflictReply.body);
      }

      // 1. Insert main clinic appointment row (Slot mode for own clinic)
      if (!skipMainClinic) {
        const [mainRes] = await conn.query(
          `INSERT INTO oapp
            (vn, vstdttm, an, hn, vstdate, vsttime, dct, cln, dscrptn, oappst,
             fudate, futime, fuok, appoint_datetime, comname, appoint_by, slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, 'HiSlot-Web', ?, ?)`,
          [
            vn,
            vstdttm,
            an,
            hn,
            vstdate,
            vsttime,
            dctValue,
            encodedClinicCln,
            dscrptn,
            fudate,
            futimeInt,
            appointDatetime,
            appointBy,
            slotId,
          ]
        );
        mainId = mainRes.insertId;
        insertedIds.push({ id: mainId, type: 'CLINIC', cln: encodedClinicCln, futime: futimeInt, dscrptn });

        // Auto-link any earlier HiSlot-Web LAB/XRAY/PRCD rows on the same hn+fudate+vn to this slot_id
        if (slotId) {
          await conn.query(
            `UPDATE oapp
             SET slot_id = ?
             WHERE hn = ? AND fudate = ? AND vn = ? AND slot_id IS NULL
               AND comname = 'HiSlot-Web'
               AND (
                 LEFT(TRIM(cln), 1) IN ('7','8')
                 OR (LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '2')
               )`,
            [slotId, hn, fudate, vn]
          );
        }
      }

      // Resolve slot_id for LAB/XRAY/PRCD rows (link to selected slotId or existing main slot on same visit+date)
      let subSlotId = slotId || null;
      if (!subSlotId && (labItems.length || xrayItems.length || prcdItems.length)) {
        const [exSlot] = await conn.query(
          `SELECT slot_id FROM oapp
           WHERE hn = ? AND fudate = ? AND vn = ? AND slot_id IS NOT NULL AND slot_id > 0
           ORDER BY id DESC LIMIT 1`,
          [hn, fudate, vn]
        );
        if (exSlot.length) subSlotId = Number(exSlot[0].slot_id);
      }

      // 1b. Insert OTHER clinic appointments (Legacy mode: slot_id = NULL)
      for (const oc of otherClinics) {
        const ocEncoded = encodeClinicForOapp(oc.cln);
        if (!ocEncoded) continue;
        const ocTimeInt = oc.futime !== undefined && oc.futime !== ''
          ? timeStrToInt(oc.futime)
          : 800;
        const ocHhmm = intToTimeStr(ocTimeInt) || '08:00';
        const ocDatetime = `${fudate} ${ocHhmm}:00`;
        const ocDesc = sanitizeTis620Text(oc.dscrptn || '', 90);
        const [r] = await conn.query(
          `INSERT INTO oapp
            (vn, vstdttm, an, hn, vstdate, vsttime, dct, cln, dscrptn, oappst,
             fudate, futime, fuok, appoint_datetime, comname, appoint_by, slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, 'HiSlot-Web', ?, NULL)`,
          [
            vn,
            vstdttm,
            an,
            hn,
            vstdate,
            vsttime,
            dctValue,
            ocEncoded,
            ocDesc,
            fudate,
            ocTimeInt,
            ocDatetime,
            appointBy,
          ]
        );
        if (!mainId) mainId = r.insertId;
        insertedIds.push({ id: r.insertId, type: 'OTHER_CLINIC', cln: ocEncoded, futime: ocTimeInt, dscrptn: ocDesc });
      }

      // 2. Insert LAB rows (cln = '7' + labcode)
      for (const lab of labItems) {
        const labCln = encodeLabForOapp(lab.code || lab.labcode);
        if (!labCln) continue;
        const rowLabTimeInt = lab.futime ? timeStrToInt(lab.futime) : labTimeInt;
        const rowLabDt = `${fudate} ${intToTimeStr(rowLabTimeInt) || '07:00'}:00`;
        const labDesc = sanitizeTis620Text(lab.dscrptn || lab.name || lab.labname || labCln, 90);
        const [r] = await conn.query(
          `INSERT INTO oapp
            (vn, vstdttm, an, hn, vstdate, vsttime, dct, cln, dscrptn, oappst,
             fudate, futime, fuok, appoint_datetime, comname, appoint_by, slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, 'HiSlot-Web', ?, ?)`,
          [
            vn,
            vstdttm,
            an,
            hn,
            vstdate,
            vsttime,
            dctValue,
            labCln,
            labDesc,
            fudate,
            rowLabTimeInt,
            rowLabDt,
            appointBy,
            subSlotId,
          ]
        );
        if (!mainId) mainId = r.insertId;
        insertedIds.push({ id: r.insertId, type: 'LAB', cln: labCln, futime: rowLabTimeInt, dscrptn: labDesc });
      }

      // 3. Insert XRAY rows (cln = '8' + xrycode)
      for (const xr of xrayItems) {
        const xrCln = encodeXrayForOapp(xr.code || xr.xrycode);
        if (!xrCln) continue;
        const rowXrTimeInt = xr.futime ? timeStrToInt(xr.futime) : xrayTimeInt;
        const rowXrDt = `${fudate} ${intToTimeStr(rowXrTimeInt) || '08:00'}:00`;
        const xrDesc = sanitizeTis620Text(xr.dscrptn || xr.name || xr.xryname || xrCln, 90);
        const [r] = await conn.query(
          `INSERT INTO oapp
            (vn, vstdttm, an, hn, vstdate, vsttime, dct, cln, dscrptn, oappst,
             fudate, futime, fuok, appoint_datetime, comname, appoint_by, slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, 'HiSlot-Web', ?, ?)`,
          [
            vn,
            vstdttm,
            an,
            hn,
            vstdate,
            vsttime,
            dctValue,
            xrCln,
            xrDesc,
            fudate,
            rowXrTimeInt,
            rowXrDt,
            appointBy,
            subSlotId,
          ]
        );
        if (!mainId) mainId = r.insertId;
        insertedIds.push({ id: r.insertId, type: 'XRAY', cln: xrCln, futime: rowXrTimeInt, dscrptn: xrDesc });
      }

      // 4. Insert Procedure rows (cln = '2' + codeprcd)
      for (const pr of prcdItems) {
        const prCln = encodePrcdForOapp(pr.code || pr.codeprcd);
        if (!prCln) continue;
        const rowPrTimeInt = pr.futime ? timeStrToInt(pr.futime) : prcdTimeInt;
        const rowPrDt = `${fudate} ${intToTimeStr(rowPrTimeInt) || fuHhmm}:00`;
        const prDesc = sanitizeTis620Text(pr.dscrptn || pr.name || pr.nameprcd || prCln, 90);
        const [r] = await conn.query(
          `INSERT INTO oapp
            (vn, vstdttm, an, hn, vstdate, vsttime, dct, cln, dscrptn, oappst,
             fudate, futime, fuok, appoint_datetime, comname, appoint_by, slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, 'HiSlot-Web', ?, ?)`,
          [
            vn,
            vstdttm,
            an,
            hn,
            vstdate,
            vsttime,
            dctValue,
            prCln,
            prDesc,
            fudate,
            rowPrTimeInt,
            rowPrDt,
            appointBy,
            subSlotId,
          ]
        );
        if (!mainId) mainId = r.insertId;
        insertedIds.push({ id: r.insertId, type: 'PRCD', cln: prCln, futime: rowPrTimeInt, dscrptn: prDesc });
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      if (lockAcquired) {
        await conn.query('DO RELEASE_LOCK(?)', [lockKey]).catch(() => {});
      }
      conn.release();
    }

    // Write Audit Logs for all created rows
    const clientIp = extractClientIp(request);
    const sourceMode = b.sourceMode || (request.user ? 'APP_LOGIN' : 'LEGACY_GET');
    const actorDct = request.user?.dct || explicitTrim || appointBy || '';
    const actorName = request.user?.fullName || '';
    const slotLabel = slotRow?.slot_label || '';

    for (const row of insertedIds) {
      await writeOappLog({
        action: 'CREATE',
        oapp_id: row.id,
        hn,
        vn,
        cln,
        oapp_cln: row.cln,
        item_type: row.type,
        slot_id: row.type === 'OTHER_CLINIC' ? null : (skipMainClinic ? null : slotId),
        slot_label: row.type === 'OTHER_CLINIC' ? '' : slotLabel,
        fudate,
        futime: row.futime,
        dscrptn: row.dscrptn,
        dct: dctValue,
        actor_dct: actorDct,
        actor_name: actorName,
        source_mode: sourceMode,
        client_ip: clientIp,
        new_data: {
          id: row.id,
          hn,
          vn,
          cln,
          oapp_cln: row.cln,
          type: row.type,
          slot_id: row.type === 'OTHER_CLINIC' ? null : (skipMainClinic ? null : slotId),
          fudate,
          futime: row.futime,
          dscrptn: row.dscrptn,
          dct: dctValue,
        },
      });
    }

    // Fire-and-forget LINE หมอพร้อม appointment notification (if enabled by Admin)
    if (config.morprom.enabled) {
      (async () => {
        try {
          const [ptRows, clnRows, hospRows] = await Promise.all([
            query(
              `SELECT p.pop_id, p.pname, p.fname, p.lname, pt2.namepttype
               FROM pt p
               LEFT JOIN pttype pt2 ON pt2.pttype = p.pttype
               WHERE p.hn = ? LIMIT 1`,
              [hn]
            ),
            query('SELECT clinic_name, contact_tel FROM slot_clinic WHERE BINARY cln = ? LIMIT 1', [cln]),
            query('SELECT hi_hsp_nm, tel FROM setup LIMIT 1'),
          ]);
          const pt = ptRows[0];
          if (!pt || !pt.pop_id) return;
          const dctMap = await resolveDctNameMap([dctValue]);
          const dctInfo = dctMap.get(String(dctValue || '').trim());
          const hospRow = hospRows[0] || {};
          const clinicContactTel = String(clnRows[0]?.contact_tel || '').trim() || DEFAULT_CLINIC_CONTACT_TEL;
          const res = await sendAppointmentMorpromNotify({
            cid: pt.pop_id,
            hn,
            fullName: `${pt.pname || ''}${pt.fname || ''} ${pt.lname || ''}`.trim(),
            pttypeName: pt.namepttype || '',
            clinicName: clnRows[0]?.clinic_name || cln,
            doctorName: dctInfo?.short || '',
            hospName: hospRow.hi_hsp_nm
              ? `โรงพยาบาล${String(hospRow.hi_hsp_nm).replace(/^โรงพยาบาล/, '').trim()}`
              : config.morprom.hospName,
            tel: clinicContactTel,
            isSlot: !skipMainClinic && Boolean(slotId),
            fudate,
            futime: futimeInt,
            slotLabel: slotLabel,
            labs: labItems.map(l => ({
              code: l.code || l.labcode,
              name: l.name || l.labname || l.dscrptn || l.code,
              time: l.futime || intToTimeStr(labTimeInt),
            })),
            xrays: xrayItems.map(x => ({
              code: x.code || x.xrycode,
              name: x.name || x.xryname || x.dscrptn || x.code,
              time: x.futime || intToTimeStr(xrayTimeInt),
            })),
            labTime: intToTimeStr(labTimeInt),
            xrayTime: intToTimeStr(xrayTimeInt),
            notes: otherClinics
              .filter(oc => encodeClinicForOapp(oc.cln) === '0')
              .map(oc => ({
                code: '0',
                dscrptn: sanitizeTis620Text(oc.dscrptn || '', 90),
                time: oc.futime ? intToTimeStr(timeStrToInt(oc.futime)) : '',
              }))
              .filter(n => n.dscrptn),
            dscrptn,
            printInstruction: slotRow?.print_instruction || '',
          });
          fastify.log.info({ hn, fudate, ok: res.ok, skipped: res.skipped }, '[HiSlot] LINE MorProm notify result');
        } catch (notifyErr) {
          fastify.log.warn({ err: notifyErr.message, hn, fudate }, '[HiSlot] LINE MorProm notify failed (non-blocking)');
        }
      })();
    }

    return {
      ok: true,
      mainId,
      encodedClinicCln,
      dct: dctValue,
      insertedCount: insertedIds.length,
      insertedRows: insertedIds,
    };
  });

  function isClinicZeroCode(code) {
    const s = String(code || '').trim();
    return s === '0' || s === '00100';
  }

  async function classifySlipItems(ap, siblingRows) {
    const allExtra = [];
    const apCln = String(ap.oapp_cln || '').trim();
    const apIsLab = apCln.startsWith('7');
    const apIsXray = apCln.startsWith('8');
    const apIsPrcd = apCln.length >= 2 && apCln.startsWith('2');
    const apIsNote0 = isClinicZeroCode(apCln);

    if (apIsLab || apIsXray || apIsPrcd) {
      allExtra.push({
        id: ap.id,
        cln: apCln,
        fudate: ap.fudate,
        futime: ap.futime,
        dscrptn: ap.dscrptn || '',
      });
    }

    for (const r of siblingRows || []) {
      allExtra.push({
        id: r.id,
        cln: String(r.cln || '').trim(),
        fudate: r.fudate || ap.fudate,
        futime: r.futime,
        dscrptn: r.dscrptn || '',
      });
    }

    // Resolve missing/code-only LAB & X-RAY descriptions from hi.lab / hi.xray, and clinic 0 name from hi.cln
    const needLabCodes = [];
    const needXrayCodes = [];
    let hasNote0 = apIsNote0;
    for (const r of allExtra) {
      const desc = String(r.dscrptn || '').trim();
      const isMissingOrCode = !desc || desc === r.cln;
      if (isClinicZeroCode(r.cln)) {
        hasNote0 = true;
      } else if (isMissingOrCode && r.cln.startsWith('7') && r.cln.length >= 2) {
        needLabCodes.push(r.cln.slice(1));
      } else if (isMissingOrCode && r.cln.startsWith('8') && r.cln.length >= 2) {
        needXrayCodes.push(r.cln.slice(1));
      }
    }

    const labNameMap = new Map();
    const xrayNameMap = new Map();
    let clinic0Name = 'รายละเอียดเพิ่มเติม / อื่นๆ';
    await Promise.all([
      needLabCodes.length
        ? query(
            `SELECT TRIM(labcode) AS code, TRIM(labname) AS name FROM lab WHERE TRIM(labcode) IN (${needLabCodes.map(() => '?').join(',')})`,
            [...new Set(needLabCodes)]
          ).then(rows => rows.forEach(r => { if (r.name) labNameMap.set(r.code, r.name); })).catch(() => {})
        : Promise.resolve(),
      needXrayCodes.length
        ? query(
            `SELECT TRIM(xrycode) AS code, TRIM(xryname) AS name FROM xray WHERE TRIM(xrycode) IN (${needXrayCodes.map(() => '?').join(',')})`,
            [...new Set(needXrayCodes)]
          ).then(rows => rows.forEach(r => { if (r.name) xrayNameMap.set(r.code, r.name); })).catch(() => {})
        : Promise.resolve(),
      hasNote0
        ? query(
            `SELECT TRIM(dspname) AS dspname, TRIM(namecln) AS namecln FROM cln WHERE BINARY cln IN ('0', '00100') LIMIT 1`
          ).then(rows => {
            const nm = (rows[0]?.dspname || rows[0]?.namecln || '').trim();
            if (nm) clinic0Name = nm;
          }).catch(() => {})
        : Promise.resolve(),
    ]);

    const labs = [];
    const xrays = [];
    const prcds = [];
    const notes = [];

    for (const r of allExtra) {
      const code = r.cln;
      const desc = String(r.dscrptn || '').trim();
      const time = intToTimeStr(r.futime);

      if (isClinicZeroCode(code)) {
        const detail = (desc && desc !== code) ? desc : '';
        notes.push({
          id: r.id,
          code,
          clinicName: clinic0Name,
          name: detail || clinic0Name,
          dscrptn: detail,
          fudate: r.fudate,
          time,
        });
      } else if (code.startsWith('7')) {
        const subCode = code.length >= 2 ? code.slice(1) : '';
        const resolvedName = (desc && desc !== code)
          ? desc
          : (labNameMap.get(subCode) || (code === '7' || code === '70100' ? 'ตรวจทางห้องปฏิบัติการ (LAB)' : code));
        labs.push({ code, name: resolvedName, fudate: r.fudate, time });
      } else if (code.startsWith('8')) {
        const subCode = code.length >= 2 ? code.slice(1) : '';
        const resolvedName = (desc && desc !== code)
          ? desc
          : (xrayNameMap.get(subCode) || (code === '8' || code === '80100' ? 'ตรวจเอกซเรย์ (X-RAY)' : code));
        xrays.push({ code, name: resolvedName, fudate: r.fudate, time });
      } else if (code.length >= 2 && code.startsWith('2')) {
        prcds.push({ code, name: desc || code, fudate: r.fudate, time });
      }
    }

    return {
      apIsLab,
      apIsXray,
      apIsPrcd,
      apIsNote0,
      apIsClinic: !apIsLab && !apIsXray && !apIsPrcd,
      clinic0Name,
      labs,
      xrays,
      prcds,
      notes,
    };
  }

  // Fetch full A5 Print Slip payload for an appointment ID
  fastify.get('/api/oapp/print/:id', async (request, reply) => {
    const id = Number(request.params.id);
    const rows = await query(
      `SELECT o.id, o.vn, o.hn, DATE_FORMAT(o.vstdate,'%Y-%m-%d') AS vstdate, o.vsttime,
              o.dct, o.cln AS oapp_cln, o.dscrptn, DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate,
              (o.fudate < CURDATE()) AS is_past_date,
              o.futime, o.fuok, o.slot_id, o.appoint_by,
              p.pname, p.fname, p.lname, p.pop_id, DATE_FORMAT(p.brthdate,'%Y-%m-%d') AS brthdate,
              p.male, p.hometel, p.pttype, pt2.namepttype
       FROM oapp o
       LEFT JOIN pt p ON p.hn = o.hn
       LEFT JOIN pttype pt2 ON pt2.pttype = p.pttype
       WHERE o.id = ? LIMIT 1`,
      [id]
    );
    if (!rows.length) return reply.code(404).send({ error: 'ไม่พบข้อมูลใบนัด' });

    const ap = rows[0];
    if (Number(ap.is_past_date) === 1) {
      return reply.code(403).send({
        error: 'ไม่สามารถพิมพ์ใบนัดที่เลยวันนัดแล้วได้',
        code: 'PAST_APPOINTMENT_DATE',
      });
    }
    const [hospRows, slotRows, clinicRows, siblingRows] = await Promise.all([
      query('SELECT hcode, hi_hsp_nm, hi_chw_nm, addr, tel FROM setup LIMIT 1'),
      ap.slot_id ? query('SELECT * FROM slot_setup WHERE id = ? LIMIT 1', [ap.slot_id]) : Promise.resolve([]),
      query(
        'SELECT * FROM slot_clinic WHERE BINARY cln = ? OR BINARY oapp_cln_code = ? LIMIT 1',
        [ap.oapp_cln, ap.oapp_cln]
      ),
      query(
        `SELECT id, TRIM(cln) AS cln, DATE_FORMAT(fudate,'%Y-%m-%d') AS fudate, futime, dscrptn
         FROM oapp
         WHERE hn = ? AND fudate = ? AND id != ?
           AND (
             TRIM(cln) IN ('0', '00100')
             OR LEFT(TRIM(cln), 1) IN ('7','8')
             OR (LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '2')
           )
         ORDER BY cln ASC, id ASC`,
        [ap.hn, ap.fudate, ap.id]
      ),
    ]);

    const { apIsLab, apIsXray, apIsNote0, clinic0Name, labs, xrays, prcds, notes } = await classifySlipItems(ap, siblingRows);

    // Fallback clinic name from hi.cln if not in slot_clinic
    let clinicName = clinicRows[0]?.clinic_name || '';
    if (!clinicName) {
      const c2 = await query(
        `SELECT dspname, namecln FROM cln
         WHERE BINARY cln = ? OR (LENGTH(?) = 1 AND BINARY cln = CONCAT(?, '0100'))
         LIMIT 1`,
        [ap.oapp_cln, ap.oapp_cln, ap.oapp_cln]
      );
      clinicName = (c2[0]?.dspname || c2[0]?.namecln || '').trim();
    }
    if (!clinicName) {
      if (apIsLab) clinicName = 'คลินิกชันสูตร / ห้องปฏิบัติการ (LAB)';
      else if (apIsXray) clinicName = 'คลินิกเอกซเรย์ / รังสีวิทยา (X-RAY)';
      else if (apIsNote0) clinicName = clinic0Name || 'รายละเอียดเพิ่มเติม / อื่นๆ';
      else clinicName = ap.oapp_cln;
    }

    const dctInfo = await resolveDctFullInfo(ap.dct);
    const slot = slotRows[0] || null;

    return {
      hospital: hospRows[0] || { hi_hsp_nm: 'โรงพยาบาล', addr: '', tel: '' },
      appointment: {
        id: ap.id,
        vn: ap.vn,
        hn: ap.hn,
        patientName: `${ap.pname || ''}${ap.fname || ''} ${ap.lname || ''}`.trim(),
        ageText: calcAgeText(ap.brthdate),
        sex: ap.male === '1' ? 'ชาย' : ap.male === '2' ? 'หญิง' : '-',
        hometel: ap.hometel || '',
        pttypeName: ap.namepttype || ap.pttype || '-',
        clinicCode: clinicRows[0]?.cln || ap.oapp_cln,
        oappCln: ap.oapp_cln,
        clinicName,
        contactTel: String(clinicRows[0]?.contact_tel || '').trim() || DEFAULT_CLINIC_CONTACT_TEL,
        dct: ap.dct || '',
        doctorName: dctInfo.doctorName,
        recorderName: dctInfo.recorderName,
        vstdate: ap.vstdate,
        fudate: ap.fudate,
        futime: Number(ap.futime || 0),
        futimeText: intToTimeStr(ap.futime) || '09:00',
        slotLabel: slot ? slot.slot_label : (intToTimeStr(ap.futime) || '-'),
        printInstruction: slot?.print_instruction || 'กรุณามาตรงเวลานัดหมาย หากไม่สามารถมาตามนัดได้ กรุณาติดต่อโรงพยาบาลล่วงหน้า',
        dscrptn: ap.dscrptn || '',
        fuok: Number(ap.fuok || 0),
        labs,
        xrays,
        prcds,
        notes,
      },
    };
  });

  // Stream Appointment PDF directly (default: A4 Portrait; supports ?size=A5)
  fastify.get('/api/oapp/pdf/:id', async (request, reply) => {
    await optionalAuth(request);
    const id = Number(request.params.id);
    const pageSize = String(request.query?.size || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';

    const rows = await query(
      `SELECT o.id, o.vn, o.an, o.hn, DATE_FORMAT(o.vstdate,'%Y-%m-%d') AS vstdate, o.vsttime,
              o.dct, o.cln AS oapp_cln, o.dscrptn, DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate,
              (o.fudate < CURDATE()) AS is_past_date,
              o.futime, o.fuok, o.slot_id, o.appoint_by,
              p.pname, p.fname, p.lname, DATE_FORMAT(p.brthdate,'%Y-%m-%d') AS brthdate,
              p.male, p.hometel, p.pttype, pt2.namepttype
       FROM oapp o
       LEFT JOIN pt p ON p.hn = o.hn
       LEFT JOIN pttype pt2 ON pt2.pttype = p.pttype
       WHERE o.id = ? LIMIT 1`,
      [id]
    );
    if (!rows.length) {
      return reply.code(404).send({ error: 'ไม่พบข้อมูลใบนัด' });
    }

    const ap = rows[0];
    if (Number(ap.is_past_date) === 1) {
      return reply.code(403).send({
        error: 'ไม่สามารถพิมพ์ใบนัดที่เลยวันนัดแล้วได้',
        code: 'PAST_APPOINTMENT_DATE',
      });
    }
    const [hospRows, slotRows, clinicRows, siblingRows, adviceRows] = await Promise.all([
      query('SELECT hcode, hi_hsp_nm, hi_chw_nm, addr, tel FROM setup LIMIT 1'),
      ap.slot_id ? query('SELECT * FROM slot_setup WHERE id = ? LIMIT 1', [ap.slot_id]) : Promise.resolve([]),
      query(
        'SELECT * FROM slot_clinic WHERE BINARY cln = ? OR BINARY oapp_cln_code = ? LIMIT 1',
        [ap.oapp_cln, ap.oapp_cln]
      ),
      query(
        `SELECT id, TRIM(cln) AS cln, DATE_FORMAT(fudate,'%Y-%m-%d') AS fudate, futime, dscrptn
         FROM oapp
         WHERE hn = ? AND fudate = ? AND id != ?
           AND (
             TRIM(cln) IN ('0', '00100')
             OR LEFT(TRIM(cln), 1) IN ('7','8')
             OR (LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '2')
           )
         ORDER BY cln ASC, id ASC`,
        [ap.hn, ap.fudate, ap.id]
      ),
      ap.vn
        ? query('SELECT advice FROM visitadvice WHERE an = 0 AND vn = ? LIMIT 1', [ap.vn]).catch(() => [])
        : Promise.resolve([]),
    ]);

    const { apIsClinic, apIsLab, apIsXray, apIsNote0, clinic0Name, labs, xrays, prcds, notes } = await classifySlipItems(ap, siblingRows);

    let clinicName = clinicRows[0]?.clinic_name || '';
    if (!clinicName) {
      const c2 = await query(
        `SELECT dspname, namecln FROM cln
         WHERE BINARY cln = ? OR (LENGTH(?) = 1 AND BINARY cln = CONCAT(?, '0100'))
         LIMIT 1`,
        [ap.oapp_cln, ap.oapp_cln, ap.oapp_cln]
      );
      clinicName = (c2[0]?.dspname || c2[0]?.namecln || '').trim();
    }
    if (!clinicName) {
      if (apIsLab) clinicName = 'คลินิกชันสูตร / ห้องปฏิบัติการ (LAB)';
      else if (apIsXray) clinicName = 'คลินิกเอกซเรย์ / รังสีวิทยา (X-RAY)';
      else if (apIsNote0) clinicName = clinic0Name || 'รายละเอียดเพิ่มเติม / อื่นๆ';
      else clinicName = String(ap.oapp_cln || '').trim();
    }

    const dctInfo = await resolveDctFullInfo(ap.dct);
    const slot = slotRows[0] || null;

    const clinicItems = apIsClinic
      ? [{
          fudate: ap.fudate,
          futime: Number(ap.futime || 0),
          clinicName,
          dscrptn: ap.dscrptn || '',
        }]
      : [];

    const pdfBuf = await generateAppointmentPdfBuffer({
      hospital: hospRows[0] || {},
      patient: {
        hn: ap.hn,
        an: ap.an || 0,
        patientName: `${ap.pname || ''}${ap.fname || ''} ${ap.lname || ''}`.trim(),
        ageText: calcAgeText(ap.brthdate),
        pttypeName: ap.namepttype ? `(${ap.pttype}) ${ap.namepttype}` : (ap.pttype || '-'),
        vstdate: ap.vstdate,
        vsttime: ap.vsttime,
      },
      pages: [{
        clinicName,
        contactTel: String(clinicRows[0]?.contact_tel || '').trim() || DEFAULT_CLINIC_CONTACT_TEL,
        fudate: ap.fudate,
        isSlot: Boolean(ap.slot_id && Number(ap.slot_id) > 0),
        slotLabel: slot?.slot_label || '',
        noteTemplate: slot?.note_template || '',
        doctorName: dctInfo.doctorName,
        recorderName: dctInfo.recorderName,
        printInstruction: slot?.print_instruction || '',
        items: clinicItems,
        labs,
        xrays,
        prcds,
        notes,
      }],
      advice: adviceRows[0]?.advice || '',
      printerName: request.user?.fullName || (dctInfo.recorderName !== '-' ? dctInfo.recorderName : dctInfo.doctorName),
      pageSize,
    });

    reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="appointment_${ap.hn}_${ap.id}.pdf"`)
      .header('Cache-Control', 'no-store');
    return reply.send(pdfBuf);
  });

  // Update / Move Slot of an appointment
  fastify.put('/api/oapp/:id', async (request, reply) => {
    await optionalAuth(request);
    const id = Number(request.params.id);
    const b = request.body || {};

    const existingRows = await query(
      `SELECT o.*, DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate_ymd,
              ss.cln AS slot_cln, ss.slot_label AS old_slot_label
       FROM oapp o
       LEFT JOIN slot_setup ss ON ss.id = o.slot_id
       WHERE o.id = ? LIMIT 1`,
      [id]
    );
    if (!existingRows.length) return reply.code(404).send({ error: 'ไม่พบรายการนัด' });
    const cur = existingRows[0];

    const newFudate = b.fudate ? toYmd(b.fudate) : toYmd(cur.fudate_ymd || cur.fudate);
    const oldFudateCheck = toYmd(cur.fudate_ymd || cur.fudate);
    if (b.fudate) {
      const holRows = await query('SELECT TRIM(holiname) AS holiname FROM holiday WHERE date = ? LIMIT 1', [newFudate]);
      const dtCheck = new Date(`${newFudate}T00:00:00`);
      const isWeekend = dtCheck.getDay() === 0 || dtCheck.getDay() === 6;
      if (holRows.length > 0 || isWeekend) {
        const reason = holRows[0]?.holiname || (dtCheck.getDay() === 0 ? 'วันอาทิตย์' : 'วันเสาร์');
        return reply.code(409).send({
          error: `วันที่ ${formatThaiDateBe(newFudate)} เป็นวันหยุด (${reason}) ไม่สามารถย้ายนัดไปวันหยุดได้`,
          code: 'HOLIDAY_CONFLICT',
        });
      }
      if (newFudate !== oldFudateCheck) {
        const curClnCode = cur.slot_cln || cur.cln || '';
        const moveMatchCodes = getOappMatchCodesForClinic(curClnCode);
        if (moveMatchCodes.length > 0) {
          const dupMove = await query(
            `SELECT o.id, o.futime, o.slot_id, ss.slot_label
             FROM oapp o
             LEFT JOIN slot_setup ss ON ss.id = o.slot_id
             WHERE o.hn = ? AND o.fudate = ? AND o.id != ?
               AND BINARY o.cln IN (${moveMatchCodes.map(() => '?').join(',')})
             LIMIT 1`,
            [cur.hn, newFudate, id, ...moveMatchCodes]
          );
          if (dupMove.length > 0) {
            const isSlotDup = Boolean(dupMove[0].slot_id && Number(dupMove[0].slot_id) > 0);
            const timeText = intToTimeStr(dupMove[0].futime);
            const existLabel = isSlotDup ? (dupMove[0].slot_label || `${timeText} น.`) : (timeText ? `เวลา ${timeText} น.` : 'ไม่ระบุเวลา');
            return reply.code(409).send({
              error: `ผู้ป่วย HN ${cur.hn} มีนัด${isSlotDup ? ' Slot' : 'แบบปกติ'} ของคลินิกนี้ในวันที่ ${formatThaiDateBe(newFudate)} (${existLabel}) อยู่แล้ว ไม่สามารถย้ายนัดซ้ำวันได้`,
              code: isSlotDup ? 'DUPLICATE_SAME_CLINIC_SLOT' : 'DUPLICATE_SAME_CLINIC_NORMAL',
            });
          }
        }
      }
    }
    const newSlotId = b.slot_id !== undefined ? (b.slot_id ? Number(b.slot_id) : null) : cur.slot_id;
    let newFutime = b.futime !== undefined ? Number(b.futime) : Number(cur.futime);
    let newSlotLabel = cur.old_slot_label || '';
    let newSlotCln = cur.slot_cln || cur.cln || '';

    if (newSlotId) {
      const sRows = await query('SELECT cln, slot_label, futime_int FROM slot_setup WHERE id = ? LIMIT 1', [newSlotId]);
      if (sRows[0]) {
        newSlotLabel = sRows[0].slot_label || newSlotLabel;
        newSlotCln = sRows[0].cln || newSlotCln;
        if (b.futime === undefined) newFutime = Number(sRows[0].futime_int);
      }
    }

    const newDesc = b.dscrptn !== undefined ? sanitizeTis620Text(b.dscrptn, 90) : cur.dscrptn;
    const newFuok = b.fuok !== undefined ? Number(b.fuok) : Number(cur.fuok);
    const newDct = b.dct !== undefined ? String(b.dct).trim().slice(0, 5) : cur.dct;
    const appointDatetime = `${newFudate} ${intToTimeStr(newFutime) || '09:00'}:00`;

    await query(
      `UPDATE oapp SET fudate = ?, futime = ?, slot_id = ?, dscrptn = ?, fuok = ?, dct = ?, appoint_datetime = ?
       WHERE id = ?`,
      [newFudate, newFutime, newSlotId, newDesc, newFuok, newDct, appointDatetime, id]
    );

    // If fudate changed, also sync sibling LAB/XRAY/PRCD rows from the same VN & old fudate
    const oldFudate = toYmd(cur.fudate_ymd || cur.fudate);
    let syncedSiblings = 0;
    if (b.syncSiblings !== false && newFudate !== oldFudate) {
      const syncRes = await query(
        `UPDATE oapp SET fudate = ?, slot_id = ?
         WHERE hn = ? AND fudate = ? AND id != ? AND LENGTH(cln) >= 2 AND LEFT(cln, 1) IN ('7','8','2')`,
        [newFudate, newSlotId, cur.hn, oldFudate, id]
      );
      syncedSiblings = syncRes.affectedRows || 0;
    }

    await writeOappLog({
      action: 'UPDATE',
      oapp_id: id,
      hn: cur.hn,
      vn: cur.vn,
      cln: newSlotCln,
      oapp_cln: cur.cln,
      item_type: detectItemTypeFromOappCln(cur.cln),
      slot_id: newSlotId,
      slot_label: newSlotLabel,
      fudate: newFudate,
      futime: newFutime,
      dscrptn: newDesc,
      dct: newDct,
      actor_dct: request.user?.dct || String(b.actorDct || '').trim() || 'WEB',
      actor_name: request.user?.fullName || '',
      source_mode: request.user ? 'APP_LOGIN' : 'LEGACY_GET',
      client_ip: extractClientIp(request),
      note: syncedSiblings ? `ย้ายนัดพร้อมรายการ LAB/X-RAY ร่วม ${syncedSiblings} รายการ` : '',
      old_data: {
        fudate: oldFudate,
        futime: Number(cur.futime || 0),
        slot_id: cur.slot_id || null,
        slot_label: cur.old_slot_label || '',
        dscrptn: cur.dscrptn || '',
        dct: cur.dct || '',
        fuok: Number(cur.fuok || 0),
      },
      new_data: {
        fudate: newFudate,
        futime: newFutime,
        slot_id: newSlotId,
        slot_label: newSlotLabel,
        dscrptn: newDesc,
        dct: newDct,
        fuok: newFuok,
        syncedSiblings,
      },
    });

    return { ok: true, id };
  });

  // Reschedule a Slot appointment: change clinic, date, slot, description, move/remove siblings, and add new LAB items
  fastify.post('/api/oapp/:id/reschedule', async (request, reply) => {
    await optionalAuth(request);
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'รหัสรายการนัดไม่ถูกต้อง' });
    }
    const b = request.body || {};
    const scopeCln = String(b.scopeCln || '').trim();

    const existingRows = await query(
      `SELECT o.*, DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate_ymd,
              DATE_FORMAT(o.vstdate,'%Y-%m-%d') AS vstdate_ymd,
              DATE_FORMAT(o.vstdttm,'%Y-%m-%d %H:%i:%s') AS vstdttm_str,
              ss.cln AS slot_cln, ss.slot_label AS old_slot_label
       FROM oapp o
       LEFT JOIN slot_setup ss ON ss.id = o.slot_id
       WHERE o.id = ? LIMIT 1`,
      [id]
    );
    if (!existingRows.length) return reply.code(404).send({ error: 'ไม่พบรายการนัด' });
    const cur = existingRows[0];

    const isSlot = Boolean(cur.slot_id && Number(cur.slot_id) > 0);
    const curItemType = detectItemTypeFromOappCln(cur.cln);
    const curClnTrimmed = String(cur.cln || '').trim();
    if (curItemType !== 'CLINIC' || curClnTrimmed === '0') {
      return reply.code(403).send({ error: 'ย้ายนัดเป็นระบบ Slot ได้เฉพาะรายการนัดคลินิกเท่านั้น' });
    }

    if (scopeCln) {
      const allowedCodes = getOappMatchCodesForClinic(scopeCln);
      const curClnTrim = String(cur.cln || '').trim();
      const slotClnTrim = String(cur.slot_cln || '').trim();
      if (!allowedCodes.includes(curClnTrim) && slotClnTrim !== scopeCln) {
        return reply.code(403).send({ error: 'ไม่สามารถย้ายนัดของคลินิกอื่นได้' });
      }
    }

    const oldFudate = toYmd(cur.fudate_ymd || cur.fudate);
    const newFudate = toYmd(b.fudate || oldFudate);
    if (!newFudate) return reply.code(400).send({ error: 'กรุณาระบุวันที่นัดใหม่' });

    const todayYmd = getTodayYmd();
    if (newFudate < todayYmd) {
      return reply.code(400).send({
        error: `ไม่สามารถย้ายนัดไปวันที่ผ่านมาแล้วได้ (${formatThaiDateBe(newFudate)})`,
        code: 'PAST_DATE_NOT_ALLOWED',
      });
    }

    const holRows = await query('SELECT TRIM(holiname) AS holiname FROM holiday WHERE date = ? LIMIT 1', [newFudate]);
    const dtCheck = new Date(`${newFudate}T00:00:00`);
    const isWeekend = dtCheck.getDay() === 0 || dtCheck.getDay() === 6;
    if (holRows.length > 0 || isWeekend) {
      const reason = holRows[0]?.holiname || (dtCheck.getDay() === 0 ? 'วันอาทิตย์' : 'วันเสาร์');
      return reply.code(409).send({
        error: `วันที่ ${formatThaiDateBe(newFudate)} เป็นวันหยุด (${reason}) ไม่สามารถย้ายนัดไปวันหยุดได้`,
        code: 'HOLIDAY_CONFLICT',
      });
    }

    const newSlotId = Number(b.slot_id || 0);
    if (!Number.isInteger(newSlotId) || newSlotId <= 0) {
      return reply.code(400).send({ error: 'กรุณาเลือกช่วงเวลา Slot ใหม่' });
    }
    const slotRows = await query(
      'SELECT id, cln, slot_label, start_time, futime_int, max_quota FROM slot_setup WHERE id = ? AND is_active = 1 LIMIT 1',
      [newSlotId]
    );
    if (!slotRows.length) return reply.code(404).send({ error: 'ไม่พบช่วงเวลา Slot ที่เลือก' });
    const targetSlot = slotRows[0];

    const targetCln = String(b.cln || targetSlot.cln || cur.slot_cln || cur.cln || '').trim();
    if (scopeCln && targetCln !== scopeCln) {
      return reply.code(403).send({ error: 'ไม่สามารถย้ายข้ามคลินิกได้เมื่อถูกล็อกคลินิก' });
    }
    if (targetSlot.cln && targetSlot.cln !== targetCln) {
      return reply.code(400).send({ error: 'Slot ที่เลือกไม่ตรงกับคลินิกปลายทาง' });
    }

    const targetOappCln = encodeClinicForOapp(targetCln) || cur.cln;
    const matchCodes = getOappMatchCodesForClinic(targetCln);
    const newFutime = Number(targetSlot.futime_int || cur.futime || 900);
    const newDesc = b.dscrptn !== undefined ? sanitizeTis620Text(b.dscrptn, 90) : cur.dscrptn;
    const appointDatetime = `${newFudate} ${intToTimeStr(newFutime) || '09:00'}:00`;
    const labTimeInt = b.labTime ? timeStrToInt(b.labTime) : null;

    const moveSiblingIds = Array.isArray(b.moveSiblingIds)
      ? [...new Set(b.moveSiblingIds.map(Number).filter(n => Number.isInteger(n) && n > 0 && n !== id))]
      : [];
    const deleteSiblingIds = Array.isArray(b.deleteSiblingIds)
      ? [...new Set(b.deleteSiblingIds.map(Number).filter(n => Number.isInteger(n) && n > 0 && n !== id && !moveSiblingIds.includes(n)))]
      : [];
    const addLabItems = Array.isArray(b.addLabItems) ? b.addLabItems : [];

    // Validate added LAB items against in-request duplicates
    const seenLabClns = new Set();
    const normalizedAddLabs = [];
    for (const lab of addLabItems) {
      const labCln = encodeLabForOapp(lab.code || lab.labcode);
      if (!labCln) continue;
      if (seenLabClns.has(labCln)) {
        return reply.code(400).send({ error: `ไม่สามารถสั่งรายการ LAB ซ้ำได้ (${lab.name || labCln})` });
      }
      seenLabClns.add(labCln);
      normalizedAddLabs.push({
        labCln,
        futime: lab.futime ? timeStrToInt(lab.futime) : (labTimeInt || 700),
        dscrptn: sanitizeTis620Text(lab.dscrptn || lab.name || labCln, 90),
      });
    }

    const appointBy = sanitizeTis620Text(
      request.user?.fullName || request.user?.dct || String(b.actorDct || '').trim() || cur.appoint_by || 'WEB',
      45
    );
    const vstdate = toYmd(cur.vstdate_ymd || cur.vstdate) || getTodayYmd();
    const vsttime = Number(cur.vsttime || 0);
    const vstdttm = cur.vstdttm_str || `${vstdate} 08:00:00`;

    let movedSiblings = 0;
    let deletedSiblings = 0;
    let addedLabs = 0;

    const conn = await getPool().getConnection();
    const reschLockKey = `hislot_oapp_${cur.hn}_${newFudate}`;
    let reschLockAcquired = false;
    try {
      const [[lockRow]] = await conn.query('SELECT GET_LOCK(?, 5) AS got', [reschLockKey]);
      if (Number(lockRow?.got || 0) !== 1) {
        return reply.code(409).send({
          error: 'ระบบกำลังปรับปรุงรายการนัดของผู้ป่วยรายนี้อยู่ กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
          code: 'CONCURRENT_BOOKING_LOCK',
        });
      }
      reschLockAcquired = true;

      await conn.beginTransaction();

      // 0a. Check duplicate same-clinic appointment at destination date (inside transaction + lock)
      if (matchCodes.length > 0) {
        const [dupRows] = await conn.query(
          `SELECT o.id, o.futime, o.slot_id, ss.slot_label
           FROM oapp o
           LEFT JOIN slot_setup ss ON ss.id = o.slot_id
           WHERE o.hn = ? AND o.fudate = ? AND o.id != ?
             AND BINARY o.cln IN (${matchCodes.map(() => '?').join(',')})
           LIMIT 1`,
          [cur.hn, newFudate, id, ...matchCodes]
        );
        if (dupRows.length > 0) {
          const isSlotDup = Boolean(dupRows[0].slot_id && Number(dupRows[0].slot_id) > 0);
          const timeText = intToTimeStr(dupRows[0].futime);
          const existLabel = isSlotDup ? (dupRows[0].slot_label || `${timeText} น.`) : (timeText ? `เวลา ${timeText} น.` : 'ไม่ระบุเวลา');
          await conn.rollback();
          return reply.code(409).send({
            error: `ผู้ป่วย HN ${cur.hn} มีนัด${isSlotDup ? ' Slot' : 'แบบปกติ'} ของคลินิก ${targetCln} ในวันที่ ${formatThaiDateBe(newFudate)} (${existLabel}) อยู่แล้ว ไม่สามารถย้ายซ้ำได้`,
            code: isSlotDup ? 'DUPLICATE_SAME_CLINIC_SLOT' : 'DUPLICATE_SAME_CLINIC_NORMAL',
          });
        }
      }

      // 0b. Load movable siblings and check for duplicates at destination date (when moving to a different date)
      let sibRows = [];
      if (moveSiblingIds.length > 0) {
        const [loadedSibs] = await conn.query(
          `SELECT id, TRIM(cln) AS cln, TRIM(dscrptn) AS dscrptn, futime, slot_id FROM oapp
           WHERE hn = ? AND fudate = ? AND id IN (${moveSiblingIds.map(() => '?').join(',')})
             AND (
               LEFT(TRIM(cln), 1) IN ('7','8')
               OR (LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '2')
               OR (comname = 'HiSlot-Web' AND (slot_id IS NULL OR slot_id = 0))
             )`,
          [cur.hn, oldFudate, ...moveSiblingIds]
        );
        sibRows = loadedSibs;

        if (newFudate !== oldFudate && sibRows.length > 0) {
          const checkSibClns = [...new Set(sibRows.map(s => s.cln).filter(c => c && c !== '0'))];
          if (checkSibClns.length > 0) {
            const excludeIds = [id, ...moveSiblingIds, ...deleteSiblingIds];
            const [dupSibRows] = await conn.query(
              `SELECT TRIM(cln) AS cln, TRIM(dscrptn) AS dscrptn
               FROM oapp
               WHERE hn = ? AND fudate = ?
                 AND id NOT IN (${excludeIds.map(() => '?').join(',')})
                 AND BINARY TRIM(cln) IN (${checkSibClns.map(() => '?').join(',')})`,
              [cur.hn, newFudate, ...excludeIds, ...checkSibClns]
            );
            if (dupSibRows.length > 0) {
              const dupNames = [...new Set(dupSibRows.map(r => r.dscrptn || r.cln))];
              await conn.rollback();
              return reply.code(409).send({
                error: `วันที่ปลายทาง (${formatThaiDateBe(newFudate)}) มีรายการร่วมนี้ซ้ำอยู่แล้ว กรุณาเอาติ๊กเลือกออกก่อนย้ายนัด: ${dupNames.join(', ')}`,
                code: 'DUPLICATE_SIBLING_ORDER',
              });
            }
          }
        }
      }

      // 0c. Check newly added LAB items against existing rows (and against moving siblings) at destination date
      if (normalizedAddLabs.length > 0) {
        const movingLabClnSet = new Set(sibRows.map(s => s.cln));
        const dupWithMoving = normalizedAddLabs.filter(x => movingLabClnSet.has(x.labCln));
        if (dupWithMoving.length > 0) {
          await conn.rollback();
          return reply.code(409).send({
            error: `รายการ LAB ที่เพิ่มใหม่ซ้ำกับรายการเดิมที่ย้ายไปด้วย: ${dupWithMoving.map(x => x.dscrptn || x.labCln).join(', ')}`,
            code: 'DUPLICATE_ORDER',
          });
        }
        const excludeIds = [id, ...deleteSiblingIds];
        const [existingLabRows] = await conn.query(
          `SELECT o.id, TRIM(o.cln) AS cln, TRIM(o.dscrptn) AS dscrptn
           FROM oapp o
           WHERE o.hn = ? AND o.fudate = ?
             AND o.id NOT IN (${excludeIds.map(() => '?').join(',')})
             AND BINARY TRIM(o.cln) IN (${normalizedAddLabs.map(() => '?').join(',')})`,
          [cur.hn, newFudate, ...excludeIds, ...normalizedAddLabs.map(x => x.labCln)]
        );
        if (existingLabRows.length > 0) {
          const dupNames = existingLabRows.map(r => r.dscrptn || r.cln);
          await conn.rollback();
          return reply.code(409).send({
            error: `ผู้ป่วยมีนัดรายการ LAB นี้ในวันที่ ${formatThaiDateBe(newFudate)} อยู่แล้ว: ${dupNames.join(', ')}`,
            code: 'DUPLICATE_ORDER',
          });
        }
      }

      // 1. Update main Slot appointment
      await conn.query(
        `UPDATE oapp
         SET cln = ?, fudate = ?, futime = ?, slot_id = ?, dscrptn = ?, appoint_datetime = ?
         WHERE id = ?`,
        [targetOappCln, newFudate, newFutime, newSlotId, newDesc, appointDatetime, id]
      );

      // 2. Move selected sibling LAB/XRAY/PRCD and HiSlot-Web OTHER_CLINIC rows
      if (sibRows.length > 0) {
        for (const sr of sibRows) {
          const sType = detectItemTypeFromOappCln(sr.cln);
          const sFutime = (sType === 'LAB' && labTimeInt) ? labTimeInt : Number(sr.futime || 700);
          const sDt = `${newFudate} ${intToTimeStr(sFutime) || '07:00'}:00`;
          const sSlotId = sType === 'CLINIC' ? null : newSlotId;
          await conn.query(
            `UPDATE oapp SET fudate = ?, futime = ?, slot_id = ?, appoint_datetime = ? WHERE id = ?`,
            [newFudate, sFutime, sSlotId, sDt, sr.id]
          );
          movedSiblings++;
        }
      }

      // 3. Delete unchecked/removed sibling rows (LAB/XRAY/PRCD and HiSlot-Web OTHER_CLINIC)
      if (deleteSiblingIds.length > 0) {
        const [delRes] = await conn.query(
          `DELETE FROM oapp
           WHERE hn = ? AND fudate = ? AND id IN (${deleteSiblingIds.map(() => '?').join(',')})
             AND (
               LEFT(TRIM(cln), 1) IN ('7','8')
               OR (LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '2')
               OR (comname = 'HiSlot-Web' AND (slot_id IS NULL OR slot_id = 0))
             )`,
          [cur.hn, oldFudate, ...deleteSiblingIds]
        );
        deletedSiblings = delRes.affectedRows || 0;
      }

      // 4. Insert newly added LAB rows
      for (const lab of normalizedAddLabs) {
        const labDt = `${newFudate} ${intToTimeStr(lab.futime) || '07:00'}:00`;
        await conn.query(
          `INSERT INTO oapp
            (vn, vstdttm, an, hn, vstdate, vsttime, dct, cln, dscrptn, oappst,
             fudate, futime, fuok, appoint_datetime, comname, appoint_by, slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, 'HiSlot-Web', ?, ?)`,
          [
            cur.vn || 0,
            vstdttm,
            cur.an || 0,
            cur.hn,
            vstdate,
            vsttime,
            cur.dct || '',
            lab.labCln,
            lab.dscrptn,
            newFudate,
            lab.futime,
            labDt,
            appointBy,
            newSlotId,
          ]
        );
        addedLabs++;
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      if (reschLockAcquired) {
        await conn.query('DO RELEASE_LOCK(?)', [reschLockKey]).catch(() => {});
      }
      conn.release();
    }

    const noteParts = [isSlot ? 'ย้ายนัด' : 'ย้ายนัดปกติ → Slot'];
    if (movedSiblings) noteParts.push(`ย้าย LAB/X-RAY ร่วม ${movedSiblings} รายการ`);
    if (deletedSiblings) noteParts.push(`ลบรายการร่วม ${deletedSiblings} รายการ`);
    if (addedLabs) noteParts.push(`เพิ่ม LAB ใหม่ ${addedLabs} รายการ`);

    await writeOappLog({
      action: 'UPDATE',
      oapp_id: id,
      hn: cur.hn,
      vn: cur.vn,
      cln: targetCln,
      oapp_cln: targetOappCln,
      item_type: 'CLINIC',
      slot_id: newSlotId,
      slot_label: targetSlot.slot_label || '',
      fudate: newFudate,
      futime: newFutime,
      dscrptn: newDesc,
      dct: cur.dct || '',
      actor_dct: request.user?.dct || String(b.actorDct || '').trim() || 'WEB',
      actor_name: request.user?.fullName || '',
      source_mode: request.user ? 'APP_LOGIN' : 'LEGACY_GET',
      client_ip: extractClientIp(request),
      note: noteParts.join(' • '),
      old_data: {
        cln: cur.slot_cln || cur.cln || '',
        fudate: oldFudate,
        futime: Number(cur.futime || 0),
        slot_id: cur.slot_id || null,
        slot_label: cur.old_slot_label || '',
        dscrptn: cur.dscrptn || '',
      },
      new_data: {
        cln: targetCln,
        fudate: newFudate,
        futime: newFutime,
        slot_id: newSlotId,
        slot_label: targetSlot.slot_label || '',
        dscrptn: newDesc,
        movedSiblings,
        deletedSiblings,
        addedLabs,
      },
    });

    return { ok: true, id, movedSiblings, deletedSiblings, addedLabs };
  });

  // Preview appointment details before deletion (used by Delete Confirmation Modal)
  fastify.get('/api/oapp/:id/delete-info', async (request, reply) => {
    await optionalAuth(request);
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'รหัสรายการนัดไม่ถูกต้อง' });
    }
    const scopeCln = String(request.query?.scopeCln || '').trim();

    const rows = await query(
      `SELECT o.id, o.hn, o.vn, o.cln, o.dct, o.dscrptn, o.futime, o.fuok,
              DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate,
              (o.fudate < CURDATE()) AS is_past_date,
              o.slot_id, o.comname,
              ss.cln AS slot_cln, ss.slot_label,
              p.pname, p.fname, p.lname, DATE_FORMAT(p.brthdate,'%Y-%m-%d') AS brthdate,
              p.male, p.pttype, pt2.namepttype,
              COALESCE(
                NULLIF(TRIM(sc.clinic_name), ''),
                NULLIF(TRIM(c_exact.dspname), ''),
                NULLIF(TRIM(c_exact.namecln), ''),
                NULLIF(TRIM(c_short.dspname), ''),
                NULLIF(TRIM(c_short.namecln), ''),
                NULLIF(TRIM(c_pfx.dspname), ''),
                NULLIF(TRIM(c_pfx.namecln), ''),
                o.cln
              ) AS clinic_name
       FROM oapp o
       LEFT JOIN slot_setup ss ON ss.id = o.slot_id
       LEFT JOIN slot_clinic sc ON BINARY sc.cln = o.cln OR BINARY sc.oapp_cln_code = o.cln
       LEFT JOIN pt p ON p.hn = o.hn
       LEFT JOIN pttype pt2 ON pt2.pttype = p.pttype
       LEFT JOIN cln c_exact ON BINARY c_exact.cln = o.cln
       LEFT JOIN cln c_short ON LENGTH(o.cln) = 1 AND BINARY c_short.cln = CONCAT(o.cln, '0100')
       LEFT JOIN cln c_pfx   ON LENGTH(o.cln) >= 2 AND LEFT(o.cln, 1) IN ('1','2','3','4','5','6','7','8','9')
                            AND BINARY c_pfx.cln = CONCAT(LEFT(o.cln, 1), '0100')
       WHERE o.id = ? LIMIT 1`,
      [id]
    );
    if (!rows.length) return reply.code(404).send({ error: 'ไม่พบรายการนัด' });
    const cur = rows[0];

    const isSlot = Boolean(cur.slot_id && Number(cur.slot_id) > 0);
    const itemType = detectItemTypeFromOappCln(cur.cln);
    const isHiSlotPrep = String(cur.comname || '').trim() === 'HiSlot-Web' &&
      (itemType === 'LAB' || itemType === 'XRAY' || itemType === 'PRCD' || !isSlot);
    let canDelete = isSlot || isHiSlotPrep;
    let blockReason = canDelete ? '' : 'ลบได้เฉพาะรายการนัดที่สร้างจากระบบ HiSlot / Slot เท่านั้น (ไม่สามารถลบนัดเดิมจาก HIS ได้)';
    let blockCode = canDelete ? '' : 'FORBIDDEN_NON_SLOT';

    if (canDelete && scopeCln) {
      const allowedCodes = getOappMatchCodesForClinic(scopeCln);
      const curCln = String(cur.cln || '').trim();
      const slotCln = String(cur.slot_cln || '').trim();
      const isSubPrep = itemType === 'LAB' || itemType === 'XRAY' || itemType === 'PRCD' || curCln === '0';
      const belongsToClinic = allowedCodes.includes(curCln) || slotCln === scopeCln || (isHiSlotPrep && isSubPrep && !slotCln);
      if (!belongsToClinic) {
        canDelete = false;
        blockReason = 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ ลบได้เฉพาะคลินิกตัวเองที่เลือกครั้งแรกเท่านั้น';
        blockCode = 'FORBIDDEN_OTHER_CLINIC';
      }
    }

    const dctCode = String(cur.dct || '').trim();
    const dctMap = await resolveDctNameMap(dctCode ? [dctCode] : []);
    const resolvedDct = dctMap.get(dctCode);

    // Fetch sibling LAB/XRAY/PRCD and HiSlot-Web OTHER_CLINIC rows attached to this main clinic appointment (both Slot and Normal)
    let siblings = [];
    if (itemType === 'CLINIC' && String(cur.cln || '').trim() !== '0') {
      const sibRows = await query(
        isSlot
          ? `SELECT o.id, o.cln, o.dscrptn, o.futime, o.slot_id,
                    COALESCE(
                      NULLIF(TRIM(c_exact.dspname), ''),
                      NULLIF(TRIM(c_exact.namecln), ''),
                      NULLIF(TRIM(c_short.dspname), ''),
                      NULLIF(TRIM(c_short.namecln), ''),
                      ''
                    ) AS sib_clinic_name
             FROM oapp o
             LEFT JOIN cln c_exact ON BINARY c_exact.cln = o.cln
             LEFT JOIN cln c_short ON LENGTH(o.cln) = 1 AND BINARY c_short.cln = CONCAT(o.cln, '0100')
             WHERE o.hn = ? AND o.fudate = ? AND o.vn = ? AND o.id != ?
               AND (
                 (
                   ((o.slot_id IS NOT NULL AND o.slot_id > 0) OR o.comname = 'HiSlot-Web')
                   AND (
                     LEFT(TRIM(o.cln), 1) IN ('7','8')
                     OR (LENGTH(TRIM(o.cln)) >= 2 AND LEFT(TRIM(o.cln), 1) = '2')
                   )
                 )
                 OR (o.comname = 'HiSlot-Web' AND (o.slot_id IS NULL OR o.slot_id = 0))
               )
             ORDER BY o.cln ASC, o.id ASC`
          : `SELECT o.id, o.cln, o.dscrptn, o.futime, o.slot_id,
                    '' AS sib_clinic_name
             FROM oapp o
             WHERE o.hn = ? AND o.fudate = ? AND o.vn = ? AND o.id != ?
               AND (
                 LEFT(TRIM(o.cln), 1) IN ('7','8')
                 OR (LENGTH(TRIM(o.cln)) >= 2 AND LEFT(TRIM(o.cln), 1) = '2')
               )
             ORDER BY o.cln ASC, o.id ASC`,
        [cur.hn, cur.fudate, cur.vn, cur.id]
      );
      siblings = sibRows.map(s => {
        const sType = detectItemTypeFromOappCln(s.cln);
        const label = sType === 'CLINIC'
          ? [s.sib_clinic_name || s.cln, s.dscrptn].filter(Boolean).join(' — ')
          : (s.dscrptn || s.cln);
        return {
          id: s.id,
          cln: s.cln,
          itemType: sType,
          dscrptn: label,
          futime: Number(s.futime || 0),
          futimeText: intToTimeStr(s.futime) || '-',
        };
      });
    }

    return {
      appointment: {
        id: cur.id,
        hn: cur.hn,
        vn: cur.vn,
        patientName: `${cur.pname || ''}${cur.fname || ''} ${cur.lname || ''}`.trim() || `HN ${cur.hn}`,
        ageText: calcAgeText(cur.brthdate),
        sex: cur.male === '1' ? 'ชาย' : cur.male === '2' ? 'หญิง' : '-',
        pttypeName: cur.namepttype || cur.pttype || '-',
        cln: cur.cln,
        clinicName: String(cur.clinic_name || cur.cln || '').trim(),
        itemType,
        slot_id: cur.slot_id ? Number(cur.slot_id) : null,
        slotCln: String(cur.slot_cln || '').trim(),
        slotLabel: cur.slot_label || (intToTimeStr(cur.futime) || '-'),
        isSlot,
        isHiSlotPrep,
        fudate: cur.fudate,
        isPastDate: Number(cur.is_past_date) === 1,
        futime: Number(cur.futime || 0),
        futimeText: intToTimeStr(cur.futime) || '-',
        dct: dctCode,
        dctName: resolvedDct ? resolvedDct.short : (dctCode || '-'),
        dctFullTitle: resolvedDct ? resolvedDct.full : (dctCode || '-'),
        dscrptn: cur.dscrptn || '',
        fuok: Number(cur.fuok || 0),
      },
      siblings,
      canDelete,
      blockReason,
      blockCode,
    };
  });

  // Delete appointment (STRICT: Slot-only AND scoped to GET clinic when scopeCln is supplied)
  fastify.delete('/api/oapp/:id', async (request, reply) => {
    await optionalAuth(request);
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'รหัสรายการนัดไม่ถูกต้อง' });
    }
    const deleteSiblings = request.query?.siblings === '1';
    const scopeCln = String(request.query?.scopeCln || '').trim();
    const actorDctQuery = String(request.query?.actorDct || '').trim();

    const existingRows = await query(
      `SELECT o.id, o.hn, o.vn, o.cln, o.dct, o.dscrptn, o.futime, o.fuok,
              DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate, o.slot_id, o.comname,
              ss.cln AS slot_cln, ss.slot_label
       FROM oapp o
       LEFT JOIN slot_setup ss ON ss.id = o.slot_id
       WHERE o.id = ? LIMIT 1`,
      [id]
    );
    if (!existingRows.length) return reply.code(404).send({ error: 'ไม่พบรายการนัด' });
    const cur = existingRows[0];

    const curItemType = detectItemTypeFromOappCln(cur.cln);
    const isCurSlot = Boolean(cur.slot_id && Number(cur.slot_id) > 0);
    const isCurHiSlotPrep = String(cur.comname || '').trim() === 'HiSlot-Web' &&
      (curItemType === 'LAB' || curItemType === 'XRAY' || curItemType === 'PRCD' || !isCurSlot);

    // Enforce Rule 1: Allow deleting ONLY Slot-managed appointments or HiSlot-Web rows
    if (!isCurSlot && !isCurHiSlotPrep) {
      return reply.code(403).send({
        error: 'ลบได้เฉพาะรายการนัดที่สร้างจากระบบ HiSlot / Slot เท่านั้น (ไม่สามารถลบนัดเดิมจาก HIS ได้)',
        code: 'FORBIDDEN_NON_SLOT',
      });
    }

    // Enforce Rule 2: When opened via GET with cln, allow deleting ONLY appointments belonging to scopeCln
    if (scopeCln) {
      const allowedCodes = getOappMatchCodesForClinic(scopeCln);
      const curCln = String(cur.cln || '').trim();
      const slotCln = String(cur.slot_cln || '').trim();
      const isSubPrep = curItemType === 'LAB' || curItemType === 'XRAY' || curItemType === 'PRCD' || curCln === '0';
      const belongsToClinic = allowedCodes.includes(curCln) || slotCln === scopeCln || (isCurHiSlotPrep && isSubPrep && !slotCln);
      if (!belongsToClinic) {
        return reply.code(403).send({
          error: 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ ลบได้เฉพาะคลินิกตัวเองที่เลือกครั้งแรกเท่านั้น',
          code: 'FORBIDDEN_OTHER_CLINIC',
        });
      }
    }

    // Capture sibling Slot / HiSlot-Web LAB/XRAY/PRCD and OTHER_CLINIC rows BEFORE deletion so we can audit-log each one
    let siblingList = [];
    if (deleteSiblings && curItemType === 'CLINIC') {
      siblingList = await query(
        `SELECT o.id, o.hn, o.vn, o.cln, o.dct, o.dscrptn, o.futime, o.fuok,
                DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate, o.slot_id,
                ss.cln AS slot_cln, ss.slot_label
         FROM oapp o
         LEFT JOIN slot_setup ss ON ss.id = o.slot_id
         WHERE o.hn = ? AND o.fudate = ? AND o.vn = ? AND o.id != ?
           AND (
             (
               ((o.slot_id IS NOT NULL AND o.slot_id > 0) OR o.comname = 'HiSlot-Web')
               AND (
                 LEFT(TRIM(o.cln), 1) IN ('7','8')
                 OR (LENGTH(TRIM(o.cln)) >= 2 AND LEFT(TRIM(o.cln), 1) = '2')
               )
             )
             OR (o.comname = 'HiSlot-Web' AND (o.slot_id IS NULL OR o.slot_id = 0))
           )`,
        [cur.hn, cur.fudate, cur.vn, id]
      );
    }

    await query('DELETE FROM oapp WHERE id = ?', [id]);

    let deletedSiblings = 0;
    if (siblingList.length > 0) {
      const sibIds = siblingList.map(s => s.id);
      const res = await query(
        `DELETE FROM oapp WHERE id IN (${sibIds.map(() => '?').join(',')})`,
        sibIds
      );
      deletedSiblings = res.affectedRows || 0;
    }

    const clientIp = extractClientIp(request);
    const sourceMode = scopeCln ? 'LEGACY_GET' : (request.user ? 'APP_LOGIN' : 'LEGACY_GET');
    const actorDct = request.user?.dct || actorDctQuery || '';
    const actorName = request.user?.fullName || '';

    // Write Audit Log for deleted main row
    await writeOappLog({
      action: 'DELETE',
      oapp_id: cur.id,
      hn: cur.hn,
      vn: cur.vn,
      cln: cur.slot_cln || scopeCln || cur.cln,
      oapp_cln: cur.cln,
      item_type: detectItemTypeFromOappCln(cur.cln),
      slot_id: cur.slot_id,
      slot_label: cur.slot_label || '',
      fudate: cur.fudate,
      futime: Number(cur.futime || 0),
      dscrptn: cur.dscrptn || '',
      dct: cur.dct || '',
      actor_dct: actorDct,
      actor_name: actorName,
      source_mode: sourceMode,
      client_ip: clientIp,
      note: scopeCln ? `ลบจาก GET cln=${scopeCln}` : '',
      old_data: cur,
    });

    // Write Audit Log for any deleted sibling LAB/XRAY/PRCD Slot rows
    for (const s of siblingList) {
      await writeOappLog({
        action: 'DELETE',
        oapp_id: s.id,
        hn: s.hn,
        vn: s.vn,
        cln: s.slot_cln || cur.slot_cln || scopeCln || s.cln,
        oapp_cln: s.cln,
        item_type: detectItemTypeFromOappCln(s.cln),
        slot_id: s.slot_id,
        slot_label: s.slot_label || '',
        fudate: s.fudate,
        futime: Number(s.futime || 0),
        dscrptn: s.dscrptn || '',
        dct: s.dct || '',
        actor_dct: actorDct,
        actor_name: actorName,
        source_mode: sourceMode,
        client_ip: clientIp,
        note: `ลบร่วมกับนัดหลัก #${cur.id}`,
        old_data: s,
      });
    }

    return { ok: true, deletedId: id, deletedSiblings };
  });

  // Query Audit Logs from hi.slot_oapp_log
  fastify.get('/api/oapp/logs', { preHandler: [requireAuth] }, async (request) => {
    const action = String(request.query?.action || '').trim().toUpperCase();
    const hn = request.query?.hn ? Number(request.query.hn) : 0;
    const cln = String(request.query?.cln || '').trim();
    const from = toYmd(request.query?.from);
    const to = toYmd(request.query?.to);
    const limit = Math.min(500, Math.max(10, Number(request.query?.limit || 200)));

    const where = ['1=1'];
    const params = [];
    if (action && ['CREATE', 'UPDATE', 'DELETE'].includes(action)) {
      where.push('l.action = ?');
      params.push(action);
    }
    if (hn > 0) {
      where.push('l.hn = ?');
      params.push(hn);
    }
    if (cln && cln !== 'ALL') {
      where.push('BINARY l.cln = ?');
      params.push(cln);
    }
    if (from) {
      where.push('DATE(l.created_at) >= ?');
      params.push(from);
    }
    if (to) {
      where.push('DATE(l.created_at) <= ?');
      params.push(to);
    }

    const rows = await query(
      `SELECT l.id, l.action, l.oapp_id, l.hn, l.vn, l.cln, l.oapp_cln, l.item_type,
              l.slot_id, l.slot_label, DATE_FORMAT(l.fudate,'%Y-%m-%d') AS fudate,
              l.futime, l.dscrptn, l.dct, l.dct_name, l.actor_dct, l.actor_name,
              l.source_mode, l.client_ip, l.note, l.old_data, l.new_data,
              DATE_FORMAT(l.created_at,'%Y-%m-%d %H:%i:%s') AS created_at,
              CONCAT(COALESCE(p.pname,''), COALESCE(p.fname,''), ' ', COALESCE(p.lname,'')) AS patient_name,
              COALESCE(sc.clinic_name, l.cln) AS clinic_name
       FROM slot_oapp_log l
       LEFT JOIN pt p ON p.hn = l.hn
       LEFT JOIN slot_clinic sc ON BINARY sc.cln = l.cln
       WHERE ${where.join(' AND ')}
       ORDER BY l.id DESC
       LIMIT ?`,
      [...params, limit]
    );

    return {
      count: rows.length,
      logs: rows.map(r => ({
        ...r,
        patient_name: String(r.patient_name || '').trim() || `HN ${r.hn}`,
        futimeText: intToTimeStr(r.futime),
      })),
    };
  });

  // Historical LAB results for a patient (hi.lbbk + hi.labresult + hi.lab + hi.lablabel + hi.labcomment)
  fastify.get('/api/oapp/lab-history', async (request, reply) => {
    const hn = Number(String(request.query?.hn || '').trim());
    if (!hn || !Number.isFinite(hn)) {
      return reply.code(400).send({ error: 'กรุณาระบุ HN ผู้ป่วย' });
    }

    const monthsRaw = String(request.query?.months || 'all').trim().toLowerCase();
    const months = monthsRaw === 'all' ? 0 : Math.min(120, Math.max(1, Number(monthsRaw) || 12));
    const limit = Math.min(600, Math.max(20, Number(request.query?.limit || 300)));

    const whereParts = ['l.hn = ?'];
    const params = [hn];
    if (months > 0) {
      whereParts.push("l.senddate >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)");
      params.push(months);
    }

    // Respect confidential/blocked lab codes from hi.setup (blocklab / fixlabnotshw)
    const parseCodeList = (raw) =>
      String(raw || '')
        .replace(/['"]/g, '')
        .split(/[,;\s]+/)
        .map(s => s.trim())
        .filter(Boolean);
    let hiddenLabCodes = new Set();
    try {
      const setupRows = await query('SELECT blocklab, fixlabnotshw FROM setup LIMIT 1');
      if (setupRows[0]) {
        for (const c of [...parseCodeList(setupRows[0].blocklab), ...parseCodeList(setupRows[0].fixlabnotshw)]) {
          hiddenLabCodes.add(c);
        }
      }
    } catch {
      // fail-open if setup columns not present
    }

    const rawOrderRows = await query(
      `SELECT l.ln, l.vn, l.an, l.hn,
              TRIM(l.labcode) AS labcode,
              COALESCE(NULLIF(TRIM(lb.labname), ''), TRIM(l.labcode)) AS labname,
              COALESCE(lb.pricelab, 0) AS pricelab,
              TRIM(COALESCE(lb.labgroup, '')) AS group_id,
              COALESCE(NULLIF(TRIM(lg.group_name), ''), 'LAB') AS group_name,
              DATE_FORMAT(l.vstdttm, '%Y-%m-%d %H:%i:%s') AS vstdttm,
              DATE_FORMAT(l.senddate, '%Y-%m-%d') AS senddate,
              l.sendtime,
              DATE_FORMAT(l.srvdate, '%Y-%m-%d') AS srvdate,
              l.srvtime,
              l.finish,
              TRIM(COALESCE(l.approve, '')) AS approve,
              TRIM(COALESCE(l.reportby, '')) AS reportby,
              TRIM(COALESCE(l.requestby, '')) AS requestby,
              TRIM(COALESCE(l.labcomment, '')) AS labcomment,
              COALESCE(
                NULLIF(TRIM(c.dspname), ''),
                NULLIF(TRIM(c.namecln), ''),
                TRIM(COALESCE(o.cln, ''))
              ) AS clinic_name
       FROM lbbk l
       LEFT JOIN lab lb ON lb.labcode = l.labcode
       LEFT JOIN lab_group lg ON lg.id = lb.labgroup
       LEFT JOIN ovst o ON o.vn = l.vn
       LEFT JOIN cln c ON BINARY c.cln = o.cln
       WHERE ${whereParts.join(' AND ')}
       ORDER BY COALESCE(NULLIF(l.senddate, '0000-00-00'), DATE(l.vstdttm)) DESC, l.sendtime DESC, l.ln DESC
       LIMIT ?`,
      [...params, limit]
    );

    const orderRows = hiddenLabCodes.size
      ? rawOrderRows.filter(r => !hiddenLabCodes.has(r.labcode))
      : rawOrderRows;

    if (!orderRows.length) {
      return {
        hn,
        months: monthsRaw,
        totalOrders: 0,
        totalVisits: 0,
        visits: [],
      };
    }

    const lns = orderRows.map(r => Number(r.ln)).filter(n => n > 0);
    const labcodes = Array.from(new Set(orderRows.map(r => r.labcode).filter(Boolean)));

    const lnPlaceholders = lns.map(() => '?').join(',');
    const lcPlaceholders = labcodes.map(() => '?').join(',');

    const [resultRows, labelRows, commentRows] = await Promise.all([
      lns.length
        ? query(
            `SELECT ln, TRIM(labcode) AS labcode,
                    TRIM(COALESCE(lab_code_local, '')) AS lab_code_local,
                    TRIM(COALESCE(lab_name, '')) AS lab_name,
                    TRIM(COALESCE(labresult, '')) AS labresult,
                    TRIM(COALESCE(unit, '')) AS unit,
                    TRIM(COALESCE(normal, '')) AS normal,
                    TRIM(COALESCE(comment, '')) AS comment
             FROM labresult
             WHERE ln IN (${lnPlaceholders})
             ORDER BY ln DESC, labcode ASC, lab_code_local ASC`,
            lns
          )
        : [],
      labcodes.length
        ? query(
            `SELECT id, TRIM(labcode) AS labcode,
                    TRIM(COALESCE(fieldname, '')) AS fieldname,
                    TRIM(COALESCE(fieldlabel, '')) AS fieldlabel,
                    TRIM(COALESCE(unit, '')) AS unit,
                    TRIM(COALESCE(normal, '')) AS normal,
                    TRIM(COALESCE(crimin, '')) AS crimin,
                    TRIM(COALESCE(crimax, '')) AS crimax,
                    TRIM(COALESCE(critext, '')) AS critext
             FROM lablabel
             WHERE labcode IN (${lcPlaceholders})
             ORDER BY id ASC`,
            labcodes
          ).catch(() => [])
        : [],
      lns.length
        ? query(
            `SELECT ln, TRIM(COALESCE(txtcomment, '')) AS txtcomment
             FROM labcomment
             WHERE ln IN (${lnPlaceholders})`,
            lns
          ).catch(() => [])
        : [],
    ]);

    const labelMap = new Map();
    for (const lb of labelRows) {
      const key = `${lb.labcode}|${lb.fieldname.toUpperCase()}`;
      if (!labelMap.has(key)) {
        labelMap.set(key, lb);
      }
    }

    const resolveLabel = (labcode, localCode) => {
      const u = String(localCode || '').toUpperCase();
      if (!u) return null;
      return (
        labelMap.get(`${labcode}|${u}`) ||
        labelMap.get(`${labcode}|B${u}`) ||
        labelMap.get(`${labcode}|BB${u}`) ||
        labelMap.get(`${labcode}|V${u}`) ||
        labelMap.get(`${labcode}|A${u}`) ||
        null
      );
    };

    const extraCommentMap = new Map();
    for (const c of commentRows) {
      if (c.txtcomment) {
        const prev = extraCommentMap.get(Number(c.ln));
        extraCommentMap.set(Number(c.ln), prev ? `${prev}\n${c.txtcomment}` : c.txtcomment);
      }
    }

    const detectAbnormalFlag = (valRaw, normalRaw, lbl) => {
      const valStr = String(valRaw || '').trim();
      if (!valStr || valStr === '-') return '';

      const valMatch = valStr.match(/^([<>]=?)?\s*(-?\d+(?:\.\d+)?)/);
      const op = valMatch ? (valMatch[1] || '') : '';
      const numVal = valMatch ? Number(valMatch[2]) : NaN;
      const hasNum = Number.isFinite(numVal);

      // 1. Check critical thresholds from hi.lablabel (crimin / crimax / critext)
      if (lbl) {
        const criMinNum = lbl.crimin ? Number(String(lbl.crimin).replace(/^[<>]=?\s*/, '')) : NaN;
        const criMaxNum = lbl.crimax ? Number(String(lbl.crimax).replace(/^[<>]=?\s*/, '')) : NaN;
        if (hasNum && Number.isFinite(criMaxNum) && (numVal > criMaxNum || (op.startsWith('>') && numVal >= criMaxNum))) {
          return 'CH';
        }
        if (hasNum && Number.isFinite(criMinNum) && (numVal < criMinNum || (op.startsWith('<') && numVal <= criMinNum))) {
          return 'CL';
        }
        if (lbl.critext && lbl.critext !== '-') {
          const criL = lbl.critext.toLowerCase().replace(/\([^)]*\)/g, '').trim();
          const resL = valStr.toLowerCase();
          if (criL && resL === criL) return 'C';
        }
      }

      // 2. Check normal reference range
      const normStr = String(normalRaw || '').trim();
      if (!normStr) return '';

      if (/^negative$/i.test(normStr)) {
        if (/^(positive|pos\b|reactive|\+|\d\+)/i.test(valStr)) return 'POS';
        return '';
      }

      if (!hasNum) return '';

      const rangeMatch = normStr.match(/(-?\d+(?:\.\d+)?)\s*(?:-|–|~|to)\s*(-?\d+(?:\.\d+)?)/i);
      if (rangeMatch) {
        const min = Number(rangeMatch[1]);
        const max = Number(rangeMatch[2]);
        if (Number.isFinite(min) && Number.isFinite(max) && max >= min) {
          if (op.startsWith('>') && numVal >= max) return 'H';
          if (op.startsWith('<') && numVal <= min) return 'L';
          if (numVal > max) return 'H';
          if (numVal < min) return 'L';
        }
        return '';
      }

      const upperMatch = normStr.match(/^(<=?)\s*(-?\d+(?:\.\d+)?)/);
      if (upperMatch) {
        const max = Number(upperMatch[2]);
        if (Number.isFinite(max)) {
          if (upperMatch[1] === '<' && (numVal >= max || (op.startsWith('>') && numVal >= max))) return 'H';
          if (upperMatch[1] === '<=' && numVal > max) return 'H';
        }
        return '';
      }

      const lowerMatch = normStr.match(/^(>=?)\s*(-?\d+(?:\.\d+)?)/);
      if (lowerMatch) {
        const min = Number(lowerMatch[2]);
        if (Number.isFinite(min)) {
          if (lowerMatch[1] === '>' && (numVal <= min || (op.startsWith('<') && numVal <= min))) return 'L';
          if (lowerMatch[1] === '>=' && numVal < min) return 'L';
        }
        return '';
      }

      return '';
    };

    const resultsByLn = new Map();
    for (const r of resultRows) {
      const ln = Number(r.ln);
      // Skip empty COMMENT placeholders or completely empty values
      if (r.lab_code_local.toUpperCase() === 'COMMENT' && !r.labresult && !r.comment) {
        continue;
      }
      const lbl = resolveLabel(r.labcode, r.lab_code_local);
      const label = (lbl?.fieldlabel && lbl.fieldlabel.trim()) || r.lab_code_local || r.lab_name;
      const unit = (r.unit && r.unit !== ']' ? r.unit : '') || (lbl?.unit || '');
      const normal = r.normal || (lbl?.normal || '');
      const flag = detectAbnormalFlag(r.labresult, normal, lbl);

      if (!resultsByLn.has(ln)) resultsByLn.set(ln, []);
      resultsByLn.get(ln).push({
        code: r.lab_code_local || r.labcode,
        label,
        value: r.labresult,
        unit,
        normal,
        comment: r.comment,
        flag,
        _sortId: lbl?.id ? Number(lbl.id) : 999999,
      });
    }

    // Sort each LN's sub-results by hi.lablabel.id (clinical order)
    for (const list of resultsByLn.values()) {
      list.sort((a, b) => a._sortId - b._sortId);
      for (const item of list) delete item._sortId;
    }

    // Group orders by visit (senddate + vn)
    const visitMap = new Map();
    for (const o of orderRows) {
      const sendDate = o.senddate && !o.senddate.startsWith('0000')
        ? o.senddate
        : (o.vstdttm ? o.vstdttm.slice(0, 10) : '');
      const visitKey = `${sendDate}|${o.vn || 0}`;
      if (!visitMap.has(visitKey)) {
        visitMap.set(visitKey, {
          key: visitKey,
          date: sendDate,
          dateThai: sendDate ? formatThaiDateBe(sendDate) : '-',
          time: intToTimeStr(o.sendtime),
          vn: Number(o.vn || 0),
          an: Number(o.an || 0),
          clinicName: o.clinic_name || '',
          requestBy: o.requestby || '',
          totalPanels: 0,
          finishedPanels: 0,
          abnormalCount: 0,
          panels: [],
        });
      }
      const visit = visitMap.get(visitKey);
      const ln = Number(o.ln);
      const results = resultsByLn.get(ln) || [];
      const isFinished = Number(o.finish) === 1 || results.length > 0;
      const abnormalCount = results.filter(r => r.flag).length;
      const panelComment = [o.labcomment, extraCommentMap.get(ln) || ''].filter(Boolean).join(' • ');

      visit.totalPanels += 1;
      if (isFinished) visit.finishedPanels += 1;
      visit.abnormalCount += abnormalCount;

      visit.panels.push({
        ln,
        labcode: o.labcode,
        oappCln: encodeLabForOapp(o.labcode),
        labname: o.labname,
        groupId: o.group_id || '',
        groupName: o.group_name || 'LAB',
        price: Number(o.pricelab || 0),
        finish: isFinished,
        srvdate: o.srvdate && !o.srvdate.startsWith('0000') ? o.srvdate : '',
        srvtime: o.srvtime ? intToTimeStr(o.srvtime) : '',
        approve: o.approve || o.reportby || '',
        requestBy: o.requestby || '',
        comment: panelComment,
        abnormalCount,
        results,
      });
    }

    const visits = Array.from(visitMap.values());
    return {
      hn,
      months: monthsRaw,
      totalOrders: orderRows.length,
      totalVisits: visits.length,
      visits,
    };
  });
}
