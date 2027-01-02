import { api, escapeHtml, showToast, formatThaiDate } from '../api.js';

function fmtNum(n) {
  return Number(n || 0).toLocaleString('th-TH');
}

function fmtDec(n) {
  return Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function niceMax(val) {
  if (!val || val <= 0) return 10;
  const exp = Math.pow(10, Math.floor(Math.log10(val)));
  const frac = val / exp;
  let nice = 1;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 5) nice = 5;
  else nice = 10;
  return Math.ceil(nice * exp);
}

function renderTrendBadge(val, label = '') {
  if (val === null || val === undefined) return '<span class="sr-trend sr-trend-flat">-</span>';
  const sign = val > 0 ? '+' : '';
  const cls = val > 2 ? 'sr-trend-up' : (val < -2 ? 'sr-trend-down' : 'sr-trend-flat');
  const arrow = val > 2 ? '▲' : (val < -2 ? '▼' : '•');
  return `<span class="sr-trend ${cls}" title="${escapeHtml(label)}">${arrow} ${sign}${val}%</span>`;
}

function buildDonutSvg(segments, centerLabel, centerValue) {
  const size = 168;
  const cx = size / 2;
  const cy = size / 2;
  const r = 58;
  const strokeW = 22;
  const circ = 2 * Math.PI * r;
  const total = segments.reduce((s, x) => s + Number(x.value || 0), 0);

  let offset = 0;
  const arcs = total > 0
    ? segments.map((seg) => {
        const val = Number(seg.value || 0);
        if (val <= 0) return '';
        const frac = val / total;
        const dash = frac * circ;
        const gap = Math.max(0, circ - dash);
        const rot = (offset / total) * 360 - 90;
        offset += val;
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${seg.color}" stroke-width="${strokeW}"
          stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}"
          transform="rotate(${rot.toFixed(2)} ${cx} ${cy})"
          class="sr-donut-seg"
          data-tip="${escapeHtml(`${seg.label}: ${fmtNum(val)} ราย (${((val / total) * 100).toFixed(1)}%)`)}"/>`;
      }).join('')
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="${strokeW}"/>`;

  return `
    <svg viewBox="0 0 ${size} ${size}" class="sr-donut-svg">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#f1f5f9" stroke-width="${strokeW}"/>
      ${arcs}
      <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="16" font-weight="800" fill="var(--text-primary, #0f172a)">${escapeHtml(centerValue)}</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="10.5" fill="var(--text-secondary, #64748b)">${escapeHtml(centerLabel)}</text>
    </svg>
  `;
}

function buildHourlyStackedSvg(byHour, stackMode = 'type', workdays = 1) {
  const W = 960;
  const H = 300;
  const padL = 56;
  const padR = 54;
  const padT = 28;
  const padB = 42;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxTotal = niceMax(Math.max(...byHour.map(h => h.total), 0));
  const maxAvg = niceMax(Math.max(...byHour.map(h => h.avgPerWorkday), 0));
  const ticks = 4;

  const gridLines = [];
  for (let i = 0; i <= ticks; i++) {
    const val = (maxTotal / ticks) * i;
    const avgVal = (maxAvg / ticks) * i;
    const y = padT + plotH - (val / maxTotal) * plotH;
    gridLines.push(`
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${fmtNum(Math.round(val))}</text>
      <text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#d97706">${fmtDec(avgVal)}</text>
    `);
  }

  const n = byHour.length || 1;
  const step = plotW / n;
  const barW = Math.max(18, Math.min(44, step * 0.62));
  const peakVal = Math.max(...byHour.map(h => h.total), 0);

  const avgPoints = [];
  const bars = byHour.map((h, idx) => {
    const cx = padL + idx * step + step / 2;
    const bx = cx - barW / 2;
    const isPeak = peakVal > 0 && h.total === peakVal;

    let segs = [];
    if (stackMode === 'channel') {
      segs = [
        { key: 'kiosk', val: h.kiosk, color: '#0ea5e9', label: 'ตู้ Kiosk' },
        { key: 'staff', val: h.staff, color: '#8b5cf6', label: 'เจ้าหน้าที่ลงทะเบียน' },
      ];
    } else {
      segs = [
        { key: 'slot', val: h.slot, color: '#10b981', label: 'นัด Slot Time' },
        { key: 'normalAppt', val: h.normalAppt, color: '#3b82f6', label: 'นัดปกติ (HI เดิม)' },
        { key: 'walkin', val: h.walkin, color: '#f59e0b', label: 'Walk-in / ไม่พบนัด' },
      ];
    }

    let curY = padT + plotH;
    const rects = segs.map((s) => {
      if (!s.val) return '';
      const sh = (s.val / maxTotal) * plotH;
      curY -= sh;
      return `<rect x="${bx}" y="${curY}" width="${barW}" height="${Math.max(1.5, sh)}" fill="${s.color}" rx="1.5"/>`;
    }).join('');

    const avgY = padT + plotH - (h.avgPerWorkday / maxAvg) * plotH;
    avgPoints.push({ cx, y: avgY, val: h.avgPerWorkday });

    const tipText = [
      `<b>${escapeHtml(h.rangeLabel)}</b> (${h.sharePct}% ของยอดรวม)`,
      `รวมทั้งหมด: <b>${fmtNum(h.total)}</b> ราย • เฉลี่ย <b>${fmtDec(h.avgPerWorkday)}</b> ราย/วันทำการ`,
      `• นัด Slot Time: ${fmtNum(h.slot)} | นัดปกติ: ${fmtNum(h.normalAppt)} | Walk-in: ${fmtNum(h.walkin)}`,
      `• ตู้ Kiosk: ${fmtNum(h.kiosk)} | เจ้าหน้าที่: ${fmtNum(h.staff)}`,
    ].join('<br>');

    return `
      <g class="sr-chart-hit" data-tip-html="${escapeHtml(tipText)}">
        ${isPeak ? `<rect x="${padL + idx * step + 2}" y="${padT}" width="${step - 4}" height="${plotH}" fill="rgba(239,68,68,0.06)" rx="4"/>` : ''}
        <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 26}" fill="transparent"/>
        ${rects}
        ${h.total > 0 ? `<text x="${cx}" y="${Math.max(padT - 5, curY - 5)}" text-anchor="middle" font-size="10" font-weight="700" fill="${isPeak ? '#dc2626' : '#334155'}">${h.total >= 1000 ? `${(h.total / 1000).toFixed(1)}k` : fmtNum(h.total)}</text>` : ''}
        <text x="${cx}" y="${padT + plotH + 17}" text-anchor="middle" font-size="10.5" font-weight="${isPeak ? '800' : '600'}" fill="${isPeak ? '#dc2626' : '#334155'}">${escapeHtml(h.label)}</text>
        ${isPeak ? `<text x="${cx}" y="${padT + plotH + 31}" text-anchor="middle" font-size="8.5" font-weight="800" fill="#dc2626">PEAK</text>` : ''}
      </g>
    `;
  }).join('');

  const linePath = avgPoints.length > 1
    ? avgPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
    : '';
  const dots = avgPoints.map(p =>
    `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="#fff" stroke="#d97706" stroke-width="2" pointer-events="none"/>`
  ).join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" class="sr-svg-chart" preserveAspectRatio="xMidYMid meet">
      ${gridLines.join('')}
      ${bars}
      ${linePath ? `<path d="${linePath}" fill="none" stroke="#d97706" stroke-width="2" stroke-dasharray="4,2" pointer-events="none"/>` : ''}
      ${dots}
      <text x="${padL}" y="14" font-size="10.5" font-weight="700" fill="#64748b">ยอดรวม (ราย)</text>
      <text x="${W - padR}" y="14" text-anchor="end" font-size="10.5" font-weight="700" fill="#d97706">เฉลี่ย/วันทำการ (${workdays} วัน)</text>
    </svg>
  `;
}

function buildMonthlyTrendSvg(monthlyTrend) {
  const W = 940;
  const H = 265;
  const padL = 56;
  const padR = 54;
  const padT = 26;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxTotal = niceMax(Math.max(...monthlyTrend.map(m => m.total), 0));
  const maxAvg = niceMax(Math.max(...monthlyTrend.map(m => m.avgPerActiveDay), 0));
  const ticks = 4;

  const gridLines = [];
  for (let i = 0; i <= ticks; i++) {
    const val = (maxTotal / ticks) * i;
    const avgVal = (maxAvg / ticks) * i;
    const y = padT + plotH - (val / maxTotal) * plotH;
    gridLines.push(`
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${fmtNum(Math.round(val))}</text>
      <text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#0f766e">${fmtDec(avgVal)}</text>
    `);
  }

  const n = monthlyTrend.length || 1;
  const step = plotW / n;
  const barW = Math.max(24, Math.min(54, step * 0.52));
  const pts = [];

  const bars = monthlyTrend.map((m, idx) => {
    const cx = padL + idx * step + step / 2;
    const bx = cx - barW / 2;

    const kH = maxTotal > 0 ? (m.kiosk / maxTotal) * plotH : 0;
    const sH = maxTotal > 0 ? (m.staff / maxTotal) * plotH : 0;
    const kY = padT + plotH - kH;
    const sY = kY - sH;

    const avgY = padT + plotH - (m.avgPerActiveDay / maxAvg) * plotH;
    pts.push({ cx, y: avgY });

    const tipHtml = [
      `<b>${escapeHtml(m.fullLabel)}</b> (${m.activeDays} วันที่มีข้อมูล)`,
      `ยอดรวม: <b>${fmtNum(m.total)}</b> ราย • เฉลี่ย <b>${fmtDec(m.avgPerActiveDay)}</b> ราย/วัน`,
      `• ตู้ Kiosk: ${fmtNum(m.kiosk)} (${m.kioskPct}%) | เจ้าหน้าที่: ${fmtNum(m.staff)}`,
      `• นัด Slot: ${fmtNum(m.slot)} (${m.slotPct}%) | นัดปกติ: ${fmtNum(m.normalAppt)} | Walk-in: ${fmtNum(m.walkin)}`,
    ].join('<br>');

    return `
      <g class="sr-chart-hit" data-tip-html="${escapeHtml(tipHtml)}">
        <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 22}" fill="transparent"/>
        ${sH > 0 ? `<rect x="${bx}" y="${sY}" width="${barW}" height="${Math.max(1.5, sH)}" fill="#8b5cf6" rx="2"/>` : ''}
        ${kH > 0 ? `<rect x="${bx}" y="${kY}" width="${barW}" height="${Math.max(1.5, kH)}" fill="#0ea5e9" rx="2"/>` : ''}
        <text x="${cx}" y="${Math.max(padT - 5, sY - 6)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#334155">${fmtNum(m.total)}</text>
        <text x="${cx}" y="${padT + plotH + 18}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${escapeHtml(m.label)}</text>
      </g>
    `;
  }).join('');

  const linePath = pts.length > 1
    ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
    : '';
  const dots = pts.map(p =>
    `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" fill="#fff" stroke="#0f766e" stroke-width="2.2" pointer-events="none"/>`
  ).join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" class="sr-svg-chart" preserveAspectRatio="xMidYMid meet">
      ${gridLines.join('')}
      ${bars}
      ${linePath ? `<path d="${linePath}" fill="none" stroke="#0f766e" stroke-width="2.2" pointer-events="none"/>` : ''}
      ${dots}
      <text x="${padL}" y="14" font-size="10.5" font-weight="700" fill="#64748b">ยอดรับบริการรายเดือน (ราย)</text>
      <text x="${W - padR}" y="14" text-anchor="end" font-size="10.5" font-weight="700" fill="#0f766e">เฉลี่ย/วัน (เส้น)</text>
    </svg>
  `;
}

function buildParetoSvg(byClinic) {
  const top = byClinic.slice(0, 12);
  if (!top.length) return '<div class="text-muted text-sm" style="padding:1.5rem; text-align:center;">ไม่มีข้อมูลคลินิกในช่วงเวลานี้</div>';

  const W = 940;
  const H = 290;
  const padL = 56;
  const padR = 50;
  const padT = 26;
  const padB = 64;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxTotal = niceMax(Math.max(...top.map(c => c.total), 0));
  const ticks = 4;
  const gridLines = [];
  for (let i = 0; i <= ticks; i++) {
    const val = (maxTotal / ticks) * i;
    const pctVal = (100 / ticks) * i;
    const y = padT + plotH - (val / maxTotal) * plotH;
    gridLines.push(`
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b">${fmtNum(Math.round(val))}</text>
      <text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#e11d48">${Math.round(pctVal)}%</text>
    `);
  }

  // 80% Pareto reference line
  const y80 = padT + plotH - 0.8 * plotH;

  const n = top.length;
  const step = plotW / n;
  const barW = Math.max(20, Math.min(44, step * 0.6));
  const pts = [];

  const bars = top.map((c, idx) => {
    const cx = padL + idx * step + step / 2;
    const bx = cx - barW / 2;

    const kH = maxTotal > 0 ? (c.kiosk / maxTotal) * plotH : 0;
    const sH = maxTotal > 0 ? (c.staff / maxTotal) * plotH : 0;
    const kY = padT + plotH - kH;
    const sY = kY - sH;

    const py = padT + plotH - (Math.min(100, c.cumPct) / 100) * plotH;
    pts.push({ cx, y: py, cumPct: c.cumPct });

    const shortName = c.clinicName.length > 13 ? `${c.clinicName.slice(0, 12)}…` : c.clinicName;
    const tipHtml = [
      `<b>${escapeHtml(c.clinicName)}</b> (${escapeHtml(c.cln)})`,
      `ยอดรวม: <b>${fmtNum(c.total)}</b> ราย (${c.sharePct}% • สะสม ${c.cumPct}%)`,
      `• ตู้ Kiosk: ${fmtNum(c.kiosk)} (${c.kioskPct}%) | เจ้าหน้าที่: ${fmtNum(c.staff)} (${c.staffPct}%)`,
      `• นัด Slot: ${fmtNum(c.slot)} | นัดปกติ: ${fmtNum(c.normalAppt)} | Walk-in: ${fmtNum(c.walkin)}`,
      `• เฉลี่ย/วันทำการ: 1ด.=${fmtDec(c.avg1m)} | 3ด.=${fmtDec(c.avg3m)} | 6ด.=${fmtDec(c.avg6m)}`,
    ].join('<br>');

    return `
      <g class="sr-chart-hit" data-tip-html="${escapeHtml(tipHtml)}">
        <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 44}" fill="transparent"/>
        ${sH > 0 ? `<rect x="${bx}" y="${sY}" width="${barW}" height="${Math.max(1.5, sH)}" fill="#8b5cf6" rx="2"/>` : ''}
        ${kH > 0 ? `<rect x="${bx}" y="${kY}" width="${barW}" height="${Math.max(1.5, kH)}" fill="#0ea5e9" rx="2"/>` : ''}
        <text x="${cx}" y="${Math.max(padT - 4, sY - 5)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#334155">${c.total >= 1000 ? `${(c.total / 1000).toFixed(1)}k` : fmtNum(c.total)}</text>
        <text x="${cx}" y="${padT + plotH + 14}" text-anchor="end" font-size="10" font-weight="600" fill="#334155" transform="rotate(-24 ${cx} ${padT + plotH + 14})">${escapeHtml(shortName)}</text>
      </g>
    `;
  }).join('');

  const linePath = pts.length > 1
    ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
    : '';
  const dots = pts.map(p =>
    `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="#fff" stroke="#e11d48" stroke-width="2" pointer-events="none"/>`
  ).join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" class="sr-svg-chart" preserveAspectRatio="xMidYMid meet">
      ${gridLines.join('')}
      <line x1="${padL}" y1="${y80}" x2="${W - padR}" y2="${y80}" stroke="#e11d48" stroke-width="1.2" stroke-dasharray="5,4" opacity="0.65"/>
      <text x="${W - padR - 4}" y="${y80 - 4}" text-anchor="end" font-size="9.5" font-weight="700" fill="#e11d48">เส้น Pareto 80%</text>
      ${bars}
      ${linePath ? `<path d="${linePath}" fill="none" stroke="#e11d48" stroke-width="2.2" pointer-events="none"/>` : ''}
      ${dots}
      <text x="${padL}" y="14" font-size="10.5" font-weight="700" fill="#64748b">จำนวนรับบริการ (Kiosk + เจ้าหน้าที่)</text>
      <text x="${W - padR}" y="14" text-anchor="end" font-size="10.5" font-weight="700" fill="#e11d48">สัดส่วนสะสม (%)</text>
    </svg>
  `;
}

