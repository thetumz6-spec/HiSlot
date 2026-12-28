import { config } from '../config/env.js';
import { query } from '../db/pool.js';
import { DEFAULT_CLINIC_CONTACT_TEL, getTodayYmd, intToTimeStr, toYmd } from '../utils/hi-rules.js';

const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const THAI_DAYS_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

let memTokenCache = {
  date: '',
  token: '',
  key: '',
};

export function clearMorpromTokenCache() {
  memTokenCache = { date: '', token: '', key: '' };
}

function formatThaiFullDayDate(ymd) {
  const s = toYmd(ymd);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return s || '-';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  const dayName = THAI_DAYS_FULL[dt.getDay()] || '';
  return `วัน${dayName}ที่ ${d} ${THAI_MONTHS_SHORT[mo - 1]} ${y + 543}`;
}

function buildTokenUrl(cfg) {
  const params = new URLSearchParams({
    Action: 'get_moph_access_token',
    user: cfg.user,
    password_hash: cfg.passwordHash,
    hospital_code: cfg.hospitalCode,
  });
  const base = String(cfg.tokenApiUrl || '').replace(/\?+$/, '');
  return `${base}?${params.toString()}`;
}

async function fetchFreshMorpromToken(cfg) {
  const url = buildTokenUrl(cfg);
  const res = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(12000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // plain text token fallback
  }
  const token = json?.info || json?.token || json?.access_token || (typeof text === 'string' && text.length > 20 && !text.startsWith('<') ? text.trim() : '');
  if (!res.ok || !token) {
    throw new Error(`ขอ Token หมอพร้อมไม่สำเร็จ (HTTP ${res.status}): ${text.slice(0, 180)}`);
  }
  return String(token).trim();
}

async function loadHiSetupCredentials(user) {
  if (!user) return null;
  try {
    const rows = await query(
      `SELECT DATE_FORMAT(cdate, '%Y-%m-%d') AS cdate, values4, values5
       FROM hi_setup
       WHERE common_code = 'API_USER_VACCINE' AND value1 = ?
       LIMIT 1`,
      [user]
    );
    if (!rows.length) return null;
    return {
      cdate: rows[0].cdate || '',
      passwordHash: String(rows[0].values4 || '').trim(),
      token: String(rows[0].values5 || '').trim(),
    };
  } catch {
    // hi_setup table may not exist in this DB — ignore silently
    return null;
  }
}

async function getMorpromToken(cfg, forceRefresh = false) {
  const today = getTodayYmd();
  const credKey = `${cfg.tokenApiUrl}|${cfg.user}|${cfg.hospitalCode}`;

  if (!forceRefresh && memTokenCache.token && memTokenCache.date === today && memTokenCache.key === credKey) {
    return memTokenCache.token;
  }

  // Check hi_setup table (API_USER_VACCINE) for today's cached token & fallback password_hash (values4)
  const hiCred = await loadHiSetupCredentials(cfg.user);
  if (!forceRefresh && hiCred && hiCred.cdate === today && hiCred.token) {
    memTokenCache = { date: today, token: hiCred.token, key: credKey };
    return memTokenCache.token;
  }

  const effectiveCfg = {
    ...cfg,
    passwordHash: cfg.passwordHash || hiCred?.passwordHash || '',
  };
  if (!effectiveCfg.tokenApiUrl || !effectiveCfg.user || !effectiveCfg.passwordHash) {
    throw new Error('ยังตั้งค่า LINE หมอพร้อมไม่ครบถ้วน (ไม่พบ Password Hash ใน .env หรือ hi_setup)');
  }

  const freshToken = await fetchFreshMorpromToken(effectiveCfg);
  memTokenCache = { date: today, token: freshToken, key: credKey };

  // Optional: persist back to hi_setup if table exists
  if (cfg.user) {
    try {
      await query(
        `UPDATE hi_setup SET values5 = ?, cdate = ? WHERE common_code = 'API_USER_VACCINE' AND value1 = ?`,
        [freshToken, today, cfg.user]
      );
    } catch {
      // ignore if table does not exist
    }
  }

  return freshToken;
}

function extractStartHhmm(val) {
  const m = String(val || '').match(/(\d{1,2})[:.](\d{2})/);
  if (!m) return '';
  return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
}

