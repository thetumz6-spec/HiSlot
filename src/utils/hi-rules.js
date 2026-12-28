/**
 * Core HI Legacy Business Rules & Formatters
 * - Clinic starting with 0-9 -> store 1 digit in oapp.cln (e.g. 10100 -> '1', 90100 -> '9')
 * - Clinic starting with other chars -> store full 5 chars in oapp.cln (e.g. A0100 -> 'A0100')
 * - LAB order -> '7' + labcode (e.g. CBC 001 -> '7001')
 * - XRAY order -> '8' + xrycode (e.g. CXR 001 -> '8001' or 0152 -> '80152')
 * - Procedure order -> '2' + codeprcd (e.g. IV 001 -> '2001', EKG 8952 -> '28952')
 */

export const DEFAULT_CLINIC_CONTACT_TEL = '045-424250 ต่อ 3';

export const DEFAULT_SLOT_CLINICS = [
  { cln: '10100', clinic_name: 'คลินิกตรวจโรคทั่วไป', sort_order: 1 },
  { cln: '90100', clinic_name: 'คลินิกเบาหวาน-ความดัน', sort_order: 2 },
  { cln: 'A0100', clinic_name: 'คลินิกฝากครรภ์', sort_order: 3 },
  { cln: 'D0100', clinic_name: 'คลินิกกุมารเวชกรรม', sort_order: 4 },
  { cln: 'E0100', clinic_name: 'คลินิก หู คอ จมูก', sort_order: 5 },
  { cln: 'G0100', clinic_name: 'นรีเวชกรรม', sort_order: 6 },
  { cln: 'K0100', clinic_name: 'คลินิกศัลยกรรมกระดูกและข้อ', sort_order: 7 },
  { cln: 'M0100', clinic_name: 'อายุรกรรม', sort_order: 8 },
  { cln: 'Y0100', clinic_name: 'คลีนิคศัลยกรรมทั่วไป', sort_order: 9 },
];

export const DEFAULT_CLINIC_SLOTS = [
  {
    slot_no: 1,
    slot_label: '09:00 - 10:00',
    start_time: '09:00:00',
    end_time: '10:00:00',
    futime_int: 900,
    max_quota: 20,
    is_break: 0,
    allow_lab: 1,
    lab_times: '06:30,07:00,07:30',
    allow_xray: 1,
    xray_before_mins: 60,
    note_template: 'นัดตรวจตามเวลา 09.00 (กรุณามาตรงเวลานัดหมาย)',
    print_instruction: 'กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด หากมีนัด X-RAY ให้มาก่อนเวลาตรวจ 1 ชม.',
    active_days: '1,2,3,4,5',
  },
  {
    slot_no: 2,
    slot_label: '10:00 - 11:00',
    start_time: '10:00:00',
    end_time: '11:00:00',
    futime_int: 1000,
    max_quota: 20,
    is_break: 0,
    allow_lab: 1,
    lab_times: '07:30,08:00,08:30',
    allow_xray: 1,
    xray_before_mins: 60,
    note_template: 'นัดตรวจตามเวลา 10.00 (กรุณามาตรงเวลานัดหมาย)',
    print_instruction: 'กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด หากมีนัด X-RAY ให้มาก่อนเวลาตรวจ 1 ชม.',
    active_days: '1,2,3,4,5',
  },
  {
    slot_no: 3,
    slot_label: '11:00 - 12:00',
    start_time: '11:00:00',
    end_time: '12:00:00',
    futime_int: 1100,
    max_quota: 20,
    is_break: 0,
    allow_lab: 1,
    lab_times: '09:00,09:30,10:00',
    allow_xray: 1,
    xray_before_mins: 60,
    note_template: 'นัดตรวจตามเวลา 11.00 (กรุณามาตรงเวลานัดหมาย)',
    print_instruction: 'กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด หากมีนัด X-RAY ให้มาก่อนเวลาตรวจ 1 ชม.',
    active_days: '1,2,3,4,5',
  },
  {
    slot_no: 4,
    slot_label: '12:00 - 13:00 (พักเที่ยง)',
    start_time: '12:00:00',
    end_time: '13:00:00',
    futime_int: 1200,
    max_quota: 0,
    is_break: 1,
    allow_lab: 0,
    lab_times: '',
    allow_xray: 0,
    xray_before_mins: 0,
    note_template: 'พักเที่ยง',
    print_instruction: '',
    active_days: '1,2,3,4,5',
  },
  {
    slot_no: 5,
    slot_label: '13:00 - 14:00',
    start_time: '13:00:00',
    end_time: '14:00:00',
    futime_int: 1300,
    max_quota: 20,
    is_break: 0,
    allow_lab: 1,
    lab_times: '11:00',
    allow_xray: 1,
    xray_before_mins: 60,
    note_template: 'นัดตรวจตามเวลา 13.00 (กรุณามาตรงเวลานัดหมาย)',
    print_instruction: 'กรุณามาตรงเวลานัดหมาย หากมีนัดเจาะ LAB ให้มาตรงเวลาเจาะเลือด หากมีนัด X-RAY ให้มาก่อนเวลาตรวจ 1 ชม.',
    active_days: '1,2,3,4,5',
  },
];

