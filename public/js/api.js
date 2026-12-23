export const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
export const THAI_DAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
export const THAI_DAYS_FULL = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];

export async function api(path, options = {}) {
  const cfg = {
    credentials: 'include',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
  };
  if (cfg.body && typeof cfg.body !== 'string') {
    cfg.body = JSON.stringify(cfg.body);
  }
  const res = await fetch(path, cfg);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data?.code;
    err.data = data;
    throw err;
  }
  return data;
}

export function formatThaiDate(ymd, full = false) {
  if (!ymd) return '-';
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymd;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const be = y + 543;
  if (full) {
    const dt = new Date(y, mo, d);
    return `${THAI_DAYS_FULL[dt.getDay()]}ที่ ${d} ${THAI_MONTHS_FULL[mo]} ${be}`;
  }
  return `${d} ${THAI_MONTHS_SHORT[mo]} ${be}`;
}

export function getDayShort(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return THAI_DAYS_SHORT[dt.getDay()];
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function showToast(message, type = 'info', duration = 3600) {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const meta = {
    success: {
      title: 'ดำเนินการสำเร็จ',
      icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>',
    },
    error: {
      title: 'ไม่สามารถดำเนินการได้',
      icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
    },
    warning: {
      title: 'แจ้งเตือน',
      icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
    },
    info: {
      title: 'ข้อมูลระบบ',
      icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>',
    },
  };
  const cfg = meta[type] || meta.info;

  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', 'alert');
  el.innerHTML = `
    <div class="toast-icon">${cfg.icon}</div>
    <div class="toast-body">
      <div class="toast-title">${cfg.title}</div>
      <div class="toast-msg">${escapeHtml(message)}</div>
    </div>
    <button type="button" class="toast-close" aria-label="ปิด">&times;</button>
  `;

  let closed = false;
  const dismiss = () => {
    if (closed) return;
    closed = true;
    el.style.opacity = '0';
    el.style.transform = 'scale(0.95)';
    el.style.transition = 'opacity 0.18s ease, transform 0.18s ease';
    setTimeout(() => el.remove(), 200);
  };
  el.onclick = dismiss;
  container.appendChild(el);
  setTimeout(dismiss, duration);
}

export function applyFontScale(scale) {
  const valid = ['100', '125', '150', '200'];
  const val = valid.includes(String(scale)) ? String(scale) : '100';
  document.documentElement.setAttribute('data-font-scale', val);
  localStorage.setItem('hislot_font_scale', val);
  document.querySelectorAll('.font-scale-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.scale === val);
  });
}

export function initFontScale() {
  const saved = localStorage.getItem('hislot_font_scale') || '100';
  applyFontScale(saved);
}

export function encodeClinicPreview(cln) {
  const s = String(cln || '').trim();
  if (!s) return '';
  return /^[0-9]/.test(s) ? s.charAt(0) : s.slice(0, 5);
}

/**
 * Appointment status row color class:
 * - White ('appt-row-arrived'): arrived (fuok === 1)
 * - Pink ('appt-row-overdue'): not arrived (fuok === 0) AND past appointment date/time
 * - Green ('appt-row-slot'): active Slot appointment (slot_id != null, fuok === 0, not overdue)
 * - Default ('appt-row-legacy'): standard non-slot future appointment
 */
export function getAppointmentRowClass(row) {
  const fuok = Number(row?.fuok || 0);
  if (fuok === 1) return 'appt-row-arrived';

  const now = new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const nowTimeInt = now.getHours() * 100 + now.getMinutes();

  const fudate = String(row?.fudate || '').slice(0, 10);
  const futime = Number(row?.futime || 0);

  const isOverdue =
    (fudate && fudate < todayYmd) ||
    (fudate === todayYmd && futime > 0 && nowTimeInt > futime);

  if (isOverdue) return 'appt-row-overdue';
  if (row?.slot_id) return 'appt-row-slot';
  return 'appt-row-legacy';
}

/**
 * Normalize user-typed 24-hour time string into "HH:MM" (00:00 - 23:59).
 * Accepts: "8:30", "08:30", "8.30", "0830", "830", "14", "14:00", etc.
 */
export function normalize24hTime(raw, fallback = '08:00') {
  const s = String(raw || '').trim().replace('.', ':');
  if (!s) return fallback;

  let h = 0;
  let m = 0;
  const colonMatch = s.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colonMatch) {
    h = Number(colonMatch[1]);
    m = Number(colonMatch[2]);
  } else if (/^\d{3,4}$/.test(s)) {
    const padded = s.padStart(4, '0');
    h = Number(padded.slice(0, 2));
    m = Number(padded.slice(2, 4));
  } else if (/^\d{1,2}$/.test(s)) {
    h = Number(s);
    m = 0;
  } else {
    return fallback;
  }

  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function ensure24hTimeDatalist() {
  if (document.getElementById('hislot-time-24h')) return;
  const dl = document.createElement('datalist');
  dl.id = 'hislot-time-24h';
  const opts = [];
  for (let h = 6; h <= 20; h++) {
    for (const m of [0, 30]) {
      if (h === 20 && m > 0) continue;
      opts.push(`<option value="${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}"></option>`);
    }
  }
  dl.innerHTML = opts.join('');
  document.body.appendChild(dl);
}

