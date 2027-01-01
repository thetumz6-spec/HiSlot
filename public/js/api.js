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
  try { localStorage.setItem('hislot_font_scale', val); } catch {}
  document.querySelectorAll('.font-scale-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.scale === val);
  });
}

export function initFontScale() {
  let saved = '100';
  try { saved = localStorage.getItem('hislot_font_scale') || '100'; } catch {}
  applyFontScale(saved);
}

export const UI_THEMES = [
  {
    id: 'default',
    name: 'Default Theme',
    shortLabel: 'Default Theme',
    badge: 'ธีมปัจจุบัน',
    description: 'ธีมดั้งเดิมของ HiSlot แถบเมนูสีกรมท่าเข้ม เน้นสีฟ้าสดใส คมชัดระดับ Enterprise',
  },
  {
    id: 'modern',
    name: 'Modern',
    shortLabel: 'Modern',
    badge: 'QC Modern',
    description: 'โทนสว่างคลินิกมาตรฐานสากล (WCAG AA) สะอาดตา แถบเมนูสีขาว ลดความล้าสายตา',
  },
  {
    id: 'legacy',
    name: 'Legacy',
    shortLabel: 'Legacy',
    badge: 'QC Legacy',
    description: 'สไตล์เดสก์ท็อปโรงพยาบาลคลาสสิก โทนฟ้าเงิน ขอบตารางคมชัด เหมาะกับงานข้อมูลหนาแน่น',
  },
];

const VALID_THEME_IDS = new Set(UI_THEMES.map(t => t.id));
const THEME_STORAGE_KEY = 'hislot_ui_theme';

export function getTheme() {
  let saved = 'default';
  try { saved = localStorage.getItem(THEME_STORAGE_KEY) || 'default'; } catch {}
  return VALID_THEME_IDS.has(saved) ? saved : 'default';
}

export function applyTheme(theme, { notifyResize = true } = {}) {
  const val = VALID_THEME_IDS.has(String(theme)) ? String(theme) : 'default';
  document.documentElement.setAttribute('data-theme', val);
  if (document.body) {
    document.body.classList.remove('theme-default', 'theme-modern', 'theme-legacy');
    document.body.classList.add(`theme-${val}`);
  }
  try { localStorage.setItem(THEME_STORAGE_KEY, val); } catch {}
  document.querySelectorAll('[data-theme-select]').forEach(sel => {
    if (sel.value !== val) sel.value = val;
  });
  document.querySelectorAll('[data-set-theme]').forEach(card => {
    card.classList.toggle('selected', card.dataset.setTheme === val);
  });
  if (notifyResize) {
    requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent('hislot:theme-changed', { detail: { theme: val } }));
      window.dispatchEvent(new Event('resize'));
    });
  }
  return val;
}

export function initTheme() {
  return applyTheme(getTheme(), { notifyResize: false });
}

