import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit-table';
import { config, ROOT_DIR } from '../config/env.js';
import { DEFAULT_CLINIC_CONTACT_TEL, intToTimeStr, subtractMinutesFromTime, toYmd } from '../utils/hi-rules.js';

const FONT_BOLD = path.join(ROOT_DIR, 'assets', 'fonts', 'THSarabun Bold.ttf');
const FONT_REG = path.join(ROOT_DIR, 'assets', 'fonts', 'THSarabun.ttf');
const LOGO_PATH = path.join(ROOT_DIR, 'assets', 'img', 'logo-mini.png');

const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const THAI_DAYS_SHORT = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสฯ', 'ศุกร์', 'เสาร์'];

function parseYmdParts(ymd) {
  const s = toYmd(ymd);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  return {
    y,
    mo,
    d,
    be: y + 543,
    dayName: THAI_DAYS_SHORT[dt.getDay()] || '',
    shortDateBE: `${d} ${THAI_MONTHS_SHORT[mo - 1]} ${y + 543}`,
  };
}

function formatNowBangkok() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = t => parts.find(p => p.type === t)?.value || '00';
  const be = Number(get('year')) + 543;
  return `${Number(get('day'))}/${Number(get('month'))}/${be} ${get('hour')}:${get('minute')}`;
}

function parseTimeSortKey(val) {
  if (val === null || val === undefined || val === '') return 9999;
  if (typeof val === 'number') return val > 0 ? val : 9999;
  const s = String(val).trim();
  const m = s.match(/^(\d{1,2})[:.](\d{2})/);
  if (m) {
    const n = Number(m[1]) * 100 + Number(m[2]);
    return n > 0 ? n : 9999;
  }
  const num = Number(s);
  return Number.isFinite(num) && num > 0 ? num : 9999;
}

// ================= CLEAN UNIVERSAL VECTOR ICONS =================

function drawCalendarDayBadge(doc, x, y, w, h, dayName, setBold) {
  const red = '#b91c1c';
  const headerH = 22;
  doc.save();
  doc.lineWidth(2.4).roundedRect(x, y + 4, w, h - 4, 9).fillAndStroke('#ffffff', red);

  doc.save();
  doc.roundedRect(x, y + 4, w, h - 4, 9).clip();
  doc.rect(x, y + 4, w, headerH).fill(red);
  doc.restore();

  // Binder rings
  for (const rx of [x + w * 0.28, x + w * 0.72]) {
    doc.roundedRect(rx - 3.5, y - 1, 7, 13, 3).fill('#ffffff');
    doc.roundedRect(rx - 2.1, y + 0.3, 4.2, 10.4, 2).fill('#7f1d1d');
  }

  doc.fillColor('#ffffff');
  setBold(13).text('วัน', x, y + 5.5, { width: w, align: 'center', lineBreak: false });

  const fontSz = dayName.length >= 6 ? 21 : 25;
  doc.fillColor('#0f172a');
  setBold(fontSz).text(dayName || '-', x + 2, y + headerH + 11, {
    width: w - 4,
    align: 'center',
    lineBreak: false,
  });
  doc.restore();
}

function drawClockIcon(doc, cx, cy, r = 25) {
  const navy = '#0f2c59';
  doc.save();
  doc.lineWidth(3.2).circle(cx, cy, r).fillAndStroke('#ffffff', navy);
  doc.lineWidth(1.5).strokeColor('#64748b');
  doc.moveTo(cx, cy - r + 4).lineTo(cx, cy - r + 7.5).stroke();
  doc.moveTo(cx, cy + r - 7.5).lineTo(cx, cy + r - 4).stroke();
  doc.moveTo(cx - r + 4, cy).lineTo(cx - r + 7.5, cy).stroke();
  doc.moveTo(cx + r - 7.5, cy).lineTo(cx + r - 4, cy).stroke();
  doc.lineWidth(3).lineCap('round').strokeColor(navy);
  doc.moveTo(cx, cy).lineTo(cx, cy - r * 0.54).stroke();
  doc.moveTo(cx, cy).lineTo(cx + r * 0.44, cy + r * 0.26).stroke();
  doc.circle(cx, cy, 2.8).fill(navy);
  doc.restore();
}

function drawPhoneCircleIcon(doc, cx, cy) {
  const navy = '#0f2c59';
  doc.save();
  doc.circle(cx, cy, 9.5).fill(navy);
  doc.strokeColor('#ffffff').lineWidth(1.6).lineCap('round').lineJoin('round');
  doc.moveTo(cx - 3.2, cy - 3.6)
    .bezierCurveTo(cx - 4.5, cy - 0.8, cx - 0.8, cy + 4.1, cx + 3.2, cy + 3.6)
    .stroke();
  doc.circle(cx - 2.6, cy - 3.2, 1.3).fill('#ffffff');
  doc.circle(cx + 2.8, cy + 3.1, 1.3).fill('#ffffff');
  doc.restore();
}