/**
 * Bind all `<input data-time24>` elements inside `rootEl` for strict 24-hour HH:MM display & input
 * (never shows AM/PM regardless of OS/browser locale).
 */
export function attach24hTimeInputs(rootEl = document) {
  ensure24hTimeDatalist();
  rootEl.querySelectorAll('input[data-time24]').forEach(el => {
    if (el.dataset.time24Bound) return;
    el.dataset.time24Bound = '1';
    el.setAttribute('list', 'hislot-time-24h');
    el.setAttribute('inputmode', 'numeric');
    el.setAttribute('maxlength', '5');
    el.setAttribute('autocomplete', 'off');
    if (!el.placeholder) el.placeholder = 'HH:MM';

    const fallback = normalize24hTime(el.value || el.defaultValue || '08:00', '08:00');
    el.value = fallback;
    el.dataset.lastValidTime = fallback;

    el.addEventListener('input', () => {
      let v = el.value.replace(/[^\d:.]/g, '').replace('.', ':');
      if (/^\d{4}$/.test(v)) {
        v = `${v.slice(0, 2)}:${v.slice(2, 4)}`;
      }
      if (v !== el.value) el.value = v;
    });

    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const cur = normalize24hTime(el.value, el.dataset.lastValidTime || '08:00');
        const [hh, mm] = cur.split(':').map(Number);
        const step = Number(el.dataset.timeStep || 15);
        let total = hh * 60 + mm + (e.key === 'ArrowUp' ? step : -step);
        if (total < 0) total = 23 * 60 + 45;
        if (total >= 24 * 60) total = 0;
        const next = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
        el.value = next;
        el.dataset.lastValidTime = next;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    const finalize = () => {
      const norm = normalize24hTime(el.value, el.dataset.lastValidTime || '08:00');
      el.value = norm;
      el.dataset.lastValidTime = norm;
    };
    el.addEventListener('blur', finalize);
    el.addEventListener('change', finalize);
  });
}

const SLOT_PERSON_SVG = `<svg class="slot-person-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="4.2"></circle><path d="M4.2 20.5c0-4.2 3.5-7 7.8-7s7.8 2.8 7.8 7z"></path></svg>`;

export function renderSlotLegendHtml() {
  return `
    <div class="slot-blocks-legend">
      <span class="slot-blocks-legend-item"><span class="slot-blk is-booked">${SLOT_PERSON_SVG}</span>มี Slot (นัดแล้ว)</span>
      <span class="slot-blocks-legend-item"><span class="slot-blk is-empty">${SLOT_PERSON_SVG}</span>Slot ว่าง</span>
    </div>
  `;
}

/**
 * Render visual person-icon slots inside a Slot Card:
 *   Green person icon = occupied (booked) slot
 *   White person icon = available (empty) slot
 */
export function renderSlotBlocksHtml(bookedCount, maxQuota) {
  const booked = Math.max(0, Number(bookedCount) || 0);
  const quota = Math.max(0, Number(maxQuota) || 0);
  if (quota <= 0) {
    return '<div class="slot-blocks-wrap"><span class="text-sm text-muted">ไม่จำกัดโควตา</span></div>';
  }

  // Cap visual tiles at 60 so huge quotas stay clean; scale proportionally if > 60
  const maxVisual = 60;
  const totalTiles = quota <= maxVisual ? quota : maxVisual;
  const filledTiles = quota <= maxVisual
    ? Math.min(booked, quota)
    : Math.min(totalTiles, Math.round((booked / quota) * totalTiles));
  const overflow = booked > quota ? booked - quota : 0;

  const tiles = [];
  for (let i = 0; i < totalTiles; i++) {
    const isBooked = i < filledTiles;
    const tip = quota <= maxVisual
      ? `Slot ที่ ${i + 1}: ${isBooked ? 'มีนัดแล้ว' : 'ว่าง'}`
      : `${isBooked ? 'มีนัดแล้ว' : 'ว่าง'} (${booked}/${quota} ราย)`;
    tiles.push(`<span class="slot-blk ${isBooked ? 'is-booked' : 'is-empty'}" title="${tip}">${SLOT_PERSON_SVG}</span>`);
  }

  const overflowHtml = overflow > 0
    ? `<div class="slot-blk-over-row"><span class="slot-blk-over" title="เกินโควตา ${overflow} ราย">เกินโควตา +${overflow}</span></div>`
    : '';

  return `
    <div class="slot-blocks-wrap" aria-label="นัดแล้ว ${booked} จาก ${quota} ช่อง">
      <div class="slot-blocks-count" title="นัดแล้ว ${booked} / ${quota} ราย">
        <strong>${booked}</strong><span>/${quota}</span>
      </div>
      <div class="slot-blocks-main">
        <div class="slot-blocks-grid">
          ${tiles.join('')}
        </div>
        ${overflowHtml}
      </div>
    </div>
  `;
}