export function encodeClinicForOapp(cln) {
  const s = String(cln || '').trim();
  if (!s) return '';
  if (/^[0-9]/.test(s)) {
    return s.charAt(0);
  }
  return s.slice(0, 5);
}

export function getOappMatchCodesForClinic(cln) {
  const s = String(cln || '').trim();
  if (!s) return [];
  if (/^[0-9]/.test(s)) {
    const shortCode = s.charAt(0);
    return shortCode === s ? [shortCode] : [shortCode, s];
  }
  return [s];
}

export function getNumericClinicPrefix(cln) {
  const s = String(cln || '').trim();
  return /^[1-9]/.test(s) ? s.charAt(0) : '';
}

export function isDentalClinicCode(cln) {
  return String(cln || '').trim().startsWith('4');
}

export function buildOappClinicFilterSql(matchCodes, col = 'cln') {
  const codes = [...new Set((matchCodes || []).map(c => String(c || '').trim()).filter(Boolean))];
  if (!codes.length) return { sql: '1 = 0', params: [] };
  const placeholders = codes.map(() => '?').join(',');
  // Numeric clinic families (1,3,4,5,6,9): any oapp.cln starting with that digit belongs to <digit>0100
  // (Exclude 2=PRCD, 7=LAB, 8=XRAY sub-order prefixes so sub-orders are not mixed into clinic rows)
  const numPrefixes = [...new Set(codes.map(getNumericClinicPrefix).filter(d => d && !['2', '7', '8'].includes(d)))];
  if (numPrefixes.length > 0) {
    const pfxPlaceholders = numPrefixes.map(() => '?').join(',');
    return {
      sql: `(BINARY ${col} IN (${placeholders}) OR LEFT(TRIM(${col}), 1) IN (${pfxPlaceholders}))`,
      params: [...codes, ...numPrefixes],
    };
  }
  return { sql: `BINARY ${col} IN (${placeholders})`, params: codes };
}

export function encodeLabForOapp(labcode) {
  const code = String(labcode || '').trim();
  if (!code) return '';
  return `7${code}`.slice(0, 5);
}

export function encodeXrayForOapp(xrycode) {
  const code = String(xrycode || '').trim();
  if (!code) return '';
  return `8${code}`.slice(0, 5);
}

export function encodePrcdForOapp(codeprcd) {
  const code = String(codeprcd || '').trim();
  if (!code) return '';
  return `2${code}`.slice(0, 5);
}

export function classifyOappCln(oappCln) {
  const s = String(oappCln || '').trim();
  if (s.length >= 2 && s.startsWith('7')) return 'LAB';
  if (s.length >= 2 && s.startsWith('8')) return 'XRAY';
  if (s.length >= 2 && s.startsWith('2')) return 'PRCD';
  return 'CLINIC';
}

export function timeStrToInt(timeStr) {
  if (timeStr === null || timeStr === undefined || timeStr === '') return 0;
  if (typeof timeStr === 'number') return timeStr;
  const clean = String(timeStr).replace(/[^0-9]/g, '');
  if (!clean) return 0;
  const hhmm = clean.length >= 4 ? clean.slice(0, 4) : clean.padStart(4, '0');
  return Number(hhmm);
}

export function intToTimeStr(num) {
  const n = Number(num || 0);
  if (!n || Number.isNaN(n)) return '';
  const s = String(n).padStart(4, '0');
  return `${s.slice(0, 2)}:${s.slice(2, 4)}`;
}

