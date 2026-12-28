import { query } from '../db/pool.js';
import { requireAuth, optionalAuth } from '../plugins/auth.js';
import { resolveDctNameMap, resolveDctDetailMap } from '../utils/dct-resolver.js';
import {
  getOappMatchCodesForClinic,
  buildOappClinicFilterSql,
  getNumericClinicPrefix,
  intToTimeStr,
  toYmd,
  getTodayYmd,
} from '../utils/hi-rules.js';

const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const execReportCache = new Map(); // cacheKey -> { expiresAt, payload }

async function getUpcomingWorkdays(startYmd, count = 12) {
  const dt = new Date(`${startYmd}T00:00:00`);
  const endDt = new Date(dt);
  endDt.setDate(endDt.getDate() + 45);

  const holRows = await query(
    `SELECT DATE_FORMAT(date, '%Y-%m-%d') AS d, TRIM(holiname) AS holiname
     FROM holiday WHERE date BETWEEN ? AND ?`,
    [toYmd(dt), toYmd(endDt)]
  );
  const holMap = new Map(holRows.map(r => [r.d, r.holiname]));

  const days = [];
  for (let i = 0; i < 45 && days.length < count; i++) {
    const ymd = toYmd(dt);
    const dow = dt.getDay();
    if (dow !== 0 && dow !== 6 && !holMap.has(ymd)) {
      days.push({ date: ymd, dow });
    }
    dt.setDate(dt.getDate() + 1);
  }
  return { days, holMap };
}

async function resolveDctNames(dctCodes) {
  const unique = [...new Set(dctCodes.filter(Boolean).map(c => String(c).trim()))];
  if (!unique.length) return new Map();

  const twoChar = new Set();
  const lcnoSet = new Set();
  for (const code of unique) {
    if (code.length === 5) lcnoSet.add(code);
    else if (code.length === 4) {
      twoChar.add(code.slice(0, 2));
      twoChar.add(code.slice(2, 4));
    } else if (code.length === 2) {
      twoChar.add(code);
    } else {
      lcnoSet.add(code);
    }
  }

  const byDct = new Map();
  const byLcno = new Map();

  if (twoChar.size > 0) {
    const arr = [...twoChar];
    const rows = await query(
      `SELECT dct, lcno, fname, lname FROM dct WHERE BINARY dct IN (${arr.map(() => '?').join(',')})`,
      arr
    );
    for (const r of rows) {
      byDct.set(r.dct, `${r.fname || ''} ${r.lname || ''}`.trim());
    }
  }

  if (lcnoSet.size > 0) {
    const arr = [...lcnoSet];
    const rows = await query(
      `SELECT dct, lcno, fname, lname FROM dct WHERE BINARY lcno IN (${arr.map(() => '?').join(',')})`,
      arr
    );
    for (const r of rows) {
      byLcno.set(r.lcno, `${r.fname || ''} ${r.lname || ''}`.trim());
    }
  }

  const result = new Map();
  for (const code of unique) {
    if (code.length === 5 && byLcno.has(code)) {
      result.set(code, byLcno.get(code));
    } else if (code.length === 4) {
      const docPart = code.slice(2, 4);
      const nursePart = code.slice(0, 2);
      const docName = byDct.get(docPart);
      const nurseName = byDct.get(nursePart);
      if (docName && nurseName) result.set(code, `${docName} (บันทึก: ${nurseName})`);
      else if (docName) result.set(code, docName);
      else if (nurseName) result.set(code, nurseName);
      else result.set(code, code);
    } else if (byDct.has(code)) {
      result.set(code, byDct.get(code));
    } else if (byLcno.has(code)) {
      result.set(code, byLcno.get(code));
    } else {
      result.set(code, code);
    }
  }
  return result;
}

