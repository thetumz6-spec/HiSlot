import { api, escapeHtml, THAI_MONTHS_FULL, THAI_MONTHS_SHORT } from '../api.js';

const holidayCacheByYear = new Map(); // year (AD) -> Map<ymd, holiname>
let activePopover = null;

async function getHolidaysForYear(adYear) {
  if (holidayCacheByYear.has(adYear)) return holidayCacheByYear.get(adYear);
  const map = new Map();
  holidayCacheByYear.set(adYear, map);
  try {
    const res = await api(`/api/master/holidays?from=${adYear}-01-01&to=${adYear}-12-31`);
    for (const h of (res.holidays || [])) {
      map.set(h.date, h.holiname || 'วันหยุดราชการ');
    }
  } catch {
    // ignore network errors silently
  }
  return map;
}

function getTodayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Format ISO YYYY-MM-DD -> Thai Buddhist Era "dd/mm/YYYY" (e.g. "29/12/2569")
 */
export function formatBeDateInput(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const be = Number(m[1]) + 543;
  return `${m[3]}/${m[2]}/${be}`;
}

/**
 * Parse Thai Buddhist Era input ("29/12/2569", "29-12-2569", "29/12/69") -> ISO "YYYY-MM-DD"
 */
export function parseBeDateInput(str) {
  const s = String(str || '').trim().replace(/[-.\s]/g, '/');
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  let y = Number(m[3]);
  if (y < 100) y += 2500; // 69 -> 2569
  const adYear = y >= 2400 ? y - 543 : y;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || adYear < 1900 || adYear > 2200) return null;
  const dt = new Date(adYear, mo - 1, d);
  if (dt.getFullYear() !== adYear || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return `${adYear}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function closeActivePopover() {
  if (activePopover) {
    activePopover.cleanup();
    activePopover = null;
  }
}

function openCalendarPopover(anchorEl, hiddenInput, onPick) {
  closeActivePopover();

  const blockHolidays = hiddenInput.dataset.blockHolidays === '1';
  const curVal = hiddenInput.value || getTodayYmd();
  const mCur = curVal.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let viewYear = mCur ? Number(mCur[1]) : new Date().getFullYear();
  let viewMonth = mCur ? Number(mCur[2]) - 1 : new Date().getMonth();

  const pop = document.createElement('div');
  pop.className = 'tdp-popover';

  let focusedYmd = hiddenInput.value || getTodayYmd();

  function toYmdLocal(dt) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  async function movePopoverDate(deltaDays) {
    const dt = new Date(`${focusedYmd}T00:00:00`);
    if (Number.isNaN(dt.getTime())) return;
    dt.setDate(dt.getDate() + deltaDays);
    const step = deltaDays < 0 ? -1 : 1;
    for (let i = 0; i < 45; i++) {
      const ymd = toYmdLocal(dt);
      const dow = dt.getDay();
      const holMap = await getHolidaysForYear(dt.getFullYear());
      const disabled = blockHolidays && (dow === 0 || dow === 6 || holMap.has(ymd));
      if (!disabled) {
        focusedYmd = ymd;
        viewYear = dt.getFullYear();
        viewMonth = dt.getMonth();
        await render(true);
        return;
      }
      dt.setDate(dt.getDate() + step);
    }
  }

  async function render(focusActive = false) {
    const holMap = await getHolidaysForYear(viewYear);
    const todayYmd = getTodayYmd();
    const selectedYmd = focusedYmd || hiddenInput.value || '';

    const firstDay = new Date(viewYear, viewMonth, 1);
    const firstDow = firstDay.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

    const curBeYear = viewYear + 543;
    const minBeYear = curBeYear - 5;
    const maxBeYear = curBeYear + 5;
    const yearOpts = [];
    for (let y = minBeYear; y <= maxBeYear; y++) {
      yearOpts.push(`<option value="${y - 543}" ${y === curBeYear ? 'selected' : ''}>พ.ศ. ${y}</option>`);
    }
    const monthOpts = THAI_MONTHS_FULL.map((name, idx) =>
      `<option value="${idx}" ${idx === viewMonth ? 'selected' : ''}>${name}</option>`
    ).join('');

    const cells = [];
    for (let pad = 0; pad < firstDow; pad++) {
      cells.push('<span class="tdp-cell is-empty"></span>');
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = (firstDow + d - 1) % 7;
      const isWeekend = dow === 0 || dow === 6;
      const holName = holMap.get(ymd) || '';
      const isHoliday = Boolean(holName);
      const isDisabled = blockHolidays && (isHoliday || isWeekend);

      const cls = ['tdp-cell'];
      if (ymd === todayYmd) cls.push('is-today');
      if (ymd === selectedYmd) cls.push('is-selected');
      if (isHoliday) cls.push('is-holiday');
      else if (isWeekend) cls.push('is-weekend');
      if (isDisabled) cls.push('is-disabled');

      const tip = isHoliday
        ? `${d} ${THAI_MONTHS_SHORT[viewMonth]} ${curBeYear} — ${holName}${isDisabled ? ' (ไม่สามารถนัดได้)' : ''}`
        : isWeekend
          ? `${d} ${THAI_MONTHS_SHORT[viewMonth]} ${curBeYear} — ${dow === 0 ? 'วันอาทิตย์' : 'วันเสาร์'}${isDisabled ? ' (ไม่สามารถนัดได้)' : ''}`
          : `${d} ${THAI_MONTHS_SHORT[viewMonth]} ${curBeYear}`;

      cells.push(`
        <button type="button" class="${cls.join(' ')}" ${isDisabled ? 'disabled aria-disabled="true"' : `data-tdp-ymd="${ymd}"`} title="${escapeHtml(tip)}">
          ${d}
        </button>
      `);
    }

    pop.innerHTML = `
      <div class="tdp-head">
        <button type="button" class="tdp-nav" data-tdp-nav="-1" title="เดือนก่อนหน้า">&lsaquo;</button>
        <div class="tdp-selects">
          <select class="tdp-sel" data-tdp-month>${monthOpts}</select>
          <select class="tdp-sel" data-tdp-year>${yearOpts.join('')}</select>
        </div>
        <button type="button" class="tdp-nav" data-tdp-nav="1" title="เดือนถัดไป">&rsaquo;</button>
      </div>
      <div class="tdp-weekdays">
        <span>อา</span><span>จ</span><span>อ</span><span>พ</span><span>พฤ</span><span>ศ</span><span>ส</span>
      </div>
      <div class="tdp-grid">${cells.join('')}</div>
      <div class="tdp-foot">
        <span class="text-sm text-muted" style="font-size:0.72rem;">ปฏิทิน พ.ศ.</span>
        <button type="button" class="btn btn-sm btn-outline" data-tdp-today>วันนี้</button>
      </div>
    `;

    pop.querySelector('[data-tdp-nav="-1"]').onclick = (e) => {
      e.stopPropagation();
      viewMonth--;
      if (viewMonth < 0) { viewMonth = 11; viewYear--; }
      render();
    };
    pop.querySelector('[data-tdp-nav="1"]').onclick = (e) => {
      e.stopPropagation();
      viewMonth++;
      if (viewMonth > 11) { viewMonth = 0; viewYear++; }
      render();
    };
    pop.querySelector('[data-tdp-month]').onchange = (e) => {
      viewMonth = Number(e.target.value);
      render();
    };
    pop.querySelector('[data-tdp-year]').onchange = (e) => {
      viewYear = Number(e.target.value);
      render();
    };
    pop.querySelector('[data-tdp-today]').onclick = (e) => {
      e.stopPropagation();
      const t = getTodayYmd();
      const dt = new Date(`${t}T00:00:00`);
      const isWknd = dt.getDay() === 0 || dt.getDay() === 6;
      if (blockHolidays && (isWknd || holMap.has(t))) {
        viewYear = dt.getFullYear();
        viewMonth = dt.getMonth();
        render();
        return;
      }
      onPick(t);
      closeActivePopover();
    };
    pop.querySelectorAll('[data-tdp-ymd]').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        onPick(btn.dataset.tdpYmd);
        closeActivePopover();
      };
    });

    if (focusActive) {
      const activeCell = pop.querySelector(`[data-tdp-ymd="${focusedYmd}"]`);
      if (activeCell) activeCell.focus();
    }
  }

  document.body.appendChild(pop);

  // Position smartly near anchorEl
  const rect = anchorEl.getBoundingClientRect();
  const popW = 286;
  const popH = 320;
  let left = rect.left + window.scrollX;
  let top = rect.bottom + window.scrollY + 5;
  if (rect.left + popW > window.innerWidth - 12) {
    left = Math.max(12, rect.right + window.scrollX - popW);
  }
  if (rect.bottom + popH > window.innerHeight - 12 && rect.top > popH) {
    top = rect.top + window.scrollY - popH - 5;
  }
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const onOutside = (e) => {
    if (!pop.contains(e.target) && !anchorEl.contains(e.target)) {
      closeActivePopover();
    }
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      closeActivePopover();
      return;
    }
    if (e.target && e.target.tagName === 'SELECT') return;
    const inTextInput = e.target && e.target.tagName === 'INPUT';
    if (inTextInput && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      movePopoverDate(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      movePopoverDate(-1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      movePopoverDate(7);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      movePopoverDate(-7);
    } else if (e.key === 'Enter' && !inTextInput && focusedYmd) {
      e.preventDefault();
      const activeCell = pop.querySelector(`[data-tdp-ymd="${focusedYmd}"]`);
      if (activeCell && !activeCell.disabled) {
        onPick(focusedYmd);
        closeActivePopover();
      }
    }
  };
  setTimeout(() => {
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKeyDown);
  }, 0);

  activePopover = {
    cleanup() {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKeyDown);
      pop.remove();
    },
  };

  render();
}

/**
 * Upgrade all `<input data-thai-date>` inside `rootEl` into Thai Buddhist Era (พ.ศ.) date pickers.
 * The original input's `.value` stays ISO `YYYY-MM-DD` transparently, while users see/pick `dd/mm/พ.ศ.`.
 */
export function attachThaiDatePickers(rootEl = document) {
  const protoDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

  rootEl.querySelectorAll('input[data-thai-date]').forEach(el => {
    if (el.dataset.thaiDateBound) return;
    el.dataset.thaiDateBound = '1';

    const wrap = document.createElement('div');
    wrap.className = 'tdp-wrap';
    if (el.style.width) {
      wrap.style.width = el.style.width;
    }

    const display = document.createElement('input');
    display.type = 'text';
    display.className = 'form-control font-mono tdp-input';
    display.placeholder = 'วว/ดด/พ.ศ.';
    display.autocomplete = 'off';
    display.maxLength = 10;
    if (el.style.padding) display.style.padding = el.style.padding;
    if (el.style.fontSize) display.style.fontSize = el.style.fontSize;
    if (el.dataset.enterIgnore) display.dataset.enterIgnore = el.dataset.enterIgnore;

    const btnIcon = document.createElement('button');
    btnIcon.type = 'button';
    btnIcon.className = 'tdp-icon-btn';
    btnIcon.tabIndex = -1;
    btnIcon.title = 'เลือกวันที่ (ปฏิทิน พ.ศ.)';
    btnIcon.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
        <line x1="16" y1="2" x2="16" y2="6"></line>
        <line x1="8" y1="2" x2="8" y2="6"></line>
        <line x1="3" y1="10" x2="21" y2="10"></line>
      </svg>
    `;

    el.type = 'hidden';
    el.parentNode.insertBefore(wrap, el);
    wrap.appendChild(el);
    wrap.appendChild(display);
    wrap.appendChild(btnIcon);

    function syncDisplay() {
      const iso = protoDesc.get.call(el);
      display.value = formatBeDateInput(iso);
    }

    Object.defineProperty(el, 'value', {
      get() {
        return protoDesc.get.call(this);
      },
      set(v) {
        protoDesc.set.call(this, v || '');
        syncDisplay();
      },
      configurable: true,
    });

    function commitIso(iso) {
      const prev = el.value;
      el.value = iso;
      if (iso !== prev) {
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    display.addEventListener('click', () => {
      openCalendarPopover(wrap, el, commitIso);
    });
    btnIcon.addEventListener('click', (e) => {
      e.stopPropagation();
      openCalendarPopover(wrap, el, commitIso);
    });

    display.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const parsed = parseBeDateInput(display.value);
        if (parsed) {
          e.preventDefault();
          commitIso(parsed);
          closeActivePopover();
        }
      }
    });

    display.addEventListener('blur', () => {
      const parsed = parseBeDateInput(display.value);
      if (parsed) {
        commitIso(parsed);
      } else {
        syncDisplay();
      }
    });

    syncDisplay();
  });
}