export function normalizeSqlTime(timeStr) {
  const m = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return '09:00:00';
  const hh = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  const ss = (m[3] || '00').padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function subtractMinutesFromTime(hhmm, mins) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  let total = Number(m[1]) * 60 + Number(m[2]) - Number(mins || 0);
  if (total < 0) total = 0;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function sanitizeTis620Text(str, maxLen = 90) {
  // Strip emoji / supplementary characters that fail in TIS-620 MariaDB columns
  const cleaned = String(str || '')
    .replace(/[\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.slice(0, maxLen);
}

export function buildAutoDescription({
  slotStartTime,
  noteTemplate,
  labTime,
  labFasting,
  xrayEnabled,
  xrayBeforeMins = 60,
  extraNote,
}) {
  const startDot = String(slotStartTime || '09:00').slice(0, 5).replace(':', '.');
  const parts = [];
  if (noteTemplate && noteTemplate.trim()) {
    parts.push(noteTemplate.trim());
  } else {
    parts.push(`นัดตรวจ ${startDot} (ตรงเวลา)`);
  }
  if (labTime) {
    const labDot = String(labTime).slice(0, 5).replace(':', '.');
    parts.push(`LAB ${labDot}${labFasting === 'fasting' ? '(งดอาหาร ดื่มน้ำเปล่าได้)' : ''}`);
  }
  if (xrayEnabled) {
    const xrayTime = subtractMinutesFromTime(slotStartTime, xrayBeforeMins);
    const xrayDot = xrayTime ? xrayTime.replace(':', '.') : '';
    parts.push(xrayDot ? `XRAY ${xrayDot}` : 'XRAY ก่อนตรวจ 1 ชม.');
  }
  if (extraNote && extraNote.trim()) {
    parts.push(extraNote.trim());
  }
  let full = sanitizeTis620Text(parts.join(' '), 90);
  if (full.length > 90) {
    // Compact fallback to fit 90 chars cleanly
    const compact = [`ตรวจ ${startDot}`];
    if (labTime) compact.push(`LAB ${String(labTime).slice(0, 5).replace(':', '.')}`);
    if (xrayEnabled) {
      const xt = subtractMinutesFromTime(slotStartTime, xrayBeforeMins).replace(':', '.');
      compact.push(`XRAY ${xt}`);
    }
    if (extraNote && extraNote.trim()) compact.push(extraNote.trim());
    full = sanitizeTis620Text(compact.join(' '), 90);
  }
  return full;
}

export function resolveOappDct({ nurseDct, doctorDct, doctorLcno, format = '4', explicitDct }) {
  if (explicitDct && String(explicitDct).trim()) {
    return String(explicitDct).trim().slice(0, 5);
  }
  const n = String(nurseDct || '').trim();
  const d = String(doctorDct || '').trim();
  const l = String(doctorLcno || '').trim();

  if (format === '5' && l) {
    return l.slice(0, 5);
  }
  if (n.length === 2 && d.length === 2) {
    return `${n}${d}`;
  }
  if (l) return l.slice(0, 5);
  if (d) return d.slice(0, 5);
  return n.slice(0, 5);
}

export function toYmd(dateVal) {
  if (!dateVal) return '';
  if (typeof dateVal === 'string') {
    const m = dateVal.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
  }
  const dt = dateVal instanceof Date ? dateVal : new Date(dateVal);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

export function getTodayYmd() {
  return toYmd(new Date());
}

const THAI_MONTHS_SHORT_BE = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export function formatThaiDateBe(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(ymd || '');
  const d = Number(m[3]);
  const mo = THAI_MONTHS_SHORT_BE[Number(m[2]) - 1] || m[2];
  const be = Number(m[1]) + 543;
  return `${d} ${mo} ${be}`;
}

export function getNowTimeInt() {
  const now = new Date();
  return now.getHours() * 100 + now.getMinutes();
}

/**
 * HI / Visual FoxPro SYS(2007) CRC-16/CCITT-FALSE
 * Polynomial: 0x1021, Init: 0xFFFF, MSB-first, unsigned 16-bit decimal string
 */
export function crc16Hi(str) {
  const s = String(str ?? '');
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= (s.charCodeAt(i) & 0xff) << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
  }
  return String(crc);
}