function drawCheckBadge(doc, x, y, size = 13) {
  doc.save();
  doc.roundedRect(x, y, size, size, 3).fill('#15803d');
  doc.strokeColor('#ffffff').lineWidth(1.9).lineCap('round').lineJoin('round');
  doc.moveTo(x + size * 0.24, y + size * 0.52)
    .lineTo(x + size * 0.44, y + size * 0.72)
    .lineTo(x + size * 0.78, y + size * 0.28)
    .stroke();
  doc.restore();
}

function drawNoFoodDrinkIcon(doc, cx, cy, r = 15.5) {
  const navy = '#0f2c59';
  const red = '#dc2626';
  doc.save();
  doc.circle(cx, cy, r).fill('#ffffff');
  doc.fillColor(navy);
  doc.moveTo(cx - 8.5, cy + 1).lineTo(cx - 1, cy + 1)
    .bezierCurveTo(cx - 1, cy + 6.2, cx - 8.5, cy + 6.2, cx - 8.5, cy + 1).fill();
  doc.rect(cx + 1.8, cy - 4, 5.6, 9.5).fill(navy);
  doc.lineWidth(1.3).strokeColor(navy).moveTo(cx + 4.5, cy - 4).lineTo(cx + 6.8, cy - 7.5).stroke();
  doc.lineWidth(2.4).strokeColor(red).circle(cx, cy, r).stroke();
  doc.moveTo(cx - r * 0.7, cy - r * 0.7).lineTo(cx + r * 0.7, cy + r * 0.7).stroke();
  doc.restore();
}

function drawIdCardIcon(doc, x, y, w = 31, h = 21) {
  const navy = '#0f2c59';
  doc.save();
  doc.lineWidth(1.4).roundedRect(x, y, w, h, 3).fillAndStroke('#eff6ff', navy);
  doc.circle(x + 8.2, y + 7.5, 2.6).fill(navy);
  doc.moveTo(x + 4.4, y + 15.5)
    .bezierCurveTo(x + 4.4, y + 11.4, x + 12, y + 11.4, x + 12, y + 15.5)
    .closePath().fill(navy);
  doc.lineWidth(1.4).strokeColor(navy);
  doc.moveTo(x + 15, y + 7).lineTo(x + w - 4, y + 7).stroke();
  doc.moveTo(x + 15, y + 11).lineTo(x + w - 4, y + 11).stroke();
  doc.moveTo(x + 15, y + 15).lineTo(x + w - 8, y + 15).stroke();
  doc.restore();
}

function extractSlotStartTime(slotLabel, fallback = '') {
  const raw = String(slotLabel || '').trim();
  const m = raw.match(/(\d{1,2}[:.]\d{2})/);
  if (m) return m[1].replace(':', '.');
  return String(fallback || '').trim().replace(':', '.');
}

function subtractMinutesFromStepTime(rawTime, mins) {
  const raw = String(rawTime || '').trim();
  const m = raw.match(/^(\d{1,2})[:.](\d{2})/);
  if (!m) return '';
  const normalized = `${m[1].padStart(2, '0')}:${m[2]}`;
  return subtractMinutesFromTime(normalized, mins);
}

/**
 * Build chronologically sorted clinical step-by-step items (LAB -> X-RAY -> PRCD -> Clinic)
 */