export default async function dashboardRoutes(fastify) {
  fastify.get('/api/dashboard/summary', { preHandler: [requireAuth] }, async (request) => {
    let requestedDate = toYmd(request.query?.date);
    const clnFilter = String(request.query?.cln || 'ALL').trim();
    const mode = String(request.query?.mode || 'followup').trim(); // 'followup' | 'slot_only' | 'all'

    // Build upcoming non-holiday workdays from today
    const todayYmd = getTodayYmd();
    const { days: upcomingWorkdays } = await getUpcomingWorkdays(todayYmd, 14);

    // If no date specified, pick first workday (skipping weekend & hi.holiday!)
    if (!requestedDate) {
      requestedDate = upcomingWorkdays[0]?.date || todayYmd;
    }

    // Check if requestedDate is a holiday or weekend
    const holRows = await query(
      `SELECT TRIM(holiname) AS holiname FROM holiday WHERE date = ? LIMIT 1`,
      [requestedDate]
    );
    const dt = new Date(`${requestedDate}T00:00:00`);
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    const isHoliday = holRows.length > 0;
    const holidayName = holRows[0]?.holiname || '';

    // Load enabled Slot clinics
    const clinics = await query(
      'SELECT * FROM slot_clinic WHERE is_active = 1 ORDER BY sort_order ASC, cln ASC'
    );

    const activeClinics = clnFilter !== 'ALL'
      ? clinics.filter(c => c.cln === clnFilter)
      : clinics;

    // Build map from oapp.cln code -> canonical clinic record
    const oappCodeToClinic = new Map();
    const allMatchCodes = [];
    for (const c of activeClinics) {
      const codes = getOappMatchCodesForClinic(c.cln);
      for (const code of codes) {
        oappCodeToClinic.set(code, c);
        allMatchCodes.push(code);
      }
    }

    const numericPrefixToClinic = new Map();
    for (const c of activeClinics) {
      const pfx = getNumericClinicPrefix(c.cln);
      if (pfx && !['2', '7', '8'].includes(pfx) && !numericPrefixToClinic.has(pfx)) {
        numericPrefixToClinic.set(pfx, c);
      }
    }
    const wdClnFilter = buildOappClinicFilterSql(allMatchCodes, 'cln');
    const oappClnFilter = buildOappClinicFilterSql(allMatchCodes, 'o.cln');

    // Count normal vs slot appointments across upcomingWorkdays for the selected clinic(s)
    const wdCountMap = new Map();
    if (allMatchCodes.length > 0 && upcomingWorkdays.length > 0) {
      const wdDates = upcomingWorkdays.map(w => w.date);
      const wdFuokWhere = mode === 'all' ? '' : 'AND fuok = 0';
      const wdRows = await query(
        `SELECT DATE_FORMAT(fudate, '%Y-%m-%d') AS d,
                COUNT(DISTINCT CASE WHEN slot_id IS NULL OR slot_id = 0 THEN CONCAT(cln, '|', IF(vn > 0, CONCAT('VN:', vn), CONCAT('ID:', id))) END) AS normal_cnt,
                COUNT(DISTINCT CASE WHEN slot_id IS NOT NULL AND slot_id > 0 THEN CONCAT(cln, '|', IF(vn > 0, CONCAT('VN:', vn), CONCAT('ID:', id))) END) AS slot_cnt
         FROM oapp
         WHERE fudate IN (${wdDates.map(() => '?').join(',')})
           AND ${wdClnFilter.sql}
           ${wdFuokWhere}
         GROUP BY d`,
        [...wdDates, ...wdClnFilter.params]
      );
      for (const r of wdRows) {
        wdCountMap.set(r.d, {
          normalCount: Number(r.normal_cnt || 0),
          slotCount: Number(r.slot_cnt || 0),
        });
      }
    }
    const upcomingWorkdaysWithCounts = upcomingWorkdays.map(w => {
      const c = wdCountMap.get(w.date) || { normalCount: 0, slotCount: 0 };
      return {
        ...w,
        normalCount: c.normalCount,
        slotCount: c.slotCount,
        totalCount: c.normalCount + c.slotCount,
      };
    });

    // Load slot setups for active clinics
    const slotSetups = activeClinics.length
      ? await query(
          `SELECT * FROM slot_setup
           WHERE BINARY cln IN (${activeClinics.map(() => '?').join(',')}) AND is_active = 1
           ORDER BY cln ASC, start_time ASC`,
          activeClinics.map(c => c.cln)
        )
      : [];

    const slotById = new Map(slotSetups.map(s => [Number(s.id), s]));
    const slotByClnFutime = new Map();
    for (const s of slotSetups) {
      if (s.is_break) continue;
      const ft = Number(s.futime_int || 0);
      const key = `${s.cln}|${ft}`;
      if (ft > 0 && !slotByClnFutime.has(key)) {
        slotByClnFutime.set(key, s);
      }
    }

    // Query clinic appointments on requestedDate (both Slot and Normal unless mode === 'slot_only')
    let clinicOapps = [];
    if (allMatchCodes.length > 0) {
      let extraWhere = '';
      if (mode === 'slot_only') {
        extraWhere = ' AND o.slot_id IS NOT NULL AND o.slot_id > 0 AND o.fuok = 0';
      } else if (mode === 'followup') {
        extraWhere = ' AND o.fuok = 0';
      }

      const rawClinicOapps = await query(
        `SELECT o.id, o.vn, o.hn, DATE_FORMAT(o.vstdate,'%Y-%m-%d') AS vstdate, o.vsttime,
                o.dct, o.cln AS oapp_cln, o.dscrptn, DATE_FORMAT(o.fudate,'%Y-%m-%d') AS fudate,
                o.futime, o.fuok, o.slot_id, o.appoint_by,
                p.pname, p.fname, p.lname, DATE_FORMAT(p.brthdate,'%Y-%m-%d') AS brthdate,
                p.hometel, p.pttype, pt2.namepttype
         FROM oapp o
         LEFT JOIN pt p ON p.hn = o.hn
         LEFT JOIN pttype pt2 ON pt2.pttype = p.pttype
         WHERE o.fudate = ?
           AND ${oappClnFilter.sql}
           ${extraWhere}
         ORDER BY (o.slot_id IS NOT NULL AND o.slot_id > 0) DESC, o.futime ASC, o.id ASC`,
        [requestedDate, ...oappClnFilter.params]
      );
      // Enforce 1 VN = 1 appointment per clinic
      const seenDashKey = new Set();
      for (const r of rawClinicOapps) {
        const rawCln = String(r.oapp_cln || '').trim();
        const canonC = oappCodeToClinic.get(rawCln)?.cln || numericPrefixToClinic.get(getNumericClinicPrefix(rawCln))?.cln || rawCln;
        const k = `${canonC}|${Number(r.vn || 0) > 0 ? `VN:${r.vn}` : `ID:${r.id}`}`;
        if (seenDashKey.has(k)) continue;
        seenDashKey.add(k);
        clinicOapps.push(r);
      }
    }

    // Fetch attached LAB (7xxx), XRAY (8xxx), PRCD (2xxx) orders for these HNs on requestedDate
    // Include slot_setup.cln and ovst.cln so we can distinguish own-clinic LAB vs other-clinic LAB
    const hns = [...new Set(clinicOapps.map(r => r.hn).filter(Boolean))];
    const subRowsByHn = new Map();
    const extraClnNameMap = new Map(clinics.map(c => [c.cln, c.clinic_name]));
    const canonicalizeDashCln = (raw) => {
      const s = String(raw || '').trim();
      if (!s) return '';
      const matched = oappCodeToClinic.get(s);
      if (matched) return matched.cln;
      if (s.length === 1 && /^[0-9]$/.test(s)) return `${s}0100`;
      return s;
    };

    if (hns.length > 0) {
      const subRows = await query(
        `SELECT o.hn, o.vn, TRIM(o.cln) AS cln, o.futime, o.dscrptn, o.slot_id,
                ss.cln AS slot_cln,
                ov.cln AS visit_cln
         FROM oapp o
         LEFT JOIN slot_setup ss ON ss.id = o.slot_id
         LEFT JOIN ovst ov ON ov.vn = o.vn AND o.vn > 0
         WHERE o.fudate = ?
           AND o.hn IN (${hns.map(() => '?').join(',')})
           AND (
             TRIM(o.cln) IN ('0', '00100')
             OR (LENGTH(o.cln) >= 2 AND LEFT(o.cln, 1) IN ('7','8','2'))
           )
         ORDER BY o.id ASC`,
        [requestedDate, ...hns]
      );

      const unresolvedOwnerClns = new Set();
      for (const sr of subRows) {
        const sc = canonicalizeDashCln(sr.slot_cln);
        const vc = canonicalizeDashCln(sr.visit_cln);
        if (sc && !extraClnNameMap.has(sc)) unresolvedOwnerClns.add(sc);
        if (vc && !extraClnNameMap.has(vc)) unresolvedOwnerClns.add(vc);
        if (!subRowsByHn.has(sr.hn)) subRowsByHn.set(sr.hn, []);
        subRowsByHn.get(sr.hn).push({
          ...sr,
          canonSlotCln: sc,
          canonVisitCln: vc,
        });
      }
      if (unresolvedOwnerClns.size > 0) {
        const nmRows = await query(
          `SELECT cln, TRIM(dspname) AS dspname, TRIM(namecln) AS namecln
           FROM cln WHERE BINARY cln IN (${[...unresolvedOwnerClns].map(() => '?').join(',')})`,
          [...unresolvedOwnerClns]
        );
        for (const nr of nmRows) {
          const code = String(nr.cln || '').trim();
          if (code) extraClnNameMap.set(code, nr.dspname || nr.namecln || code);
        }
      }
    }

    // Resolve doctor/nurse names (e.g. "วุฒิชัย / นพ.สุธี")
    const dctMap = await resolveDctNameMap(clinicOapps.map(r => r.dct));

    // Aggregate per-clinic & per-slot stats
    const clinicStatsMap = new Map();
    for (const c of activeClinics) {
      const cSlots = slotSetups.filter(s => s.cln === c.cln && !s.is_break);
      const totalQuota = cSlots.reduce((sum, s) => sum + Number(s.max_quota || 0), 0);
      clinicStatsMap.set(c.cln, {
        cln: c.cln,
        oapp_cln_code: c.oapp_cln_code,
        clinic_name: c.clinic_name,
        totalBooked: 0,
        pendingCount: 0,
        arrivedCount: 0,
        slotBookedCount: 0,
        totalQuota,
        slots: cSlots.map(s => ({
          id: s.id,
          slot_label: s.slot_label,
          start_time: String(s.start_time).slice(0, 5),
          end_time: String(s.end_time).slice(0, 5),
          futime_int: Number(s.futime_int),
          max_quota: Number(s.max_quota || 0),
          booked: 0,
        })),
      });
    }

    const appointments = clinicOapps.map(row => {
      const canonClinic = oappCodeToClinic.get(row.oapp_cln) || numericPrefixToClinic.get(getNumericClinicPrefix(row.oapp_cln)) || null;
      const canonCln = canonClinic ? canonClinic.cln : row.oapp_cln;
      const cStat = clinicStatsMap.get(canonCln);

      const isSlotRow = Boolean(row.slot_id && Number(row.slot_id) > 0);
      let matchedSlot = isSlotRow ? (slotById.get(Number(row.slot_id)) || null) : null;
      if (isSlotRow && (!matchedSlot || matchedSlot.cln !== canonCln)) {
        const ft = Number(row.futime || 0);
        if (ft > 0) {
          matchedSlot = slotByClnFutime.get(`${canonCln}|${ft}`) || null;
          if (!matchedSlot && cStat) {
            // Secondary fallback: match slot whose [start_time, end_time) contains futime
            const foundByRange = cStat.slots.find(s => {
              const sInt = Number(String(s.start_time || '').replace(':', '')) || 0;
              const eInt = Number(String(s.end_time || '').replace(':', '')) || 0;
              return sInt > 0 && eInt > sInt && ft >= sInt && ft < eInt;
            });
            if (foundByRange) matchedSlot = slotById.get(Number(foundByRange.id)) || foundByRange;
          }
        }
      }

      if (cStat) {
        cStat.totalBooked++;
        if (Number(row.fuok) === 0) cStat.pendingCount++;
        else cStat.arrivedCount++;
        if (isSlotRow) cStat.slotBookedCount++;

        if (matchedSlot) {
          const sItem = cStat.slots.find(s => Number(s.id) === Number(matchedSlot.id));
          if (sItem) sItem.booked++;
        }
      }

      const rawSubs = subRowsByHn.get(row.hn) || [];
      const labs = [];
      const ownLabs = [];
      const unlinkedLabs = [];
      const otherLabMap = new Map(); // cln -> { cln, clinicName, count, time, items: [] }
      const xrays = [];
      const prcds = [];
      const clinic0Notes = [];
      let labTime = '';
      let ownLabTime = '';
      let xrayTime = '';

      for (const sr of rawSubs) {
        const clnCode = String(sr.cln || '').trim();
        const prefix = clnCode.charAt(0);
        const label = sr.dscrptn ? sr.dscrptn.trim() : clnCode;
        const tStr = intToTimeStr(sr.futime);
        if (clnCode === '0' || clnCode === '00100') {
          clinic0Notes.push(sr.dscrptn ? sr.dscrptn.trim() : 'รายละเอียดเพิ่มเติม / อื่นๆ');
        } else if (prefix === '7') {
          labs.push(label);
          if (!labTime && tStr) labTime = tStr;
          const ownerCln = sr.canonSlotCln || sr.canonVisitCln || '';
          if (ownerCln === canonCln) {
            ownLabs.push(label);
            if (!ownLabTime && tStr) ownLabTime = tStr;
          } else if (ownerCln) {
            if (!otherLabMap.has(ownerCln)) {
              otherLabMap.set(ownerCln, {
                cln: ownerCln,
                clinicName: extraClnNameMap.get(ownerCln) || ownerCln,
                count: 0,
                time: tStr || '',
                items: [],
              });
            }
            const oEntry = otherLabMap.get(ownerCln);
            oEntry.count += 1;
            if (!oEntry.time && tStr) oEntry.time = tStr;
            oEntry.items.push(label);
          } else {
            unlinkedLabs.push(label);
          }
        } else if (prefix === '8') {
          xrays.push(label);
          if (!xrayTime && tStr) xrayTime = tStr;
        } else if (prefix === '2') {
          prcds.push(label);
        }
      }
      const otherClinicLabs = [...otherLabMap.values()];
      const patientName = `${row.pname || ''}${row.fname || ''} ${row.lname || ''}`.trim();

      return {
        id: row.id,
        vn: row.vn,
        hn: row.hn,
        patientName,
        hometel: row.hometel || '',
        pttypeName: row.namepttype || row.pttype || '',
        cln: canonCln,
        oappCln: row.oapp_cln,
        clinicName: canonClinic?.clinic_name || row.oapp_cln,
        dct: row.dct || '',
        dctName: dctMap.get(String(row.dct || '').trim())?.short || row.dct || '-',
        fudate: row.fudate,
        futime: Number(row.futime || 0),
        futimeText: intToTimeStr(row.futime) || 'ไม่ระบุเวลา',
        slot_id: row.slot_id || null,
        matchedSlotId: matchedSlot ? Number(matchedSlot.id) : null,
        slotLabel: matchedSlot ? matchedSlot.slot_label : (intToTimeStr(row.futime) || 'นอก Slot'),
        fuok: Number(row.fuok || 0),
        dscrptn: row.dscrptn || '',
        labs,
        labTime,
        ownLabs,
        ownLabTime,
        otherClinicLabs,
        unlinkedLabs,
        xrays,
        xrayTime,
        prcds,
        clinic0Notes,
      };
    });

    const clinicStats = [...clinicStatsMap.values()];
    const totals = {
      totalAppointments: appointments.length,
      pendingFollowup: appointments.filter(a => a.fuok === 0).length,
      arrivedCount: appointments.filter(a => a.fuok === 1).length,
      slottedCount: appointments.filter(a => a.slot_id !== null).length,
      totalQuota: clinicStats.reduce((s, c) => s + c.totalQuota, 0),
      remainingQuota: clinicStats.reduce((s, c) => s + Math.max(0, c.totalQuota - c.totalBooked), 0),
    };

    return {
      date: requestedDate,
      isHoliday,
      holidayName,
      isWeekend,
      isWorkday: !isHoliday && !isWeekend,
      mode,
      clnFilter,
      upcomingWorkdays: upcomingWorkdaysWithCounts,
      clinics,
      totals,
      clinicStats,
      appointments,
    };
  });

  // Executive Appointment Summary Report (All appointments: Normal vs Slot, Daily or Monthly view)
  fastify.get('/api/dashboard/executive-report', async (request) => {
    await optionalAuth(request);

    const view = String(request.query?.view || 'daily').trim() === 'monthly' ? 'monthly' : 'daily';
    const clnFilter = String(request.query?.cln || 'ALL').trim() || 'ALL';
    const dctFilter = String(request.query?.dct || 'ALL').trim() || 'ALL';
    const includeSubOrders = String(request.query?.includeSubOrders || '0') === '1';
    const now = new Date();
    const defaultYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthParam = /^\d{4}-\d{2}$/.test(String(request.query?.month || ''))
      ? String(request.query.month)
      : defaultYm;
    const yearParam = /^\d{4}$/.test(String(request.query?.year || ''))
      ? Number(request.query.year)
      : Number(monthParam.slice(0, 4));

    const cacheKey = `${view}|${view === 'daily' ? monthParam : yearParam}|${clnFilter}|${dctFilter}|${includeSubOrders ? '1' : '0'}`;
    const cached = execReportCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && request.query?.refresh !== '1') {
      return cached.payload;
    }

    const clinics = await query(
      'SELECT cln, oapp_cln_code, clinic_name, sort_order FROM slot_clinic WHERE is_active = 1 ORDER BY sort_order ASC, cln ASC'
    );
    const oappCodeToClinic = new Map();
    for (const c of clinics) {
      for (const code of getOappMatchCodesForClinic(c.cln)) {
        oappCodeToClinic.set(code, c);
      }
    }

    const matchedCln = clnFilter !== 'ALL'
      ? clinics.find(c => c.cln === clnFilter || c.oapp_cln_code === clnFilter)
      : null;
    const canonClnFilter = matchedCln ? matchedCln.cln : clnFilter;

    let startDate = '';
    let endDate = '';
    let periodLabel = '';
    let adYear = yearParam;
    let monthIdx = 0;
    let daysInMonth = 31;

    if (view === 'daily') {
      const [y, m] = monthParam.split('-').map(Number);
      adYear = y;
      monthIdx = m - 1;
      daysInMonth = new Date(y, m, 0).getDate();
      startDate = `${y}-${String(m).padStart(2, '0')}-01`;
      endDate = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
      periodLabel = `${THAI_MONTHS_FULL[monthIdx]} พ.ศ. ${y + 543}`;
    } else {
      adYear = yearParam;
      startDate = `${adYear}-01-01`;
      endDate = `${adYear}-12-31`;
      periodLabel = `ปี พ.ศ. ${adYear + 543} (ม.ค. - ธ.ค.)`;
    }

    const where = ['fudate BETWEEN ? AND ?'];
    const params = [startDate, endDate];

    if (canonClnFilter !== 'ALL') {
      const codes = getOappMatchCodesForClinic(canonClnFilter);
      where.push(`BINARY cln IN (${codes.map(() => '?').join(',')})`);
      params.push(...codes);
    } else if (!includeSubOrders) {
      // Exclude LAB (7xxx), X-RAY (8xxx), PRCD (2xxx) sub-orders so executive count reflects clinic visits
      where.push("NOT (LENGTH(cln) >= 2 AND LEFT(cln, 1) IN ('7','8','2'))");
    }

    const bucketExpr = view === 'daily'
      ? "DATE_FORMAT(fudate, '%Y-%m-%d')"
      : "DATE_FORMAT(fudate, '%Y-%m')";

    const normClnExpr = `CASE
      WHEN LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '7' THEN '7'
      WHEN LENGTH(TRIM(cln)) >= 2 AND LEFT(TRIM(cln), 1) = '8' THEN '8'
      ELSE TRIM(cln)
    END`;
    const apptUnitExpr = "CONCAT(DATE_FORMAT(fudate,'%Y-%m-%d'), ':', IF(vn > 0, vn, id))";

    const [aggRows, holRows] = await Promise.all([
      query(
        `SELECT ${bucketExpr} AS bucket,
                ${normClnExpr} AS cln,
                TRIM(COALESCE(dct, '')) AS dct_code,
                COUNT(DISTINCT ${apptUnitExpr}) AS total,
                COUNT(DISTINCT CASE WHEN slot_id IS NOT NULL AND slot_id > 0 THEN ${apptUnitExpr} END) AS slot_cnt,
                COUNT(DISTINCT CASE WHEN slot_id IS NULL OR slot_id = 0 THEN ${apptUnitExpr} END) AS normal_cnt,
                COUNT(DISTINCT CASE WHEN fuok = 1 THEN ${apptUnitExpr} END) AS arrived_cnt
         FROM oapp
         WHERE ${where.join(' AND ')}
         GROUP BY bucket, ${normClnExpr}, dct_code`,
        params
      ),
      view === 'daily'
        ? query(
            `SELECT DATE_FORMAT(date, '%Y-%m-%d') AS d, TRIM(holiname) AS holiname
             FROM holiday WHERE date BETWEEN ? AND ?`,
            [startDate, endDate]
          )
        : Promise.resolve([]),
    ]);

    // Collect all unique doctor codes in this period + clinic for dropdown & breakdown
    const allDctCodesSet = new Set();
    const allDoctorTotals = new Map();
    for (const r of aggRows) {
      const code = String(r.dct_code || '').trim();
      const key = code || 'NONE';
      if (code) allDctCodesSet.add(code);
      allDoctorTotals.set(key, (allDoctorTotals.get(key) || 0) + Number(r.total || 0));
    }
    const dctDetailMap = await resolveDctDetailMap([...allDctCodesSet]);
    const getDoctorDisplayName = (key) => {
      if (!key || key === 'NONE') return 'ไม่ระบุแพทย์';
      const resolved = dctDetailMap.get(key);
      return resolved ? (resolved.full || resolved.short || key) : key;
    };

    // Group totals per canonical doctor (combining direct doctor lcno/dct + all nurse/doctor pairs)
    const groupedDoctorTotals = new Map();
    for (const [dct, total] of allDoctorTotals.entries()) {
      if (!dct || dct === 'NONE' || total <= 0) continue;
      const info = dctDetailMap.get(dct);
      if (!info?.matched || !info.doctorKey) continue;
      if (!groupedDoctorTotals.has(info.doctorKey)) {
        groupedDoctorTotals.set(info.doctorKey, {
          dct: info.doctorKey,
          doctorName: info.doctorName,
          doctorCode: info.doctorCode,
          mode: 'group',
          variantCount: 0,
          total: 0,
        });
      }
      const g = groupedDoctorTotals.get(info.doctorKey);
      g.total += total;
      g.variantCount += 1;
    }

    const groupedDoctorOptions = [...groupedDoctorTotals.values()]
      .sort((a, b) => b.total - a.total);

    const exactDoctorOptions = [...allDoctorTotals.entries()]
      .filter(([dct, total]) => {
        if (!dct || dct === 'NONE' || total <= 0) return false;
        const info = dctDetailMap.get(dct);
        return Boolean(info?.matched);
      })
      .map(([dct, total]) => {
        const info = dctDetailMap.get(dct);
        return {
          dct,
          doctorName: info.full,
          doctorKey: info.doctorKey,
          mode: info.isPair ? 'pair' : 'exact',
          total,
        };
      })
      .sort((a, b) => b.total - a.total);

    const doctorsList = [...groupedDoctorOptions, ...exactDoctorOptions];

    const holMap = new Map(holRows.map(r => [r.d, r.holiname]));
    const bucketMap = new Map();
    const clinicAgg = new Map();
    const doctorAgg = new Map();
    const doctorGroupAgg = new Map();
    for (const c of clinics) {
      clinicAgg.set(c.cln, {
        cln: c.cln,
        clinicName: c.clinic_name,
        slotCount: 0,
        normalCount: 0,
        total: 0,
      });
    }
    const otherBucket = {
      cln: 'OTHER',
      clinicName: includeSubOrders ? 'คลินิกอื่น / LAB / X-RAY' : 'คลินิกอื่นๆ (นอกระบบ Slot)',
      slotCount: 0,
      normalCount: 0,
      total: 0,
    };

    let totalAll = 0;
    let totalSlot = 0;
    let totalNormal = 0;
    let arrivedCount = 0;

    const isGroupDctFilter = dctFilter.startsWith('DOC:');
    for (const r of aggRows) {
      const dKey = String(r.dct_code || '').trim() || 'NONE';
      const dInfo = dKey !== 'NONE' ? dctDetailMap.get(dKey) : null;
      if (dctFilter !== 'ALL') {
        if (isGroupDctFilter) {
          if (!dInfo?.doctorKey || dInfo.doctorKey !== dctFilter) continue;
        } else if (dKey !== dctFilter) {
          continue;
        }
      }

      const bKey = r.bucket;
      const tot = Number(r.total || 0);
      const sl = Number(r.slot_cnt || 0);
      const nm = Number(r.normal_cnt || 0);
      const arr = Number(r.arrived_cnt || 0);

      totalAll += tot;
      totalSlot += sl;
      totalNormal += nm;
      arrivedCount += arr;

      if (!bucketMap.has(bKey)) {
        bucketMap.set(bKey, { slotCount: 0, normalCount: 0, total: 0, arrivedCount: 0 });
      }
      const bm = bucketMap.get(bKey);
      bm.slotCount += sl;
      bm.normalCount += nm;
      bm.total += tot;
      bm.arrivedCount += arr;

      const canon = oappCodeToClinic.get(String(r.cln || '').trim());
      if (canon && clinicAgg.has(canon.cln)) {
        const ca = clinicAgg.get(canon.cln);
        ca.slotCount += sl;
        ca.normalCount += nm;
        ca.total += tot;
      } else {
        otherBucket.slotCount += sl;
        otherBucket.normalCount += nm;
        otherBucket.total += tot;
      }

      if (!doctorAgg.has(dKey)) {
        doctorAgg.set(dKey, {
          dct: dKey,
          doctorName: getDoctorDisplayName(dKey),
          slotCount: 0,
          normalCount: 0,
          total: 0,
        });
      }
      const da = doctorAgg.get(dKey);
      da.slotCount += sl;
      da.normalCount += nm;
      da.total += tot;

      if (dInfo?.matched && dInfo.doctorKey) {
        if (!doctorGroupAgg.has(dInfo.doctorKey)) {
          doctorGroupAgg.set(dInfo.doctorKey, {
            dct: dInfo.doctorKey,
            doctorName: dInfo.doctorName,
            slotCount: 0,
            normalCount: 0,
            total: 0,
          });
        }
        const dg = doctorGroupAgg.get(dInfo.doctorKey);
        dg.slotCount += sl;
        dg.normalCount += nm;
        dg.total += tot;
      }
    }

    const series = [];
    let activePeriods = 0;
    if (view === 'daily') {
      const ymPrefix = monthParam;
      const beYear = adYear + 543;
      for (let d = 1; d <= daysInMonth; d++) {
        const ymd = `${ymPrefix}-${String(d).padStart(2, '0')}`;
        const dt = new Date(adYear, monthIdx, d);
        const dow = dt.getDay();
        const isWeekend = dow === 0 || dow === 6;
        const holidayName = holMap.get(ymd) || '';
        const isHoliday = Boolean(holidayName);
        const m = bucketMap.get(ymd) || { slotCount: 0, normalCount: 0, total: 0, arrivedCount: 0 };
        if (m.total > 0) activePeriods++;
        series.push({
          key: ymd,
          label: String(d),
          fullLabel: `${d} ${THAI_MONTHS_SHORT[monthIdx]} ${beYear}`,
          slotCount: m.slotCount,
          normalCount: m.normalCount,
          total: m.total,
          slotPct: m.total > 0 ? Number(((m.slotCount / m.total) * 100).toFixed(1)) : 0,
          normalPct: m.total > 0 ? Number(((m.normalCount / m.total) * 100).toFixed(1)) : 0,
          isHoliday,
          holidayName,
          isWeekend,
        });
      }
    } else {
      const beYear = adYear + 543;
      for (let m = 1; m <= 12; m++) {
        const ym = `${adYear}-${String(m).padStart(2, '0')}`;
        const d = bucketMap.get(ym) || { slotCount: 0, normalCount: 0, total: 0, arrivedCount: 0 };
        if (d.total > 0) activePeriods++;
        series.push({
          key: ym,
          label: THAI_MONTHS_SHORT[m - 1],
          fullLabel: `${THAI_MONTHS_FULL[m - 1]} ${beYear}`,
          slotCount: d.slotCount,
          normalCount: d.normalCount,
          total: d.total,
          slotPct: d.total > 0 ? Number(((d.slotCount / d.total) * 100).toFixed(1)) : 0,
          normalPct: d.total > 0 ? Number(((d.normalCount / d.total) * 100).toFixed(1)) : 0,
          isHoliday: false,
          holidayName: '',
          isWeekend: false,
        });
      }
    }

    const byClinicList = [...clinicAgg.values()]
      .filter(c => canonClnFilter === 'ALL' ? true : c.cln === canonClnFilter)
      .map(c => ({
        ...c,
        slotPct: c.total > 0 ? Number(((c.slotCount / c.total) * 100).toFixed(1)) : 0,
      }));
    if (canonClnFilter === 'ALL' && otherBucket.total > 0) {
      byClinicList.push({
        ...otherBucket,
        slotPct: otherBucket.total > 0 ? Number(((otherBucket.slotCount / otherBucket.total) * 100).toFixed(1)) : 0,
      });
    }
    byClinicList.sort((a, b) => b.total - a.total);

    const byDoctorList = [...doctorAgg.values()]
      .map(d => ({
        ...d,
        slotPct: d.total > 0 ? Number(((d.slotCount / d.total) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const byDoctorGroupedList = [...doctorGroupAgg.values()]
      .map(d => ({
        ...d,
        slotPct: d.total > 0 ? Number(((d.slotCount / d.total) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const payload = {
      view,
      month: monthParam,
      year: adYear,
      beYear: adYear + 543,
      periodLabel,
      clnFilter: canonClnFilter,
      dctFilter,
      includeSubOrders,
      clinics,
      doctors: doctorsList,
      totals: {
        totalAll,
        totalSlot,
        totalNormal,
        slotPct: totalAll > 0 ? Number(((totalSlot / totalAll) * 100).toFixed(1)) : 0,
        normalPct: totalAll > 0 ? Number(((totalNormal / totalAll) * 100).toFixed(1)) : 0,
        arrivedCount,
        pendingCount: Math.max(0, totalAll - arrivedCount),
        activePeriods,
        avgPerPeriod: activePeriods > 0 ? Math.round(totalAll / activePeriods) : 0,
      },
      series,
      byClinic: byClinicList,
      byDoctor: byDoctorList,
      byDoctorGrouped: byDoctorGroupedList,
    };

    // Cache for 45 seconds so executive tab switching is instant
    execReportCache.set(cacheKey, { expiresAt: Date.now() + 45_000, payload });
    return payload;
  });

  // Executive Waiting-Time Report
  // Wait = ovst.drxtime (doctor exam time, HHMM) - time of ovst.vstdttm (registration), same-day, 0..600 minutes.
  // Visits are split into "Slot" (patient holds an hi.oapp row with slot_id > 0 for that visit date) vs "Normal".
  fastify.get('/api/dashboard/wait-report', async (request) => {
    await optionalAuth(request);

    const view = String(request.query?.view || 'daily').trim() === 'monthly' ? 'monthly' : 'daily';
    const clnFilter = String(request.query?.cln || 'ALL').trim() || 'ALL';
    const now = new Date();
    const defaultYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthParam = /^\d{4}-\d{2}$/.test(String(request.query?.month || ''))
      ? String(request.query.month)
      : defaultYm;
    const yearParam = /^\d{4}$/.test(String(request.query?.year || ''))
      ? Number(request.query.year)
      : Number(monthParam.slice(0, 4));

    const cacheKey = `wait|${view}|${view === 'daily' ? monthParam : yearParam}|${clnFilter}`;
    const cached = execReportCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && request.query?.refresh !== '1') {
      return cached.payload;
    }

    const clinics = await query(
      'SELECT cln, oapp_cln_code, clinic_name, sort_order FROM slot_clinic WHERE is_active = 1 ORDER BY sort_order ASC, cln ASC'
    );
    const matchedCln = clnFilter !== 'ALL'
      ? clinics.find(c => c.cln === clnFilter || c.oapp_cln_code === clnFilter)
      : null;
    const canonCln = matchedCln ? matchedCln.cln : clnFilter;
    const clinicNameByCode = new Map(clinics.map(c => [c.cln, c.clinic_name]));

    let startDate;
    let endDate;
    let periodLabel;
    let adYear = yearParam;
    let monthIdx = 0;
    let daysInMonth = 31;

    if (view === 'daily') {
      const [y, m] = monthParam.split('-').map(Number);
      adYear = y;
      monthIdx = m - 1;
      daysInMonth = new Date(y, m, 0).getDate();
      startDate = `${y}-${String(m).padStart(2, '0')}-01`;
      endDate = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
      periodLabel = `${THAI_MONTHS_FULL[monthIdx]} พ.ศ. ${y + 543}`;
    } else {
      startDate = `${adYear}-01-01`;
      endDate = `${adYear}-12-31`;
      periodLabel = `ปี พ.ศ. ${adYear + 543} (ม.ค. - ธ.ค.)`;
    }

    // Is there any Slot appointment in range? If none, skip the (expensive) EXISTS probe on hi.oapp.
    const [slotProbe] = await query(
      'SELECT COUNT(*) AS cnt FROM oapp WHERE fudate BETWEEN ? AND ? AND slot_id IS NOT NULL AND slot_id > 0',
      [startDate, endDate]
    );
    const hasSlotRows = Number(slotProbe?.cnt || 0) > 0;
    const slotExpr = hasSlotRows
      ? `CASE WHEN EXISTS (SELECT 1 FROM oapp o WHERE o.hn = v.hn AND o.fudate = DATE(v.vstdttm) AND o.slot_id > 0) THEN 1 ELSE 0 END`
      : '0';

    const bucketFmt = view === 'daily' ? '%Y-%m-%d' : '%Y-%m';
    const innerWhere = ['vstdttm BETWEEN ? AND ?', 'drxtime > 0'];
    const params = [`${startDate} 00:00:00`, `${endDate} 23:59:59`];
    if (canonCln !== 'ALL') {
      innerWhere.push('BINARY cln = ?');
      params.push(canonCln);
    }

    const [aggRows, holRows] = await Promise.all([
      query(
        `SELECT DATE_FORMAT(v.vstdttm, '${bucketFmt}') AS bucket,
                v.cln AS cln,
                HOUR(v.vstdttm) AS hr,
                ${slotExpr} AS is_slot,
                COUNT(*) AS n,
                SUM(v.w) AS sum_w,
                SUM(v.w < 30) AS b1,
                SUM(v.w >= 30 AND v.w < 60) AS b2,
                SUM(v.w >= 60 AND v.w < 120) AS b3,
                SUM(v.w >= 120 AND v.w < 180) AS b4,
                SUM(v.w >= 180) AS b5
         FROM (
           SELECT hn, cln, vstdttm,
                  (FLOOR(drxtime / 100) * 60 + MOD(drxtime, 100)) - (HOUR(vstdttm) * 60 + MINUTE(vstdttm)) AS w
           FROM ovst
           WHERE ${innerWhere.join(' AND ')}
         ) v
         WHERE v.w BETWEEN 0 AND 600
         GROUP BY bucket, v.cln, hr, is_slot`,
        params
      ),
      view === 'daily'
        ? query(
            `SELECT DATE_FORMAT(date, '%Y-%m-%d') AS d, TRIM(holiname) AS holiname
             FROM holiday WHERE date BETWEEN ? AND ?`,
            [startDate, endDate]
          )
        : Promise.resolve([]),
    ]);

    const holMap = new Map(holRows.map(r => [r.d, r.holiname]));
    const newAcc = () => ({ n: 0, sum: 0, slotN: 0, slotSum: 0, normN: 0, normSum: 0 });
    const addTo = (acc, r) => {
      const n = Number(r.n || 0);
      const sum = Number(r.sum_w || 0);
      acc.n += n;
      acc.sum += sum;
      if (Number(r.is_slot) === 1) {
        acc.slotN += n;
        acc.slotSum += sum;
      } else {
        acc.normN += n;
        acc.normSum += sum;
      }
    };
    const avg = (sum, n) => (n > 0 ? Number((sum / n).toFixed(1)) : 0);

    const bucketAcc = new Map();
    const hourAcc = new Map();
    const clinicAcc = new Map();
    const all = newAcc();
    const bandTotals = [0, 0, 0, 0, 0];

    for (const r of aggRows) {
      addTo(all, r);
      if (!bucketAcc.has(r.bucket)) bucketAcc.set(r.bucket, newAcc());
      addTo(bucketAcc.get(r.bucket), r);
      const hr = Number(r.hr);
      if (!hourAcc.has(hr)) hourAcc.set(hr, newAcc());
      addTo(hourAcc.get(hr), r);
      const clnKey = String(r.cln || '').trim();
      if (!clinicAcc.has(clnKey)) clinicAcc.set(clnKey, newAcc());
      addTo(clinicAcc.get(clnKey), r);
      bandTotals[0] += Number(r.b1 || 0);
      bandTotals[1] += Number(r.b2 || 0);
      bandTotals[2] += Number(r.b3 || 0);
      bandTotals[3] += Number(r.b4 || 0);
      bandTotals[4] += Number(r.b5 || 0);
    }

    const toPoint = (acc) => ({
      visits: acc.n,
      avgWait: avg(acc.sum, acc.n),
      slotVisits: acc.slotN,
      normalVisits: acc.normN,
      avgWaitSlot: avg(acc.slotSum, acc.slotN),
      avgWaitNormal: avg(acc.normSum, acc.normN),
    });

    const series = [];
    if (view === 'daily') {
      const beYear = adYear + 543;
      for (let d = 1; d <= daysInMonth; d++) {
        const ymd = `${monthParam}-${String(d).padStart(2, '0')}`;
        const dow = new Date(adYear, monthIdx, d).getDay();
        const holidayName = holMap.get(ymd) || '';
        series.push({
          key: ymd,
          label: String(d),
          fullLabel: `${d} ${THAI_MONTHS_SHORT[monthIdx]} ${beYear}`,
          ...toPoint(bucketAcc.get(ymd) || newAcc()),
          isHoliday: Boolean(holidayName),
          holidayName,
          isWeekend: dow === 0 || dow === 6,
        });
      }
    } else {
      const beYear = adYear + 543;
      for (let m = 1; m <= 12; m++) {
        const ym = `${adYear}-${String(m).padStart(2, '0')}`;
        series.push({
          key: ym,
          label: THAI_MONTHS_SHORT[m - 1],
          fullLabel: `${THAI_MONTHS_FULL[m - 1]} ${beYear}`,
          ...toPoint(bucketAcc.get(ym) || newAcc()),
          isHoliday: false,
          holidayName: '',
          isWeekend: false,
        });
      }
    }

    // Arrival-hour profile (06:00-17:59) => crowding heatmap for executives
    const byHour = [];
    for (let h = 6; h <= 17; h++) {
      byHour.push({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        ...toPoint(hourAcc.get(h) || newAcc()),
      });
    }

    const bandDefs = [
      { key: 'lt30', label: 'ไม่เกิน 30 นาที', tone: 'good' },
      { key: '30to60', label: '30 - 60 นาที', tone: 'good' },
      { key: '60to120', label: '1 - 2 ชั่วโมง', tone: 'warn' },
      { key: '120to180', label: '2 - 3 ชั่วโมง', tone: 'bad' },
      { key: 'gt180', label: 'เกิน 3 ชั่วโมง', tone: 'bad' },
    ];
    const bands = bandDefs.map((b, i) => ({
      ...b,
      count: bandTotals[i],
      pct: all.n > 0 ? Number(((bandTotals[i] / all.n) * 100).toFixed(1)) : 0,
    }));

    const byClinic = [...clinicAcc.entries()].map(([code, acc]) => ({
      cln: code,
      clinicName: clinicNameByCode.get(code) || code,
      ...toPoint(acc),
    }));
    // Resolve display names from hi.cln for clinics that are not Slot-enabled (e.g. 20100 ER, 40100 Dental)
    const unresolved = byClinic.filter(c => c.clinicName === c.cln && c.cln).map(c => c.cln);
    if (unresolved.length > 0) {
      const nameRows = await query(
        `SELECT cln, TRIM(dspname) AS dspname, TRIM(namecln) AS namecln
         FROM cln WHERE BINARY cln IN (${unresolved.map(() => '?').join(',')})`,
        unresolved
      );
      const nameMap = new Map(nameRows.map(r => [String(r.cln).trim(), r.dspname || r.namecln || '']));
      for (const c of byClinic) {
        const nm = nameMap.get(c.cln);
        if (nm) c.clinicName = nm;
      }
    }
    byClinic.sort((a, b) => b.visits - a.visits);

    // Busiest hour & longest-wait hour (ignore hours with too few visits to be meaningful)
    const minHourVisits = Math.max(5, Math.round(all.n * 0.01));
    const busiestHour = [...byHour].sort((a, b) => b.visits - a.visits)[0];
    const longestWaitHour = [...byHour]
      .filter(h => h.visits >= minHourVisits)
      .sort((a, b) => b.avgWait - a.avgWait)[0];

    const payload = {
      view,
      month: monthParam,
      year: adYear,
      beYear: adYear + 543,
      periodLabel,
      clnFilter: canonCln,
      clinics,
      hasSlotRows,
      definition: 'เวลารอ = เวลาพบแพทย์ (ovst.drxtime) − เวลาลงทะเบียน (ovst.vstdttm) ในวันเดียวกัน (0–600 นาที)',
      totals: {
        ...toPoint(all),
        under60Pct: all.n > 0 ? Number((((bandTotals[0] + bandTotals[1]) / all.n) * 100).toFixed(1)) : 0,
        over120Pct: all.n > 0 ? Number((((bandTotals[3] + bandTotals[4]) / all.n) * 100).toFixed(1)) : 0,
        busiestHour: busiestHour && busiestHour.visits > 0 ? busiestHour : null,
        longestWaitHour: longestWaitHour || null,
      },
      series,
      byHour,
      bands,
      byClinic,
    };

    execReportCache.set(cacheKey, { expiresAt: Date.now() + 120_000, payload });
    return payload;
  });

  // Cross-Clinic LAB Audit Report:
  // Detect patients who have >= 2 distinct clinic appointments on the same fudate
  // and check whether LAB (7xxx) orders were recorded under another clinic / unlinked from Slot.
  fastify.get('/api/dashboard/cross-clinic-lab-report', async (request) => {
    await optionalAuth(request);

    const view = String(request.query?.view || 'daily').trim() === 'monthly' ? 'monthly' : 'daily';
    const clnFilter = String(request.query?.cln || 'ALL').trim() || 'ALL';
    const statusFilter = String(request.query?.status || 'anomaly').trim(); // 'anomaly' | 'cross_clinic' | 'unlinked_lab' | 'matched' | 'all'
    const sourceFilter = String(request.query?.source || 'all').trim(); // 'all' | 'hislot' | 'legacy'
    const now = new Date();
    const defaultYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthParam = /^\d{4}-\d{2}$/.test(String(request.query?.month || ''))
      ? String(request.query.month)
      : defaultYm;
    const yearParam = /^\d{4}$/.test(String(request.query?.year || ''))
      ? Number(request.query.year)
      : Number(monthParam.slice(0, 4));

    let startDate = '';
    let endDate = '';
    let periodLabel = '';
    let adYear = yearParam;
    if (view === 'daily') {
      const [y, m] = monthParam.split('-').map(Number);
      adYear = y;
      const daysInMonth = new Date(y, m, 0).getDate();
      startDate = `${y}-${String(m).padStart(2, '0')}-01`;
      endDate = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
      periodLabel = `${THAI_MONTHS_FULL[m - 1]} พ.ศ. ${y + 543}`;
    } else {
      adYear = yearParam;
      startDate = `${adYear}-01-01`;
      endDate = `${adYear}-12-31`;
      periodLabel = `ปี พ.ศ. ${adYear + 543} (ม.ค. - ธ.ค.)`;
    }

    const clinics = await query(
      'SELECT cln, oapp_cln_code, clinic_name, sort_order FROM slot_clinic WHERE is_active = 1 ORDER BY sort_order ASC, cln ASC'
    );
    const oappCodeToClinic = new Map();
    const clinicNameMap = new Map();
    for (const c of clinics) {
      clinicNameMap.set(c.cln, c.clinic_name);
      for (const code of getOappMatchCodesForClinic(c.cln)) {
        oappCodeToClinic.set(code, c);
      }
    }

    const canonicalizeCln = (raw) => {
      const s = String(raw || '').trim();
      if (!s) return '';
      const matched = oappCodeToClinic.get(s);
      if (matched) return matched.cln;
      if (s.length === 1 && /^[0-9]$/.test(s)) return `${s}0100`;
      return s;
    };

    const matchedTarget = clnFilter !== 'ALL'
      ? clinics.find(c => c.cln === clnFilter || c.oapp_cln_code === clnFilter)
      : null;
    const canonTargetCln = clnFilter === 'ALL' ? 'ALL' : (matchedTarget ? matchedTarget.cln : canonicalizeCln(clnFilter));

    // Fetch all clinic appointments + LAB (7xxx) rows for (hn, fudate) pairs that either:
    // 1) have >= 2 distinct clinic appointments on the same day, OR
    // 2) have the SAME vn ordering the SAME LAB code (7xxx) >= 2 times on the same fudate
    const rawRows = await query(
      `SELECT o.id, o.vn, o.hn,
              DATE_FORMAT(o.fudate, '%Y-%m-%d') AS fudate,
              o.futime, o.cln, o.dct, o.dscrptn, o.fuok,
              o.slot_id, o.comname, o.appoint_by,
              ss.cln AS slot_cln,
              ov.cln AS visit_cln
       FROM oapp o
       INNER JOIN (
         SELECT hn, fudate
         FROM oapp
         WHERE fudate BETWEEN ? AND ?
           AND NOT (LENGTH(cln) >= 2 AND LEFT(cln, 1) IN ('7','8','2'))
         GROUP BY hn, fudate
         HAVING COUNT(DISTINCT cln) >= 2
         UNION
         SELECT DISTINCT hn, fudate
         FROM oapp
         WHERE fudate BETWEEN ? AND ?
           AND LENGTH(cln) >= 2 AND LEFT(cln, 1) = '7'
           AND vn > 0
         GROUP BY hn, fudate, vn, cln
         HAVING COUNT(*) >= 2
       ) mc ON mc.hn = o.hn AND mc.fudate = o.fudate
       LEFT JOIN slot_setup ss ON ss.id = o.slot_id
       LEFT JOIN ovst ov ON ov.vn = o.vn AND o.vn > 0
       WHERE o.fudate BETWEEN ? AND ?
         AND (
           NOT (LENGTH(o.cln) >= 2 AND LEFT(o.cln, 1) IN ('7','8','2'))
           OR (LENGTH(o.cln) >= 2 AND LEFT(o.cln, 1) = '7')
         )
       ORDER BY o.fudate DESC, o.hn ASC, o.futime ASC, o.id ASC`,
      [startDate, endDate, startDate, endDate, startDate, endDate]
    );

    // Collect unresolved clinic codes, HNs, and dct codes for batch resolution
    const unknownClnCodes = new Set();
    const hnSet = new Set();
    const dctSet = new Set();
    for (const r of rawRows) {
      if (r.hn) hnSet.add(r.hn);
      const d = String(r.dct || '').trim();
      if (d) dctSet.add(d);
      const rawCln = String(r.cln || '').trim();
      const isLab = rawCln.length >= 2 && rawCln.startsWith('7');
      if (!isLab) {
        const c = canonicalizeCln(rawCln);
        if (c && !clinicNameMap.has(c)) unknownClnCodes.add(c);
      }
      const sc = canonicalizeCln(r.slot_cln);
      if (sc && !clinicNameMap.has(sc)) unknownClnCodes.add(sc);
      const vc = canonicalizeCln(r.visit_cln);
      if (vc && !clinicNameMap.has(vc)) unknownClnCodes.add(vc);
    }

    const [clnNameRows, ptRows, dctMap] = await Promise.all([
      unknownClnCodes.size > 0
        ? query(
            `SELECT cln, TRIM(dspname) AS dspname, TRIM(namecln) AS namecln
             FROM cln WHERE BINARY cln IN (${[...unknownClnCodes].map(() => '?').join(',')})`,
            [...unknownClnCodes]
          )
        : Promise.resolve([]),
      hnSet.size > 0
        ? query(
            `SELECT hn, pname, fname, lname FROM pt WHERE hn IN (${[...hnSet].map(() => '?').join(',')})`,
            [...hnSet]
          )
        : Promise.resolve([]),
      resolveDctNameMap([...dctSet]),
    ]);

    for (const r of clnNameRows) {
      const code = String(r.cln || '').trim();
      const nm = r.dspname || r.namecln || code;
      if (code) clinicNameMap.set(code, nm);
    }
    const ptNameMap = new Map(
      ptRows.map(p => [Number(p.hn), `${p.pname || ''}${p.fname || ''} ${p.lname || ''}`.trim()])
    );
    const getClinicName = (code) => {
      if (!code) return 'ไม่ระบุคลินิก';
      return clinicNameMap.get(code) || code;
    };

    // Group rows by (hn, fudate)
    const pairMap = new Map();
    for (const r of rawRows) {
      const key = `${r.hn}|${r.fudate}`;
      if (!pairMap.has(key)) {
        pairMap.set(key, { hn: Number(r.hn), fudate: r.fudate, clinicAppts: [], labRows: [] });
      }
      const grp = pairMap.get(key);
      const rawCln = String(r.cln || '').trim();
      const isLab = rawCln.length >= 2 && rawCln.startsWith('7');
      if (isLab) {
        grp.labRows.push(r);
      } else {
        grp.clinicAppts.push({
          id: r.id,
          vn: Number(r.vn || 0),
          cln: canonicalizeCln(rawCln),
          rawCln,
          clinicName: getClinicName(canonicalizeCln(rawCln)),
          futime: Number(r.futime || 0),
          futimeText: intToTimeStr(r.futime) || '-',
          slot_id: r.slot_id ? Number(r.slot_id) : null,
          dct: String(r.dct || '').trim(),
          comname: String(r.comname || '').trim(),
          fuok: Number(r.fuok || 0),
        });
      }
    }

    // Detect Med clinic code if present (for smart default cross-clinic detection when targetCln === 'ALL')
    const medClnObj = clinics.find(c => c.cln === 'M0100' || /อายุรกรรม|med/i.test(c.clinic_name || ''));
    const medClnCode = medClnObj ? medClnObj.cln : 'M0100';

    let totalMultiClinicCases = 0;
    let totalWithLabCases = 0;
    let totalSameVnDupLabCases = 0;
    let totalCrossClinicCases = 0;
    let totalUnlinkedLabCases = 0;
    let totalMatchedCases = 0;

    const wrongClinicAcc = new Map(); // cln -> { cln, clinicName, caseCount, labCount }
    const recorderAcc = new Map(); // dct -> { dct, dctName, caseCount, labCount, clinics: Set }
    const allEvaluatedCases = [];

    for (const grp of pairMap.values()) {
      const distinctClinicCodes = [...new Set(grp.clinicAppts.map(a => a.cln).filter(Boolean))];
      const isMultiClinic = distinctClinicCodes.length >= 2;

      // Detect exact SAME vn ordering the SAME LAB code (7xxx) >= 2 times on this fudate
      const vnLabCodeCounts = new Map(); // `${vn}|${labCln}` -> { vn, cln, name, count }
      const labCodeAcrossVn = new Map(); // labCln -> Set(vn)
      for (const lr of grp.labRows) {
        const lVn = Number(lr.vn || 0);
        const lCln = String(lr.cln || '').trim();
        const lName = String(lr.dscrptn || lCln).trim();
        if (lVn > 0 && lCln) {
          const vk = `${lVn}|${lCln}`;
          if (!vnLabCodeCounts.has(vk)) {
            vnLabCodeCounts.set(vk, { vn: lVn, cln: lCln, name: lName, count: 0 });
          }
          vnLabCodeCounts.get(vk).count += 1;
          if (!labCodeAcrossVn.has(lCln)) labCodeAcrossVn.set(lCln, new Set());
          labCodeAcrossVn.get(lCln).add(lVn);
        }
      }
      const sameVnDupLabs = [...vnLabCodeCounts.values()].filter(x => x.count >= 2);
      const sameVnDupKeySet = new Set(sameVnDupLabs.map(x => `${x.vn}|${x.cln}`));
      const hasSameVnDupLab = sameVnDupLabs.length > 0;

      if (!isMultiClinic && !hasSameVnDupLab) continue;

      // Filter by target clinic if specified
      if (canonTargetCln !== 'ALL') {
        const hasTargetClinicAppt = distinctClinicCodes.includes(canonTargetCln);
        const hasTargetLabOwner = grp.labRows.some(lr =>
          canonicalizeCln(lr.slot_cln) === canonTargetCln || canonicalizeCln(lr.visit_cln) === canonTargetCln
        );
        if (!hasTargetClinicAppt && !hasTargetLabOwner) continue;
      }

      if (isMultiClinic) totalMultiClinicCases++;
      if (!grp.labRows.length) continue;
      totalWithLabCases++;

      // Map vn -> distinct clinic codes on this same (hn, fudate)
      const vnToClinics = new Map();
      const clinicVnSet = new Set();
      for (const ca of grp.clinicAppts) {
        if (!ca.vn) continue;
        clinicVnSet.add(ca.vn);
        if (!vnToClinics.has(ca.vn)) vnToClinics.set(ca.vn, new Set());
        vnToClinics.get(ca.vn).add(ca.cln);
      }

      // Resolve each LAB row's actual owner clinic, VN, and duplicate-in-same-VN flag
      const resolvedLabs = grp.labRows.map(lr => {
        const slotCln = canonicalizeCln(lr.slot_cln);
        const visitCln = canonicalizeCln(lr.visit_cln);
        const lrVn = Number(lr.vn || 0);
        const vnSet = lrVn ? vnToClinics.get(lrVn) : null;
        const vnUniqueCln = vnSet && vnSet.size === 1 ? [...vnSet][0] : '';

        let ownerCln = '';
        let ownerSource = 'unknown';
        if (slotCln) {
          ownerCln = slotCln;
          ownerSource = 'slot';
        } else if (visitCln) {
          ownerCln = visitCln;
          ownerSource = 'visit';
        } else if (vnUniqueCln) {
          ownerCln = vnUniqueCln;
          ownerSource = 'vn';
        }

        const isHiSlot = String(lr.comname || '').trim() === 'HiSlot-Web';
        const dctCode = String(lr.dct || '').trim();
        const dctInfo = dctMap.get(dctCode);
        const labClnStr = String(lr.cln || '').trim();
        const isSameVnDup = lrVn > 0 && sameVnDupKeySet.has(`${lrVn}|${labClnStr}`);
        const matchesClinicVn = lrVn > 0 && clinicVnSet.has(lrVn);

        return {
          id: lr.id,
          vn: lrVn,
          cln: labClnStr,
          name: String(lr.dscrptn || lr.cln || '').trim(),
          futimeText: intToTimeStr(lr.futime) || '-',
          slot_id: lr.slot_id ? Number(lr.slot_id) : null,
          slotCln,
          visitCln,
          ownerCln,
          ownerClinicName: getClinicName(ownerCln),
          ownerSource,
          isHiSlot,
          sourceLabel: isHiSlot ? 'HiSlot-Web' : (String(lr.comname || '').trim() || 'HI เดิม'),
          dct: dctCode,
          dctName: dctInfo ? dctInfo.short : (dctCode || '-'),
          dctFullTitle: dctInfo ? dctInfo.full : (dctCode || '-'),
          isSameVnDup,
          matchesClinicVn,
        };
      });

      // Check VN relationship across clinic appointments & LAB orders
      const distinctLabVns = [...new Set(resolvedLabs.map(l => l.vn).filter(v => v > 0))];
      const allVnsInCase = [...new Set([...clinicVnSet, ...distinctLabVns])];
      const vnRelation = hasSameVnDupLab
        ? 'same_vn_dup'
        : (allVnsInCase.length === 1 && distinctLabVns.length === 1)
          ? 'same_vn'
          : (allVnsInCase.length >= 2 ? 'diff_vn' : 'unknown');

      // Apply source filter (hislot vs legacy) on case level
      const hasHiSlotLab = resolvedLabs.some(l => l.isHiSlot);
      const hasLegacyLab = resolvedLabs.some(l => !l.isHiSlot);
      if (sourceFilter === 'hislot' && !hasHiSlotLab) continue;
      if (sourceFilter === 'legacy' && !hasLegacyLab) continue;

      // Classify case status (priority: same_vn_dup_lab > cross_clinic > unlinked_lab > matched)
      let status = 'matched';
      let reason = 'ลง LAB ตรงคลินิก';
      const flaggedOwnerClinics = new Set();

      if (hasSameVnDupLab) {
        status = 'same_vn_dup_lab';
        const dupSummary = sameVnDupLabs
          .slice(0, 3)
          .map(x => `VN ${x.vn}: ${x.name} (${x.count} ครั้ง)`)
          .join(', ');
        reason = `VN เดียวกันสั่ง LAB ซ้ำในวันเดียวกัน — ${dupSummary}`;
        resolvedLabs.filter(l => l.isSameVnDup && l.ownerCln).forEach(l => flaggedOwnerClinics.add(l.ownerCln));
      } else if (canonTargetCln !== 'ALL') {
        const crossLabs = resolvedLabs.filter(l => l.ownerCln && l.ownerCln !== canonTargetCln);
        const unlinkedLabs = resolvedLabs.filter(l => !l.slot_id || !l.ownerCln);
        if (crossLabs.length > 0) {
          status = 'cross_clinic';
          crossLabs.forEach(l => flaggedOwnerClinics.add(l.ownerCln));
          const wrongNames = [...flaggedOwnerClinics].map(getClinicName).join(', ');
          const vnTag = vnRelation === 'same_vn' ? ' (VN เดียวกัน)' : (vnRelation === 'diff_vn' ? ' (คนละ VN)' : '');
          reason = `มีนัด ${getClinicName(canonTargetCln)} แต่ LAB ลงที่ ${wrongNames}${vnTag}`;
        } else if (unlinkedLabs.length > 0) {
          status = 'unlinked_lab';
          reason = 'มี LAB ที่ไม่ได้ผูก Slot (ลงจาก HI เดิม)';
        }
      } else {
        const slotVisitMismatch = resolvedLabs.filter(l => l.slotCln && l.visitCln && l.slotCln !== l.visitCln);
        const hasMedAppt = distinctClinicCodes.includes(medClnCode);
        const medCrossLabs = hasMedAppt
          ? resolvedLabs.filter(l => l.ownerCln && l.ownerCln !== medClnCode)
          : [];
        const distinctOwners = [...new Set(resolvedLabs.map(l => l.ownerCln).filter(Boolean))];
        const unlinkedLabs = resolvedLabs.filter(l => !l.slot_id);
        const vnTag = vnRelation === 'same_vn' ? ' (VN เดียวกัน)' : (vnRelation === 'diff_vn' ? ' (คนละ VN)' : '');

        if (medCrossLabs.length > 0) {
          status = 'cross_clinic';
          medCrossLabs.forEach(l => flaggedOwnerClinics.add(l.ownerCln));
          const wrongNames = [...flaggedOwnerClinics].map(getClinicName).join(', ');
          reason = `มีนัด ${getClinicName(medClnCode)} แต่ LAB ลงที่ ${wrongNames}${vnTag}`;
        } else if (slotVisitMismatch.length > 0) {
          status = 'cross_clinic';
          slotVisitMismatch.forEach(l => flaggedOwnerClinics.add(l.slotCln));
          reason = `Visit (${getClinicName(slotVisitMismatch[0].visitCln)}) ไม่ตรงกับ Slot (${getClinicName(slotVisitMismatch[0].slotCln)})${vnTag}`;
        } else if (distinctOwners.length >= 2) {
          status = 'cross_clinic';
          distinctOwners.forEach(c => flaggedOwnerClinics.add(c));
          reason = `ลง LAB แยกหลายคลินิกในวันเดียว (${distinctOwners.map(getClinicName).join(', ')})${vnTag}`;
        } else if (unlinkedLabs.length > 0) {
          status = 'unlinked_lab';
          reason = 'มี LAB ที่ไม่ได้ผูก Slot (ลงจาก HI เดิม)';
        }
      }

      if (status === 'same_vn_dup_lab') {
        totalSameVnDupLabCases++;
      } else if (status === 'cross_clinic') {
        totalCrossClinicCases++;
      } else if (status === 'unlinked_lab') {
        totalUnlinkedLabCases++;
      } else {
        totalMatchedCases++;
      }

      if (status === 'same_vn_dup_lab' || status === 'cross_clinic') {
        for (const clnCode of flaggedOwnerClinics) {
          if (!wrongClinicAcc.has(clnCode)) {
            wrongClinicAcc.set(clnCode, { cln: clnCode, clinicName: getClinicName(clnCode), caseCount: 0, labCount: 0 });
          }
          const wc = wrongClinicAcc.get(clnCode);
          wc.caseCount += 1;
          wc.labCount += resolvedLabs.filter(l => l.ownerCln === clnCode).length;
        }
        const seenDctInCase = new Set();
        for (const l of resolvedLabs) {
          const isRelevantLab = status === 'same_vn_dup_lab' ? l.isSameVnDup : flaggedOwnerClinics.has(l.ownerCln);
          if (!isRelevantLab) continue;
          const dk = l.dct || 'NONE';
          if (!recorderAcc.has(dk)) {
            recorderAcc.set(dk, { dct: dk, dctName: l.dctName, dctFullTitle: l.dctFullTitle, caseCount: 0, labCount: 0, clinics: new Set() });
          }
          const ra = recorderAcc.get(dk);
          if (!seenDctInCase.has(dk)) {
            ra.caseCount += 1;
            seenDctInCase.add(dk);
          }
          ra.labCount += 1;
          if (l.ownerCln) ra.clinics.add(l.ownerClinicName);
        }
      }

      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'anomaly' && (status === 'same_vn_dup_lab' || status === 'cross_clinic' || status === 'unlinked_lab')) ||
        statusFilter === status;

      if (!matchesStatus) continue;

      // Primary appointment ID for quick A5 slip preview (prefer targetCln or Med or first slot appt)
      const primaryAppt =
        (canonTargetCln !== 'ALL' ? grp.clinicAppts.find(a => a.cln === canonTargetCln) : null) ||
        grp.clinicAppts.find(a => a.cln === medClnCode) ||
        grp.clinicAppts.find(a => a.slot_id) ||
        grp.clinicAppts[0];

      const labOwnerClinics = [...new Set(resolvedLabs.map(l => l.ownerCln).filter(Boolean))];
      const labRecorders = [...new Set(resolvedLabs.map(l => l.dctName).filter(Boolean))];

      allEvaluatedCases.push({
        hn: grp.hn,
        patientName: ptNameMap.get(grp.hn) || `HN ${grp.hn}`,
        fudate: grp.fudate,
        status,
        reason,
        vnRelation,
        labVns: distinctLabVns,
        sameVnDupLabs,
        primaryOappId: primaryAppt?.id || null,
        clinics: grp.clinicAppts.map(a => ({
          id: a.id,
          vn: a.vn,
          cln: a.cln,
          clinicName: a.clinicName,
          futimeText: a.futimeText,
          isSlot: Boolean(a.slot_id),
        })),
        labs: resolvedLabs.map(l => ({
          id: l.id,
          vn: l.vn,
          cln: l.cln,
          name: l.name,
          futimeText: l.futimeText,
          ownerCln: l.ownerCln,
          ownerClinicName: l.ownerClinicName,
          ownerSource: l.ownerSource,
          isHiSlot: l.isHiSlot,
          sourceLabel: l.sourceLabel,
          dct: l.dct,
          dctName: l.dctName,
          isSameVnDup: l.isSameVnDup,
        })),
        labOwnerClinics: labOwnerClinics.map(c => ({ cln: c, clinicName: getClinicName(c) })),
        labOwnerClnCodes: labOwnerClinics,
        labRecorders,
        hasHiSlotLab,
        hasLegacyLab,
      });
    }

    const byWrongClinic = [...wrongClinicAcc.values()].sort((a, b) => b.caseCount - a.caseCount);
    const byRecorder = [...recorderAcc.values()]
      .map(r => ({
        dct: r.dct,
        dctName: r.dctName,
        dctFullTitle: r.dctFullTitle,
        caseCount: r.caseCount,
        labCount: r.labCount,
        clinics: [...r.clinics],
      }))
      .sort((a, b) => b.caseCount - a.caseCount);

    const crossPct = totalWithLabCases > 0
      ? Number(((totalCrossClinicCases / totalWithLabCases) * 100).toFixed(1))
      : 0;

    return {
      view,
      month: monthParam,
      year: adYear,
      beYear: adYear + 543,
      periodLabel,
      clnFilter: canonTargetCln,
      statusFilter,
      sourceFilter,
      medClnCode,
      clinics,
      totals: {
        totalMultiClinicCases,
        totalWithLabCases,
        totalSameVnDupLabCases,
        totalCrossClinicCases,
        totalUnlinkedLabCases,
        totalMatchedCases,
        crossPct,
      },
      byWrongClinic,
      byRecorder,
      totalFilteredCases: allEvaluatedCases.length,
      cases: allEvaluatedCases.slice(0, 500),
    };
  });
}