function subtractMinutesHhmm(timeStr, mins) {
  const m = String(timeStr || '').match(/(\d{1,2})[:.](\d{2})/);
  if (!m) return '';
  const total = Number(m[1]) * 60 + Number(m[2]) - Math.max(0, Number(mins || 0));
  const clamped = Math.max(0, total);
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Build LINE Flex Bubble adapted for Hospital Appointment Notification (NO footer URL / NO QR)
 */
export function buildAppointmentFlexMessage(payload, cfg = config.morprom) {
  const hospName = payload.hospName || cfg.hospName || 'โรงพยาบาลวารินชำราบ';
  const clinicName = payload.clinicName || 'คลินิกนัดตรวจ';
  const hn = payload.hn || '-';
  const fullName = payload.fullName || '-';
  const pttypeName = payload.pttypeName || '';
  const doctorName = payload.doctorName || '';
  const isSlot = Boolean(payload.isSlot);
  const fudateText = formatThaiFullDayDate(payload.fudate);
  const telText = String(payload.tel || '').trim() || DEFAULT_CLINIC_CONTACT_TEL;

  // Determine earliest arrival time & step list (LAB -> X-RAY -> Clinic)
  const steps = [];
  if (Array.isArray(payload.labs) && payload.labs.length > 0) {
    const labTime = payload.labTime || payload.labs[0]?.time || '07:00';
    const labNames = payload.labs.map(l => l.name || l.labname || l.code).filter(Boolean).join(', ');
    steps.push({
      sort: Number(String(labTime).replace(/[:.]/g, '')) || 700,
      rawTime: extractStartHhmm(labTime) || '07:00',
      time: `${labTime} น.`,
      label: `เจาะเลือด (LAB): ${labNames || 'ตามรายการสั่งตรวจ'}`,
      color: '#b45309',
    });
  }
  if (Array.isArray(payload.xrays) && payload.xrays.length > 0) {
    const xrTime = payload.xrayTime || payload.xrays[0]?.time || '08:00';
    const xrNames = payload.xrays.map(x => x.name || x.xryname || x.code).filter(Boolean).join(', ');
    steps.push({
      sort: Number(String(xrTime).replace(/[:.]/g, '')) || 800,
      rawTime: extractStartHhmm(xrTime) || '08:00',
      time: `${xrTime} น.`,
      label: `เอกซเรย์ (X-RAY): ${xrNames || 'ตามรายการสั่งตรวจ'}`,
      color: '#3730a3',
    });
  }
  const mainStartHhmm = extractStartHhmm(payload.slotLabel) || intToTimeStr(payload.futime) || extractStartHhmm(payload.futimeStr) || '09:00';
  const mainTimeStr = payload.slotLabel
    ? `${String(payload.slotLabel).replace(/\s*-\s*/g, ' - ')} น.`
    : `${mainStartHhmm} น.`;
  const mainSort = Number(payload.futime || 900);
  steps.push({
    sort: mainSort,
    rawTime: mainStartHhmm,
    time: mainTimeStr,
    label: `พบแพทย์: ${clinicName}`,
    color: '#15803d',
  });
  steps.sort((a, b) => a.sort - b.sort);

  const regMinsRaw = payload.registerBeforeMins !== undefined ? payload.registerBeforeMins : config.registerBeforeMins;
  const regMins = Number.isFinite(Number(regMinsRaw)) ? Math.max(0, Math.round(Number(regMinsRaw))) : 30;
  const earliestRawTime = steps[0]?.rawTime || mainStartHhmm;
  const regTime = regMins > 0 ? subtractMinutesHhmm(earliestRawTime, regMins) : '';

  const heroTimeLabel = regTime ? 'มาลงทะเบียน' : (steps.length > 1 ? 'เวลานัดหมายแรก' : 'เวลานัดหมาย');
  const heroTimeDisplay = regTime ? `${regTime} น.` : (steps[0]?.time || mainTimeStr);

  // Append clinic 0 (เพิ่มเติม) after calculating earliest arrival time
  const clinic0Items = Array.isArray(payload.notes)
    ? payload.notes
        .map(n => ({
          text: String(n?.dscrptn || n?.name || (typeof n === 'string' ? n : '')).trim(),
          time: String(n?.time || '').trim(),
        }))
        .filter(n => n.text)
    : [];
  const clinic0Notes = clinic0Items.map(n => n.text);
  if (clinic0Items.length > 0) {
    const byTime = new Map();
    for (const item of clinic0Items) {
      if (!byTime.has(item.time)) byTime.set(item.time, []);
      byTime.get(item.time).push(item.text);
    }
    for (const [t, texts] of byTime.entries()) {
      steps.push({
        sort: 99999,
        rawTime: '',
        time: t ? `${t} น.` : 'เพิ่มเติม',
        label: `เพิ่มเติม: ${texts.join(' / ')}`,
        color: '#0369a1',
      });
    }
  }

  const descAll = `${payload.dscrptn || ''} ${clinic0Notes.join(' ')} ${payload.printInstruction || ''}`;
  const isFasting = (descAll.includes('งดอาหาร') || descAll.includes('งดน้ำ')) && !descAll.includes('ไม่ต้องงด');
  const isNonFasting = descAll.includes('ไม่ต้องงด');

  const bodyContents = [
    {
      type: 'text',
      text: isSlot ? 'ใบนัดรับบริการ (SLOT TIME)' : 'ใบนัดรับบริการ',
      weight: 'bold',
      size: 'md',
      color: '#0f2c59',
      align: 'center',
      wrap: true,
    },
    {
      type: 'text',
      text: clinicName,
      weight: 'bold',
      size: 'xl',
      color: '#15803d',
      align: 'center',
      wrap: true,
    },
    {
      type: 'separator',
      color: '#cbd5e1',
    },
    {
      type: 'text',
      text: `HN ${hn}  |  ${fullName}`,
      weight: 'bold',
      size: 'md',
      color: '#0f172a',
      align: 'center',
      wrap: true,
    },
  ];

  if (pttypeName) {
    bodyContents.push({
      type: 'text',
      text: `สิทธิ: ${pttypeName}`,
      size: 'xs',
      color: '#475569',
      align: 'center',
      wrap: true,
    });
  }
  if (doctorName && doctorName !== '-') {
    bodyContents.push({
      type: 'text',
      text: `แพทย์ผู้นัด: ${doctorName}`,
      size: 'xs',
      color: '#475569',
      align: 'center',
      wrap: true,
    });
  }

  // Highlighted Date & Time Card
  bodyContents.push({
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#fffbeb',
    borderColor: '#b91c1c',
    borderWidth: '2px',
    cornerRadius: '10px',
    paddingAll: '12px',
    margin: 'md',
    spacing: 'xs',
    contents: [
      {
        type: 'text',
        text: 'วันนัดหมายครั้งต่อไป',
        weight: 'bold',
        size: 'md',
        color: '#b91c1c',
        align: 'center',
      },
      {
        type: 'text',
        text: fudateText,
        weight: 'bold',
        size: 'xl',
        color: '#b91c1c',
        align: 'center',
        wrap: true,
      },
      {
        type: 'separator',
        color: '#e2c98d',
        margin: 'sm',
      },
      {
        type: 'text',
        text: heroTimeLabel,
        weight: 'bold',
        size: 'md',
        color: '#0f2c59',
        align: 'center',
        margin: 'sm',
      },
      {
        type: 'text',
        text: heroTimeDisplay,
        weight: 'bold',
        size: 'xxl',
        color: '#b91c1c',
        align: 'center',
        wrap: true,
      },
    ],
  });

  // Chronological Step-by-Step Schedule
  bodyContents.push({
    type: 'box',
    layout: 'vertical',
    margin: 'md',
    spacing: 'xs',
    contents: [
      {
        type: 'text',
        text: 'ลำดับขั้นตอนในวันนัด',
        weight: 'bold',
        size: 'sm',
        color: '#0f2c59',
      },
      ...steps.map((st, idx) => ({
        type: 'text',
        text: `${idx + 1}. [${st.time}] ${st.label}`,
        size: 'sm',
        color: st.color,
        weight: 'bold',
        wrap: true,
      })),
    ],
  });

  // Preparation & Notes Box
  const prepLines = [];
  prepLines.push('• นำบัตรประชาชนและใบนัดมาด้วยทุกครั้ง');
  if (isFasting) {
    prepLines.push('• งดอาหาร ดื่มน้ำเปล่าได้ก่อนมารับบริการ');
  } else if (isNonFasting) {
    prepLines.push('• ไม่ต้องงดอาหารก่อนมารับบริการ');
  }
  if (payload.dscrptn) {
    prepLines.push(`• ${payload.dscrptn}`);
  }
  if (payload.printInstruction && !String(payload.dscrptn || '').includes(payload.printInstruction)) {
    prepLines.push(`• ${payload.printInstruction}`);
  }
  prepLines.push('• กรุณามาตรงเวลานัดหมาย เพื่อความสะดวกรวดเร็ว');

  bodyContents.push({
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#f1f5f9',
    cornerRadius: '8px',
    paddingAll: '10px',
    margin: 'md',
    spacing: 'xs',
    contents: [
      {
        type: 'text',
        text: 'การเตรียมตัวมารับบริการ',
        weight: 'bold',
        size: 'sm',
        color: '#0f2c59',
      },
      ...prepLines.map(line => {
        const isFastLine = (line.includes('งดอาหาร') || line.includes('งดน้ำ')) && !line.includes('ไม่ต้องงด');
        return {
          type: 'text',
          text: line,
          size: 'xs',
          color: isFastLine ? '#b91c1c' : '#334155',
          weight: isFastLine ? 'bold' : 'regular',
          wrap: true,
        };
      }),
    ],
  });

  // Footer Notice inside body (NO trailing URL button)
  bodyContents.push(
    {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#e0effa',
      cornerRadius: '8px',
      paddingAll: '8px',
      margin: 'md',
      contents: [
        {
          type: 'text',
          text: `สอบถามเพิ่มเติม : ${telText}`,
          weight: 'bold',
          size: 'xs',
          color: '#0f2c59',
          align: 'center',
          wrap: true,
        },
      ],
    },
    {
      type: 'text',
      text: '*กรุณามาตรงเวลานัด เพื่อความสะดวกและรักษาสิทธิ์การรับบริการของท่าน*',
      weight: 'bold',
      size: 'xxs',
      color: '#0f2c59',
      align: 'center',
      margin: 'sm',
      wrap: true,
    },
    {
      type: 'text',
      text: hospName,
      size: 'xxs',
      color: '#64748b',
      align: 'center',
      wrap: true,
    }
  );

  const bubble = {
    type: 'bubble',
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      backgroundColor: '#ffffff',
      contents: bodyContents,
    },
  };

  if (cfg.logoUrl && String(cfg.logoUrl).trim()) {
    bubble.hero = {
      type: 'image',
      url: String(cfg.logoUrl).trim(),
      size: 'full',
      aspectRatio: '80:15',
      aspectMode: 'cover',
    };
  }

  return {
    type: 'flex',
    altText: `แจ้งเตือนนัดหมาย ${hospName} — ${fudateText} ${heroTimeLabel} ${heroTimeDisplay}`,
    contents: bubble,
  };
}

