import { api, formatThaiDate, getDayShort, escapeHtml, showToast, getAppointmentRowClass, renderSlotBlocksHtml, renderSlotLegendHtml, attachDragScroll } from '../api.js';
import { openA5PrintModal } from '../components/a5-print.js';
import { openDeleteOappModal } from '../components/delete-oapp-modal.js';
import { getSavedClinic, saveSelectedClinic, openRequireClinicModal } from '../components/clinic-picker-modal.js';
import { attachThaiDatePickers } from '../components/thai-datepicker.js';

export async function renderDashboardView(container, appCtx) {
  let table = null;
  let state = {
    date: '',
    cln: '', // initialized to first clinic (or saved clinic from localStorage)
    filterSlotId: null,
    mode: 'followup', // 'followup' (normal + slot, fuok=0) | 'all' (normal + slot, all fuok)
    apptTypeFilter: 'all', // 'all' (นัดปกติ + นัด Slot) | 'slot_only' (เฉพาะนัด Slot)
    lastData: null,
  };

  container.innerHTML = `
    <div id="dash-root" class="dash-cockpit">
      <!-- Compact Top Control, KPIs & Workday Strip -->
      <div class="card dash-top-card">
        <div class="card-body dash-top-body">
          <div class="dash-toolbar-row">
            <div class="dash-toolbar-left">
              <label class="form-label" style="margin:0; white-space:nowrap;">วันที่นัด:</label>
              <div class="dash-date-nav">
                <button type="button" id="dash-date-prev" class="btn btn-sm dash-date-arrow" title="วันก่อนหน้า (←)" aria-label="วันก่อนหน้า">&lsaquo;</button>
                <input id="dash-date" type="text" data-thai-date class="form-control form-control-sm" style="width:138px;">
                <button type="button" id="dash-date-next" class="btn btn-sm dash-date-arrow" title="วันถัดไป (→)" aria-label="วันถัดไป">&rsaquo;</button>
              </div>
              <select id="dash-cln" class="form-select form-select-sm" style="width:210px;"></select>
              <select id="dash-mode" class="form-select form-select-sm" style="width:205px;">
                <option value="followup">ยังไม่มาตามนัด (fuok=0)</option>
                <option value="all">แสดงทั้งหมด (รวมมาตามนัด)</option>
              </select>
              <button id="dash-refresh" class="btn btn-primary btn-sm">รีเฟรช</button>
            </div>
            <div class="dash-toolbar-right">
              <div class="dash-kpi-strip" id="dash-kpis"></div>
              <button id="dash-new-book" class="btn btn-success btn-sm">+ สร้างนัดใหม่ (Slot)</button>
            </div>
          </div>

          <div class="dash-workdays-row">
            <div id="dash-workdays" class="workday-strip"></div>
          </div>
        </div>
      </div>

      <div id="dash-holiday-banner" class="alert alert-warning dash-holiday-compact hidden"></div>

      <!-- Single-Screen Split Workspace: Left = Slot Matrix, Right = Patient List -->
      <div class="dash-split-body">
        <!-- Left Pane: Clinic / Slot Utilization Matrix -->
        <div class="card dash-pane dash-slot-pane">
          <div class="card-header dash-pane-header">
            <div class="dash-pane-title-row">
              <h3 class="card-title" id="dash-matrix-title">สถานะ Slot รายช่วงเวลา</h3>
              <button id="dash-show-all-slots" class="btn btn-sm btn-primary hidden">แสดงนัดทั้งหมด</button>
            </div>
            <div class="dash-pane-sub-row">
              ${renderSlotLegendHtml()}
              <span class="text-xs text-muted" id="dash-matrix-hint">คลิกการ์ด Slot เพื่อกรองรายชื่อ</span>
            </div>
          </div>
          <div class="card-body dash-slot-scroll">
            <div id="dash-clinic-grid" class="dash-slot-list"></div>
          </div>
        </div>

        <!-- Right Pane: Tabulator Patient Appointment List -->
        <div class="card dash-pane dash-table-pane">
          <div class="card-header dash-table-header">
            <div class="flex items-center gap-2" style="flex-wrap:wrap;">
              <h3 class="card-title">รายชื่อผู้ป่วยนัด (<span id="dash-table-count">0</span> ราย)</h3>
              <div class="upcoming-time-checks" id="dash-appt-type-group" role="group" aria-label="กรองประเภทนัด">
                <label class="upcoming-chk-opt active" title="แสดงทั้งนัดปกติและนัด Slot">
                  <input type="checkbox" name="dash-appt-type" value="all" checked>
                  <span id="dash-type-lbl-all">ทั้งหมด (0)</span>
                </label>
                <label class="upcoming-chk-opt" title="แสดงเฉพาะรายการนัดระบบ Slot">
                  <input type="checkbox" name="dash-appt-type" value="slot_only">
                  <span id="dash-type-lbl-slot">นัด Slot (0)</span>
                </label>
              </div>
              <div class="cal12-legend" style="margin:0; padding:0; border:0;">
                <span class="cal12-legend-item"><i class="cal12-dot" style="background:#fff; border:1px solid #94a3b8;"></i>นัดปกติ / มาตามนัด</span>
                <span class="cal12-legend-item"><i class="cal12-dot" style="background:#dcfce7; border:1px solid #16a34a;"></i>นัด Slot</span>
                <span class="cal12-legend-item"><i class="cal12-dot" style="background:#fce7f3; border:1px solid #db2777;"></i>ไม่มาตามนัด</span>
              </div>
            </div>
            <input id="dash-search" class="form-control form-control-sm" style="width:240px;" placeholder="ค้นหา HN, ชื่อ-สกุล, แพทย์, หมายเหตุ...">
          </div>
          <div class="card-body dash-table-body">
            <div id="dash-table"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  attachThaiDatePickers(container);
  attachDragScroll(container.querySelector('#dash-workdays'), { axis: 'x', wheelHorizontal: true });
  attachDragScroll(container.querySelector('.dash-slot-scroll'), { axis: 'y' });
  const elDate = container.querySelector('#dash-date');
  const elCln = container.querySelector('#dash-cln');
  const elMode = container.querySelector('#dash-mode');
  const elSearch = container.querySelector('#dash-search');

  function syncApptTypeCheckboxes() {
    container.querySelectorAll('#dash-appt-type-group .upcoming-chk-opt').forEach((lbl) => {
      const inp = lbl.querySelector('input[type="checkbox"]');
      if (!inp) return;
      const isAct = inp.value === state.apptTypeFilter;
      inp.checked = isAct;
      lbl.classList.toggle('active', isAct);
    });
  }

  function applyTableFilter() {
    if (!state.lastData) return;
    const allRows = state.lastData.appointments || [];
    const slotOnlyRows = allRows.filter(a => Number(a.slot_id || 0) > 0);

    const lblAll = container.querySelector('#dash-type-lbl-all');
    const lblSlot = container.querySelector('#dash-type-lbl-slot');
    if (lblAll) lblAll.textContent = `ทั้งหมด (${allRows.length.toLocaleString()})`;
    if (lblSlot) lblSlot.textContent = `นัด Slot (${slotOnlyRows.length.toLocaleString()})`;
    syncApptTypeCheckboxes();

    let filtered = state.apptTypeFilter === 'slot_only' ? slotOnlyRows : allRows;
    if (state.filterSlotId !== null) {
      filtered = filtered.filter(a => Number(a.matchedSlotId ?? a.slot_id) === Number(state.filterSlotId));
    }
    container.querySelector('#dash-table-count').textContent = filtered.length.toLocaleString();
    renderTable(filtered);
  }

  async function loadDashboard() {
    const qs = new URLSearchParams();
    if (state.date) qs.set('date', state.date);
    qs.set('cln', state.cln || 'ALL');
    qs.set('mode', state.mode);

    try {
      const data = await api(`/api/dashboard/summary?${qs.toString()}`);
      state.lastData = data;
      state.date = data.date;
      elDate.value = data.date;

      // Populate clinic select
      const curVal = state.cln;
      elCln.innerHTML =
        data.clinics.map(c => `<option value="${escapeHtml(c.cln)}">${escapeHtml(c.cln)} - ${escapeHtml(c.clinic_name)}</option>`).join('') +
        `<option value="ALL">ทุกคลินิกในระบบ Slot (${data.clinics.length} คลินิก)</option>`;
      elCln.value = curVal;

      // Workday strip (non-holiday)
      const wdWrap = container.querySelector('#dash-workdays');
      wdWrap.innerHTML = (data.upcomingWorkdays || []).map(w => {
        const normalCnt = Number(w.normalCount || 0);
        const slotCnt = Number(w.slotCount || 0);
        return `
        <div class="workday-pill ${w.date === data.date ? 'active' : ''}" data-wd="${w.date}" tabindex="0" title="คิวปกติ ${normalCnt.toLocaleString()} / คิว Slot ${slotCnt.toLocaleString()} (ใช้ปุ่ม ←/→ เปลี่ยนวันได้)">
          <div class="wd-dow">${getDayShort(w.date)}</div>
          <div class="wd-date">${formatThaiDate(w.date).replace(/ \d{4}$/, '')}</div>
          <div class="wd-counts">
            <span class="wd-cnt-normal">ปกติ <strong class="wd-num">${normalCnt.toLocaleString()}</strong></span>
            <span class="wd-cnt-slot">Slot <strong class="wd-num">${slotCnt.toLocaleString()}</strong></span>
          </div>
        </div>
      `;
      }).join('');
      wdWrap.querySelectorAll('[data-wd]').forEach(p => {
        p.onclick = () => {
          state.date = p.dataset.wd;
          state.filterSlotId = null;
          loadDashboard();
        };
      });
      const activePill = wdWrap.querySelector('.workday-pill.active');
      if (activePill) {
        activePill.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      }

      // Holiday warning banner
      const holBanner = container.querySelector('#dash-holiday-banner');
      if (!data.isWorkday) {
        holBanner.classList.remove('hidden');
        holBanner.innerHTML = `
          <div><strong>วันที่เลือกเป็นวันหยุด:</strong> ${escapeHtml(formatThaiDate(data.date, true))} (${escapeHtml(data.holidayName || 'เสาร์-อาทิตย์')})</div>
          <button class="btn btn-sm btn-warning" id="dash-go-workday">ไปวันทำการแรก</button>
        `;
        holBanner.querySelector('#dash-go-workday').onclick = () => {
          if (data.upcomingWorkdays?.[0]) {
            state.date = data.upcomingWorkdays[0].date;
            loadDashboard();
          }
        };
      } else {
        holBanner.classList.add('hidden');
      }

      // Compact inline KPIs
      const t = data.totals;
      container.querySelector('#dash-kpis').innerHTML = `
        <div class="dash-kpi-chip" title="ผู้ป่วยนัดต่อเนื่อง (ยังไม่มา) วันที่ ${escapeHtml(formatThaiDate(data.date))}">
          <span class="dash-kpi-label">ยังไม่มา</span>
          <strong class="dash-kpi-val">${t.pendingFollowup.toLocaleString()}</strong>
        </div>
        <div class="dash-kpi-chip indigo" title="นัดผ่านระบบ Slot Time จากทั้งหมด ${t.totalAppointments.toLocaleString()} ราย">
          <span class="dash-kpi-label">นัด Slot</span>
          <strong class="dash-kpi-val">${t.slottedCount.toLocaleString()}</strong>
        </div>
        <div class="dash-kpi-chip success" title="โควต้า Slot ว่างคงเหลือจากทั้งหมด ${t.totalQuota.toLocaleString()} ราย">
          <span class="dash-kpi-label">Slot ว่าง</span>
          <strong class="dash-kpi-val">${t.remainingQuota.toLocaleString()}<small>/${t.totalQuota.toLocaleString()}</small></strong>
        </div>
        <div class="dash-kpi-chip warning" title="มาตามนัดแล้ว (fuok=1)">
          <span class="dash-kpi-label">มาแล้ว</span>
          <strong class="dash-kpi-val">${t.arrivedCount.toLocaleString()}</strong>
        </div>
      `;

      // Clinic / Slot Utilization Matrix
      const cGrid = container.querySelector('#dash-clinic-grid');
      const showAllSlotsBtn = container.querySelector('#dash-show-all-slots');
      const matrixTitle = container.querySelector('#dash-matrix-title');
      const matrixHint = container.querySelector('#dash-matrix-hint');

      if (state.cln !== 'ALL' && data.clinicStats?.length === 1) {
        // Single clinic selected -> show compact interactive Slot cards in left pane
        const cs = data.clinicStats[0];
        matrixTitle.textContent = `สถานะ Slot — ${cs.clinic_name} (${cs.cln})`;
        matrixHint.textContent = 'คลิกการ์ด Slot เพื่อกรองรายชื่อทางขวา';
        showAllSlotsBtn.classList.remove('hidden');
        showAllSlotsBtn.className = state.filterSlotId === null ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-outline';
        showAllSlotsBtn.textContent = `ทั้งหมด (${(data.appointments || []).length})`;

        cGrid.className = 'dash-slot-list';
        cGrid.innerHTML = (cs.slots || []).map(s => {
          const pct = s.max_quota > 0 ? Math.min(100, Math.round((s.booked / s.max_quota) * 100)) : 0;
          const barCls = pct >= 100 ? 'full' : pct >= 75 ? 'warning' : '';
          const remain = Math.max(0, s.max_quota - s.booked);
          const isSel = state.filterSlotId === s.id;
          return `
            <div class="slot-card ${isSel ? 'selected' : ''} ${pct >= 100 ? 'is-full' : ''}" data-dash-slot="${s.id}">
              <div class="flex justify-between items-center gap-2">
                <div class="slot-time-title">${escapeHtml(s.slot_label)}</div>
                <span class="badge ${pct >= 100 ? 'badge-danger' : 'badge-success'}">${pct >= 100 ? 'เต็ม' : `ว่าง ${remain}`}</span>
              </div>
              ${renderSlotBlocksHtml(s.booked, s.max_quota)}
            </div>
          `;
        }).join('');

        cGrid.querySelectorAll('[data-dash-slot]').forEach(card => {
          card.onclick = () => {
            const sid = Number(card.dataset.dashSlot);
            state.filterSlotId = state.filterSlotId === sid ? null : sid;
            cGrid.querySelectorAll('[data-dash-slot]').forEach(el =>
              el.classList.toggle('selected', Number(el.dataset.dashSlot) === state.filterSlotId)
            );
            showAllSlotsBtn.className = state.filterSlotId === null ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-outline';
            applyTableFilter();
          };
        });
      } else {
        // ALL clinics overview
        matrixTitle.textContent = `สถานะ Slot รวมทุกคลินิก (${(data.clinicStats || []).length} คลินิก)`;
        matrixHint.textContent = 'คลิกการ์ดคลินิกเพื่อดูรายช่วงเวลา';
        showAllSlotsBtn.classList.add('hidden');
        cGrid.className = 'dash-slot-list';
        cGrid.innerHTML = (data.clinicStats || []).map(cs => {
          const pct = cs.totalQuota > 0 ? Math.min(100, Math.round((cs.totalBooked / cs.totalQuota) * 100)) : 0;
          const barCls = pct >= 100 ? 'full' : pct >= 75 ? 'warning' : '';
          const slotPills = cs.slots.map(s =>
            `<div class="flex justify-between text-sm" style="padding:2px 0; border-top:1px solid #f1f5f9;">
              <span>${escapeHtml(s.start_time)}-${escapeHtml(s.end_time)}</span>
              <strong>${s.booked}/${s.max_quota}</strong>
            </div>`
          ).join('');
          return `
            <div class="slot-card" data-filter-cln="${escapeHtml(cs.cln)}">
              <div class="flex justify-between items-center">
                <span class="tag-pill tag-sky font-mono">${escapeHtml(cs.cln)} → ${escapeHtml(cs.oapp_cln_code)}</span>
                <span class="tag-pill ${pct >= 100 ? 'tag-rose' : 'tag-emerald'}">${cs.totalBooked}/${cs.totalQuota}</span>
              </div>
              <div style="font-weight:700; margin-top:0.35rem;">${escapeHtml(cs.clinic_name)}</div>
              <div class="slot-progress"><div class="slot-progress-bar ${barCls}" style="width:${pct}%"></div></div>
              <div class="mt-2">${slotPills}</div>
            </div>
          `;
        }).join('');

        cGrid.querySelectorAll('[data-filter-cln]').forEach(el => {
          el.onclick = () => {
            state.cln = el.dataset.filterCln;
            state.filterSlotId = null;
            saveSelectedClinic(state.cln, { syncDash: true });
            loadDashboard();
          };
        });
      }

      // Tabulator Patient Grid
      applyTableFilter();
    } catch (err) {
      showToast(`โหลด Dashboard ไม่สำเร็จ: ${err.message}`, 'error');
    }
  }

  function renderTable(rows) {
    const target = container.querySelector('#dash-table');
    if (table) {
      table.setData(rows).then(() => table.redraw(true));
      return;
    }
    table = new Tabulator(target, {
      data: rows,
      height: '100%',
      layout: 'fitDataFill',
      pagination: 'local',
      paginationSize: 25,
      paginationSizeSelector: [10, 25, 50, 100],
      paginationCounter: 'rows',
      placeholder: 'ไม่พบรายการนัดต่อเนื่องในวันที่เลือก',
      columnDefaults: {
        vertAlign: 'middle',
        resizable: true,
      },
      rowFormatter: (row) => {
        const el = row.getElement();
        el.classList.remove('appt-row-arrived', 'appt-row-slot', 'appt-row-overdue', 'appt-row-legacy');
        el.classList.add(getAppointmentRowClass(row.getData()));
      },
      columns: [
        { title: 'HN', field: 'hn', width: 88, minWidth: 72, formatter: c => `<strong class="font-mono">${escapeHtml(c.getValue())}</strong>` },
        { title: 'ชื่อ-สกุล', field: 'patientName', width: 145, minWidth: 110, formatter: c => `<span class="cell-ellipsis" title="${escapeHtml(c.getValue() || '')}">${escapeHtml(c.getValue() || '-')}</span>` },
        { title: 'คลินิก', field: 'clinicName', width: 135, minWidth: 100, formatter: c => `<span class="cell-ellipsis" title="${escapeHtml(c.getValue() || '')}">${escapeHtml(c.getValue() || '-')}</span>` },
        {
          title: 'Slot เวลาตรวจ', field: 'slotLabel',
          formatter: c => {
            const d = c.getRow().getData();
            return d.slot_id
              ? `<span class="badge badge-primary">${escapeHtml(c.getValue())}</span>`
              : `<span class="badge badge-normal-white">นัดปกติ</span>`;
          },
        },
        {
          title: 'LAB / X-RAY / หัตถการ', field: 'labs', headerSort: false,
          formatter: c => {
            const d = c.getRow().getData();
            const parts = [];
            if (d.ownLabs?.length) {
              const tip = `LAB แนบคลินิกนี้ (${d.ownLabs.length}): ${d.ownLabs.join(', ')}`;
              parts.push(`<span class="badge badge-warning" title="${escapeHtml(tip)}">LAB ${escapeHtml(d.ownLabTime || d.labTime || '')} (${d.ownLabs.length})</span>`);
            }
            if (d.otherClinicLabs?.length) {
              for (const oc of d.otherClinicLabs) {
                const tip = `LAB แนบอยู่กับคลินิกอื่น (${oc.clinicName}): ${(oc.items || []).join(', ')}`;
                parts.push(`<span class="badge badge-danger" title="${escapeHtml(tip)}">LAB จาก ${escapeHtml(oc.clinicName)} (${oc.count})</span>`);
              }
            }
            if (d.unlinkedLabs?.length) {
              const tip = `LAB จาก HI เดิม (ไม่ผูก Slot): ${d.unlinkedLabs.join(', ')}`;
              parts.push(`<span class="badge badge-neutral" title="${escapeHtml(tip)}">LAB HI (${d.unlinkedLabs.length})</span>`);
            }
            if (!d.ownLabs?.length && !d.otherClinicLabs?.length && !d.unlinkedLabs?.length && d.labs?.length) {
              parts.push(`<span class="badge badge-warning">LAB ${escapeHtml(d.labTime || '')} (${d.labs.length})</span>`);
            }
            if (d.xrays?.length) parts.push(`<span class="badge badge-indigo">XRAY ${escapeHtml(d.xrayTime || '')} (${d.xrays.length})</span>`);
            if (d.prcds?.length) parts.push(`<span class="badge badge-violet">หัตถการ (${d.prcds.length})</span>`);
            if (d.clinic0Notes?.length) {
              const tip = `เพิ่มเติม (${d.clinic0Notes.length}): ${d.clinic0Notes.join(' / ')}`;
              parts.push(`<span class="badge badge-primary" title="${escapeHtml(tip)}">เพิ่มเติม (${d.clinic0Notes.length})</span>`);
            }
            return parts.length ? parts.join(' ') : '<span class="text-muted">-</span>';
          },
        },
        { title: 'ผู้นัด', field: 'dctName', width: 115, minWidth: 85, formatter: c => `<span class="cell-ellipsis" title="${escapeHtml(c.getValue() || '')}">${escapeHtml(c.getValue() || '-')}</span>` },
        {
          title: 'หมายเหตุ (dscrptn)', field: 'dscrptn', width: 220, minWidth: 220,
          formatter: c => {
            const d = c.getRow().getData();
            const mainDesc = String(c.getValue() || '').trim();
            const notes0 = Array.isArray(d.clinic0Notes) ? d.clinic0Notes.filter(Boolean) : [];
            const combined = [mainDesc, ...notes0.map(n => `[เพิ่มเติม] ${n}`)].filter(Boolean).join(' • ');
            return `<span class="cell-ellipsis" title="${escapeHtml(combined || '')}">${escapeHtml(combined || '-')}</span>`;
          },
        },
        {
          title: 'สถานะ', field: 'fuok', hozAlign: 'center',
          formatter: c => {
            const d = c.getRow().getData();
            if (Number(d.fuok) === 1) return '<span class="badge badge-neutral">มาตามนัด</span>';
            if (getAppointmentRowClass(d) === 'appt-row-overdue') return '<span class="badge badge-danger">ไม่มาตามนัด</span>';
            return d.slot_id
              ? '<span class="badge badge-success">นัด Slot</span>'
              : '<span class="badge badge-normal-white">นัดปกติ</span>';
          },
        },
        {
          title: 'จัดการ', hozAlign: 'center', headerSort: false,
          formatter: (c) => {
            const d = c.getRow().getData();
            const now = new Date();
            const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const rowDate = String(d.fudate || state.date || '').slice(0, 10);
            const isPast = Boolean(rowDate && rowDate < todayStr);
            const isSlotRow = Boolean(d.slot_id && Number(d.slot_id) > 0);
            return `
            <div class="action-icon-group">
              ${!isPast ? `
                <button type="button" class="btn-icon-print" data-act="print" title="ดู / พิมพ์ใบนัด A5 PDF" aria-label="พิมพ์ใบนัด">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="6 9 6 2 18 2 18 9"></polyline>
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                    <rect x="6" y="14" width="12" height="8"></rect>
                  </svg>
                </button>
              ` : ''}
              <button type="button" class="btn btn-sm btn-primary" data-act="move" title="ย้ายวัน/Slot">ย้าย</button>
              ${isSlotRow ? `
                <button type="button" class="btn-icon-del" data-act="del" title="ลบนัด Slot" aria-label="ลบนัด Slot">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                  </svg>
                </button>
              ` : ''}
            </div>
          `;
          },
          cellClick: async (e, cell) => {
            const btn = e.target.closest('button');
            if (!btn) return;
            const row = cell.getRow().getData();
            if (btn.dataset.act === 'print') {
              const now = new Date();
              const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
              const rowDate = String(row.fudate || state.date || '').slice(0, 10);
              if (rowDate && rowDate < todayStr) {
                showToast('ไม่สามารถพิมพ์ใบนัดที่เลยวันนัดแล้วได้', 'warning');
                return;
              }
              openA5PrintModal(row.id);
            } else if (btn.dataset.act === 'move') {
              openMoveSlotModal(row);
            } else if (btn.dataset.act === 'del') {
              const isSlotRow = Boolean(row.slot_id && Number(row.slot_id) > 0);
              if (!isSlotRow) {
                showToast('ลบได้เฉพาะรายการนัดที่เป็นระบบ Slot เท่านั้น', 'warning');
                return;
              }
              const res = await openDeleteOappModal({
                oappId: row.id,
                defaultDeleteSiblings: true,
              });
              if (res?.deleted) {
                loadDashboard();
              }
            }
          },
        },
      ],
    });
  }

  async function openMoveSlotModal(row) {
    const avail = await api(`/api/slots/availability?cln=${encodeURIComponent(row.cln)}&date=${encodeURIComponent(row.fudate)}`);
    const slots = (avail.slots || []).filter(s => !s.is_break);

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-box">
        <div class="modal-header">
          <h3 class="card-title">ย้ายวันนัด / ช่วงเวลา Slot (HN: ${escapeHtml(row.hn)})</h3>
          <button class="btn btn-ghost btn-sm" id="mv-close">&times;</button>
        </div>
        <div class="modal-body" data-enter-scope>
          <div class="mb-3"><strong>${escapeHtml(row.patientName)}</strong> — ${escapeHtml(row.clinicName)}</div>
          <div class="grid grid-2">
            <div class="form-group">
              <label class="form-label">วันที่นัดใหม่</label>
              <input id="mv-date" type="text" data-thai-date data-block-holidays="1" class="form-control" value="${escapeHtml(row.fudate)}">
            </div>
            <div class="form-group">
              <label class="form-label">ช่วงเวลา Slot ใหม่</label>
              <select id="mv-slot" class="form-select">
                ${slots.map(s => `<option value="${s.id}" ${s.id === row.slot_id ? 'selected' : ''}>${escapeHtml(s.slot_label)} (ว่าง ${s.remaining}/${s.max_quota})</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-group mt-3">
            <label class="form-label">หมายเหตุ (dscrptn สูงสุด 90 ตัวอักษร)</label>
            <input id="mv-desc" class="form-control" maxlength="90" value="${escapeHtml(row.dscrptn || '')}">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-outline" id="mv-cancel">ยกเลิก</button>
          <button class="btn btn-primary" id="mv-save">บันทึกการย้ายนัด</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    attachThaiDatePickers(backdrop);

    const close = () => backdrop.remove();
    backdrop.querySelector('#mv-close').onclick = close;
    backdrop.querySelector('#mv-cancel').onclick = close;
    backdrop.querySelector('#mv-save').onclick = async () => {
      try {
        await api(`/api/oapp/${row.id}`, {
          method: 'PUT',
          body: {
            fudate: backdrop.querySelector('#mv-date').value,
            slot_id: Number(backdrop.querySelector('#mv-slot').value) || null,
            dscrptn: backdrop.querySelector('#mv-desc').value,
            syncSiblings: true,
          },
        });
        showToast('ย้ายวัน/ช่วงเวลานัดเรียบร้อยแล้ว', 'success');
        close();
        loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  function shiftDashDate(deltaDays) {
    const baseStr = String(state.date || elDate.value || '').slice(0, 10);
    const m = baseStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
    dt.setDate(dt.getDate() + deltaDays);
    const nextYmd = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    state.date = nextYmd;
    state.filterSlotId = null;
    elDate.value = nextYmd;
    loadDashboard();
  }

  // Event bindings
  elDate.onchange = () => { state.date = elDate.value; state.filterSlotId = null; loadDashboard(); };
  container.querySelector('#dash-date-prev').onclick = () => shiftDashDate(-1);
  container.querySelector('#dash-date-next').onclick = () => shiftDashDate(1);

  const dashRoot = container.querySelector('#dash-root');
  const onDashArrowKey = (e) => {
    if (!dashRoot || !dashRoot.isConnected) {
      document.removeEventListener('keydown', onDashArrowKey);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (document.querySelector('.modal-backdrop, .tdp-popover')) return;
    const tag = (document.activeElement?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    shiftDashDate(e.key === 'ArrowLeft' ? -1 : 1);
  };
  document.addEventListener('keydown', onDashArrowKey);
  elCln.onchange = () => {
    state.cln = elCln.value;
    state.filterSlotId = null;
    saveSelectedClinic(state.cln, { syncDash: true });
    loadDashboard();
  };
  elMode.onchange = () => { state.mode = elMode.value; state.filterSlotId = null; loadDashboard(); };
  container.querySelectorAll('input[name="dash-appt-type"]').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) {
        state.apptTypeFilter = chk.value;
      } else {
        state.apptTypeFilter = chk.value === 'slot_only' ? 'all' : 'slot_only';
      }
      applyTableFilter();
    });
  });
  container.querySelector('#dash-show-all-slots').onclick = () => {
    state.filterSlotId = null;
    container.querySelectorAll('[data-dash-slot]').forEach(el => el.classList.remove('selected'));
    container.querySelector('#dash-show-all-slots').className = 'btn btn-sm btn-primary';
    applyTableFilter();
  };
  container.querySelector('#dash-refresh').onclick = loadDashboard;
  container.querySelector('#dash-new-book').onclick = () => appCtx.navigate('booking');
  elSearch.oninput = () => {
    if (!table) return;
    const q = elSearch.value.trim().toLowerCase();
    if (!q) table.clearFilter();
    else {
      table.setFilter(d =>
        String(d.hn).includes(q) ||
        String(d.patientName || '').toLowerCase().includes(q) ||
        String(d.dctName || '').toLowerCase().includes(q) ||
        String(d.dscrptn || '').toLowerCase().includes(q) ||
        String(d.clinicName || '').toLowerCase().includes(q)
      );
    }
  };

  // Restore saved clinic from localStorage, or force user to select one on first visit
  try {
    const clnRes = await api('/api/master/slot-clinics');
    const list = clnRes.clinics || [];
    const saved = getSavedClinic(list, { allowAll: true, preferDash: true });
    if (saved) {
      state.cln = saved;
    } else if (list.length > 0) {
      const chosen = await openRequireClinicModal(list, { allowAll: true });
      state.cln = chosen || list[0].cln;
      saveSelectedClinic(state.cln, { syncDash: true });
    } else {
      state.cln = 'ALL';
    }
  } catch {
    state.cln = 'ALL';
  }

  await loadDashboard();
}