function buildChronologicalSteps(page) {
  const steps = [];

  // LAB grouped by time
  if (page.labs && page.labs.length > 0) {
    const byTime = new Map();
    for (const l of page.labs) {
      const t = l.time || '';
      if (!byTime.has(t)) byTime.set(t, []);
      byTime.get(t).push(String(l.name || l.code || '').trim());
    }
    for (const [t, names] of byTime.entries()) {
      steps.push({
        kind: 'LAB',
        rawTime: t,
        sortTime: parseTimeSortKey(t),
        tie: 0,
        timeText: t ? `${t} น.` : 'LAB',
        badgeBg: '#fef3c7',
        badgeBorder: '#f59e0b',
        badgeColor: '#92400e',
        title: 'เจาะเลือด / ตรวจทางห้องปฏิบัติการ (LAB)',
        detail: names.filter(Boolean).join(', '),
      });
    }
  }

  // X-RAY grouped by time
  if (page.xrays && page.xrays.length > 0) {
    const byTime = new Map();
    for (const x of page.xrays) {
      const t = x.time || '';
      if (!byTime.has(t)) byTime.set(t, []);
      byTime.get(t).push(String(x.name || x.code || '').trim());
    }
    for (const [t, names] of byTime.entries()) {
      steps.push({
        kind: 'XRAY',
        rawTime: t,
        sortTime: parseTimeSortKey(t),
        tie: 1,
        timeText: t ? `${t} น.` : 'X-RAY',
        badgeBg: '#e0e7ff',
        badgeBorder: '#6366f1',
        badgeColor: '#3730a3',
        title: 'ตรวจเอกซเรย์ (X-RAY)',
        detail: names.filter(Boolean).join(', '),
      });
    }
  }

  // Procedures
  if (page.prcds && page.prcds.length > 0) {
    const names = page.prcds.map(p => String(p.name || p.code || '').trim()).filter(Boolean);
    const t = page.prcds[0]?.time || '';
    steps.push({
      kind: 'PRCD',
      rawTime: t,
      sortTime: parseTimeSortKey(t),
      tie: 2,
      timeText: t ? `${t} น.` : 'หัตถการ',
      badgeBg: '#f3e8ff',
      badgeBorder: '#a855f7',
      badgeColor: '#6b21a8',
      title: 'นัดทำหัตถการ',
      detail: names.join(', '),
    });
  }

  // Main clinic appointment(s)
  for (const item of page.items || []) {
    const tStr = item.futime ? intToTimeStr(item.futime) : '';
    const desc = String(item.dscrptn || '').trim();
    const noteTpl = String(page.noteTemplate || '').trim();
    let fullDetail = desc;
    if (noteTpl && !desc) {
      fullDetail = noteTpl;
    } else if (noteTpl && desc && !desc.includes(noteTpl) && !noteTpl.includes(desc)) {
      fullDetail = `${noteTpl} — ${desc}`;
    }
    const slotStartOnly = page.isSlot ? extractSlotStartTime(page.slotLabel, tStr) : '';
    const slotRangeNote = page.isSlot && slotStartOnly
      ? ` (เวลา ${slotStartOnly} น.)`
      : '';
    steps.push({
      kind: 'CLINIC',
      rawTime: tStr,
      sortTime: parseTimeSortKey(item.futime),
      tie: 3,
      timeText: tStr ? `${tStr} น.` : 'พบแพทย์',
      badgeBg: '#dcfce7',
      badgeBorder: '#16a34a',
      badgeColor: '#166534',
      title: `ตรวจที่ ${page.clinicName || 'คลินิก'}${slotRangeNote}`,
      detail: fullDetail || 'ตรวจติดตามอาการ / รับยาต่อเนื่อง',
    });
  }

  // Clinic 0 (เพิ่มเติม) — grouped by time so each note shows its time
  if (page.notes && page.notes.length > 0) {
    const byTime = new Map();
    for (const n of page.notes) {
      const t = String(n.time || '').trim();
      const detail = String(n.dscrptn || n.name || '').trim();
      if (!byTime.has(t)) byTime.set(t, []);
      if (detail) byTime.get(t).push(detail);
    }
    for (const [t, details] of byTime.entries()) {
      steps.push({
        kind: 'NOTE0',
        rawTime: '',
        sortTime: 99999,
        tie: 4,
        timeText: t ? `${t} น.` : 'เพิ่มเติม',
        badgeBg: '#e0f2fe',
        badgeBorder: '#0284c7',
        badgeColor: '#0369a1',
        title: 'เพิ่มเติม',
        detail: details.length ? details.join('\n') : 'รายละเอียดเพิ่มเติม',
      });
    }
  }

  steps.sort((a, b) => (a.sortTime - b.sortTime) || (a.tie - b.tie));

  return steps;
}

/**
 * Generates Universal Elderly-Friendly Appointment PDF Buffer (default: A4 Portrait; supports A5 Landscape)
 * Complete HIS data (HN, Name, Age, Rights, Doctor, Clinic, Chronological LAB/XRAY/PRCD/Clinic,
 * Fasting/Prep Checklist, Advice, Phone, Printer & Timestamp) in 1 clean top-half slip.
 */