/**
 * Send Appointment Notification to LINE หมอพร้อม (MOPH Send-Now API)
 * No footer URL button.
 */
export async function sendAppointmentMorpromNotify(payload, customCfg = null) {
  const cfg = customCfg ? { ...config.morprom, ...customCfg } : config.morprom;
  const cid = String(payload.cid || '').replace(/\D/g, '');
  if (cid.length !== 13) {
    return { ok: false, skipped: true, reason: 'เลขบัตรประชาชน (CID) ไม่ครบ 13 หลัก' };
  }
  if (!cfg.sendUrl || !cfg.user) {
    return { ok: false, skipped: true, reason: 'ยังตั้งค่า LINE หมอพร้อมไม่ครบถ้วน (กรุณาระบุ Send URL และ MOPH User)' };
  }

  const flexMsg = buildAppointmentFlexMessage(payload, cfg);
  const bodyJson = JSON.stringify({
    datas: [cid],
    messages: [flexMsg],
  });

  let token = await getMorpromToken(cfg, false);
  let res = await fetch(cfg.sendUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: bodyJson,
    signal: AbortSignal.timeout(15000),
  });

  // If 401 unauthorized, refresh token once and retry
  if (res.status === 401) {
    token = await getMorpromToken(cfg, true);
    res = await fetch(cfg.sendUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: bodyJson,
      signal: AbortSignal.timeout(15000),
    });
  }

  const respText = await res.text();
  let respData = respText;
  try {
    respData = JSON.parse(respText);
  } catch {
    // keep raw text
  }

  if (!res.ok) {
    throw new Error(`ส่ง LINE หมอพร้อมไม่สำเร็จ (HTTP ${res.status}): ${respText.slice(0, 220)}`);
  }

  return { ok: true, status: res.status, data: respData };
}
