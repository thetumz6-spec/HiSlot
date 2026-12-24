import { api, escapeHtml, showToast, THAI_MONTHS_FULL } from '../api.js';

function formatNum(n) {
  return Number(n || 0).toLocaleString('th-TH');
}

function niceMax(val) {
  if (val <= 0) return 10;
  const exp = Math.pow(10, Math.floor(Math.log10(val)));
  const frac = val / exp;
  let nice = 1;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 5) nice = 5;
  else nice = 10;
  return Math.ceil((nice * exp) / 1) * 1;
}

/**
 * Executive Modal: All Appointments Report (Normal vs Slot Time)
 * - Stacked / 100% Proportion SVG Bar Chart
 * - Daily (วันต่อวัน) & Monthly (รายเดือน ทั้งปี พ.ศ.) views with drill-down
 * - Clinic breakdown & CSV Export
 * - Mock Data toggle visible ONLY for Admin users
 */
export function openExecutiveReportModal(options = {}) {
  const now = new Date();
  const state = {
    view: options.view || 'daily', // 'daily' | 'monthly'
    month: options.month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
    year: options.year || now.getFullYear(),
    cln: options.cln || 'ALL',
    dct: options.dct || 'ALL',
    breakdownMode: 'clinic', // 'clinic' | 'doctor_group' | 'doctor_pair'
    includeSubOrders: false,
    chartMode: 'volume', // 'volume' (stacked total) | 'percent' (100% ratio)
    isAdmin: options.isAdmin === true,
    mockMode: false,
    realData: null,
    data: null,
  };

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop exec-modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-box exec-modal-box">
      <div class="exec-modal-header">
        <div>
          <div class="flex items-center gap-2">
            <span class="exec-badge-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="20" x2="18" y2="10"></line>
                <line x1="12" y1="20" x2="12" y2="4"></line>
                <line x1="6" y1="20" x2="6" y2="14"></line>
              </svg>
            </span>
            <h3 class="card-title" style="font-size:1.1rem; margin:0;">รายงานสรุปรายการนัดทั้งหมด (ปกติ &amp; Slot Time)</h3>
          </div>
          <div id="exec-period-sub" class="text-sm text-muted" style="margin-top:0.2rem;">กำลังโหลดข้อมูลสรุปสำหรับผู้บริหาร...</div>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" class="btn btn-sm btn-outline" id="exec-btn-csv">ส่งออก CSV</button>
          <button type="button" class="btn btn-sm btn-outline" id="exec-btn-refresh" title="รีเฟรชข้อมูลล่าสุด">รีเฟรช</button>
          <button type="button" class="btn btn-ghost btn-sm" id="exec-close" style="font-size:1.35rem; line-height:1;">&times;</button>
        </div>
      </div>

      <!-- Controls & Filters Bar -->
      <div class="exec-controls-bar">
        <div class="exec-seg-group" id="exec-view-seg">
          <button type="button" class="exec-seg-btn active" data-eview="daily">มุมมองรายวัน (วันต่อวัน)</button>
          <button type="button" class="exec-seg-btn" data-eview="monthly">มุมมองรายเดือน (ทั้งปี พ.ศ.)</button>
        </div>

        <div class="flex items-center gap-2" id="exec-period-picker" style="flex-wrap:wrap;"></div>

        <div class="search-wrap" style="min-width:205px; max-width:250px;">
          <div class="input-clear-wrap">
            <input id="exec-cln-input" class="form-control" style="padding:0.35rem 1.85rem 0.35rem 0.65rem; font-size:0.84rem;" placeholder="ทุกคลินิก (พิมพ์ค้นหา...)" autocomplete="off">
            <button type="button" id="exec-cln-clear" class="input-clear-btn hidden" tabindex="-1" title="แสดงทุกคลินิก" aria-label="แสดงทุกคลินิก">&times;</button>
          </div>
          <div id="exec-cln-results" class="search-results hidden" style="min-width:250px;"></div>
        </div>

        <div class="search-wrap" style="min-width:225px; max-width:280px;">
          <div class="input-clear-wrap">
            <input id="exec-dct-input" class="form-control" style="padding:0.35rem 1.85rem 0.35rem 0.65rem; font-size:0.84rem;" placeholder="ทุกแพทย์/พยาบาล (พิมพ์ค้นหา...)" autocomplete="off">
            <button type="button" id="exec-dct-clear" class="input-clear-btn hidden" tabindex="-1" title="แสดงทุกแพทย์/พยาบาล" aria-label="แสดงทุกแพทย์/พยาบาล">&times;</button>
          </div>
          <div id="exec-dct-results" class="search-results hidden" style="min-width:280px;"></div>
        </div>

        <div class="exec-seg-group" id="exec-scope-seg" title="เลือกว่าจะนับเฉพาะนัดตรวจคลินิก หรือรวมรายการเจาะ LAB/X-RAY ด้วย">
          <button type="button" class="exec-seg-btn active" data-escope="0">นัดคลินิก</button>
          <button type="button" class="exec-seg-btn" data-escope="1">รวม LAB·X-RAY</button>
        </div>

        <label id="exec-mock-wrap" class="toggle-switch success ${state.isAdmin ? '' : 'hidden'}" title="เฉพาะผู้ดูแลระบบ (Admin): เปิดเพื่อจำลองสัดส่วนนัด Slot โดยไม่แก้ไขฐานข้อมูล" style="background:#f8fafc; border:1px solid var(--border); padding:0.28rem 0.65rem; border-radius:9px;">
          <input id="exec-mock-toggle" type="checkbox">
          <span class="toggle-track"></span>
          <span style="font-size:0.8rem; font-weight:700; white-space:nowrap;">จำลองข้อมูล (Mock)</span>
        </label>
      </div>

      <!-- Main Scrollable Report Body -->
      <div class="exec-modal-body" id="exec-body">
        <div class="text-muted" style="padding:2rem; text-align:center;">กำลังประมวลผลรายงาน...</div>
      </div>

      <!-- Floating Chart Tooltip -->
      <div class="exec-tooltip hidden" id="exec-tooltip"></div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const elBody = backdrop.querySelector('#exec-body');
  const elSub = backdrop.querySelector('#exec-period-sub');
  const elClnInput = backdrop.querySelector('#exec-cln-input');
  const elClnClear = backdrop.querySelector('#exec-cln-clear');
  const elClnResults = backdrop.querySelector('#exec-cln-results');
  const elDctInput = backdrop.querySelector('#exec-dct-input');
  const elDctClear = backdrop.querySelector('#exec-dct-clear');
  const elDctResults = backdrop.querySelector('#exec-dct-results');
  const elPicker = backdrop.querySelector('#exec-period-picker');
  const elTooltip = backdrop.querySelector('#exec-tooltip');
  const elMockWrap = backdrop.querySelector('#exec-mock-wrap');

  // If isAdmin wasn't explicitly passed, verify session so Admin sees Mock toggle automatically
  if (options.isAdmin === undefined) {
    api('/api/auth/me').then(me => {
      if (me?.user?.isAdmin) {
        state.isAdmin = true;
        if (elMockWrap) elMockWrap.classList.remove('hidden');
      }
    }).catch(() => {});
  }

  function close() {
    document.removeEventListener('keydown', onEsc);
    backdrop.remove();
  }
  function onEsc(e) {
    if (e.key === 'Escape') {
      if (!elClnResults.classList.contains('hidden') || !elDctResults.classList.contains('hidden')) {
        elClnResults.classList.add('hidden');
        elDctResults.classList.add('hidden');
        return;
      }
      close();
    }
  }
  document.addEventListener('keydown', onEsc);
  backdrop.onclick = (e) => {
    if (e.target === backdrop) {
      close();
      return;
    }
    if (!elClnInput.contains(e.target) && !elClnResults.contains(e.target)) {
      elClnResults.classList.add('hidden');
    }
    if (!elDctInput.contains(e.target) && !elDctResults.contains(e.target)) {
      elDctResults.classList.add('hidden');
    }
  };
  backdrop.querySelector('#exec-close').onclick = close;

  function renderPeriodControls() {
    const curAdYear = now.getFullYear();
    const yearOpts = [];
    for (let y = curAdYear - 4; y <= curAdYear + 2; y++) {
      yearOpts.push(`<option value="${y}" ${y === state.year ? 'selected' : ''}>พ.ศ. ${y + 543}</option>`);
    }

    if (state.view === 'daily') {
      const [y, m] = state.month.split('-').map(Number);
      state.year = y;
      const mOpts = THAI_MONTHS_FULL.map((name, idx) =>
        `<option value="${idx + 1}" ${idx + 1 === m ? 'selected' : ''}>${name}</option>`
      ).join('');
      const yOptsDaily = [];
      for (let yr = curAdYear - 4; yr <= curAdYear + 2; yr++) {
        yOptsDaily.push(`<option value="${yr}" ${yr === y ? 'selected' : ''}>พ.ศ. ${yr + 543}</option>`);
      }
      elPicker.innerHTML = `
        <button type="button" class="btn btn-sm btn-outline" id="exec-prev" title="เดือนก่อนหน้า">&lsaquo;</button>
        <select id="exec-sel-month" class="form-select" style="width:auto; padding:0.35rem 0.6rem; font-size:0.84rem;">${mOpts}</select>
        <select id="exec-sel-year" class="form-select" style="width:auto; padding:0.35rem 0.6rem; font-size:0.84rem;">${yOptsDaily.join('')}</select>
        <button type="button" class="btn btn-sm btn-outline" id="exec-next" title="เดือนถัดไป">&rsaquo;</button>
      `;
      elPicker.querySelector('#exec-prev').onclick = () => {
        const dt = new Date(y, m - 2, 1);
        state.month = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        state.year = dt.getFullYear();
        renderPeriodControls();
        loadReport();
      };
      elPicker.querySelector('#exec-next').onclick = () => {
        const dt = new Date(y, m, 1);
        state.month = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        state.year = dt.getFullYear();
        renderPeriodControls();
        loadReport();
      };
      elPicker.querySelector('#exec-sel-month').onchange = (e) => {
        const nm = Number(e.target.value);
        state.month = `${state.year}-${String(nm).padStart(2, '0')}`;
        loadReport();
      };
      elPicker.querySelector('#exec-sel-year').onchange = (e) => {
        const ny = Number(e.target.value);
        const cm = Number(elPicker.querySelector('#exec-sel-month').value);
        state.year = ny;
        state.month = `${ny}-${String(cm).padStart(2, '0')}`;
        loadReport();
      };
    } else {
      elPicker.innerHTML = `
        <button type="button" class="btn btn-sm btn-outline" id="exec-prev" title="ปีก่อนหน้า">&lsaquo;</button>
        <select id="exec-sel-year" class="form-select" style="width:auto; padding:0.35rem 0.65rem; font-size:0.84rem;">${yearOpts.join('')}</select>
        <button type="button" class="btn btn-sm btn-outline" id="exec-next" title="ปีถัดไป">&rsaquo;</button>
      `;
      elPicker.querySelector('#exec-prev').onclick = () => {
        state.year -= 1;
        renderPeriodControls();
        loadReport();
      };
      elPicker.querySelector('#exec-next').onclick = () => {
        state.year += 1;
        renderPeriodControls();
        loadReport();
      };
      elPicker.querySelector('#exec-sel-year').onchange = (e) => {
        state.year = Number(e.target.value);
        loadReport();
      };
    }
  }

  // View mode switcher (Daily / Monthly)
  backdrop.querySelectorAll('#exec-view-seg [data-eview]').forEach(btn => {
    btn.onclick = () => {
      state.view = btn.dataset.eview;
      backdrop.querySelectorAll('#exec-view-seg [data-eview]').forEach(b =>
        b.classList.toggle('active', b.dataset.eview === state.view)
      );
      renderPeriodControls();
      loadReport();
    };
  });

  // Scope switcher (Clinic only / Include LAB-XRAY)
  backdrop.querySelectorAll('#exec-scope-seg [data-escope]').forEach(btn => {
    btn.onclick = () => {
      state.includeSubOrders = btn.dataset.escope === '1';
      backdrop.querySelectorAll('#exec-scope-seg [data-escope]').forEach(b =>
        b.classList.toggle('active', (b.dataset.escope === '1') === state.includeSubOrders)
      );
      loadReport();
    };
  });

  let clinicItems = [];
  let doctorItems = [];

  function syncComboDisplay() {
    if (state.cln === 'ALL') {
      elClnInput.value = '';
      elClnClear.classList.add('hidden');
    } else {
      const c = clinicItems.find(x => x.value === state.cln);
      elClnInput.value = c ? c.label : state.cln;
      elClnClear.classList.remove('hidden');
    }
    if (state.dct === 'ALL') {
      elDctInput.value = '';
      elDctClear.classList.add('hidden');
    } else {
      const doc = doctorItems.find(x => x.value === state.dct);
      elDctInput.value = doc ? doc.label : state.dct;
      elDctClear.classList.remove('hidden');
    }
  }

  function setupExecCombo({ input, clearBtn, resultsEl, getAllItems, allLabel, onPick }) {
    let filtered = [];
    let activeIdx = 0;

    function renderDropdown(rawQuery = '') {
      const q = String(rawQuery || '').trim().toLowerCase();
      const base = [{ value: 'ALL', label: allLabel, code: 'ALL', searchText: `${allLabel} all ทั้งหมด` }, ...getAllItems()];
      filtered = q ? base.filter(it => it.searchText.includes(q)) : base;
      activeIdx = 0;

      if (!filtered.length) {
        resultsEl.innerHTML = '<div class="search-result-item text-muted">ไม่พบรายการที่ค้นหา</div>';
      } else {
        resultsEl.innerHTML = filtered.slice(0, 60).map((it, idx) => `
          <div class="search-result-item ${idx === 0 ? 'is-active' : ''}" data-ecidx="${idx}">
            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:inline-flex; align-items:center; gap:0.35rem; min-width:0;">
              ${it.badgeHtml || ''}
              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(it.label)}</span>
            </span>
            ${it.code && it.code !== 'ALL' ? `<span class="search-result-code" style="flex-shrink:0;">${escapeHtml(it.code)}</span>` : ''}
          </div>
        `).join('');
        resultsEl.querySelectorAll('[data-ecidx]').forEach(el => {
          el.onmousedown = (e) => e.preventDefault();
          el.onclick = () => {
            const chosen = filtered[Number(el.dataset.ecidx)];
            if (chosen) {
              resultsEl.classList.add('hidden');
              onPick(chosen.value);
            }
          };
        });
      }
      resultsEl.classList.remove('hidden');
    }

    input.addEventListener('focus', () => {
      if (input.value) input.select();
      renderDropdown('');
    });
    input.addEventListener('click', () => {
      if (input.value) input.select();
      renderDropdown('');
    });
    input.addEventListener('input', () => {
      clearBtn.classList.toggle('hidden', !input.value);
      renderDropdown(input.value);
    });
    input.addEventListener('keydown', (e) => {
      const isOpen = !resultsEl.classList.contains('hidden');
      const maxLen = Math.min(60, filtered.length);
      if (e.key === 'ArrowDown' && isOpen && maxLen) {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % maxLen;
        resultsEl.querySelectorAll('[data-ecidx]').forEach((el, i) => {
          el.classList.toggle('is-active', i === activeIdx);
          if (i === activeIdx) el.scrollIntoView({ block: 'nearest' });
        });
        return;
      }
      if (e.key === 'ArrowUp' && isOpen && maxLen) {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + maxLen) % maxLen;
        resultsEl.querySelectorAll('[data-ecidx]').forEach((el, i) => {
          el.classList.toggle('is-active', i === activeIdx);
          if (i === activeIdx) el.scrollIntoView({ block: 'nearest' });
        });
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (isOpen && filtered[activeIdx]) {
          resultsEl.classList.add('hidden');
          onPick(filtered[activeIdx].value);
        } else {
          renderDropdown(input.value);
        }
      }
    });

    clearBtn.onmousedown = (e) => e.preventDefault();
    clearBtn.onclick = (e) => {
      e.stopPropagation();
      resultsEl.classList.add('hidden');
      onPick('ALL');
      input.focus();
    };
  }

  setupExecCombo({
    input: elClnInput,
    clearBtn: elClnClear,
    resultsEl: elClnResults,
    getAllItems: () => clinicItems,
    allLabel: 'ทุกคลินิก (รวมทั้งหมด)',
    onPick: (val) => {
      state.cln = val;
      state.dct = 'ALL';
      syncComboDisplay();
      loadReport();
    },
  });

  setupExecCombo({
    input: elDctInput,
    clearBtn: elDctClear,
    resultsEl: elDctResults,
    getAllItems: () => doctorItems,
    allLabel: 'ทุกแพทย์/พยาบาล (รวมทั้งหมด)',
    onPick: (val) => {
      state.dct = val;
      syncComboDisplay();
      loadReport();
    },
  });

  backdrop.querySelector('#exec-mock-toggle').onchange = (e) => {
    if (!state.isAdmin) {
      e.target.checked = false;
      return;
    }
    state.mockMode = e.target.checked;
    applyDisplayData();
    renderReport();
  };

  backdrop.querySelector('#exec-btn-refresh').onclick = () => loadReport(true);
  backdrop.querySelector('#exec-btn-csv').onclick = () => exportReportCsv();

  // Deterministic pseudo-random helper [0, 1) so mock numbers stay consistent & realistic
  function seededRatio(seedStr) {
    let h = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      h ^= seedStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 1000) / 1000;
  }

  // Generate realistic executive Slot vs Normal distribution in memory (Admin-only, ZERO DB writes)
  function buildMockReport(real) {
    if (!real) return null;
    const isMonthly = real.view === 'monthly';

    const mockSeries = (real.series || []).map((item, idx) => {
      const total = item.total > 0
        ? item.total
        : (!isMonthly && !item.isHoliday && !item.isWeekend ? 0 : item.total);

      if (total <= 0) {
        return { ...item, slotCount: 0, normalCount: 0, slotPct: 0, normalPct: 0 };
      }

      const r = seededRatio(`${real.clnFilter}|${item.key}`);
      const targetRatio = isMonthly
        ? Math.min(0.76, Math.max(0.14, 0.16 + (idx / 11) * 0.50 + (r - 0.5) * 0.08))
        : Math.min(0.78, Math.max(0.28, 0.42 + (idx / Math.max(1, real.series.length - 1)) * 0.22 + (r - 0.5) * 0.16));

      const slotCount = Math.min(total, Math.max(item.slotCount, Math.round(total * targetRatio)));
      const normalCount = Math.max(0, total - slotCount);
      return {
        ...item,
        slotCount,
        normalCount,
        total,
        slotPct: Number(((slotCount / total) * 100).toFixed(1)),
        normalPct: Number(((normalCount / total) * 100).toFixed(1)),
      };
    });

    const totalAll = mockSeries.reduce((s, x) => s + x.total, 0);
    const totalSlot = mockSeries.reduce((s, x) => s + x.slotCount, 0);
    const totalNormal = Math.max(0, totalAll - totalSlot);
    const overallRatio = totalAll > 0 ? totalSlot / totalAll : 0;

    const clinicBias = {
      '90100': 1.22,
      'M0100': 1.15,
      'A0100': 1.18,
      'G0100': 1.05,
      'K0100': 1.02,
      'D0100': 0.96,
      'E0100': 0.92,
      'Y0100': 0.88,
      '10100': 0.78,
      'OTHER': 0.0,
    };

    const mockByClinic = (real.byClinic || []).map(c => {
      if (c.cln === 'OTHER' || c.total <= 0) {
        return { ...c, slotCount: 0, normalCount: c.total, slotPct: 0 };
      }
      const bias = clinicBias[c.cln] ?? 0.95;
      const r = seededRatio(`cln|${c.cln}|${real.periodLabel}`);
      const ratio = real.clnFilter !== 'ALL'
        ? overallRatio
        : Math.min(0.85, Math.max(0.18, overallRatio * bias * 1.35 + (r - 0.5) * 0.08));
      const slotCount = Math.min(c.total, Math.round(c.total * ratio));
      const normalCount = Math.max(0, c.total - slotCount);
      return {
        ...c,
        slotCount,
        normalCount,
        slotPct: c.total > 0 ? Number(((slotCount / c.total) * 100).toFixed(1)) : 0,
      };
    });

    const mockByDoctor = (real.byDoctor || []).map(doc => {
      if (doc.total <= 0) return { ...doc, slotCount: 0, normalCount: 0, slotPct: 0 };
      const r = seededRatio(`dct|${doc.dct}|${real.periodLabel}`);
      const ratio = Math.min(0.85, Math.max(0.18, overallRatio + (r - 0.5) * 0.16));
      const slotCount = Math.min(doc.total, Math.round(doc.total * ratio));
      const normalCount = Math.max(0, doc.total - slotCount);
      return {
        ...doc,
        slotCount,
        normalCount,
        slotPct: doc.total > 0 ? Number(((slotCount / doc.total) * 100).toFixed(1)) : 0,
      };
    });

    const mockByDoctorGrouped = (real.byDoctorGrouped || []).map(doc => {
      if (doc.total <= 0) return { ...doc, slotCount: 0, normalCount: 0, slotPct: 0 };
      const r = seededRatio(`dctg|${doc.dct}|${real.periodLabel}`);
      const ratio = Math.min(0.85, Math.max(0.18, overallRatio + (r - 0.5) * 0.16));
      const slotCount = Math.min(doc.total, Math.round(doc.total * ratio));
      const normalCount = Math.max(0, doc.total - slotCount);
      return {
        ...doc,
        slotCount,
        normalCount,
        slotPct: doc.total > 0 ? Number(((slotCount / doc.total) * 100).toFixed(1)) : 0,
      };
    });

    return {
      ...real,
      isMock: true,
      totals: {
        ...real.totals,
        totalAll,
        totalSlot,
        totalNormal,
        slotPct: totalAll > 0 ? Number(((totalSlot / totalAll) * 100).toFixed(1)) : 0,
        normalPct: totalAll > 0 ? Number(((totalNormal / totalAll) * 100).toFixed(1)) : 0,
      },
      series: mockSeries,
      byClinic: mockByClinic,
      byDoctor: mockByDoctor,
      byDoctorGrouped: mockByDoctorGrouped,
    };
  }

  function applyDisplayData() {
    state.data = (state.isAdmin && state.mockMode) ? buildMockReport(state.realData) : state.realData;
  }

  function exportReportCsv() {
    const d = state.data;
    if (!d || !d.series?.length) return;
    const header = ['ช่วงเวลา', 'นัดแบบ Slot', 'นัดปกติ', 'จำนวนรวม', 'สัดส่วน Slot (%)', 'สัดส่วนปกติ (%)'];
    const lines = [header.join(',')];
    for (const s of d.series) {
      lines.push([
        `"${s.fullLabel}"`,
        s.slotCount,
        s.normalCount,
        s.total,
        s.slotPct,
        s.normalPct,
      ].join(','));
    }
    lines.push([
      '"รวมทั้งหมด"',
      d.totals.totalSlot,
      d.totals.totalNormal,
      d.totals.totalAll,
      d.totals.slotPct,
      d.totals.normalPct,
    ].join(','));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dctSuffix = d.dctFilter && d.dctFilter !== 'ALL' ? `_dct-${d.dctFilter}` : '';
    a.download = `hislot_report_${d.view}_${d.view === 'daily' ? d.month : d.beYear}${dctSuffix}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function buildBarChartSvg(series) {
    const W = 980;
    const H = 290;
    const padL = 56;
    const padR = 16;
    const padT = 28;
    const padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const isPct = state.chartMode === 'percent';
    const rawMax = isPct ? 100 : Math.max(...series.map(s => s.total), 0);
    const maxY = isPct ? 100 : niceMax(rawMax);
    const ticks = 4;

    const gridLines = [];
    for (let i = 0; i <= ticks; i++) {
      const val = (maxY / ticks) * i;
      const y = padT + plotH - (val / maxY) * plotH;
      const label = isPct ? `${Math.round(val)}%` : formatNum(Math.round(val));
      gridLines.push(`
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${label}</text>
      `);
    }

    const n = series.length || 1;
    const step = plotW / n;
    const barW = Math.max(8, Math.min(state.view === 'monthly' ? 46 : 22, step * 0.66));

    const bars = series.map((item, idx) => {
      const cx = padL + idx * step + step / 2;
      const bx = cx - barW / 2;

      const slotVal = isPct ? (item.total > 0 ? (item.slotCount / item.total) * 100 : 0) : item.slotCount;
      const normVal = isPct ? (item.total > 0 ? (item.normalCount / item.total) * 100 : 0) : item.normalCount;

      const slotH = maxY > 0 ? (slotVal / maxY) * plotH : 0;
      const normH = maxY > 0 ? (normVal / maxY) * plotH : 0;
      const totH = slotH + normH;

      const slotY = padT + plotH - slotH;
      const normY = slotY - normH;

      const bgBand = (state.view === 'daily' && (item.isHoliday || item.isWeekend))
        ? `<rect x="${padL + idx * step + 1}" y="${padT}" width="${Math.max(2, step - 2)}" height="${plotH}" fill="${item.isHoliday ? '#fef2f2' : '#f8fafc'}" rx="3"/>`
        : '';

      const showTopVal = item.total > 0 && (state.view === 'monthly' || series.length <= 31);
      const topLabelText = isPct
        ? (item.slotPct > 0 ? `${item.slotPct}%` : '')
        : (item.total >= 1000 && state.view === 'daily' ? `${(item.total / 1000).toFixed(1)}k` : formatNum(item.total));

      const topText = (showTopVal && topLabelText)
        ? `<text x="${cx}" y="${Math.max(padT - 5, padT + plotH - totH - 6)}" text-anchor="middle" font-size="${state.view === 'monthly' ? 11.5 : 9.5}" font-weight="700" fill="${isPct ? '#059669' : '#334155'}">${topLabelText}</text>`
        : '';

      const xLabelColor = item.isHoliday ? '#dc2626' : item.isWeekend ? '#94a3b8' : '#334155';
      const clickableCls = state.view === 'monthly' ? 'exec-bar-clickable' : '';

      return `
        <g class="exec-bar-group ${clickableCls}" data-bar-idx="${idx}">
          ${bgBand}
          <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 22}" fill="transparent" class="exec-bar-hit"/>
          ${normH > 0 ? `<rect x="${bx}" y="${normY}" width="${barW}" height="${normH}" fill="#3b82f6" rx="${slotH > 0 ? 0 : 3}"/>` : ''}
          ${slotH > 0 ? `<rect x="${bx}" y="${slotY}" width="${barW}" height="${Math.max(2, slotH)}" fill="#10b981" rx="2"/>` : ''}
          ${topText}
          <text x="${cx}" y="${padT + plotH + 17}" text-anchor="middle" font-size="${state.view === 'monthly' ? 12 : 10.5}" font-weight="${item.isHoliday ? '700' : '600'}" fill="${xLabelColor}">${escapeHtml(item.label)}</text>
          ${item.isHoliday ? `<text x="${cx}" y="${padT + plotH + 30}" text-anchor="middle" font-size="8.5" fill="#dc2626">หยุด</text>` : ''}
        </g>
      `;
    }).join('');

    return `
      <svg viewBox="0 0 ${W} ${H}" class="exec-svg-chart" preserveAspectRatio="xMidYMid meet">
        ${gridLines.join('')}
        ${bars}
      </svg>
    `;
  }

  function renderReport() {
    const d = state.data;
    if (!d) return;
    const t = d.totals;

    const clnLabel = d.clnFilter === 'ALL'
      ? 'ทุกคลินิก'
      : (d.clinics.find(c => c.cln === d.clnFilter)?.clinic_name || d.clnFilter);
    const dctMatch = d.doctors?.find(doc => doc.dct === d.dctFilter);
    const dctLabel = !d.dctFilter || d.dctFilter === 'ALL'
      ? 'ทุกแพทย์/พยาบาล'
      : (dctMatch ? (dctMatch.mode === 'group' ? `${dctMatch.doctorName} (รวมทั้งหมด)` : dctMatch.doctorName) : d.dctFilter);
    elSub.innerHTML = `${escapeHtml(d.periodLabel)} • ${escapeHtml(clnLabel)} • ${escapeHtml(dctLabel)} • ${d.includeSubOrders ? 'รวมนัด LAB / X-RAY' : 'เฉพาะนัดตรวจคลินิก'}`;

    const slotBarW = t.totalAll > 0 ? t.slotPct : 0;
    const normBarW = t.totalAll > 0 ? t.normalPct : 0;

    elBody.innerHTML = `
      ${d.isMock ? `
        <div class="alert alert-warning mb-3" style="padding:0.55rem 0.9rem; font-size:0.84rem;">
          <div><strong>โหมดจำลองข้อมูล (Mock Data — Admin):</strong> จำลองสัดส่วนนัดแบบ Slot Time บนฐานยอดนัดจริงเพื่อให้เห็นภาพรวมรายงานสำหรับผู้บริหาร — <em>ไม่มีการแก้ไขข้อมูลในฐานข้อมูล</em></div>
        </div>
      ` : ''}

      <!-- Executive KPI Summary Cards -->
      <div class="grid grid-4 mb-3">
        <div class="exec-kpi-card">
          <div class="exec-kpi-label">รายการนัดทั้งหมด</div>
          <div class="exec-kpi-val" style="color:var(--text-primary);">${formatNum(t.totalAll)}</div>
          <div class="exec-kpi-sub">เฉลี่ย ${formatNum(t.avgPerPeriod)} ราย / ${d.view === 'daily' ? 'วันที่มีนัด' : 'เดือน'}</div>
        </div>
        <div class="exec-kpi-card slot">
          <div class="exec-kpi-label">นัดแบบ Slot Time</div>
          <div class="flex items-baseline gap-2">
            <div class="exec-kpi-val" style="color:#059669;">${formatNum(t.totalSlot)}</div>
            <span class="badge badge-success" style="font-size:0.82rem;">${t.slotPct}%</span>
          </div>
          <div class="exec-kpi-sub">จัดการคิวตามช่วงเวลา Slot</div>
        </div>
        <div class="exec-kpi-card normal">
          <div class="exec-kpi-label">นัดแบบปกติ (เดิม)</div>
          <div class="flex items-baseline gap-2">
            <div class="exec-kpi-val" style="color:#2563eb;">${formatNum(t.totalNormal)}</div>
            <span class="badge badge-primary" style="font-size:0.82rem;">${t.normalPct}%</span>
          </div>
          <div class="exec-kpi-sub">รายการนัดที่ไม่ได้ผูก Slot</div>
        </div>
        <div class="exec-kpi-card">
          <div class="exec-kpi-label">สถานะการมาตามนัด</div>
          <div class="flex items-baseline gap-2">
            <div class="exec-kpi-val" style="color:#0f172a;">${formatNum(t.arrivedCount)}</div>
            <span class="text-sm text-muted">มาตามนัด</span>
          </div>
          <div class="exec-kpi-sub">รอมาตามนัด ${formatNum(t.pendingCount)} ราย</div>
        </div>
      </div>

      <!-- Overall Proportion Bar (Slot vs Normal) -->
      <div class="exec-ratio-card mb-3">
        <div class="flex justify-between items-center mb-2" style="flex-wrap:wrap; gap:0.5rem;">
          <strong style="font-size:0.9rem;">สัดส่วนการนัดหมายทั้งหมด: Slot Time vs ปกติ</strong>
          <div class="flex items-center gap-3 text-sm">
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#10b981;"></i><strong>Slot Time:</strong> ${formatNum(t.totalSlot)} ราย (${t.slotPct}%)</span>
            <span class="cal12-legend-item"><i class="cal12-dot" style="background:#3b82f6;"></i><strong>นัดปกติ:</strong> ${formatNum(t.totalNormal)} ราย (${t.normalPct}%)</span>
          </div>
        </div>
        <div class="exec-ratio-track">
          <div class="exec-ratio-seg-slot" style="width:${slotBarW}%;" title="Slot Time ${t.slotPct}%"></div>
          <div class="exec-ratio-seg-norm" style="width:${normBarW}%;" title="นัดปกติ ${t.normalPct}%"></div>
        </div>
      </div>

      <!-- Bar Chart Card -->
      <div class="card mb-3" style="margin-bottom:1rem;">
        <div class="card-header">
          <div>
            <h4 class="card-title" style="margin:0;">กราฟแท่งเปรียบเทียบ นัดแบบ Slot &amp; นัดปกติ (${escapeHtml(d.periodLabel)})</h4>
            <div class="text-sm text-muted">${d.view === 'monthly' ? 'คลิกที่แท่งเดือนใดก็ได้เพื่อเจาะดูข้อมูลแบบวันต่อวัน' : 'ชี้เมาส์ที่แท่งเพื่อดูรายละเอียดจำนวนและสัดส่วนของแต่ละวัน'}</div>
          </div>
          <div class="exec-seg-group" id="exec-chartmode-seg">
            <button type="button" class="exec-seg-btn ${state.chartMode === 'volume' ? 'active' : ''}" data-cmode="volume">จำนวนรวม</button>
            <button type="button" class="exec-seg-btn ${state.chartMode === 'percent' ? 'active' : ''}" data-cmode="percent">สัดส่วน %</button>
          </div>
        </div>
        <div class="card-body" style="padding:0.75rem 0.9rem;">
          <div class="exec-chart-wrap" id="exec-chart-wrap">
            ${buildBarChartSvg(d.series)}
          </div>
        </div>
      </div>

      <!-- Bottom Executive Breakdown: By Clinic / By Doctor (Grouped) / By Nurse-Doctor Pair + Period Table -->
      <div class="grid grid-2" style="align-items:start;">
        <div class="card" style="margin-bottom:0;">
          <div class="card-header" style="gap:0.45rem; flex-wrap:wrap;">
            <h4 class="card-title" style="margin:0;">
              ${state.breakdownMode === 'doctor_group'
                ? `รวมรายแพทย์ (${(d.byDoctorGrouped || []).length} ท่าน)`
                : state.breakdownMode === 'doctor_pair'
                  ? `แยกคู่ พยาบาล/แพทย์ (${(d.byDoctor || []).length} รายการ)`
                  : `สัดส่วนแยกตามคลินิก (${d.byClinic.length} คลินิก)`}
            </h4>
            <div class="exec-seg-group" id="exec-breakdown-seg">
              <button type="button" class="exec-seg-btn ${state.breakdownMode === 'clinic' ? 'active' : ''}" data-bmode="clinic">คลินิก</button>
              <button type="button" class="exec-seg-btn ${state.breakdownMode === 'doctor_group' ? 'active' : ''}" data-bmode="doctor_group" title="รวมทุกนัดของแพทย์แต่ละท่าน (ทั้งที่ลงเองและพยาบาลลงให้)">รวมรายแพทย์</button>
              <button type="button" class="exec-seg-btn ${state.breakdownMode === 'doctor_pair' ? 'active' : ''}" data-bmode="doctor_pair" title="แยกดูทีละรหัสคู่ พยาบาล / แพทย์">แยก พยาบาล/แพทย์</button>
            </div>
          </div>
          <div class="card-body" style="padding:0.7rem 0.9rem; max-height:310px; overflow:auto;">
            ${state.breakdownMode !== 'clinic'
              ? (() => {
                  const list = state.breakdownMode === 'doctor_group' ? (d.byDoctorGrouped || []) : (d.byDoctor || []);
                  return list.length ? list.map(doc => {
                    const sPct = doc.total > 0 ? (doc.slotCount / doc.total) * 100 : 0;
                    const nPct = doc.total > 0 ? (doc.normalCount / doc.total) * 100 : 0;
                    const isPicked = state.dct === doc.dct;
                    return `
                      <div class="exec-clinic-row" data-pick-dct="${escapeHtml(doc.dct)}" style="cursor:pointer; ${isPicked ? 'background:#f0f9ff; border-radius:6px; padding:4px 6px;' : ''}" title="${isPicked ? 'คลิกเพื่อแสดงทุกแพทย์' : 'คลิกเพื่อกรองเฉพาะรายการนี้'}">
                        <div class="flex justify-between items-center text-sm" style="margin-bottom:3px; gap:0.4rem;">
                          <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(doc.doctorName)}</strong>
                          <span class="font-mono" style="font-size:0.78rem; white-space:nowrap;">
                            <span style="color:#059669; font-weight:700;">Slot ${formatNum(doc.slotCount)}</span>
                            <span class="text-muted"> / </span>
                            <span style="color:#2563eb;">ปกติ ${formatNum(doc.normalCount)}</span>
                            <span class="text-muted"> = </span>
                            <strong>${formatNum(doc.total)}</strong>
                            <span class="badge ${doc.slotPct > 0 ? 'badge-success' : 'badge-neutral'}" style="margin-left:4px;">${doc.slotPct}%</span>
                          </span>
                        </div>
                        <div class="exec-ratio-track" style="height:8px;">
                          <div class="exec-ratio-seg-slot" style="width:${sPct}%;"></div>
                          <div class="exec-ratio-seg-norm" style="width:${nPct}%;"></div>
                        </div>
                      </div>
                    `;
                  }).join('') : '<div class="text-muted text-sm">ไม่มีข้อมูล</div>';
                })()
              : (d.byClinic.length ? d.byClinic.map(c => {
                  const sPct = c.total > 0 ? (c.slotCount / c.total) * 100 : 0;
                  const nPct = c.total > 0 ? (c.normalCount / c.total) * 100 : 0;
                  return `
                    <div class="exec-clinic-row">
                      <div class="flex justify-between items-center text-sm" style="margin-bottom:3px;">
                        <strong>${escapeHtml(c.clinicName)}</strong>
                        <span class="font-mono" style="font-size:0.78rem;">
                          <span style="color:#059669; font-weight:700;">Slot ${formatNum(c.slotCount)}</span>
                          <span class="text-muted"> / </span>
                          <span style="color:#2563eb;">ปกติ ${formatNum(c.normalCount)}</span>
                          <span class="text-muted"> = </span>
                          <strong>${formatNum(c.total)}</strong>
                          <span class="badge ${c.slotPct > 0 ? 'badge-success' : 'badge-neutral'}" style="margin-left:4px;">${c.slotPct}%</span>
                        </span>
                      </div>
                      <div class="exec-ratio-track" style="height:8px;">
                        <div class="exec-ratio-seg-slot" style="width:${sPct}%;"></div>
                        <div class="exec-ratio-seg-norm" style="width:${nPct}%;"></div>
                      </div>
                    </div>
                  `;
                }).join('') : '<div class="text-muted text-sm">ไม่มีข้อมูล</div>')}
          </div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <h4 class="card-title" style="margin:0;">ตารางสรุปตัวเลข (${d.view === 'daily' ? 'รายวัน' : 'รายเดือน'})</h4>
          </div>
          <div class="card-body" style="padding:0; max-height:310px; overflow:auto;">
            <table class="day-patients-table">
              <thead>
                <tr>
                  <th>${d.view === 'daily' ? 'วันที่' : 'เดือน'}</th>
                  <th style="text-align:right; color:#059669;">Slot</th>
                  <th style="text-align:right; color:#2563eb;">ปกติ</th>
                  <th style="text-align:right;">รวม</th>
                  <th style="text-align:right;">% Slot</th>
                </tr>
              </thead>
              <tbody>
                ${d.series.map(s => `
                  <tr class="${s.isHoliday ? 'exec-row-hol' : s.isWeekend ? 'exec-row-wknd' : ''}" ${d.view === 'monthly' ? `data-drill-ym="${s.key}" style="cursor:pointer;" title="คลิกเพื่อดูรายวัน"` : ''}>
                    <td>
                      <strong>${escapeHtml(s.fullLabel)}</strong>
                      ${s.isHoliday ? `<span class="badge badge-danger" style="margin-left:4px;" title="${escapeHtml(s.holidayName)}">หยุด</span>` : ''}
                    </td>
                    <td class="font-mono" style="text-align:right; color:#059669; font-weight:${s.slotCount > 0 ? '700' : '400'};">${formatNum(s.slotCount)}</td>
                    <td class="font-mono" style="text-align:right; color:#2563eb;">${formatNum(s.normalCount)}</td>
                    <td class="font-mono" style="text-align:right;"><strong>${formatNum(s.total)}</strong></td>
                    <td class="font-mono" style="text-align:right;">${s.slotPct}%</td>
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr style="background:#f8fafc; font-weight:800; border-top:2px solid var(--border);">
                  <td>รวมทั้งหมด</td>
                  <td class="font-mono" style="text-align:right; color:#059669;">${formatNum(t.totalSlot)}</td>
                  <td class="font-mono" style="text-align:right; color:#2563eb;">${formatNum(t.totalNormal)}</td>
                  <td class="font-mono" style="text-align:right;">${formatNum(t.totalAll)}</td>
                  <td class="font-mono" style="text-align:right;">${t.slotPct}%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    `;

    elBody.querySelectorAll('#exec-chartmode-seg [data-cmode]').forEach(btn => {
      btn.onclick = () => {
        state.chartMode = btn.dataset.cmode;
        renderReport();
      };
    });

    elBody.querySelectorAll('#exec-breakdown-seg [data-bmode]').forEach(btn => {
      btn.onclick = () => {
        state.breakdownMode = btn.dataset.bmode;
        renderReport();
      };
    });

    elBody.querySelectorAll('[data-pick-dct]').forEach(row => {
      row.onclick = () => {
        const picked = row.dataset.pickDct;
        state.dct = state.dct === picked ? 'ALL' : picked;
        syncComboDisplay();
        loadReport();
      };
    });

    const boxRect = backdrop.querySelector('.exec-modal-box').getBoundingClientRect();
    function moveTip(ev) {
      const x = ev.clientX - boxRect.left + 14;
      const y = ev.clientY - boxRect.top - 10;
      const maxL = boxRect.width - 235;
      elTooltip.style.left = `${Math.max(10, Math.min(maxL, x))}px`;
      elTooltip.style.top = `${Math.max(10, y)}px`;
    }

    elBody.querySelectorAll('[data-bar-idx]').forEach(g => {
      const item = d.series[Number(g.dataset.barIdx)];
      if (!item) return;

      g.addEventListener('mouseenter', (ev) => {
        elTooltip.innerHTML = `
          <div style="font-weight:800; margin-bottom:4px;">${escapeHtml(item.fullLabel)}${item.isHoliday ? ` (${escapeHtml(item.holidayName)})` : ''}</div>
          <div>รวมทั้งหมด: <strong>${formatNum(item.total)} ราย</strong></div>
          <div style="color:#6ee7b7;">● Slot Time: <strong>${formatNum(item.slotCount)}</strong> (${item.slotPct}%)</div>
          <div style="color:#93c5fd;">● นัดปกติ: <strong>${formatNum(item.normalCount)}</strong> (${item.normalPct}%)</div>
          ${d.view === 'monthly' ? '<div style="font-size:0.72rem; color:#cbd5e1; margin-top:4px;">คลิกเพื่อดูรายวัน</div>' : ''}
        `;
        elTooltip.classList.remove('hidden');
        moveTip(ev);
      });
      g.addEventListener('mousemove', moveTip);
      g.addEventListener('mouseleave', () => elTooltip.classList.add('hidden'));

      if (d.view === 'monthly') {
        g.addEventListener('click', () => {
          state.view = 'daily';
          state.month = item.key;
          state.year = Number(item.key.slice(0, 4));
          backdrop.querySelectorAll('#exec-view-seg [data-eview]').forEach(b =>
            b.classList.toggle('active', b.dataset.eview === 'daily')
          );
          elTooltip.classList.add('hidden');
          renderPeriodControls();
          loadReport();
        });
      }
    });

    elBody.querySelectorAll('[data-drill-ym]').forEach(tr => {
      tr.onclick = () => {
        state.view = 'daily';
        state.month = tr.dataset.drillYm;
        state.year = Number(state.month.slice(0, 4));
        backdrop.querySelectorAll('#exec-view-seg [data-eview]').forEach(b =>
          b.classList.toggle('active', b.dataset.eview === 'daily')
        );
        renderPeriodControls();
        loadReport();
      };
    });
  }

  async function loadReport(forceRefresh = false) {
    elBody.innerHTML = '<div class="text-muted" style="padding:2.5rem; text-align:center;">กำลังประมวลผลข้อมูลรายงานจาก HIS...</div>';
    const qs = new URLSearchParams({
      view: state.view,
      cln: state.cln,
      dct: state.dct,
      includeSubOrders: state.includeSubOrders ? '1' : '0',
    });
    if (state.view === 'daily') qs.set('month', state.month);
    else qs.set('year', String(state.year));
    if (forceRefresh) qs.set('refresh', '1');

    try {
      const data = await api(`/api/dashboard/executive-report?${qs.toString()}`);
      state.realData = data;
      applyDisplayData();

      if (!clinicItems.length && data.clinics?.length) {
        const matched = data.clinics.find(c => c.cln === state.cln || c.oapp_cln_code === state.cln);
        if (matched) state.cln = matched.cln;
        clinicItems = data.clinics.map(c => ({
          value: c.cln,
          label: `${c.cln} - ${c.clinic_name}`,
          code: c.cln,
          searchText: `${c.cln} ${c.oapp_cln_code || ''} ${c.clinic_name}`.toLowerCase(),
        }));
      }

      // Sync doctor/nurse combobox options:
      // 1) Grouped per doctor ("รวมทั้งหมดของแพทย์ท่านนั้น" including direct + all nurse/doctor pairs)
      // 2) Exact nurse/doctor pairs & single codes
      const docOpts = data.doctors || [];
      const groupCount = docOpts.filter(x => x.mode === 'group').length;
      doctorItems = docOpts.map(doc => {
        const isGroup = doc.mode === 'group';
        const isPair = doc.mode === 'pair';
        const badgeHtml = isGroup
          ? '<span class="badge badge-success" style="font-size:0.68rem; padding:0.06rem 0.35rem; flex-shrink:0;">รวมแพทย์</span>'
          : isPair
            ? '<span class="badge badge-indigo" style="font-size:0.68rem; padding:0.06rem 0.35rem; flex-shrink:0;">พยาบาล/แพทย์</span>'
            : '<span class="badge badge-neutral" style="font-size:0.68rem; padding:0.06rem 0.35rem; flex-shrink:0;">เฉพาะรหัส</span>';
        return {
          value: doc.dct,
          label: isGroup ? `${doc.doctorName} (ทั้งหมด)` : doc.doctorName,
          badgeHtml,
          code: `${formatNum(doc.total)} ราย`,
          searchText: `${doc.dct} ${doc.doctorCode || ''} ${doc.doctorName} ${isGroup ? 'รวม ทั้งหมด แพทย์' : 'พยาบาล'}`.toLowerCase(),
        };
      });
      elDctInput.placeholder = `ทุกแพทย์/พยาบาล (${groupCount} แพทย์)...`;
      syncComboDisplay();

      renderReport();
    } catch (err) {
      elBody.innerHTML = `<div class="alert alert-danger">โหลดรายงานไม่สำเร็จ: ${escapeHtml(err.message)}</div>`;
      showToast(err.message, 'error');
    }
  }

  renderPeriodControls();
  loadReport();
}