function heatCellBg(val, maxVal) {
  if (!val || !maxVal) return '#f8fafc';
  const ratio = Math.min(1, val / maxVal);
  if (ratio >= 0.8) return '#dc2626';
  if (ratio >= 0.6) return '#f97316';
  if (ratio >= 0.4) return '#facc15';
  if (ratio >= 0.2) return '#86efac';
  return '#dcfce7';
}

function heatCellColor(val, maxVal) {
  if (!val || !maxVal) return '#94a3b8';
  const ratio = val / maxVal;
  return ratio >= 0.6 ? '#ffffff' : '#0f172a';
}

export async function renderServiceReportView(container, appCtx) {
  const curUser = appCtx.getUser();
  if (!curUser?.isAdmin) {
    container.innerHTML = `
      <div class="card">
        <div class="card-body">
          <div class="alert alert-warning">
            <div><strong>สงวนสิทธิ์เฉพาะผู้ดูแลระบบ (Admin):</strong> รายงานการรับบริการและวิเคราะห์ภาระงานหน้างานเปิดให้ใช้งานเฉพาะบัญชีผู้ดูแลระบบเท่านั้น</div>
          </div>
        </div>
      </div>
    `;
    return;
  }

  const state = {
    tab: 'overview', // 'overview' | 'time' | 'kiosk_clinic' | 'staff'
    range: '1m', // '1m' | '3m' | '6m'
    cln: 'ALL',
    kiosk: 'ALL',
    channel: 'all', // 'all' | 'kiosk' | 'staff'
    hourStackMode: 'type', // 'type' | 'channel'
    staffSearch: '',
    data: null,
    loading: false,
  };

  container.innerHTML = `
    <div id="sr-root" class="sr-page">
      <!-- Top Control & Filter Bar -->
      <div class="card sr-header-card">
        <div class="card-body sr-header-body">
          <div class="sr-header-top">
            <div>
              <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                <span class="exec-badge-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 3v18h18"></path>
                    <path d="M18 17V9"></path>
                    <path d="M13 17V5"></path>
                    <path d="M8 17v-3"></path>
                  </svg>
                </span>
                <h2 class="card-title" style="margin:0; font-size:1.12rem;">รายงานการรับบริการ &amp; วิเคราะห์ภาระงานหน้างาน (Admin Analytics)</h2>
                <span class="tag-pill tag-indigo">มาตรฐานสากล ISO / Pareto</span>
              </div>
              <div id="sr-subtitle" class="text-sm text-muted" style="margin-top:0.25rem;">กำลังโหลดข้อมูลวิเคราะห์ย้อนหลัง 1 / 3 / 6 เดือน...</div>
            </div>

            <div class="flex items-center gap-2" style="flex-wrap:wrap;">
              <button type="button" id="sr-btn-csv" class="btn btn-sm btn-outline">ส่งออก CSV</button>
              <button type="button" id="sr-btn-refresh" class="btn btn-sm btn-primary">รีเฟรชข้อมูลล่าสุด</button>
            </div>
          </div>

          <!-- Global Filters -->
          <div class="sr-filters-row">
            <div class="exec-seg-group" id="sr-range-seg" title="เลือกช่วงเวลาหลักสำหรับการวิเคราะห์">
              <button type="button" class="exec-seg-btn active" data-range="1m">1 เดือน (30 วัน)</button>
              <button type="button" class="exec-seg-btn" data-range="3m">3 เดือน (90 วัน)</button>
              <button type="button" class="exec-seg-btn" data-range="6m">6 เดือน (180 วัน)</button>
            </div>

            <div class="exec-seg-group" id="sr-channel-seg" title="กรองช่องทางการลงทะเบียน">
              <button type="button" class="exec-seg-btn active" data-channel="all">ทุกช่องทาง</button>
              <button type="button" class="exec-seg-btn" data-channel="kiosk">เฉพาะตู้ Kiosk</button>
              <button type="button" class="exec-seg-btn" data-channel="staff">เฉพาะเจ้าหน้าที่</button>
            </div>

            <select id="sr-cln-select" class="form-select form-select-sm" style="width:225px;" title="กรองตามจุดบริการ / คลินิก">
              <option value="ALL">ทุกจุดบริการ / คลินิก</option>
            </select>

            <select id="sr-kiosk-select" class="form-select form-select-sm" style="width:220px;" title="กรองตามตู้ Kiosk">
              <option value="ALL">ทุกตู้ Kiosk</option>
            </select>
          </div>

          <!-- Sub-Report Tabs -->
          <div class="sr-tabs" id="sr-tabs">
            <button type="button" class="sr-tab active" data-srtab="overview">1. ภาพรวม &amp; ค่าเฉลี่ย 1/3/6 เดือน</button>
            <button type="button" class="sr-tab" data-srtab="time">2. วิเคราะห์ตามช่วงเวลา &amp; Heatmap</button>
            <button type="button" class="sr-tab" data-srtab="kiosk_clinic">3. แยกตามตู้ Kiosk &amp; จุดบริการ (Pareto)</button>
            <button type="button" class="sr-tab sr-tab-staff" data-srtab="staff">4. การลงทะเบียนโดยเจ้าหน้าที่ (รายงานแยก)</button>
          </div>
        </div>
      </div>

      <!-- Dynamic Report Body -->
      <div id="sr-body">
        <div class="card"><div class="card-body text-muted" style="text-align:center; padding:2.5rem;">กำลังประมวลผลข้อมูล 6 เดือนจาก HIS...</div></div>
      </div>

      <div id="sr-tooltip" class="exec-tooltip hidden"></div>
    </div>
  `;

  const elBody = container.querySelector('#sr-body');
  const elSub = container.querySelector('#sr-subtitle');
  const elClnSel = container.querySelector('#sr-cln-select');
  const elKioskSel = container.querySelector('#sr-kiosk-select');
  const elTooltip = container.querySelector('#sr-tooltip');
  const elChannelSeg = container.querySelector('#sr-channel-seg');

  function bindTooltips() {
    elBody.querySelectorAll('[data-tip-html], [data-tip]').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        const html = el.dataset.tipHtml || escapeHtml(el.dataset.tip || '');
        if (!html) return;
        elTooltip.innerHTML = html;
        elTooltip.classList.remove('hidden');
      });
      el.addEventListener('mousemove', (e) => {
        const rect = elTooltip.getBoundingClientRect();
        const x = Math.min(window.innerWidth - rect.width - 14, e.clientX + 14);
        const y = Math.min(window.innerHeight - rect.height - 14, e.clientY + 14);
        elTooltip.style.left = `${Math.max(8, x)}px`;
        elTooltip.style.top = `${Math.max(8, y)}px`;
      });
      el.addEventListener('mouseleave', () => {
        elTooltip.classList.add('hidden');
      });
    });
  }

  function populateFilterDropdowns(d) {
    const prevCln = state.cln;
    elClnSel.innerHTML = `<option value="ALL">ทุกจุดบริการ / คลินิก (${d.filters.clinics.length})</option>` +
      d.filters.clinics.map(c =>
        `<option value="${escapeHtml(c.cln)}" ${c.cln === prevCln ? 'selected' : ''}>${escapeHtml(c.clinicName)} (${escapeHtml(c.cln)})</option>`
      ).join('');

    const prevKiosk = state.kiosk;
    elKioskSel.innerHTML = `<option value="ALL">ทุกตู้ Kiosk (${d.filters.kiosks.length} ตู้)</option>` +
      d.filters.kiosks.map(k =>
        `<option value="${escapeHtml(k)}" ${k === prevKiosk ? 'selected' : ''}>${escapeHtml(k)}</option>`
      ).join('');
  }

  function syncTabControlVisibility() {
    const isStaffTab = state.tab === 'staff';
    elChannelSeg.classList.toggle('hidden', isStaffTab);
    elKioskSel.classList.toggle('hidden', isStaffTab);
  }

  function renderOverviewTab(d) {
    const b1 = d.benchmarks['1m'];
    const b3 = d.benchmarks['3m'];
    const b6 = d.benchmarks['6m'];
    const cur = d.benchmarks[d.range];
    const hl = d.highlights;

    const typeDonut = buildDonutSvg([
      { label: 'นัด Slot Time', value: cur.slot, color: '#10b981' },
      { label: 'นัดปกติ (HI เดิม)', value: cur.normalAppt, color: '#3b82f6' },
      { label: 'Walk-in / ไม่พบนัด', value: cur.walkin, color: '#f59e0b' },
    ], 'รับบริการรวม', fmtNum(cur.total));

    const chDonut = buildDonutSvg([
      { label: 'ตู้ Kiosk อัตโนมัติ', value: cur.kiosk, color: '#0ea5e9' },
      { label: 'เจ้าหน้าที่ลงทะเบียน', value: cur.staff, color: '#8b5cf6' },
    ], 'สัดส่วน Kiosk', `${cur.kioskPct}%`);

    return `
      <!-- Executive KPI Row -->
      <div class="grid grid-4 mb-3">
        <div class="exec-kpi-card" style="border-top-color:#0ea5e9;">
          <div class="exec-kpi-label">ยอดรับบริการรวม (${escapeHtml(cur.label)})</div>
          <div class="exec-kpi-val">${fmtNum(cur.total)}</div>
          <div class="exec-kpi-sub">เฉลี่ย <strong>${fmtDec(cur.avgPerWorkday)}</strong> ราย/วันทำการ ${renderTrendBadge(d.trends.avg1mVs6m, 'เทียบค่าเฉลี่ย 1 เดือน กับ 6 เดือน')}</div>
        </div>
        <div class="exec-kpi-card slot">
          <div class="exec-kpi-label">สัดส่วนตามประเภทนัด</div>
          <div class="flex items-baseline gap-2" style="flex-wrap:wrap;">
            <div class="exec-kpi-val" style="color:#059669;">${cur.slotPct}%</div>
            <span class="text-sm text-muted">นัด Slot (${fmtNum(cur.slot)})</span>
          </div>
          <div class="exec-kpi-sub">นัดปกติ ${cur.normalApptPct}% • Walk-in ${cur.walkinPct}%</div>
        </div>
        <div class="exec-kpi-card normal">
          <div class="exec-kpi-label">ช่องทางลงทะเบียน (Kiosk vs จนท.)</div>
          <div class="flex items-baseline gap-2" style="flex-wrap:wrap;">
            <div class="exec-kpi-val" style="color:#0284c7;">${cur.kioskPct}%</div>
            <span class="text-sm text-muted">ตู้ Kiosk (${hl.totalKiosksActive} ตู้)</span>
          </div>
          <div class="exec-kpi-sub">เจ้าหน้าที่ลงทะเบียน ${cur.staffPct}% (${fmtNum(cur.staff)} ราย)</div>
        </div>
        <div class="exec-kpi-card cross-warn">
          <div class="exec-kpi-label">ช่วงเวลาหนาแน่นสูงสุด (Peak Hour)</div>
          <div class="flex items-baseline gap-2">
            <div class="exec-kpi-val" style="color:#dc2626;">${hl.peakHour ? escapeHtml(hl.peakHour.label) : '-'}</div>
            <span class="badge badge-danger">${hl.peakHour ? `${hl.peakHour.sharePct}%` : '0%'}</span>
          </div>
          <div class="exec-kpi-sub">${hl.peakHour ? `เฉลี่ย ${fmtDec(hl.peakHour.avgPerWorkday)} ราย/วันทำการ • คลินิกสูงสุด: ${escapeHtml(hl.topClinic?.clinicName || '-')}` : '-'}</div>
        </div>
      </div>

      <!-- 1M / 3M / 6M Rolling Average Comparison Matrix -->
      <div class="card mb-3">
        <div class="card-header">
          <div>
            <h3 class="card-title" style="margin:0;">ตารางเปรียบเทียบค่าเฉลี่ยย้อนหลัง 1 เดือน / 3 เดือน / 6 เดือน (Multi-Horizon Benchmark)</h3>
            <div class="text-sm text-muted">คำนวณค่าเฉลี่ยต่อวันทำการ (ตัดวันเสาร์-อาทิตย์ และวันหยุดนักขัตฤกษ์ในตาราง hi.holiday) เพื่อสะท้อนปริมาณงานจริงหน้างาน</div>
          </div>
          <span class="tag-pill tag-sky">1M vs 3M: ${d.trends.avg1mVs3m !== null ? `${d.trends.avg1mVs3m > 0 ? '+' : ''}${d.trends.avg1mVs3m}%` : '-'}</span>
        </div>
        <div class="card-body" style="padding:0.5rem 0.75rem; overflow-x:auto;">
          <table class="sr-table">
            <thead>
              <tr>
                <th>ช่วงเวลาวิเคราะห์</th>
                <th class="num">วันทำการ</th>
                <th class="num">ยอดรวม (ราย)</th>
                <th class="num">เฉลี่ย / วันทำการ</th>
                <th class="num">นัด Slot / วัน</th>
                <th class="num">นัดปกติ / วัน</th>
                <th class="num">Walk-in / วัน</th>
                <th class="num">ตู้ Kiosk / วัน</th>
                <th class="num">เจ้าหน้าที่ / วัน</th>
                <th class="num">สัดส่วน Kiosk</th>
              </tr>
            </thead>
            <tbody>
              ${[
                { key: '1m', b: b1 },
                { key: '3m', b: b3 },
                { key: '6m', b: b6 },
              ].map(({ key, b }) => `
                <tr class="${key === d.range ? 'sr-row-active' : ''}">
                  <td>
                    <strong>${escapeHtml(b.label)}</strong>
                    <div class="text-xs text-muted">${formatThaiDate(b.startDate)} – ${formatThaiDate(b.endDate)}</div>
                  </td>
                  <td class="num font-mono">${b.workdays} วัน</td>
                  <td class="num font-mono"><strong>${fmtNum(b.total)}</strong></td>
                  <td class="num font-mono"><strong style="color:var(--primary);">${fmtDec(b.avgPerWorkday)}</strong></td>
                  <td class="num font-mono" style="color:#059669;">${fmtDec(b.avgSlotPerWorkday)} <span class="text-xs text-muted">(${b.slotPct}%)</span></td>
                  <td class="num font-mono" style="color:#2563eb;">${fmtDec(b.avgNormalApptPerWorkday)} <span class="text-xs text-muted">(${b.normalApptPct}%)</span></td>
                  <td class="num font-mono" style="color:#d97706;">${fmtDec(b.avgWalkinPerWorkday)} <span class="text-xs text-muted">(${b.walkinPct}%)</span></td>
                  <td class="num font-mono" style="color:#0284c7;">${fmtDec(b.avgKioskPerWorkday)}</td>
                  <td class="num font-mono" style="color:#7c3aed;">${fmtDec(b.avgStaffPerWorkday)}</td>
                  <td class="num"><span class="badge ${b.kioskPct >= 50 ? 'badge-success' : 'badge-primary'}">${b.kioskPct}%</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Proportions (Donut Rings) + 6-Month Monthly Trend -->
      <div class="grid grid-2 mb-3">
        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <h3 class="card-title" style="margin:0;">สัดส่วนแยกตามประเภทการรับบริการ (${escapeHtml(cur.label)})</h3>
          </div>
          <div class="card-body sr-donut-layout">
            ${typeDonut}
            <div class="sr-donut-legend">
              <div class="sr-legend-row">
                <span class="sr-dot" style="background:#10b981;"></span>
                <div class="sr-legend-info"><strong>นัด Slot Time</strong><span class="text-xs text-muted">นัดระบุช่วงเวลาในระบบ HiSlot</span></div>
                <div class="sr-legend-val"><strong>${fmtNum(cur.slot)}</strong><span>${cur.slotPct}%</span></div>
              </div>
              <div class="sr-legend-row">
                <span class="sr-dot" style="background:#3b82f6;"></span>
                <div class="sr-legend-info"><strong>นัดปกติ (HI เดิม)</strong><span class="text-xs text-muted">มีใบนัดใน oapp แต่ไม่ผูก Slot</span></div>
                <div class="sr-legend-val"><strong>${fmtNum(cur.normalAppt)}</strong><span>${cur.normalApptPct}%</span></div>
              </div>
              <div class="sr-legend-row">
                <span class="sr-dot" style="background:#f59e0b;"></span>
                <div class="sr-legend-info"><strong>Walk-in / ไม่พบนัด</strong><span class="text-xs text-muted">ผู้ป่วยมารับบริการทั่วไปในวัน</span></div>
                <div class="sr-legend-val"><strong>${fmtNum(cur.walkin)}</strong><span>${cur.walkinPct}%</span></div>
              </div>
            </div>
          </div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <h3 class="card-title" style="margin:0;">สัดส่วนช่องทางการลงทะเบียน (ตู้ Kiosk vs เจ้าหน้าที่)</h3>
          </div>
          <div class="card-body sr-donut-layout">
            ${chDonut}
            <div class="sr-donut-legend">
              <div class="sr-legend-row">
                <span class="sr-dot" style="background:#0ea5e9;"></span>
                <div class="sr-legend-info"><strong>ตู้ Kiosk อัตโนมัติ</strong><span class="text-xs text-muted">เฉลี่ย ${fmtDec(cur.avgKioskPerWorkday)} ราย/วันทำการ (${hl.totalKiosksActive} ตู้)</span></div>
                <div class="sr-legend-val"><strong>${fmtNum(cur.kiosk)}</strong><span>${cur.kioskPct}%</span></div>
              </div>
              <div class="sr-legend-row">
                <span class="sr-dot" style="background:#8b5cf6;"></span>
                <div class="sr-legend-info"><strong>เจ้าหน้าที่ลงทะเบียน</strong><span class="text-xs text-muted">เฉลี่ย ${fmtDec(cur.avgStaffPerWorkday)} ราย/วันทำการ</span></div>
                <div class="sr-legend-val"><strong>${fmtNum(cur.staff)}</strong><span>${cur.staffPct}%</span></div>
              </div>
              <div class="mt-2">
                <button type="button" class="btn btn-sm btn-outline" id="sr-jump-staff-tab" style="width:100%;">เปิดรายงานการลงทะเบียนโดยเจ้าหน้าที่ (รายงานแยก) &rarr;</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 6-Month Trend Chart -->
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title" style="margin:0;">แนวโน้มการรับบริการรายเดือน ย้อนหลัง 6 เดือน (ตู้ Kiosk vs เจ้าหน้าที่ + ค่าเฉลี่ย/วัน)</h3>
            <div class="text-sm text-muted">ชี้เมาส์ที่แต่ละแท่งเดือนเพื่อดูยอดรวม, ค่าเฉลี่ยต่อวัน, และสัดส่วน Slot / นัดปกติ / Walk-in</div>
          </div>
          <div class="flex items-center gap-3 text-xs">
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#0ea5e9;"></i>ตู้ Kiosk</span>
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#8b5cf6;"></i>เจ้าหน้าที่</span>
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#0f766e;"></i>เฉลี่ย/วัน</span>
          </div>
        </div>
        <div class="card-body">
          ${buildMonthlyTrendSvg(d.monthlyTrend)}
        </div>
      </div>
    `;
  }

  function renderTimeTab(d) {
    const cur = d.benchmarks[d.range];
    const hours = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

    return `
      <!-- Hourly Stacked Bar Chart -->
      <div class="card mb-3">
        <div class="card-header" style="flex-wrap:wrap; gap:0.6rem;">
          <div>
            <h3 class="card-title" style="margin:0;">กราฟจำนวนผู้รับบริการตามช่วงเวลา (06:00 – 18:00+) — ${escapeHtml(cur.label)}</h3>
            <div class="text-sm text-muted">ดูได้ชัดเจนว่าช่วงเวลาใดมีนัดประเภทไหนมากที่สุด พร้อมเส้นค่าเฉลี่ยต่อวันทำการ</div>
          </div>
          <div class="exec-seg-group" id="sr-hour-mode-seg">
            <button type="button" class="exec-seg-btn ${state.hourStackMode === 'type' ? 'active' : ''}" data-hmode="type">แยกประเภทนัด (Slot/ปกติ/Walk-in)</button>
            <button type="button" class="exec-seg-btn ${state.hourStackMode === 'channel' ? 'active' : ''}" data-hmode="channel">แยกช่องทาง (Kiosk/เจ้าหน้าที่)</button>
          </div>
        </div>
        <div class="card-body">
          <div class="flex items-center gap-3 text-xs mb-2" style="flex-wrap:wrap;">
            ${state.hourStackMode === 'type' ? `
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#10b981;"></i>นัด Slot Time</span>
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#3b82f6;"></i>นัดปกติ (HI เดิม)</span>
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#f59e0b;"></i>Walk-in / ไม่พบนัด</span>
            ` : `
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#0ea5e9;"></i>ตู้ Kiosk</span>
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#8b5cf6;"></i>เจ้าหน้าที่ลงทะเบียน</span>
            `}
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#d97706;"></i>เส้นประ: ค่าเฉลี่ย/วันทำการ</span>
          </div>
          ${buildHourlyStackedSvg(d.byHour, state.hourStackMode, cur.workdays)}
        </div>
      </div>

      <!-- Operational Load Heatmap (Day of Week x Hour) -->
      <div class="card mb-3">
        <div class="card-header" style="flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h3 class="card-title" style="margin:0;">ตารางความหนาแน่นหน้างาน (Operational Load Heatmap: วันในสัปดาห์ × ช่วงเวลา)</h3>
            <div class="text-sm text-muted">ค่าในช่องคือ <strong>ค่าเฉลี่ยผู้รับบริการต่อวันนั้นๆ</strong> • สีแดง/ส้มคือช่วงคอขวดหน้างานที่ควรเสริมกำลังคนหรือเปิดตู้ Kiosk เพิ่ม</div>
          </div>
          <div class="flex items-center gap-2 text-xs">
            <span class="sr-heat-swatch" style="background:#dcfce7;"></span>น้อย
            <span class="sr-heat-swatch" style="background:#86efac;"></span>ปานกลาง
            <span class="sr-heat-swatch" style="background:#facc15;"></span>เริ่มหนาแน่น
            <span class="sr-heat-swatch" style="background:#f97316;"></span>หนาแน่นมาก
            <span class="sr-heat-swatch" style="background:#dc2626;"></span>คอขวด (Peak)
          </div>
        </div>
        <div class="card-body" style="overflow-x:auto;">
          <table class="sr-heatmap-table">
            <thead>
              <tr>
                <th style="width:68px;">วัน \\ เวลา</th>
                ${hours.map(h => `<th>${String(h).padStart(2, '0')}:00</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${d.heatmap.map(row => `
                <tr>
                  <td class="sr-hm-day"><strong>${escapeHtml(row.dayLabel)}</strong></td>
                  ${row.cells.map(cell => {
                    const bg = heatCellBg(cell.avg, d.heatmapMaxAvg);
                    const fg = heatCellColor(cell.avg, d.heatmapMaxAvg);
                    const tipHtml = [
                      `<b>วัน${escapeHtml(row.dayLabel)} เวลา ${String(cell.hour).padStart(2, '0')}:00 – ${String(cell.hour).padStart(2, '0')}:59</b>`,
                      `เฉลี่ย: <b>${fmtDec(cell.avg)}</b> ราย/วัน (รวมสะสม ${fmtNum(cell.total)} ราย)`,
                      `• นัด Slot: ${fmtNum(cell.slot)} | นัดปกติ: ${fmtNum(cell.normalAppt)} | Walk-in: ${fmtNum(cell.walkin)}`,
                      `• Kiosk: ${fmtNum(cell.kiosk)} | เจ้าหน้าที่: ${fmtNum(cell.staff)}`,
                    ].join('<br>');
                    return `<td class="sr-hm-cell" style="background:${bg}; color:${fg};" data-tip-html="${escapeHtml(tipHtml)}">${cell.avg > 0 ? fmtDec(cell.avg) : '-'}</td>`;
                  }).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Hourly Detail Table -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title" style="margin:0;">ตารางสรุปปริมาณผู้รับบริการรายชั่วโมง (${escapeHtml(cur.label)})</h3>
        </div>
        <div class="card-body" style="padding:0.5rem 0.75rem; overflow-x:auto;">
          <table class="sr-table">
            <thead>
              <tr>
                <th>ช่วงเวลา</th>
                <th class="num">ยอดรวม</th>
                <th class="num">สัดส่วน</th>
                <th class="num">เฉลี่ย/วันทำการ</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th class="num">ตู้ Kiosk</th>
                <th class="num">เจ้าหน้าที่</th>
              </tr>
            </thead>
            <tbody>
              ${d.byHour.map(h => `
                <tr>
                  <td><strong>${escapeHtml(h.rangeLabel)}</strong></td>
                  <td class="num font-mono"><strong>${fmtNum(h.total)}</strong></td>
                  <td class="num font-mono">${h.sharePct}%</td>
                  <td class="num font-mono" style="color:var(--primary); font-weight:700;">${fmtDec(h.avgPerWorkday)}</td>
                  <td class="num font-mono" style="color:#059669;">${fmtNum(h.slot)}</td>
                  <td class="num font-mono" style="color:#2563eb;">${fmtNum(h.normalAppt)}</td>
                  <td class="num font-mono" style="color:#d97706;">${fmtNum(h.walkin)}</td>
                  <td class="num font-mono" style="color:#0284c7;">${fmtNum(h.kiosk)}</td>
                  <td class="num font-mono" style="color:#7c3aed;">${fmtNum(h.staff)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderKioskClinicTab(d) {
    const cur = d.benchmarks[d.range];
    const maxKiosk = Math.max(...d.byKiosk.map(k => k.total), 1);

    return `
      <!-- Section A: Per-Kiosk Breakdown -->
      <div class="card mb-3">
        <div class="card-header" style="flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h3 class="card-title" style="margin:0;">รายงานแยกตามตู้ Kiosk &amp; สัดส่วนการใช้งาน (${d.byKiosk.length} ตู้) — ${escapeHtml(cur.label)}</h3>
            <div class="text-sm text-muted">แสดงสัดส่วนการใช้งานของแต่ละตู้, ค่าเฉลี่ย/วันทำการ ย้อนหลัง 1 / 3 / 6 เดือน, และช่วงเวลา Peak ของแต่ละตู้ (คลิกที่แถวตู้เพื่อกรอง)</div>
          </div>
          ${state.kiosk !== 'ALL' ? `<button type="button" class="btn btn-sm btn-outline" id="sr-clear-kiosk">ล้างตัวกรองตู้ (${escapeHtml(state.kiosk)})</button>` : ''}
        </div>
        <div class="card-body" style="padding:0.65rem 0.85rem; overflow-x:auto;">
          <table class="sr-table">
            <thead>
              <tr>
                <th style="min-width:210px;">ชื่อตู้ Kiosk (จุดติดตั้ง)</th>
                <th style="min-width:170px;">สัดส่วนการใช้งาน</th>
                <th class="num">ยอดรวม</th>
                <th class="num">เฉลี่ย/วัน (1ด.)</th>
                <th class="num">เฉลี่ย/วัน (3ด.)</th>
                <th class="num">เฉลี่ย/วัน (6ด.)</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th>Peak</th>
                <th>คลินิกหลัก</th>
              </tr>
            </thead>
            <tbody>
              ${d.byKiosk.length ? d.byKiosk.map(k => {
                const barW = Math.max(2, (k.total / maxKiosk) * 100);
                const isSelected = state.kiosk === k.kioskName;
                return `
                  <tr class="sr-clickable-row ${isSelected ? 'sr-row-active' : ''}" data-pick-kiosk="${escapeHtml(k.kioskName)}" title="คลิกเพื่อกรองเฉพาะตู้นี้">
                    <td><strong>${escapeHtml(k.kioskName)}</strong></td>
                    <td>
                      <div class="sr-inline-bar-wrap">
                        <div class="sr-inline-bar-track"><div class="sr-inline-bar-fill" style="width:${barW}%; background:#0ea5e9;"></div></div>
                        <span class="font-mono text-xs" style="min-width:42px; text-align:right;"><strong>${k.sharePct}%</strong></span>
                      </div>
                    </td>
                    <td class="num font-mono"><strong>${fmtNum(k.total)}</strong></td>
                    <td class="num font-mono" style="color:var(--primary); font-weight:700;">${fmtDec(k.avg1m)}</td>
                    <td class="num font-mono">${fmtDec(k.avg3m)}</td>
                    <td class="num font-mono text-muted">${fmtDec(k.avg6m)}</td>
                    <td class="num font-mono" style="color:#059669;">${fmtNum(k.slot)}</td>
                    <td class="num font-mono" style="color:#2563eb;">${fmtNum(k.normalAppt)}</td>
                    <td class="num font-mono" style="color:#d97706;">${fmtNum(k.walkin)}</td>
                    <td><span class="badge badge-warning">${escapeHtml(k.peakHourLabel)}</span></td>
                    <td class="text-sm">${escapeHtml(k.topClinicName)}</td>
                  </tr>
                `;
              }).join('') : '<tr><td colspan="11" class="text-muted" style="text-align:center; padding:1.5rem;">ไม่พบข้อมูลตู้ Kiosk ในช่วงเวลาที่เลือก</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Section B: Service Point / Clinic Pareto 80/20 -->
      <div class="card mb-3">
        <div class="card-header" style="flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h3 class="card-title" style="margin:0;">Pareto 80/20 — สัดส่วนจุดบริการ / คลินิกที่ใช้งานมากที่สุด (Top 12)</h3>
            <div class="text-sm text-muted">จุดบริการหลัก <strong>${d.highlights.pareto80Count} คลินิกแรก</strong> (จากทั้งหมด ${d.highlights.totalClinicsActive} คลินิก) ครองสัดส่วนปริมาณผู้รับบริการสูงถึง 80% ของโรงพยาบาล</div>
          </div>
          <div class="flex items-center gap-3 text-xs">
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#0ea5e9;"></i>ตู้ Kiosk</span>
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#8b5cf6;"></i>เจ้าหน้าที่</span>
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#e11d48;"></i>% สะสม (Pareto)</span>
          </div>
        </div>
        <div class="card-body">
          ${buildParetoSvg(d.byClinic)}
        </div>
      </div>

      <!-- Service Point Table -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title" style="margin:0;">ตารางรายละเอียดจุดบริการ / คลินิกทั้งหมด (${d.byClinic.length} จุดบริการ)</h3>
        </div>
        <div class="card-body" style="padding:0.5rem 0.75rem; max-height:420px; overflow:auto;">
          <table class="sr-table">
            <thead>
              <tr>
                <th>อันดับ</th>
                <th>จุดบริการ / คลินิก</th>
                <th class="num">ยอดรวม</th>
                <th class="num">สัดส่วน</th>
                <th class="num">สะสม %</th>
                <th class="num">เฉลี่ย 1ด.</th>
                <th class="num">เฉลี่ย 3ด.</th>
                <th class="num">เฉลี่ย 6ด.</th>
                <th class="num">Kiosk %</th>
                <th class="num">จนท. %</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th>Peak</th>
              </tr>
            </thead>
            <tbody>
              ${d.byClinic.map((c, i) => `
                <tr class="sr-clickable-row ${state.cln === c.cln ? 'sr-row-active' : ''}" data-pick-cln="${escapeHtml(c.cln)}" title="คลิกเพื่อกรองเฉพาะคลินิกนี้">
                  <td class="font-mono text-muted">#${i + 1}</td>
                  <td><strong>${escapeHtml(c.clinicName)}</strong> <span class="text-xs text-muted font-mono">(${escapeHtml(c.cln)})</span></td>
                  <td class="num font-mono"><strong>${fmtNum(c.total)}</strong></td>
                  <td class="num font-mono">${c.sharePct}%</td>
                  <td class="num font-mono" style="color:${c.cumPct <= 80 ? '#e11d48' : '#64748b'}; font-weight:${c.cumPct <= 80 ? '700' : '400'};">${c.cumPct}%</td>
                  <td class="num font-mono" style="color:var(--primary); font-weight:700;">${fmtDec(c.avg1m)}</td>
                  <td class="num font-mono">${fmtDec(c.avg3m)}</td>
                  <td class="num font-mono text-muted">${fmtDec(c.avg6m)}</td>
                  <td class="num font-mono" style="color:#0284c7;">${c.kioskPct}%</td>
                  <td class="num font-mono" style="color:#7c3aed;">${c.staffPct}%</td>
                  <td class="num font-mono" style="color:#059669;">${fmtNum(c.slot)}</td>
                  <td class="num font-mono" style="color:#2563eb;">${fmtNum(c.normalAppt)}</td>
                  <td class="num font-mono" style="color:#d97706;">${fmtNum(c.walkin)}</td>
                  <td><span class="badge badge-neutral">${escapeHtml(c.peakHourLabel)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderStaffTab(d) {
    const sr = d.staffReport;
    const sb1 = sr.benchmarks['1m'];
    const sb3 = sr.benchmarks['3m'];
    const sb6 = sr.benchmarks['6m'];
    const cur = sr.benchmarks[d.range];

    const q = state.staffSearch.trim().toLowerCase();
    const filteredMembers = q
      ? sr.byMember.filter(m =>
          m.name.toLowerCase().includes(q) ||
          m.code.toLowerCase().includes(q) ||
          m.position.toLowerCase().includes(q) ||
          m.topClinicName.toLowerCase().includes(q)
        )
      : sr.byMember;

    const maxMember = Math.max(...sr.byMember.map(m => m.total), 1);

    return `
      <div class="alert alert-info mb-3" style="padding:0.65rem 0.95rem; font-size:0.86rem;">
        <div>
          <strong>รายงานแยก: การลงทะเบียนโดยเจ้าหน้าที่ (Staff Counter Registration)</strong> —
          วิเคราะห์เฉพาะรายการลงทะเบียนที่ดำเนินการโดยเจ้าหน้าที่ห้องบัตร/จุดบริการ (<code>ovst.register</code> ไม่ใช่ตู้ Kiosk)
          พร้อมค่าเฉลี่ย 1 / 3 / 6 เดือน และจำแนกผู้ป่วยที่มีนัดแต่ยังมาลงทะเบียนกับเจ้าหน้าที่ เพื่อวางแผนบริหารคิวหน้างาน
        </div>
      </div>

      <!-- Staff KPI Row -->
      <div class="grid grid-4 mb-3">
        <div class="exec-kpi-card" style="border-top-color:#8b5cf6;">
          <div class="exec-kpi-label">ยอดลงทะเบียนโดยเจ้าหน้าที่ (${escapeHtml(cur.label)})</div>
          <div class="exec-kpi-val" style="color:#7c3aed;">${fmtNum(cur.total)}</div>
          <div class="exec-kpi-sub">คิดเป็น <strong>${sr.hospitalSharePct}%</strong> ของยอดรับบริการทั้งหมด</div>
        </div>
        <div class="exec-kpi-card" style="border-top-color:#0ea5e9;">
          <div class="exec-kpi-label">ค่าเฉลี่ย / วันทำการ (1ด. / 3ด. / 6ด.)</div>
          <div class="exec-kpi-val" style="color:#0284c7;">${fmtDec(sb1.avgPerWorkday)}</div>
          <div class="exec-kpi-sub">3 เดือน: <strong>${fmtDec(sb3.avgPerWorkday)}</strong> • 6 เดือน: <strong>${fmtDec(sb6.avgPerWorkday)}</strong> ราย/วัน</div>
        </div>
        <div class="exec-kpi-card cross-warn">
          <div class="exec-kpi-label">ผู้ป่วยมีนัดที่มาลงทะเบียนกับเจ้าหน้าที่</div>
          <div class="flex items-baseline gap-2">
            <div class="exec-kpi-val" style="color:#d97706;">${fmtNum(sr.appointedByStaffCount)}</div>
            <span class="badge badge-warning">${sr.appointedByStaffPct}%</span>
          </div>
          <div class="exec-kpi-sub">โอกาสส่งเสริมให้ใช้ตู้ Kiosk เพื่อลดคิวห้องบัตร</div>
        </div>
        <div class="exec-kpi-card slot">
          <div class="exec-kpi-label">เจ้าหน้าที่ปฏิบัติงาน / ช่วง Peak</div>
          <div class="flex items-baseline gap-2">
            <div class="exec-kpi-val" style="color:#059669;">${sr.activeStaffCount} คน</div>
            <span class="badge badge-danger">Peak ${sr.peakHour ? escapeHtml(sr.peakHour.label) : '-'}</span>
          </div>
          <div class="exec-kpi-sub">สูงสุด: ${escapeHtml(sr.topStaff?.name || '-')} (${fmtNum(sr.topStaff?.total || 0)} ราย)</div>
        </div>
      </div>

      <!-- Staff Hourly Chart -->
      <div class="card mb-3">
        <div class="card-header">
          <div>
            <h3 class="card-title" style="margin:0;">กราฟการลงทะเบียนโดยเจ้าหน้าที่ตามช่วงเวลา (แยกประเภทนัด: Slot / นัดปกติ / Walk-in)</h3>
            <div class="text-sm text-muted">สะท้อนภาระงานจริงของเคาน์เตอร์เจ้าหน้าที่ในแต่ละชั่วโมง พร้อมเส้นค่าเฉลี่ย/วันทำการ</div>
          </div>
          <div class="flex items-center gap-3 text-xs">
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#10b981;"></i>นัด Slot Time</span>
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#3b82f6;"></i>นัดปกติ</span>
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#f59e0b;"></i>Walk-in</span>
          </div>
        </div>
        <div class="card-body">
          ${buildHourlyStackedSvg(sr.byHour, 'type', cur.workdays)}
        </div>
      </div>

      <!-- Staff by Clinic + Staff Leaderboard -->
      <div class="grid grid-2 mb-3" style="align-items:start;">
        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <h3 class="card-title" style="margin:0;">จุดบริการ/คลินิกที่เจ้าหน้าที่ลงทะเบียนมากที่สุด (Top 15)</h3>
          </div>
          <div class="card-body" style="padding:0.5rem 0.75rem; max-height:380px; overflow:auto;">
            <table class="sr-table">
              <thead>
                <tr>
                  <th>คลินิก / จุดบริการ</th>
                  <th class="num">ยอด จนท.</th>
                  <th class="num">เฉลี่ย/วัน</th>
                  <th class="num">% ในคลินิก</th>
                  <th class="num">มีนัด</th>
                  <th class="num">Walk-in</th>
                </tr>
              </thead>
              <tbody>
                ${sr.byClinic.slice(0, 15).map(c => `
                  <tr>
                    <td><strong>${escapeHtml(c.clinicName)}</strong></td>
                    <td class="num font-mono"><strong>${fmtNum(c.total)}</strong></td>
                    <td class="num font-mono" style="color:var(--primary);">${fmtDec(c.avgPerWorkday)}</td>
                    <td class="num font-mono"><span class="badge ${c.staffRatioInClinicPct >= 70 ? 'badge-warning' : 'badge-neutral'}">${c.staffRatioInClinicPct}%</span></td>
                    <td class="num font-mono" style="color:#2563eb;">${fmtNum(c.slot + c.normalAppt)}</td>
                    <td class="num font-mono" style="color:#d97706;">${fmtNum(c.walkin)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <h3 class="card-title" style="margin:0;">เปรียบเทียบค่าเฉลี่ยการลงทะเบียนโดยเจ้าหน้าที่ (1ด. / 3ด. / 6ด.)</h3>
          </div>
          <div class="card-body" style="padding:0.5rem 0.75rem;">
            <table class="sr-table">
              <thead>
                <tr>
                  <th>ช่วงเวลา</th>
                  <th class="num">ยอดรวม</th>
                  <th class="num">เฉลี่ย/วัน</th>
                  <th class="num">นัด Slot/วัน</th>
                  <th class="num">นัดปกติ/วัน</th>
                  <th class="num">Walk-in/วัน</th>
                </tr>
              </thead>
              <tbody>
                ${[
                  { k: '1m', b: sb1 },
                  { k: '3m', b: sb3 },
                  { k: '6m', b: sb6 },
                ].map(({ k, b }) => `
                  <tr class="${k === d.range ? 'sr-row-active' : ''}">
                    <td><strong>${escapeHtml(b.label)}</strong></td>
                    <td class="num font-mono"><strong>${fmtNum(b.total)}</strong></td>
                    <td class="num font-mono" style="color:#7c3aed; font-weight:700;">${fmtDec(b.avgPerWorkday)}</td>
                    <td class="num font-mono" style="color:#059669;">${fmtDec(b.avgSlotPerWorkday)}</td>
                    <td class="num font-mono" style="color:#2563eb;">${fmtDec(b.avgNormalApptPerWorkday)}</td>
                    <td class="num font-mono" style="color:#d97706;">${fmtDec(b.avgWalkinPerWorkday)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Full Staff Member Workload Table -->
      <div class="card">
        <div class="card-header" style="flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h3 class="card-title" style="margin:0;">รายละเอียดรายเจ้าหน้าที่ผู้ลงทะเบียน (${filteredMembers.length} คน)</h3>
            <div class="text-sm text-muted">เปรียบเทียบปริมาณงานจริงและค่าเฉลี่ย/วันทำการ ย้อนหลัง 1 เดือน / 3 เดือน / 6 เดือน</div>
          </div>
          <input id="sr-staff-search" class="form-control form-control-sm" style="width:260px;" placeholder="ค้นหารหัส, ชื่อเจ้าหน้าที่, ตำแหน่ง, คลินิก..." value="${escapeHtml(state.staffSearch)}">
        </div>
        <div class="card-body" style="padding:0.5rem 0.75rem; max-height:460px; overflow:auto;">
          <table class="sr-table">
            <thead>
              <tr>
                <th>อันดับ</th>
                <th>เจ้าหน้าที่ (รหัส)</th>
                <th>ตำแหน่ง</th>
                <th style="min-width:140px;">สัดส่วนงาน</th>
                <th class="num">ยอดรวม</th>
                <th class="num">เฉลี่ย 1ด.</th>
                <th class="num">เฉลี่ย 3ด.</th>
                <th class="num">เฉลี่ย 6ด.</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th>Peak</th>
                <th>คลินิกหลัก</th>
              </tr>
            </thead>
            <tbody>
              ${filteredMembers.length ? filteredMembers.map((m, idx) => {
                const barW = Math.max(2, (m.total / maxMember) * 100);
                return `
                  <tr>
                    <td class="font-mono text-muted">#${idx + 1}</td>
                    <td><strong>${escapeHtml(m.name)}</strong> <span class="text-xs text-muted font-mono">[${escapeHtml(m.code)}]</span></td>
                    <td class="text-sm text-muted">${escapeHtml(m.position)}</td>
                    <td>
                      <div class="sr-inline-bar-wrap">
                        <div class="sr-inline-bar-track"><div class="sr-inline-bar-fill" style="width:${barW}%; background:#8b5cf6;"></div></div>
                        <span class="font-mono text-xs" style="min-width:40px; text-align:right;">${m.sharePct}%</span>
                      </div>
                    </td>
                    <td class="num font-mono"><strong>${fmtNum(m.total)}</strong></td>
                    <td class="num font-mono" style="color:#7c3aed; font-weight:700;">${fmtDec(m.avg1m)}</td>
                    <td class="num font-mono">${fmtDec(m.avg3m)}</td>
                    <td class="num font-mono text-muted">${fmtDec(m.avg6m)}</td>
                    <td class="num font-mono" style="color:#059669;">${fmtNum(m.slot)}</td>
                    <td class="num font-mono" style="color:#2563eb;">${fmtNum(m.normalAppt)}</td>
                    <td class="num font-mono" style="color:#d97706;">${fmtNum(m.walkin)}</td>
                    <td><span class="badge badge-neutral">${escapeHtml(m.peakHourLabel)}</span></td>
                    <td class="text-sm">${escapeHtml(m.topClinicName)}</td>
                  </tr>
                `;
              }).join('') : '<tr><td colspan="13" class="text-muted" style="text-align:center; padding:1.5rem;">ไม่พบรายชื่อเจ้าหน้าที่ที่ค้นหา</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function exportCsv() {
    const d = state.data;
    if (!d) return;
    let filename = `hislot-service-report-${state.tab}-${d.range}.csv`;
    const lines = [];

    if (state.tab === 'staff') {
      lines.push(['อันดับ', 'รหัสเจ้าหน้าที่', 'ชื่อ-สกุล', 'ตำแหน่ง', 'ยอดรวม', 'สัดส่วน(%)', 'เฉลี่ย/วัน(1ด.)', 'เฉลี่ย/วัน(3ด.)', 'เฉลี่ย/วัน(6ด.)', 'นัด Slot', 'นัดปกติ', 'Walk-in', 'Peak Hour', 'คลินิกหลัก'].join(','));
      d.staffReport.byMember.forEach((m, i) => {
        lines.push([i + 1, `"${m.code}"`, `"${m.name}"`, `"${m.position}"`, m.total, m.sharePct, m.avg1m, m.avg3m, m.avg6m, m.slot, m.normalAppt, m.walkin, `"${m.peakHourLabel}"`, `"${m.topClinicName}"`].join(','));
      });
    } else if (state.tab === 'kiosk_clinic') {
      lines.push(['ประเภท', 'ชื่อตู้/คลินิก', 'ยอดรวม', 'สัดส่วน(%)', 'เฉลี่ย/วัน(1ด.)', 'เฉลี่ย/วัน(3ด.)', 'เฉลี่ย/วัน(6ด.)', 'นัด Slot', 'นัดปกติ', 'Walk-in', 'Peak Hour'].join(','));
      d.byKiosk.forEach((k) => {
        lines.push(['KIOSK', `"${k.kioskName}"`, k.total, k.sharePct, k.avg1m, k.avg3m, k.avg6m, k.slot, k.normalAppt, k.walkin, `"${k.peakHourLabel}"`].join(','));
      });
      d.byClinic.forEach((c) => {
        lines.push(['CLINIC', `"${c.clinicName} (${c.cln})"`, c.total, c.sharePct, c.avg1m, c.avg3m, c.avg6m, c.slot, c.normalAppt, c.walkin, `"${c.peakHourLabel}"`].join(','));
      });
    } else if (state.tab === 'time') {
      lines.push(['ช่วงเวลา', 'ยอดรวม', 'สัดส่วน(%)', 'เฉลี่ย/วันทำการ', 'นัด Slot', 'นัดปกติ', 'Walk-in', 'ตู้ Kiosk', 'เจ้าหน้าที่'].join(','));
      d.byHour.forEach((h) => {
        lines.push([`"${h.rangeLabel}"`, h.total, h.sharePct, h.avgPerWorkday, h.slot, h.normalAppt, h.walkin, h.kiosk, h.staff].join(','));
      });
    } else {
      lines.push(['ช่วงเวลา', 'วันทำการ', 'ยอดรวม', 'เฉลี่ย/วันทำการ', 'นัด Slot/วัน', 'นัดปกติ/วัน', 'Walk-in/วัน', 'Kiosk/วัน', 'เจ้าหน้าที่/วัน', 'สัดส่วน Kiosk(%)'].join(','));
      ['1m', '3m', '6m'].forEach((k) => {
        const b = d.benchmarks[k];
        lines.push([`"${b.label}"`, b.workdays, b.total, b.avgPerWorkday, b.avgSlotPerWorkday, b.avgNormalApptPerWorkday, b.avgWalkinPerWorkday, b.avgKioskPerWorkday, b.avgStaffPerWorkday, b.kioskPct].join(','));
      });
    }

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`ส่งออกไฟล์ ${filename} เรียบร้อย`, 'success');
  }

  function renderCurrentTab() {
    const d = state.data;
    if (!d) return;
    syncTabControlVisibility();

    const cur = d.benchmarks[d.range];
    const clnLabel = state.cln === 'ALL'
      ? 'ทุกจุดบริการ'
      : (d.filters.clinics.find(c => c.cln === state.cln)?.clinicName || state.cln);
    const kioskLabel = state.kiosk === 'ALL' ? 'ทุกตู้ Kiosk' : state.kiosk;
    elSub.textContent = `ช่วงข้อมูล: ${formatThaiDate(cur.startDate)} – ${formatThaiDate(cur.endDate)} (${cur.workdays} วันทำการ) • ${clnLabel} • ${kioskLabel}`;

    if (state.tab === 'overview') elBody.innerHTML = renderOverviewTab(d);
    else if (state.tab === 'time') elBody.innerHTML = renderTimeTab(d);
    else if (state.tab === 'kiosk_clinic') elBody.innerHTML = renderKioskClinicTab(d);
    else if (state.tab === 'staff') elBody.innerHTML = renderStaffTab(d);

    bindTooltips();

    // Bind dynamic inner controls
    const jumpStaffBtn = elBody.querySelector('#sr-jump-staff-tab');
    if (jumpStaffBtn) {
      jumpStaffBtn.onclick = () => {
        state.tab = 'staff';
        container.querySelectorAll('#sr-tabs [data-srtab]').forEach(b => b.classList.toggle('active', b.dataset.srtab === 'staff'));
        renderCurrentTab();
      };
    }

    elBody.querySelectorAll('#sr-hour-mode-seg [data-hmode]').forEach((btn) => {
      btn.onclick = () => {
        state.hourStackMode = btn.dataset.hmode;
        renderCurrentTab();
      };
    });

    const clearKioskBtn = elBody.querySelector('#sr-clear-kiosk');
    if (clearKioskBtn) {
      clearKioskBtn.onclick = () => {
        state.kiosk = 'ALL';
        elKioskSel.value = 'ALL';
        loadData(false);
      };
    }

    elBody.querySelectorAll('[data-pick-kiosk]').forEach((row) => {
      row.onclick = () => {
        const picked = row.dataset.pickKiosk;
        state.kiosk = state.kiosk === picked ? 'ALL' : picked;
        elKioskSel.value = state.kiosk;
        loadData(false);
      };
    });

    elBody.querySelectorAll('[data-pick-cln]').forEach((row) => {
      row.onclick = () => {
        const picked = row.dataset.pickCln;
        state.cln = state.cln === picked ? 'ALL' : picked;
        elClnSel.value = state.cln;
        loadData(false);
      };
    });

    const staffSearchInput = elBody.querySelector('#sr-staff-search');
    if (staffSearchInput) {
      staffSearchInput.oninput = (e) => {
        state.staffSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderCurrentTab();
        const nextInput = elBody.querySelector('#sr-staff-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      };
    }
  }

  async function loadData(forceRefresh = false) {
    if (state.loading) return;
    state.loading = true;
    elBody.innerHTML = '<div class="card"><div class="card-body text-muted" style="text-align:center; padding:2.5rem;">กำลังประมวลผลข้อมูลการรับบริการ 1 / 3 / 6 เดือน...</div></div>';
    try {
      const qs = new URLSearchParams({
        range: state.range,
        cln: state.cln,
        kiosk: state.kiosk,
        channel: state.channel,
        refresh: forceRefresh ? '1' : '0',
      });
      const data = await api(`/api/admin/service-report?${qs.toString()}`);
      state.data = data;
      populateFilterDropdowns(data);
      renderCurrentTab();
    } catch (err) {
      elBody.innerHTML = `<div class="alert alert-danger">โหลดรายงานการรับบริการไม่สำเร็จ: ${escapeHtml(err.message)}</div>`;
    } finally {
      state.loading = false;
    }
  }

  // Bind top-level controls
  container.querySelectorAll('#sr-range-seg [data-range]').forEach((btn) => {
    btn.onclick = () => {
      if (state.range === btn.dataset.range) return;
      state.range = btn.dataset.range;
      container.querySelectorAll('#sr-range-seg [data-range]').forEach(b => b.classList.toggle('active', b.dataset.range === state.range));
      loadData(false);
    };
  });

  container.querySelectorAll('#sr-channel-seg [data-channel]').forEach((btn) => {
    btn.onclick = () => {
      if (state.channel === btn.dataset.channel) return;
      state.channel = btn.dataset.channel;
      container.querySelectorAll('#sr-channel-seg [data-channel]').forEach(b => b.classList.toggle('active', b.dataset.channel === state.channel));
      loadData(false);
    };
  });

  elClnSel.onchange = () => {
    state.cln = elClnSel.value || 'ALL';
    loadData(false);
  };

  elKioskSel.onchange = () => {
    state.kiosk = elKioskSel.value || 'ALL';
    loadData(false);
  };

  container.querySelectorAll('#sr-tabs [data-srtab]').forEach((btn) => {
    btn.onclick = () => {
      if (state.tab === btn.dataset.srtab) return;
      state.tab = btn.dataset.srtab;
      container.querySelectorAll('#sr-tabs [data-srtab]').forEach(b => b.classList.toggle('active', b.dataset.srtab === state.tab));
      renderCurrentTab();
    };
  });

  container.querySelector('#sr-btn-refresh').onclick = () => loadData(true);
  container.querySelector('#sr-btn-csv').onclick = exportCsv;

  await loadData(false);
}
