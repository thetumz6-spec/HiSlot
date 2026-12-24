import { api, escapeHtml, showToast, formatThaiDate, THAI_MONTHS_FULL } from '../api.js';
import { openA5PrintModal } from './a5-print.js';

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
    reportTab: options.reportTab || 'summary', // 'summary' | 'cross_lab'
    crossStatus: 'anomaly', // 'anomaly' | 'cross_clinic' | 'unlinked_lab' | 'matched' | 'all'
    crossSource: 'all', // 'all' | 'hislot' | 'legacy'
    crossWrongClnFilter: '',
    crossSearchQuery: '',
    crossData: null,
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

      <!-- Report Mode Tabs -->
      <div class="exec-report-tabs" id="exec-report-tabs">
        <button type="button" class="exec-report-tab ${state.reportTab === 'summary' ? 'active' : ''}" data-rtab="summary">
          สรุปยอดนัด (Slot vs ปกติ)
        </button>
        <button type="button" class="exec-report-tab ${state.reportTab === 'cross_lab' ? 'active' : ''}" data-rtab="cross_lab">
          ตรวจนัด 2 คลินิก &amp; LAB ข้ามคลินิก
        </button>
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

        <div class="search-wrap" id="exec-dct-wrap" style="min-width:225px; max-width:280px;">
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

        <!-- Cross-Clinic LAB Audit Filters (shown only on cross_lab tab) -->
        <div id="exec-cross-controls" class="flex items-center gap-2 hidden" style="flex-wrap:wrap;">
          <select id="exec-cross-status" class="form-select" style="width:auto; padding:0.34rem 0.6rem; font-size:0.82rem;" title="กรองตามสถานะการลง LAB">
            <option value="anomaly" selected>ผิดปกติทั้งหมด (VN เดียวกันสั่งซ้ำ + ข้ามคลินิก + ไม่ผูก Slot)</option>
            <option value="same_vn_dup_lab">เฉพาะ VN เดียวกันสั่ง LAB ซ้ำในวันเดียวกัน</option>
            <option value="cross_clinic">เฉพาะลง LAB ข้ามคลินิก</option>
            <option value="unlinked_lab">เฉพาะ LAB ไม่ผูก Slot (HI เดิม)</option>
            <option value="matched">เฉพาะลง LAB ตรงคลินิก</option>
            <option value="all">ทั้งหมดที่มี LAB</option>
          </select>
          <select id="exec-cross-source" class="form-select" style="width:auto; padding:0.34rem 0.6rem; font-size:0.82rem;" title="กรองตามช่องทางที่คีย์ LAB">
            <option value="all" selected>ทุกช่องทาง</option>
            <option value="hislot">เฉพาะ HiSlot-Web</option>
            <option value="legacy">เฉพาะ HI เดิม</option>
          </select>
        </div>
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
  const elDctWrap = backdrop.querySelector('#exec-dct-wrap');
  const elScopeSeg = backdrop.querySelector('#exec-scope-seg');
  const elCrossControls = backdrop.querySelector('#exec-cross-controls');
  const elCrossStatus = backdrop.querySelector('#exec-cross-status');
  const elCrossSource = backdrop.querySelector('#exec-cross-source');

  function syncControlsForTab() {
    const isCross = state.reportTab === 'cross_lab';
    backdrop.querySelectorAll('#exec-report-tabs [data-rtab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.rtab === state.reportTab);
    });
    if (elDctWrap) elDctWrap.classList.toggle('hidden', isCross);
    if (elScopeSeg) elScopeSeg.classList.toggle('hidden', isCross);
    if (elMockWrap) elMockWrap.classList.toggle('hidden', isCross || !state.isAdmin);
    if (elCrossControls) elCrossControls.classList.toggle('hidden', !isCross);
  }

  backdrop.querySelectorAll('#exec-report-tabs [data-rtab]').forEach(btn => {
    btn.onclick = () => {
      if (state.reportTab === btn.dataset.rtab) return;
      state.reportTab = btn.dataset.rtab;
      state.crossWrongClnFilter = '';
      syncControlsForTab();
      loadReport();
    };
  });

  if (elCrossStatus) {
    elCrossStatus.onchange = () => {
      state.crossStatus = elCrossStatus.value;
      state.crossWrongClnFilter = '';
      loadReport();
    };
  }
  if (elCrossSource) {
    elCrossSource.onchange = () => {
      state.crossSource = elCrossSource.value;
      state.crossWrongClnFilter = '';
      loadReport();
    };
  }

  // If isAdmin wasn't explicitly passed, verify session so Admin sees Mock toggle automatically
  if (options.isAdmin === undefined) {
    api('/api/auth/me').then(me => {
      if (me?.user?.isAdmin) {
        state.isAdmin = true;
        syncControlsForTab();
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
    if (state.reportTab === 'cross_lab') {
      const cd = state.crossData;
      if (!cd || !cd.cases?.length) {
        showToast('ไม่มีข้อมูลสำหรับส่งออก CSV', 'warning');
        return;
      }
      const rows = getFilteredCrossCases();
      const statusTextMap = {
        same_vn_dup_lab: 'VN เดียวกันสั่ง LAB ซ้ำในวันเดียวกัน',
        cross_clinic: 'ลง LAB ข้ามคลินิก',
        unlinked_lab: 'LAB ไม่ผูก Slot (HI เดิม)',
        matched: 'ลง LAB ตรงคลินิก',
      };
      const escCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['วันที่นัด', 'HN', 'ชื่อ-สกุล', 'คลินิกที่นัดวันนั้นทั้งหมด', 'รายการ LAB (ระบุคลินิกที่สั่ง)', 'สถานะ', 'สาเหตุ'];
      const lines = [header.map(escCsv).join(',')];
      for (const c of rows) {
        const clnTxt = c.clinics.map(x => `${x.clinicName} (${x.futimeText}${x.vn ? ` VN:${x.vn}` : ''}${x.isSlot ? ' Slot' : ''})`).join(' | ');
        const labTxt = c.labs.map(l =>
          `${l.name} (${l.futimeText}) [สั่งจาก: ${l.ownerClinicName || 'ไม่ระบุ'}${l.vn ? ` VN:${l.vn}` : ''}, ผู้คีย์:${l.dctName || '-'}, ${l.isHiSlot ? 'HiSlot' : 'HI'}${l.isSameVnDup ? ' ซ้ำในVN' : ''}]`
        ).join(' | ');
        lines.push([
          formatThaiDate(c.fudate),
          c.hn,
          c.patientName,
          clnTxt,
          labTxt,
          statusTextMap[c.status] || c.status,
          c.reason,
        ].map(escCsv).join(','));
      }
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hislot-cross-clinic-lab-${cd.view === 'daily' ? cd.month : cd.year}-${cd.clnFilter}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`ส่งออกไฟล์ CSV (${rows.length} เคส) เรียบร้อย`, 'success');
      return;
    }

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

  function getFilteredCrossCases() {
    const cd = state.crossData;
    if (!cd?.cases?.length) return [];
    let list = cd.cases;
    if (state.crossWrongClnFilter) {
      list = list.filter(c => (c.labOwnerClnCodes || []).includes(state.crossWrongClnFilter));
    }
    const q = String(state.crossSearchQuery || '').trim().toLowerCase();
    if (q) {
      list = list.filter(c => {
        const hay = [
          c.hn,
          c.patientName,
          c.reason,
          ...(c.labVns || []).map(v => `vn ${v}`),
          ...(c.clinics || []).map(x => `${x.cln} ${x.clinicName} ${x.vn || ''}`),
          ...(c.labs || []).map(l => `${l.cln} ${l.name} ${l.ownerClinicName} ${l.dctName} ${l.vn || ''}`),
        ].join(' ').toLowerCase();
        return hay.includes(q);
      });
    }
    return list;
  }

  function renderCrossLabReport() {
    const cd = state.crossData;
    if (!cd) return;
    const t = cd.totals;
    const clnLabel = cd.clnFilter === 'ALL'
      ? 'ทุกคลินิก (ตรวจ Med และคลินิกที่ลง LAB ข้ามคลินิก)'
      : (cd.clinics.find(c => c.cln === cd.clnFilter)?.clinic_name || cd.clnFilter);
    elSub.innerHTML = `ตรวจนัด ≥ 2 คลินิก &amp; LAB ข้ามคลินิก • ${escapeHtml(cd.periodLabel)} • ${escapeHtml(clnLabel)}`;
    syncControlsForTab();

    const filteredCases = getFilteredCrossCases();
    const wrongClnFilterName = state.crossWrongClnFilter
      ? (cd.byWrongClinic.find(x => x.cln === state.crossWrongClnFilter)?.clinicName || state.crossWrongClnFilter)
      : '';

    const statusBadgeHtml = (st) => {
      if (st === 'same_vn_dup_lab') return '<span class="badge badge-danger">VN เดียวกันสั่ง LAB ซ้ำ</span>';
      if (st === 'cross_clinic') return '<span class="badge badge-danger">ลง LAB ข้ามคลินิก</span>';
      if (st === 'unlinked_lab') return '<span class="badge badge-warning">LAB ไม่ผูก Slot</span>';
      return '<span class="badge badge-success">ตรงคลินิก</span>';
    };

    const vnRelBadgeHtml = (rel) => {
      if (rel === 'same_vn_dup') return '<span class="badge badge-danger" style="font-size:0.68rem;">VN เดียวกัน (สั่งซ้ำ)</span>';
      if (rel === 'same_vn') return '<span class="badge badge-primary" style="font-size:0.68rem;">VN เดียวกัน</span>';
      if (rel === 'diff_vn') return '<span class="badge badge-neutral" style="font-size:0.68rem;">คนละ VN</span>';
      return '';
    };

    const ownerSourceHint = (src) => {
      if (src === 'slot') return 'Slot';
      if (src === 'visit') return 'Visit';
      if (src === 'vn') return 'VN';
      return 'ไม่ระบุ';
    };

    const renderLabsGroupedByClinic = (c) => {
      const targetCln = cd.clnFilter !== 'ALL' ? cd.clnFilter : (cd.medClnCode || 'M0100');
      const groups = new Map();
      for (const l of (c.labs || [])) {
        const gk = `${l.ownerCln || 'UNKNOWN'}|${l.ownerSource || ''}|${l.vn || 0}|${l.dctName || ''}|${l.isHiSlot ? '1' : '0'}`;
        if (!groups.has(gk)) {
          groups.set(gk, {
            ownerCln: l.ownerCln || '',
            ownerClinicName: l.ownerClinicName || 'ไม่ระบุคลินิก',
            ownerSource: l.ownerSource || 'unknown',
            vn: l.vn || 0,
            dctName: l.dctName || '-',
            isHiSlot: Boolean(l.isHiSlot),
            hasDup: false,
            items: [],
          });
        }
        const g = groups.get(gk);
        if (l.isSameVnDup) g.hasDup = true;
        g.items.push(l);
      }

      return `
        <div class="exec-lab-groups">
          ${[...groups.values()].map(g => {
            const isWrongClinic = Boolean(
              g.ownerCln &&
              (c.status === 'cross_clinic' || c.status === 'same_vn_dup_lab') &&
              (g.hasDup || g.ownerCln !== targetCln)
            );
            const isMatchedClinic = Boolean(g.ownerCln && g.ownerCln === targetCln && !g.hasDup);
            const cardTone = g.hasDup || isWrongClinic
              ? 'is-wrong'
              : isMatchedClinic
                ? 'is-ok'
                : 'is-neutral';
            return `
              <div class="exec-lab-group-card ${cardTone}">
                <div class="exec-lab-group-head">
                  <span class="exec-lab-origin">
                    <span class="exec-lab-origin-lbl">สั่งจาก:</span>
                    <strong>${escapeHtml(g.ownerClinicName)}</strong>
                  </span>
                  <span class="exec-lab-meta">
                    <span class="badge ${g.isHiSlot ? 'badge-primary' : 'badge-neutral'}" style="font-size:0.65rem; padding:0.04rem 0.32rem;">${g.isHiSlot ? 'HiSlot' : 'HI'} · ${ownerSourceHint(g.ownerSource)}</span>
                    ${g.vn ? `<span class="badge badge-neutral font-mono" style="font-size:0.68rem; padding:0.04rem 0.35rem; color:#0f172a; font-weight:700;">VN ${escapeHtml(g.vn)}</span>` : '<span class="text-muted">VN -</span>'}
                    <span>ผู้คีย์: ${escapeHtml(g.dctName)}</span>
                  </span>
                </div>
                <div class="exec-lab-chips">
                  ${g.items.map(it => `
                    <span class="exec-lab-chip ${it.isSameVnDup ? 'is-dup' : ''}" title="${escapeHtml(it.cln)} — ${escapeHtml(it.name)} (เวลา ${escapeHtml(it.futimeText)})">
                      <span class="font-mono exec-lab-chip-time">${escapeHtml(it.futimeText)}</span>
                      <span>${escapeHtml(it.name)}</span>
                      ${it.isSameVnDup ? '<strong class="exec-lab-dup-tag">ซ้ำใน VN</strong>' : ''}
                    </span>
                  `).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    };

    elBody.innerHTML = `
      <!-- KPI Summary Cards -->
      <div class="grid grid-4 mb-3">
        <div class="exec-kpi-card">
          <div class="exec-kpi-label">นัด ≥ 2 คลินิก / มี LAB</div>
          <div class="exec-kpi-val" style="color:var(--text-primary);">${formatNum(t.totalMultiClinicCases)}</div>
          <div class="exec-kpi-sub">กลุ่มที่มีรายการ LAB ${formatNum(t.totalWithLabCases)} เคส</div>
        </div>
        <div class="exec-kpi-card cross-danger">
          <div class="exec-kpi-label">VN เดียวกันสั่ง LAB ซ้ำ</div>
          <div class="exec-kpi-val" style="color:#b91c1c;">${formatNum(t.totalSameVnDupLabCases || 0)}</div>
          <div class="exec-kpi-sub">สั่งรหัส LAB เดียวกัน ≥ 2 ครั้งจาก VN เดียว</div>
        </div>
        <div class="exec-kpi-card cross-danger">
          <div class="exec-kpi-label">พบลง LAB ข้ามคลินิก</div>
          <div class="flex items-baseline gap-2">
            <div class="exec-kpi-val" style="color:#dc2626;">${formatNum(t.totalCrossClinicCases)}</div>
            <span class="badge badge-danger" style="font-size:0.82rem;">${t.crossPct}%</span>
          </div>
          <div class="exec-kpi-sub">LAB ถูกผูก/สั่งในคลินิกอื่น</div>
        </div>
        <div class="exec-kpi-card cross-warn">
          <div class="exec-kpi-label">LAB ไม่ผูก Slot (HI เดิม)</div>
          <div class="exec-kpi-val" style="color:#d97706;">${formatNum(t.totalUnlinkedLabCases)}</div>
          <div class="exec-kpi-sub">ตรงคลินิกแล้ว ${formatNum(t.totalMatchedCases)} เคส</div>
        </div>
      </div>

      <!-- 2-Col Summary Breakdown: Wrong Clinics & Recorders -->
      <div class="grid grid-2 mb-3" style="align-items:start;">
        <div class="card" style="margin-bottom:0;">
          <div class="card-header" style="gap:0.4rem; flex-wrap:wrap;">
            <h4 class="card-title" style="margin:0;">คลินิกที่ลง LAB แทน / ข้ามคลินิก (${cd.byWrongClinic.length} คลินิก)</h4>
            <span class="text-sm text-muted">คลิกเพื่อกรองรายเคส</span>
          </div>
          <div class="card-body" style="padding:0.65rem 0.9rem; max-height:220px; overflow:auto;">
            ${cd.byWrongClinic.length ? cd.byWrongClinic.map(wc => {
              const pct = t.totalCrossClinicCases > 0 ? Math.round((wc.caseCount / t.totalCrossClinicCases) * 100) : 0;
              const isActive = state.crossWrongClnFilter === wc.cln;
              return `
                <div class="exec-clinic-row ${isActive ? 'is-picked' : ''}" data-pick-wrong-cln="${escapeHtml(wc.cln)}" style="cursor:pointer; padding:4px 6px; border-radius:6px; ${isActive ? 'background:#fef2f2; border:1px solid #fecaca;' : ''}">
                  <div class="flex justify-between items-center text-sm" style="margin-bottom:3px; gap:0.4rem;">
                    <strong>${escapeHtml(wc.clinicName)} <span class="text-muted font-mono" style="font-size:0.74rem;">(${escapeHtml(wc.cln)})</span></strong>
                    <span class="font-mono" style="font-size:0.78rem; white-space:nowrap;">
                      <strong style="color:#dc2626;">${formatNum(wc.caseCount)} เคส</strong>
                      <span class="text-muted"> (${formatNum(wc.labCount)} LAB)</span>
                    </span>
                  </div>
                  <div class="exec-ratio-track" style="height:7px; background:#fee2e2;">
                    <div style="width:${pct}%; background:#ef4444; height:100%;"></div>
                  </div>
                </div>
              `;
            }).join('') : '<div class="text-muted text-sm">ไม่พบเคสลง LAB ข้ามคลินิกในช่วงเวลานี้</div>'}
          </div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header">
            <h4 class="card-title" style="margin:0;">ผู้บันทึก LAB ข้ามคลินิก (${cd.byRecorder.length} รหัส)</h4>
          </div>
          <div class="card-body" style="padding:0; max-height:220px; overflow:auto;">
            ${cd.byRecorder.length ? `
              <table class="day-patients-table" style="font-size:0.82rem;">
                <thead>
                  <tr>
                    <th>ผู้บันทึก (dct)</th>
                    <th>คลินิกที่ลง</th>
                    <th style="text-align:right;">เคส</th>
                    <th style="text-align:right;">LAB</th>
                  </tr>
                </thead>
                <tbody>
                  ${cd.byRecorder.slice(0, 30).map(r => `
                    <tr>
                      <td title="${escapeHtml(r.dctFullTitle || r.dct)}"><strong>${escapeHtml(r.dctName)}</strong> <span class="text-muted font-mono" style="font-size:0.74rem;">(${escapeHtml(r.dct)})</span></td>
                      <td class="text-sm text-muted">${escapeHtml(r.clinics.join(', ') || '-')}</td>
                      <td class="font-mono" style="text-align:right; color:#dc2626; font-weight:700;">${formatNum(r.caseCount)}</td>
                      <td class="font-mono" style="text-align:right;">${formatNum(r.labCount)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            ` : '<div class="text-muted text-sm" style="padding:0.85rem;">ไม่พบผู้บันทึก LAB ข้ามคลินิก</div>'}
          </div>
        </div>
      </div>

      <!-- Patient Detail Table -->
      <div class="card" style="margin-bottom:0;">
        <div class="card-header" style="gap:0.5rem; flex-wrap:wrap;">
          <div class="flex items-center gap-2" style="flex-wrap:wrap;">
            <h4 class="card-title" style="margin:0;">รายการตรวจสอบรายเคส (${formatNum(filteredCases.length)} เคส${cd.totalFilteredCases > 500 ? ` / แสดงสูงสุด 500 จาก ${formatNum(cd.totalFilteredCases)}` : ''})</h4>
            ${wrongClnFilterName ? `
              <span class="tag-pill tag-rose" style="display:inline-flex; align-items:center; gap:0.3rem;">
                คลินิกที่ลง LAB: ${escapeHtml(wrongClnFilterName)}
                <button type="button" id="exec-clear-wrong-cln" style="border:none; background:none; color:inherit; cursor:pointer; font-weight:800; padding:0 2px;">&times;</button>
              </span>
            ` : ''}
          </div>
          <input id="exec-cross-search" class="form-control" style="width:240px; padding:0.28rem 0.6rem; font-size:0.82rem;" placeholder="ค้นหา HN / ชื่อ / LAB / ผู้คีย์..." value="${escapeHtml(state.crossSearchQuery)}">
        </div>
        <div class="card-body" style="padding:0; max-height:380px; overflow:auto;">
          ${filteredCases.length ? `
            <table class="day-patients-table" style="font-size:0.82rem;">
              <thead>
                <tr>
                  <th class="col-fit">วันที่นัด</th>
                  <th class="col-fit">HN / ชื่อ-สกุล</th>
                  <th style="min-width:170px;">คลินิกที่นัดวันนั้น</th>
                  <th style="min-width:320px;">รายการ LAB (แยกตามคลินิกที่สั่ง)</th>
                  <th class="col-fit" style="text-align:center;">สถานะ</th>
                  <th class="col-fit" style="text-align:center;">ใบนัด</th>
                </tr>
              </thead>
              <tbody>
                ${filteredCases.map(c => `
                  <tr class="${(c.status === 'same_vn_dup_lab' || c.status === 'cross_clinic') ? 'exec-cross-row-danger' : c.status === 'unlinked_lab' ? 'exec-cross-row-warn' : ''}">
                    <td class="col-fit"><strong>${escapeHtml(formatThaiDate(c.fudate))}</strong></td>
                    <td class="col-fit">
                      <div><strong class="font-mono">${escapeHtml(c.hn)}</strong></div>
                      <div class="text-sm text-muted" style="max-width:155px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(c.patientName)}">${escapeHtml(c.patientName)}</div>
                    </td>
                    <td>
                      <div class="flex gap-1" style="flex-wrap:wrap;">
                        ${c.clinics.map(cl => `
                          <span class="tag-pill ${cl.isSlot ? 'tag-emerald' : 'tag-slate'}" style="font-size:0.74rem; padding:0.14rem 0.48rem;" title="${escapeHtml(cl.cln)} (${cl.isSlot ? 'Slot' : 'ปกติ'})${cl.vn ? ` | VN ${cl.vn}` : ''}">
                            ${escapeHtml(cl.clinicName)} <span class="font-mono">${escapeHtml(cl.futimeText)}</span>${cl.vn ? ` <span class="font-mono" style="font-size:0.7rem; opacity:0.85;">• VN ${escapeHtml(cl.vn)}</span>` : ''}
                          </span>
                        `).join('')}
                      </div>
                    </td>
                    <td>${renderLabsGroupedByClinic(c)}</td>
                    <td class="col-fit" style="text-align:center;" title="${escapeHtml(c.reason)}">
                      <div style="display:inline-flex; flex-direction:column; align-items:center; gap:3px;">
                        ${statusBadgeHtml(c.status)}
                        ${vnRelBadgeHtml(c.vnRelation)}
                      </div>
                      <div class="text-muted" style="font-size:0.7rem; max-width:185px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-top:3px;">${escapeHtml(c.reason)}</div>
                    </td>
                    <td class="col-fit" style="text-align:center;">
                      ${c.primaryOappId ? `
                        <button type="button" class="btn-icon-print" data-cross-print="${c.primaryOappId}" title="ดู / พิมพ์ใบนัด A5 PDF">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="6 9 6 2 18 2 18 9"></polyline>
                            <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                            <rect x="6" y="14" width="12" height="8"></rect>
                          </svg>
                        </button>
                      ` : '-'}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<div class="text-muted text-sm" style="padding:1.5rem; text-align:center;">ไม่พบรายการที่ตรงตามเงื่อนไข</div>'}
        </div>
      </div>
    `;

    elBody.querySelectorAll('[data-pick-wrong-cln]').forEach(el => {
      el.onclick = () => {
        const picked = el.dataset.pickWrongCln;
        state.crossWrongClnFilter = state.crossWrongClnFilter === picked ? '' : picked;
        renderCrossLabReport();
      };
    });
    const clearWrongBtn = elBody.querySelector('#exec-clear-wrong-cln');
    if (clearWrongBtn) {
      clearWrongBtn.onclick = () => {
        state.crossWrongClnFilter = '';
        renderCrossLabReport();
      };
    }
    const searchEl = elBody.querySelector('#exec-cross-search');
    if (searchEl) {
      searchEl.oninput = () => {
        const pos = searchEl.selectionStart;
        state.crossSearchQuery = searchEl.value;
        renderCrossLabReport();
        const nextInput = elBody.querySelector('#exec-cross-search');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      };
    }
    elBody.querySelectorAll('[data-cross-print]').forEach(btn => {
      btn.onclick = () => openA5PrintModal(Number(btn.dataset.crossPrint), false);
    });
  }

  async function loadReport(forceRefresh = false) {
    if (state.reportTab === 'cross_lab') {
      elBody.innerHTML = '<div class="text-muted" style="padding:2.5rem; text-align:center;">กำลังตรวจสอบรายการนัด ≥ 2 คลินิก และรายการ LAB จาก HIS...</div>';
      const qs = new URLSearchParams({
        view: state.view,
        cln: state.cln,
        status: state.crossStatus,
        source: state.crossSource,
      });
      if (state.view === 'daily') qs.set('month', state.month);
      else qs.set('year', String(state.year));
      if (forceRefresh) qs.set('refresh', '1');

      try {
        const data = await api(`/api/dashboard/cross-clinic-lab-report?${qs.toString()}`);
        state.crossData = data;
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
        syncComboDisplay();
        renderCrossLabReport();
      } catch (err) {
        elBody.innerHTML = `<div class="alert alert-danger">โหลดรายงานตรวจสอบไม่สำเร็จ: ${escapeHtml(err.message)}</div>`;
        showToast(err.message, 'error');
      }
      return;
    }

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

  syncControlsForTab();
  renderPeriodControls();
  loadReport();
}