export async function generateAppointmentPdfBuffer({
  hospital,
  patient,
  pages,
  advice = '',
  printerName = '-',
  pageSize = 'A4',
  registerBeforeMins = config.registerBeforeMins,
}) {
  const PAGE_W = 595.28;
  const SLIP_H = 841.89 / 2; // 420.94 pt (A5 Landscape slip height)
  const PAGE_H = pageSize === 'A4' ? 841.89 : SLIP_H; // 841.89 pt (A4 Portrait) or 420.94 pt (A5 Landscape)
  const formattedNow = formatNowBangkok();

  const hospName = hospital?.hi_hsp_nm
    ? `โรงพยาบาล${String(hospital.hi_hsp_nm).replace(/^โรงพยาบาล/, '').trim()}`
    : 'โรงพยาบาลวารินชำราบ';
  const chwName = hospital?.hi_chw_nm
    ? `จังหวัด${String(hospital.hi_chw_nm).replace(/^จังหวัด/, '').trim()}`
    : 'จังหวัดอุบลราชธานี';
  const defaultTelText = DEFAULT_CLINIC_CONTACT_TEL;

  const doc = new PDFDocument({
    margin: 0,
    size: [PAGE_W, PAGE_H],
    autoFirstPage: true,
    bufferPages: true,
  });

  const chunks = [];
  const donePromise = new Promise((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const hasFontBold = fs.existsSync(FONT_BOLD);
  const hasFontReg = fs.existsSync(FONT_REG);
  const hasLogo = fs.existsSync(LOGO_PATH);

  const setBold = (sz) => (hasFontBold ? doc.font(FONT_BOLD).fontSize(sz) : doc.fontSize(sz));
  const setReg = (sz) => (hasFontReg ? doc.font(FONT_REG).fontSize(sz) : setBold(sz));

  const NAVY = '#0f2c59';
  const CRIMSON = '#b91c1c';
  const INK = '#0f172a';
  const MUTED = '#334155';

  const pageList = pages && pages.length ? pages : [{ clinicName: '-', items: [], labs: [], xrays: [], prcds: [] }];

  for (let idx = 0; idx < pageList.length; idx++) {
    const page = pageList[idx];
    if (idx > 0) doc.addPage({ margin: 0, size: [PAGE_W, PAGE_H] });

    const mainItem = (page.items && page.items[0]) || {};
    const fallbackFudate = mainItem.fudate
      || page.fudate
      || page.labs?.[0]?.fudate
      || page.xrays?.[0]?.fudate
      || page.prcds?.[0]?.fudate;
    const dateInfo = parseYmdParts(fallbackFudate) || { dayName: '-', shortDateBE: '-' };
    const mainTimeStr = mainItem.futime
      ? intToTimeStr(mainItem.futime)
      : (page.labs?.[0]?.time || page.xrays?.[0]?.time || page.prcds?.[0]?.time || '-');
    const isIpd = Number(patient.an || 0) > 0;

    // Crisp white canvas
    doc.rect(0, 0, PAGE_W, PAGE_H).fill('#ffffff');

    // =========================================================================
    // 1. TOP HEADER BAR (y = 6 .. 42)
    // =========================================================================
    if (hasLogo) {
      doc.image(LOGO_PATH, 18, 7, { width: 34 });
    }
    doc.fillColor(NAVY);
    setBold(18).text(hospName, 58, 6, { width: 170, lineBreak: false });
    setBold(13.5).text(chwName, 58, 24, { width: 170, lineBreak: false });

    doc.save().strokeColor('#cbd5e1').lineWidth(1.1).moveTo(226, 10).lineTo(226, 40).stroke().restore();

    // Center title pill
    doc.roundedRect(236, 9, 152, 30, 8).fill(NAVY);
    doc.fillColor('#ffffff');
    setBold(20.5).text(isIpd ? 'ใบนัดผู้ป่วยใน' : 'ใบนัดรับบริการ', 236, 11.5, {
      width: 152,
      align: 'center',
      lineBreak: false,
    });

    // Right system badge
    if (page.isSlot) {
      doc.roundedRect(397, 8, 180, 32, 8).fillAndStroke('#dcfce7', '#15803d');
      doc.fillColor('#14532d');
      setBold(13).text('ระบบนัด : SLOT TIME', 399, 9.5, { width: 176, align: 'center', lineBreak: false });
      setBold(10.5).text('ระบบคิวตามช่วงเวลานัดหมาย', 399, 24.5, { width: 176, align: 'center', lineBreak: false });
    } else {
      doc.roundedRect(422, 10, 155, 28, 8).fillAndStroke('#dcfce7', '#86efac');
      doc.fillColor('#14532d');
      setBold(15.5).text('ระบบนัด : ปกติ', 422, 13.5, { width: 155, align: 'center', lineBreak: false });
    }

    // =========================================================================
    // 2. COMPLETE PATIENT & VISIT INFO CARD (3 ROWS: y = 45 .. 107, h = 62)
    // =========================================================================
    doc.roundedRect(18, 45, 559, 62, 8).fillAndStroke('#f1f5f9', '#cbd5e1');

    // Row 1: HN | Name | Age
    doc.fillColor(INK);
    setBold(16).text(`HN : ${patient.hn || '-'}`, 27, 46, { width: 118, lineBreak: false });
    doc.save().strokeColor('#cbd5e1').lineWidth(0.9)
      .moveTo(146, 48).lineTo(146, 63)
      .moveTo(426, 48).lineTo(426, 63)
      .stroke().restore();
    setBold(16).text(`ชื่อ-สกุล : ${patient.patientName || '-'}`, 155, 46, {
      width: 266,
      ellipsis: true,
      lineBreak: false,
    });
    setBold(16).text(`อายุ : ${patient.ageText || '-'}`, 435, 46, {
      width: 136,
      lineBreak: false,
    });

    doc.save().strokeColor('#cbd5e1').lineWidth(0.7).moveTo(26, 66).lineTo(569, 66).stroke().restore();

    // Row 2: Dedicated full-width Healthcare Right (pttypeName)
    doc.fillColor(NAVY);
    setBold(14.5).text('สิทธิการรักษา :', 27, 67.5, { continued: true, width: 542 });
    doc.fillColor(INK);
    setReg(14.5).text(`  ${patient.pttypeName || '-'}`, { ellipsis: true, lineBreak: false });

    doc.save().strokeColor('#cbd5e1').lineWidth(0.7).moveTo(26, 86).lineTo(569, 86).stroke().restore();

    // Row 3: Doctor | Visit Date
    doc.fillColor(NAVY);
    setBold(14.5).text('แพทย์ผู้นัด :', 27, 87.5, { continued: true, width: 345 });
    doc.fillColor(INK);
    setReg(14.5).text(`  ${page.doctorName || '-'}`, { ellipsis: true, lineBreak: false });

    const vstDateInfo = patient.vstdate ? parseYmdParts(patient.vstdate) : null;
    if (vstDateInfo) {
      doc.save().strokeColor('#cbd5e1').lineWidth(0.9).moveTo(378, 89).lineTo(378, 103).stroke().restore();
      doc.fillColor(NAVY);
      setBold(14).text('วันที่มารับบริการ :', 387, 88, { continued: true, width: 184 });
      doc.fillColor(INK);
      setReg(14).text(` ${vstDateInfo.shortDateBE}`, { lineBreak: false });
    }

    // =========================================================================
    // 3. HERO DATE & TIME BANNER — 25% VERTICAL HEIGHT (y = 112 .. 217, h = 105 pt)
    // =========================================================================
    const heroY = 112;
    const heroH = 105; // 25% of 420.94 pt A5 height!

    doc.save();
    doc.lineWidth(2.6).roundedRect(18, heroY, 559, heroH, 12).fillAndStroke('#fffbeb', CRIMSON);
    doc.roundedRect(18, heroY, 559, heroH, 12).clip();
    doc.rect(18, heroY, 11, heroH).fill(CRIMSON);
    doc.restore();

    // Left half: Big Day-of-week Calendar Badge + "วันนัดหมายครั้งต่อไป" + Extra-Bold Huge Date
    drawCalendarDayBadge(doc, 38, heroY + 14, 70, 76, dateInfo.dayName, setBold);
    doc.fillColor(CRIMSON);
    setBold(22).text('วันนัดหมายครั้งต่อไป', 118, heroY + 7, { width: 215, lineBreak: false });

    // Extra-bold (fill + heavy stroke) huge date for maximum elderly legibility
    doc.save();
    doc.fillColor(CRIMSON).strokeColor(CRIMSON).lineWidth(1.2);
    setBold(45).text(dateInfo.shortDateBE, 118, heroY + 34, {
      width: 215,
      lineBreak: false,
      fill: true,
      stroke: true,
    });
    doc.restore();

    // Vertical divider
    doc.save().strokeColor('#e2c98d').lineWidth(1.4).moveTo(334, heroY + 14).lineTo(334, heroY + heroH - 14).stroke().restore();

    // Build chronological clinical steps first so the Hero Time shows "มาลงทะเบียน" before the earliest step (LAB / X-RAY / PRCD / Clinic)
    const steps = buildChronologicalSteps(page);
    const firstStep = steps.find(s => s.kind !== 'NOTE0') || steps[0] || null;
    const regMins = Number.isFinite(Number(registerBeforeMins))
      ? Math.max(0, Math.round(Number(registerBeforeMins)))
      : 30;
    const heroStartOnly = page.isSlot
      ? (extractSlotStartTime(page.slotLabel, mainTimeStr) || String(mainTimeStr || '').replace(':', '.'))
      : String(mainTimeStr || '').replace(':', '.');
    const baseTimeForReg = firstStep?.rawTime || heroStartOnly;
    const regTime = regMins > 0 ? subtractMinutesFromStepTime(baseTimeForReg, regMins) : '';

    // Right half: Big Clock icon + Registration Time (or Appointment Time if regMins=0) + Extra-Bold Huge Time
    drawClockIcon(doc, 369, heroY + 54, 25);

    let heroTimeLabel = 'เวลานัดหมาย';
    let heroTimeText = `${heroStartOnly} น.`;

    if (regTime) {
      heroTimeText = `${regTime} น.`;
      heroTimeLabel = 'มาลงทะเบียน';
    } else if (firstStep && firstStep.kind === 'LAB' && firstStep.rawTime) {
      heroTimeLabel = 'เวลานัดหมายแรก (เจาะเลือด LAB)';
      heroTimeText = `${firstStep.rawTime} น.`;
    } else if (firstStep && firstStep.kind === 'XRAY' && firstStep.rawTime) {
      heroTimeLabel = 'เวลานัดหมายแรก (เอกซเรย์ X-RAY)';
      heroTimeText = `${firstStep.rawTime} น.`;
    } else if (firstStep && firstStep.kind === 'PRCD' && firstStep.rawTime) {
      heroTimeLabel = 'เวลานัดหมายแรก (หัตถการ)';
      heroTimeText = `${firstStep.rawTime} น.`;
    }

    const heroTimeLabelSz = heroTimeLabel.length > 16 ? 14.5 : 22;
    const heroTimeLabelY = heroTimeLabel.length > 16 ? heroY + 12 : heroY + 7;
    doc.fillColor(NAVY);
    setBold(heroTimeLabelSz).text(heroTimeLabel, 404, heroTimeLabelY, { width: 170, lineBreak: false });

    const heroTimeFontSz = heroTimeText.length > 10 ? 30 : 46;
    const heroTimeY = heroTimeText.length > 10 ? heroY + 40 : heroY + 33;
    doc.save();
    doc.fillColor(CRIMSON).strokeColor(CRIMSON).lineWidth(1.3);
    setBold(heroTimeFontSz).text(heroTimeText, 404, heroTimeY, {
      width: 170,
      lineBreak: false,
      fill: true,
      stroke: true,
    });
    doc.restore();
    doc.roundedRect(404, heroY + heroH - 16, 154, 4.5, 2.2).fill(CRIMSON);

    // =========================================================================
    // 4. MAIN 2-COLUMN SECTION (y = 222 .. 374, height 152 pt)
    // =========================================================================

    // --- LEFT CARD: CLINIC & STEP-BY-STEP CHRONOLOGICAL SCHEDULE (x=18..366) ---
    const leftX = 18;
    const leftY = 222;
    const leftW = 348;
    const leftH = 152;
    const hdrH = 26;

    doc.save();
    doc.lineWidth(1.1).roundedRect(leftX, leftY, leftW, leftH, 10).fillAndStroke('#ffffff', '#94a3b8');
    doc.roundedRect(leftX, leftY, leftW, leftH, 10).clip();
    doc.rect(leftX, leftY, leftW, hdrH).fill('#dbeafe');
    doc.restore();

    doc.fillColor(NAVY);
    setBold(17.5).text(`คลินิก : ${page.clinicName || '-'}`, leftX + 12, leftY + 1.5, {
      width: leftW - 24,
      ellipsis: true,
      lineBreak: false,
    });

    // Step-by-step chronological schedule — auto-sized larger text to fill the left box cleanly
    const bodyTop = leftY + hdrH + 6;
    const bodyBottom = leftY + leftH - 5;
    const availBodyH = bodyBottom - bodyTop;

    // Pick generous starting sizes based on step count, then auto-shrink slightly only if needed
    let titleSz = steps.length <= 1 ? 18 : steps.length === 2 ? 16.5 : steps.length === 3 ? 15.5 : 14;
    let detailSz = steps.length <= 1 ? 17 : steps.length === 2 ? 15.5 : steps.length === 3 ? 15 : 13.5;
    let pillW = steps.length <= 2 ? 68 : steps.length === 3 ? 65 : 62;
    let pillH = steps.length <= 2 ? 22 : steps.length === 3 ? 21 : 19;
    let pillFontSz = steps.length <= 2 ? 15 : steps.length === 3 ? 14.5 : 13.5;
    let circleR = steps.length <= 2 ? 10 : steps.length === 3 ? 9.5 : 8.5;
    const textX = leftX + 30 + pillW + 6;
    const textW = leftX + leftW - textX - 9;

    // Auto-verify total height fits inside availBodyH (measuring ACTUAL wrapped title + detail height!)
    const measureStepsTotal = (tSz, dSz, gap) => {
      let sum = 0;
      const heights = [];
      for (const st of steps) {
        setBold(tSz);
        const th = doc.heightOfString(st.title, { width: textW, lineGap: -2.5 });
        setReg(dSz);
        const dh = doc.heightOfString(st.detail, { width: textW, lineGap: -2.5 });
        const titleOffset = th + 1;
        const rowH = Math.max(pillH + 2, titleOffset + dh);
        heights.push({ rowH, titleOffset, th, dh });
        sum += rowH;
      }
      return { total: sum + gap * Math.max(0, steps.length - 1), heights };
    };

    let stepGap = 6;
    let layout = measureStepsTotal(titleSz, detailSz, stepGap);
    for (let k = 0; k < 12 && layout.total > availBodyH; k++) {
      titleSz = Math.max(11, titleSz - 0.5);
      detailSz = Math.max(10.5, detailSz - 0.5);
      if (steps.length >= 4) {
        pillH = Math.max(16, pillH - 0.5);
        pillFontSz = Math.max(12.5, pillFontSz - 0.3);
        circleR = Math.max(7.5, circleR - 0.25);
      }
      stepGap = Math.max(2, stepGap - 0.5);
      layout = measureStepsTotal(titleSz, detailSz, stepGap);
    }

    // Distribute extra vertical breathing room cleanly when there's spare space
    const extraSpace = Math.max(0, availBodyH - layout.total);
    if (steps.length > 1) {
      stepGap += Math.min(10, Math.floor(extraSpace / steps.length));
    }
    let curY = bodyTop + (steps.length === 1 ? Math.min(14, Math.floor(extraSpace * 0.25)) : Math.min(6, Math.floor(extraSpace * 0.15)));

    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      const info = layout.heights[i];
      if (curY + 20 > bodyBottom) {
        doc.fillColor(MUTED);
        setBold(12.5).text(`... และอีก ${steps.length - i} รายการ`, leftX + 12, curY, {
          width: leftW - 24,
          lineBreak: false,
        });
        break;
      }

      // Step number circle
      doc.circle(leftX + 16, curY + pillH / 2, circleR).fill(NAVY);
      doc.fillColor('#ffffff');
      setBold(circleR >= 9.5 ? 13 : 12).text(String(i + 1), leftX + 16 - circleR, curY + pillH / 2 - (circleR >= 9.5 ? 8 : 7.5), {
        width: circleR * 2,
        align: 'center',
        lineBreak: false,
      });

      // Bold Time badge pill
      doc.save();
      doc.lineWidth(1.6).roundedRect(leftX + 29, curY, pillW, pillH, 5).fillAndStroke(st.badgeBg, st.badgeBorder);
      doc.fillColor(st.badgeColor).strokeColor(st.badgeColor).lineWidth(0.55);
      setBold(pillFontSz).text(st.timeText, leftX + 29, curY + (pillH - pillFontSz) / 2 - 2.5, {
        width: pillW,
        align: 'center',
        lineBreak: false,
        fill: true,
        stroke: true,
      });
      doc.restore();

      // Step title (cleanly wrapped) + full wrapped detail below it
      doc.fillColor(NAVY);
      setBold(titleSz).text(st.title, textX, curY - 2, {
        width: textW,
        lineGap: -2.5,
      });

      const detailY = curY - 2 + info.titleOffset;
      const maxDetailH = Math.max(15, bodyBottom - detailY);
      doc.fillColor(INK);
      setReg(detailSz).text(st.detail, textX, detailY, {
        width: textW,
        height: Math.min(info.dh + 3, maxDetailH),
        lineGap: -2.5,
      });

      curY += info.rowH + stepGap;

      if (i < steps.length - 1 && curY < bodyBottom - 8) {
        doc.save().strokeColor('#e2e8f0').lineWidth(0.7)
          .moveTo(leftX + 12, curY - stepGap / 2).lineTo(leftX + leftW - 12, curY - stepGap / 2).stroke().restore();
      }
    }

    // --- RIGHT CARD: "เตรียมตัวมารับบริการ / คำแนะนำ" (x=374..577, y=222..374) ---
    const cardX = 374;
    const cardY = 222;
    const cardW = 203;
    const cardH = 152;

    doc.save();
    doc.lineWidth(1.1).roundedRect(cardX, cardY, cardW, cardH, 10).fillAndStroke('#ffffff', '#94a3b8');
    doc.roundedRect(cardX, cardY, cardW, cardH, 10).clip();
    doc.rect(cardX, cardY, cardW, hdrH).fill(NAVY);
    doc.restore();

    doc.fillColor('#ffffff');
    setBold(16).text('เตรียมตัวมารับบริการ', cardX, cardY + 2, {
      width: cardW,
      align: 'center',
      lineBreak: false,
    });

    const combinedDesc = [
      ...(page.items || []).map(i => i.dscrptn || ''),
      ...(page.labs || []).map(l => l.name || ''),
      ...(page.notes || []).map(n => n.dscrptn || n.name || ''),
      page.printInstruction || '',
    ].join(' ');
    const isFasting = (combinedDesc.includes('งดอาหาร') || combinedDesc.includes('งดน้ำ')) && !combinedDesc.includes('ไม่ต้องงด');
    const isNonFasting = combinedDesc.includes('ไม่ต้องงด');

    const padX = 7;
    const innerX = cardX + padX;
    const innerW = cardW - padX * 2;
    let prepY = cardY + hdrH + 5;

    // 1. Top Box (อันดับแรก): ID Card & Appointment Slip
    const idBoxH = 28;
    doc.roundedRect(innerX, prepY, innerW, idBoxH, 6).fillAndStroke('#f8fafc', '#cbd5e1');
    drawCheckBadge(doc, innerX + 6, prepY + 8, 12);
    doc.fillColor(INK);
    setBold(12.5).text('นำบัตรประชาชนและ\nใบนัดมาด้วยทุกครั้ง', innerX + 22, prepY + 0.5, {
      width: innerW - 54,
      lineGap: -3.5,
    });
    drawIdCardIcon(doc, innerX + innerW - 32, prepY + 5, 26, 17);
    prepY += idBoxH + 4;

    // 2. Fasting / Non-fasting Highlight Box (if applicable)
    if (isFasting) {
      const bannerH = 28;
      doc.roundedRect(innerX, prepY, innerW, bannerH, 6).fillAndStroke('#fef2f2', '#fca5a5');
      drawCheckBadge(doc, innerX + 6, prepY + 8, 12);
      doc.fillColor(CRIMSON);
      setBold(13).text('งดอาหาร ดื่มน้ำเปล่าได้\nก่อนมารับบริการ', innerX + 22, prepY + 0.5, {
        width: innerW - 55,
        lineGap: -3.5,
      });
      drawNoFoodDrinkIcon(doc, innerX + innerW - 18, prepY + bannerH / 2, 12);
      prepY += bannerH + 3;
    } else if (isNonFasting) {
      const bannerH = 28;
      doc.roundedRect(innerX, prepY, innerW, bannerH, 6).fillAndStroke('#f0fdf4', '#86efac');
      drawCheckBadge(doc, innerX + 6, prepY + 8, 12);
      doc.fillColor('#14532d');
      setBold(13).text('ไม่ต้องงดอาหาร\nก่อนมารับบริการ', innerX + 22, prepY + 0.5, {
        width: innerW - 26,
        lineGap: -3.5,
      });
      prepY += bannerH + 3;
    }

    // 4. Bottom Box (ล่างสุด): Arrive On Time Notice
    const onTimeBoxH = 29;
    const onTimeBoxY = cardY + cardH - onTimeBoxH - 4;
    doc.roundedRect(innerX, onTimeBoxY, innerW, onTimeBoxH, 6).fillAndStroke('#f0f9ff', '#bae6fd');
    drawCheckBadge(doc, innerX + 6, onTimeBoxY + 8.5, 12);
    doc.fillColor(NAVY);
    setBold(13).text('กรุณามาตรงเวลานัดหมาย\nเพื่อความสะดวกรวดเร็ว', innerX + 22, onTimeBoxY + 0.5, {
      width: innerW - 26,
      lineGap: -3.5,
    });

    // 3. Middle Checklist Items: LAB/X-RAY times + FULL print_instruction (คำแนะนำเพิ่มเติมสำหรับใบนัด A5) + visitadvice
    const midItems = [];
    const timeParts = [];
    if (page.labs && page.labs.length > 0 && page.labs[0].time) {
      timeParts.push(`LAB ${page.labs[0].time} น.`);
    }
    if (page.xrays && page.xrays.length > 0 && page.xrays[0].time) {
      timeParts.push(`X-RAY ${page.xrays[0].time} น.`);
    }
    if (timeParts.length > 0) {
      midItems.push({ bold: true, size: 12.5, text: timeParts.join('  |  ') });
    }

    const cleanPrintInstr = String(page.printInstruction || '').replace(/(\r\n|\n|\r)/g, ' ').trim();
    if (cleanPrintInstr) {
      midItems.push({ bold: false, size: 11.5, text: cleanPrintInstr });
    }

    const cleanAdvice = String(advice || '').replace(/(\r\n|\n|\r)/g, ' ').trim();
    if (cleanAdvice) {
      midItems.push({ bold: false, size: 11.5, text: cleanAdvice });
    }

    if (!midItems.length) {
      midItems.push({ bold: false, size: 12.5, text: 'ยื่นใบนัดที่จุดลงทะเบียนก่อนเวลาตรวจ' });
    }

    const midMaxY = onTimeBoxY - 2;
    const midTextW = innerW - 18;
    const midLineGap = -2.5;
    let midY = prepY;

    // Auto-scale font size until EVERY line of print_instruction + advice fits completely with zero clipping
    let fontDelta = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      let totalH = 0;
      for (const mi of midItems) {
        const sz = Math.max(8.5, mi.size - fontDelta);
        (mi.bold ? setBold : setReg)(sz);
        totalH += doc.heightOfString(mi.text, { width: midTextW, lineGap: midLineGap }) + 2;
      }
      if (totalH <= (midMaxY - prepY)) break;
      fontDelta += 0.5;
    }

    for (const mi of midItems) {
      if (midY + 8 > midMaxY) break;
      const sz = Math.max(8.5, mi.size - fontDelta);
      drawCheckBadge(doc, innerX + 3, midY + 2, 10.5);
      doc.fillColor(mi.bold ? INK : MUTED);
      (mi.bold ? setBold : setReg)(sz);
      const h = doc.heightOfString(mi.text, { width: midTextW, lineGap: midLineGap });
      doc.text(mi.text, innerX + 17, midY, {
        width: midTextW,
        lineGap: midLineGap,
      });
      midY += h + 2;
    }

    // =========================================================================
    // 5. FOOTER BAR — PHONE, PRINTER/RECORDER, TIMESTAMP & BOTTOM NOTICE
    // =========================================================================
    const pageTelText = String(page.contactTel || '').trim() || defaultTelText;
    const telFullStr = `สอบถามเพิ่มเติม : ${pageTelText}`;
    setBold(14.5);
    const telPillW = Math.min(315, Math.max(240, Math.ceil(doc.widthOfString(telFullStr)) + 40));
    doc.roundedRect(18, 378, telPillW, 22, 11).fillAndStroke('#e0effa', '#93c5fd');
    drawPhoneCircleIcon(doc, 30, 389);
    doc.fillColor(NAVY);
    setBold(14.5).text(telFullStr, 45, 379.5, { width: telPillW - 34, ellipsis: true, lineBreak: false });

    const metaParts = [];
    if (printerName && printerName !== '-') metaParts.push(`ผู้พิมพ์ : ${printerName}`);
    metaParts.push(`วันที่พิมพ์ : ${formattedNow}`);
    const metaX = 18 + telPillW + 8;
    const metaW = Math.max(120, PAGE_W - 18 - metaX);
    doc.fillColor(MUTED);
    setReg(12).text(metaParts.join('  |  '), metaX, 382, {
      width: metaW,
      align: 'right',
      ellipsis: true,
      lineBreak: false,
    });

    // Bottom-most centered notice
    doc.fillColor(NAVY);
    setBold(12.5).text(
      '*กรุณามาตรงเวลานัด เพื่อความสะดวกและรักษาสิทธิ์การรับบริการของท่าน*',
      18,
      SLIP_H - 19,
      { width: PAGE_W - 36, align: 'center', lineBreak: false }
    );
  }

  doc.end();
  return donePromise;
}