export function bindThemeSelectors(root = document, { toastOnChange = true } = {}) {
  root.querySelectorAll('[data-theme-select]').forEach(sel => {
    if (sel.dataset.themeBound) return;
    sel.dataset.themeBound = '1';
    sel.value = getTheme();
    sel.addEventListener('change', () => {
      const next = applyTheme(sel.value);
      if (toastOnChange) {
        const meta = UI_THEMES.find(t => t.id === next);
        showToast(`เปลี่ยนธีมเป็น ${meta ? meta.name : next} แล้ว`, 'info', 2000);
      }
    });
  });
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
      if (el.readOnly || el.disabled) return;
      let v = el.value.replace(/[^\d:.]/g, '').replace('.', ':');
      if (/^\d{4}$/.test(v)) {
        v = `${v.slice(0, 2)}:${v.slice(2, 4)}`;
      }
      if (v !== el.value) el.value = v;
    });

    el.addEventListener('keydown', (e) => {
      if (el.readOnly || el.disabled) return;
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

/**
 * Global Table UX Enhancer (auto-initialized once per page):
 *  1) Click-and-drag panning (horizontal & vertical) on ALL tables (Tabulator + HTML <table>).
 *  2) Instant floating hover tooltip when hovering truncated/compact table cells.
 */
function initGlobalTableUX() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__hislotGlobalTableUxBound) return;
  window.__hislotGlobalTableUxBound = true;

  // ---------- 1) Drag-to-scroll on ALL tables ----------
  let dragState = null;
  let suppressNextClickUntil = 0;

  function findScrollableAncestor(startEl) {
    let el = startEl;
    let fallback = null;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = window.getComputedStyle(el);
      const ox = style.overflowX;
      const oy = style.overflowY;
      const canX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay');
      const canY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay');
      if (canX || canY) {
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
          return el;
        }
        if (!fallback) fallback = el;
      }
      el = el.parentElement;
    }
    return fallback;
  }

  const endDrag = () => {
    if (!dragState) return;
    const { scroller, dragged } = dragState;
    scroller?.classList.remove('is-table-dragging');
    document.body.classList.remove('is-table-dragging');
    if (dragged) {
      suppressNextClickUntil = Date.now() + 180;
    }
    dragState = null;
  };

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button, a, input, select, textarea, label, .tabulator-col-resize-handle, .tabulator-header')) {
      return;
    }
    const holder = e.target.closest('.tabulator-tableholder');
    let scroller = null;
    if (holder) {
      scroller = holder;
    } else {
      const tbl = e.target.closest('table');
      if (!tbl) return;
      scroller = findScrollableAncestor(tbl.parentElement);
    }
    if (!scroller) return;

    dragState = {
      scroller,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: scroller.scrollLeft,
      startScrollTop: scroller.scrollTop,
      dragged: false,
    };
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.dragged) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      dragState.dragged = true;
      dragState.scroller.classList.add('is-table-dragging');
      document.body.classList.add('is-table-dragging');
      hideTooltip();
    }
    dragState.scroller.scrollLeft = dragState.startScrollLeft - dx;
    dragState.scroller.scrollTop = dragState.startScrollTop - dy;
  });

  document.addEventListener('mouseup', endDrag);
  window.addEventListener('blur', endDrag);

  document.addEventListener('click', (e) => {
    if (Date.now() < suppressNextClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // ---------- 2) Instant Hover Tooltip for truncated/compact table cells ----------
  let tipEl = null;
  let activeHoverCell = null;
  let stashedTitleEl = null;

  function ensureTipEl() {
    if (!tipEl || !document.body.contains(tipEl)) {
      tipEl = document.createElement('div');
      tipEl.className = 'table-cell-tooltip';
      tipEl.setAttribute('role', 'tooltip');
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }

  function restoreStashedTitle() {
    if (stashedTitleEl && stashedTitleEl.dataset.hislotOrigTitle !== undefined) {
      stashedTitleEl.setAttribute('title', stashedTitleEl.dataset.hislotOrigTitle);
      delete stashedTitleEl.dataset.hislotOrigTitle;
    }
    stashedTitleEl = null;
  }

  function hideTooltip() {
    restoreStashedTitle();
    activeHoverCell = null;
    if (tipEl) tipEl.classList.remove('is-visible');
  }

  function positionTooltip(clientX, clientY) {
    if (!tipEl || !tipEl.classList.contains('is-visible')) return;
    const pad = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = tipEl.getBoundingClientRect();
    let left = clientX + 14;
    let top = clientY + 16;
    if (left + rect.width + pad > vw) left = Math.max(pad, clientX - rect.width - 14);
    if (top + rect.height + pad > vh) top = Math.max(pad, clientY - rect.height - 14);
    tipEl.style.left = `${left}px`;
    tipEl.style.top = `${top}px`;
  }

  function isElementTruncated(el) {
    if (!el) return false;
    return el.scrollWidth > el.clientWidth + 1;
  }

  function extractCellTooltip(cell, target) {
    // Skip action icon buttons (keep their own native tooltips)
    if (target.closest('button, a, input, select')) return { text: '', titleHost: null };
    if (cell.querySelector('.action-icon-group') && !cell.innerText.trim()) {
      return { text: '', titleHost: null };
    }

    const titledChild = target.closest('[title]');
    const titleHost = (titledChild && cell.contains(titledChild))
      ? titledChild
      : (cell.hasAttribute('title') ? cell : null);
    const explicitTitle = titleHost ? String(titleHost.getAttribute('title') || '').trim() : '';

    const ellipsisChild = cell.querySelector('.cell-ellipsis, .cell-nowrap, span');
    const truncated = isElementTruncated(cell) || isElementTruncated(ellipsisChild);

    if (explicitTitle) {
      return { text: explicitTitle, titleHost };
    }
    if (truncated) {
      const raw = String(cell.innerText || '').replace(/\s+/g, ' ').trim();
      if (raw && raw !== '-') return { text: raw, titleHost: null };
    }
    return { text: '', titleHost: null };
  }

  document.addEventListener('mouseover', (e) => {
    if (dragState?.dragged) return;
    const cell = e.target.closest('.tabulator-cell, table td');
    if (!cell) {
      if (activeHoverCell) hideTooltip();
      return;
    }
    const { text, titleHost } = extractCellTooltip(cell, e.target);
    if (!text) {
      if (activeHoverCell) hideTooltip();
      return;
    }

    restoreStashedTitle();
    if (titleHost) {
      titleHost.dataset.hislotOrigTitle = text;
      titleHost.removeAttribute('title');
      stashedTitleEl = titleHost;
    }
    activeHoverCell = cell;
    const el = ensureTipEl();
    el.textContent = text;
    el.classList.add('is-visible');
    positionTooltip(e.clientX, e.clientY);
  });

  document.addEventListener('mousemove', (e) => {
    if (activeHoverCell && tipEl?.classList.contains('is-visible')) {
      positionTooltip(e.clientX, e.clientY);
    }
  });

  document.addEventListener('mouseout', (e) => {
    if (!activeHoverCell) return;
    const nextCell = e.relatedTarget?.closest?.('.tabulator-cell, table td');
    if (nextCell !== activeHoverCell) {
      hideTooltip();
    }
  });

  document.addEventListener('scroll', hideTooltip, true);

  // ---------- 3) Column Resize & Double-Click Auto-Fit (Tabulator + HTML <table>) ----------
  function measureNaturalCellWidth(el) {
    if (!el) return 0;
    const prevStyle = {
      width: el.style.width,
      minWidth: el.style.minWidth,
      maxWidth: el.style.maxWidth,
      overflow: el.style.overflow,
    };
    el.style.width = 'auto';
    el.style.minWidth = '0px';
    el.style.maxWidth = 'none';
    el.style.overflow = 'visible';

    const innerEllipsis = el.querySelectorAll('.cell-ellipsis, .cell-nowrap');
    const savedInner = [];
    innerEllipsis.forEach(sp => {
      savedInner.push([sp, sp.style.maxWidth, sp.style.overflow]);
      sp.style.maxWidth = 'none';
      sp.style.overflow = 'visible';
    });

    const w = Math.max(el.scrollWidth, Math.ceil(el.getBoundingClientRect().width));

    for (const [sp, mw, ov] of savedInner) {
      sp.style.maxWidth = mw;
      sp.style.overflow = ov;
    }
    el.style.width = prevStyle.width;
    el.style.minWidth = prevStyle.minWidth;
    el.style.maxWidth = prevStyle.maxWidth;
    el.style.overflow = prevStyle.overflow;
    return w;
  }

  // 3a) Tabulator: double-click on .tabulator-col-resize-handle -> auto-fit column to full content
  document.addEventListener('dblclick', (e) => {
    const handle = e.target.closest('.tabulator-col-resize-handle');
    if (!handle) return;
    const tabEl = handle.closest('.tabulator');
    const tab = tabEl && window.Tabulator?.findTable?.(tabEl)?.[0];
    if (!tab) return;

    const prevEl = handle.previousElementSibling;
    if (!prevEl) return;
    const field = prevEl.getAttribute('tabulator-field');
    let col = field ? tab.getColumn(field) : null;
    if (!col) {
      col = tab.getColumns().find(c => c.getElement() === prevEl) || null;
    }
    if (!col) return;

    e.preventDefault();
    e.stopPropagation();

    const colDef = col.getDefinition() || {};
    const minW = Number(colDef.minWidth || 60);
    let maxW = minW;

    const headerEl = col.getElement();
    const titleEl = headerEl?.querySelector('.tabulator-col-title');
    if (titleEl) {
      maxW = Math.max(maxW, titleEl.scrollWidth + 28);
    }

    const cells = col.getCells() || [];
    for (const cellComp of cells) {
      const cellEl = cellComp.getElement();
      if (!cellEl) continue;
      const cs = window.getComputedStyle(cellEl);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const inner = cellEl.querySelector('.cell-ellipsis, .cell-nowrap');
      if (inner) {
        const prevMw = inner.style.maxWidth;
        const prevOv = inner.style.overflow;
        inner.style.maxWidth = 'none';
        inner.style.overflow = 'visible';
        maxW = Math.max(maxW, Math.ceil(inner.scrollWidth + padX + 8));
        inner.style.maxWidth = prevMw;
        inner.style.overflow = prevOv;
      } else {
        maxW = Math.max(maxW, Math.ceil(cellEl.scrollWidth + 8));
      }
    }

    const idealW = Math.min(720, Math.max(minW, maxW));
    col.setWidth(idealW);
  }, true);

  // 3b) HTML <table>: drag right border of <th> to resize, double-click right border to auto-fit
  let resizeState = null;

  function isOnThResizeEdge(th, clientX) {
    const rect = th.getBoundingClientRect();
    return rect.right - clientX <= 10 && rect.right - clientX >= -3;
  }

  function getHtmlColMinWidth(th) {
    if (th.classList.contains('col-note-compact')) return 175;
    if (th.classList.contains('col-desc-compact')) return 140;
    return 52;
  }

  function lockHtmlTableWidths(table) {
    if (!table || table.dataset.hislotWidthsLocked === '1') return;
    const ths = [...table.querySelectorAll('thead tr:first-child th')];
    const widths = ths.map(h => Math.max(40, Math.round(h.getBoundingClientRect().width)));
    table.style.tableLayout = 'fixed';
    table.style.width = 'max-content';
    table.style.minWidth = '100%';
    ths.forEach((h, i) => {
      const w = widths[i];
      h.style.width = `${w}px`;
      h.style.minWidth = `${w}px`;
      h.style.maxWidth = `${w}px`;
      table.querySelectorAll('tbody tr').forEach(tr => {
        const td = tr.children[i];
        if (td) {
          td.style.width = `${w}px`;
          td.style.minWidth = `${w}px`;
          td.style.maxWidth = `${w}px`;
        }
      });
    });
    table.dataset.hislotWidthsLocked = '1';
  }

  function applyHtmlColWidth(table, th, colIdx, nextW) {
    th.style.width = `${nextW}px`;
    th.style.minWidth = `${nextW}px`;
    th.style.maxWidth = `${nextW}px`;
    if (table) {
      table.querySelectorAll('tbody tr').forEach(tr => {
        const td = tr.children[colIdx];
        if (td) {
          td.style.width = `${nextW}px`;
          td.style.minWidth = `${nextW}px`;
          td.style.maxWidth = `${nextW}px`;
        }
      });
    }
  }

  document.addEventListener('mousemove', (e) => {
    if (resizeState) {
      const { th, table, colIdx, startX, startW, minW } = resizeState;
      const nextW = Math.max(minW, Math.round(startW + (e.clientX - startX)));
      applyHtmlColWidth(table, th, colIdx, nextW);
      return;
    }
    if (dragState?.dragged) return;
    const th = e.target.closest('table thead th');
    if (th && !th.closest('.tabulator')) {
      th.style.cursor = isOnThResizeEdge(th, e.clientX) ? 'col-resize' : '';
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const th = e.target.closest('table thead th');
    if (!th || th.closest('.tabulator')) return;
    if (!isOnThResizeEdge(th, e.clientX)) return;

    e.preventDefault();
    e.stopPropagation();
    const table = th.closest('table');
    const colIdx = Array.prototype.indexOf.call(th.parentElement.children, th);
    lockHtmlTableWidths(table);
    const startW = Math.round(th.getBoundingClientRect().width);
    const minW = getHtmlColMinWidth(th);
    resizeState = { th, table, colIdx, startX: e.clientX, startW, minW };
    document.body.classList.add('is-col-resizing');
    hideTooltip();
  }, true);

  document.addEventListener('dblclick', (e) => {
    const th = e.target.closest('table thead th');
    if (!th || th.closest('.tabulator')) return;
    if (!isOnThResizeEdge(th, e.clientX)) return;

    e.preventDefault();
    e.stopPropagation();
    const table = th.closest('table');
    if (!table) return;
    const colIdx = Array.prototype.indexOf.call(th.parentElement.children, th);
    lockHtmlTableWidths(table);

    const minW = getHtmlColMinWidth(th);
    let maxW = Math.max(minW, measureNaturalCellWidth(th) + 12);
    table.querySelectorAll('tbody tr').forEach(tr => {
      const td = tr.children[colIdx];
      if (td) {
        maxW = Math.max(maxW, measureNaturalCellWidth(td) + 14);
      }
    });
    const idealW = Math.min(720, Math.max(minW, Math.ceil(maxW)));
    applyHtmlColWidth(table, th, colIdx, idealW);
  }, true);

  const endResize = () => {
    if (!resizeState) return;
    resizeState = null;
    document.body.classList.remove('is-col-resizing');
  };
  document.addEventListener('mouseup', endResize);
  window.addEventListener('blur', endResize);
}

initGlobalTableUX();

/**
 * Enable click-and-hold mouse drag scrolling on a scrollable container
 * without interfering with normal clicks or text inputs.
 * @param {HTMLElement | null} el
 * @param {{ axis?: 'x' | 'y' | 'both', threshold?: number, wheelHorizontal?: boolean }} [options]
 */
export function attachDragScroll(el, options = {}) {
  if (!el || el.dataset.dragScrollBound === '1') return;
  el.dataset.dragScrollBound = '1';

  const axis = options.axis || 'both';
  const threshold = Number.isFinite(options.threshold) ? options.threshold : 6;
  const wheelHorizontal = Boolean(options.wheelHorizontal);

  el.classList.add('drag-scroll-ready');

  let isDown = false;
  let didDrag = false;
  let startX = 0;
  let startY = 0;
  let startScrollLeft = 0;
  let startScrollTop = 0;

  const isIgnoredTarget = (target) => {
    if (!target || !(target instanceof Element)) return false;
    return Boolean(target.closest('input, textarea, select, option, [contenteditable="true"], [data-no-drag-scroll]'));
  };

  const canScrollAxis = () => {
    const canX = (axis === 'x' || axis === 'both') && el.scrollWidth > el.clientWidth + 1;
    const canY = (axis === 'y' || axis === 'both') && el.scrollHeight > el.clientHeight + 1;
    return { canX, canY };
  };

  el.addEventListener('dragstart', (e) => {
    e.preventDefault();
  });

  if (wheelHorizontal && (axis === 'x' || axis === 'both')) {
    el.addEventListener('wheel', (e) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.ctrlKey) {
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
  }

  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (isIgnoredTarget(e.target)) return;
    const { canX, canY } = canScrollAxis();
    if (!canX && !canY) return;

    isDown = true;
    didDrag = false;
    startX = e.clientX;
    startY = e.clientY;
    startScrollLeft = el.scrollLeft;
    startScrollTop = el.scrollTop;
  });

  const onMouseMove = (e) => {
    if (!isDown) return;
    if (!el.isConnected) {
      cleanup();
      return;
    }
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!didDrag) {
      const movedX = (axis === 'x' || axis === 'both') && Math.abs(dx) >= threshold;
      const movedY = (axis === 'y' || axis === 'both') && Math.abs(dy) >= threshold;
      if (!movedX && !movedY) return;
      didDrag = true;
      el.classList.add('is-dragging');
      document.body.classList.add('drag-scroll-active');
    }

    e.preventDefault();
    if (axis === 'x' || axis === 'both') {
      el.scrollLeft = startScrollLeft - dx;
    }
    if (axis === 'y' || axis === 'both') {
      el.scrollTop = startScrollTop - dy;
    }
  };

  const suppressNextClick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  };

  const onMouseUp = () => {
    if (!isDown) return;
    isDown = false;
    el.classList.remove('is-dragging');
    document.body.classList.remove('drag-scroll-active');

    if (didDrag) {
      didDrag = false;
      el.addEventListener('click', suppressNextClick, true);
      setTimeout(() => {
        el.removeEventListener('click', suppressNextClick, true);
      }, 0);
    }
  };

  const cleanup = () => {
    isDown = false;
    didDrag = false;
    el.classList.remove('is-dragging');
    document.body.classList.remove('drag-scroll-active');
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('blur', onMouseUp);
  };

  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('blur', onMouseUp);
}
