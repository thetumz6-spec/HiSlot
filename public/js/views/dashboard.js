import { api, formatThaiDate, getDayShort, escapeHtml, showToast, getAppointmentRowClass, renderSlotBlocksHtml, renderSlotLegendHtml } from '../api.js';
import { openA5PrintModal } from '../components/a5-print.js';
import { openDeleteOappModal } from '../components/delete-oapp-modal.js';
import { getSavedClinic, saveSelectedClinic, openRequireClinicModal } from '../components/clinic-picker-modal.js';
import { attachThaiDatePickers } from '../components/thai-datepicker.js';
import { openExecutiveReportModal } from '../components/executive-report-modal.js';

export async function renderDashboardView(container, appCtx) {
  let table = null;
  let state = {
    date: '',
    cln: '', // initialized to first clinic (or saved clinic from localStorage)
    filterSlotId: null,
    mode: 'slot_only', // 'slot_only' (slot_id > 0 & fuok=0) | 'all' (slot_id > 0 all)
    lastData: null,
  };

  container.innerHTML = `
    <div id="dash-root">
      <!-- Filter & Workday Strip Card -->
      <div class="card">
        <div class="card-body" style="padding:0.9rem 1.1rem;">
          <div class="flex justify-between items-center gap-3" style="flex-wrap:wrap;">
            <div class="flex items-center gap-2" style="flex-wrap:wrap;">
              <label class="form-label" style="margin:0;">วันที่นัด:</label>
              <input id="dash-date" type="text" data-thai-date class="form-control" style="width:155px;">
              <select id="dash-cln" class="form-select" style="width:240px;"></select>
              <select id="dash-mode" class="form-select" style="width:260px;">
                <option value="slot_only">เฉพาะนัด Slot ต่อเนื่อง (ยังไม่มา: fuok=0)</option>
                <option value="all">แสดงนัด Slot ทั้งหมด (รวมมาตามนัด)</option>
              </select>
              <button id="dash-refresh" class="btn btn-primary">รีเฟรช</button>
            </div>
            <div class="flex items-center gap-2">
              <button id="dash-exec-report" class="btn btn-primary btn-sm">รายงานนัดทั้งหมด</button>
              <button id="dash-export" class="btn btn-outline btn-sm">ส่งออก CSV</button>
              <button id="dash-new-book" class="btn btn-success btn-sm">+ สร้างนัดใหม่ (Slot)</button>
            </div>
          </div>

          <div class="mt-2">
            <div class="tag-toggle-group" id="dash-clinic-pills"></div>
          </div>

          <div class="mt-2">
            <div class="text-sm text-muted mb-2">วันทำการถัดไป (ตัดเสาร์-อาทิตย์ และวันหยุดจาก <code>hi.holiday</code> อัตโนมัติ):</div>
            <div id="dash-workdays" class="workday-strip"></div>
          </div>
        </div>
      </div>

      <div id="dash-holiday-banner" class="alert alert-warning hidden"></div>

      <!-- KPI Cards -->
      <div class="grid grid-4 mb-3" id="dash-kpis"></div>

      <!-- Clinic / Slot Utilization Matrix -->
      <div class="card">
        <div class="card-header" style="flex-wrap:wrap; gap:0.5rem;">
          <div class="flex items-center gap-3" style="flex-wrap:wrap;">
            <h3 class="card-title" id="dash-matrix-title">สถานะ Slot รายช่วงเวลา</h3>
            ${renderSlotLegendHtml()}
          </div>
          <div class="flex items-center gap-2">
            <span class="text-sm text-muted" id="dash-matrix-hint">คลิกการ์ด Slot เพื่อกรองรายชื่อผู้ป่วยด้านล่าง</span>
            <button id="dash-show-all-slots" class="btn btn-sm btn-primary hidden">แสดงนัดทั้งหมด</button>
          </div>
        </div>
        <div class="card-body">
          <div id="dash-clinic-grid" class="slot-grid"></div>
        </div>
      </div>

      <!-- Tabulator Patient Appointment List -->
      <div class="card">
        <div class="card-header">
          <div class="flex items-center gap-3" style="flex-wrap:wrap;">
            <h3 class="card-title">รายชื่อผู้ป่วยนัดระบบ Slot (<span id="dash-table-count">0</span> ราย)</h3>
            <div class="cal12-legend" style="margin:0; padding:0; border:0;">
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#fff; border:1px solid #94a3b8;"></i>มาตามนัด</span>
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#dcfce7; border:1px solid #16a34a;"></i>นัด Slot</span>
              <span class="cal12-legend-item"><i class="cal12-dot" style="background:#fce7f3; border:1px solid #db2777;"></i>ไม่มาตามนัด</span>
            </div>
          </div>
          <input id="dash-search" class="form-control" style="width:280px;" placeholder="ค้นหา HN, ชื่อ-สกุล, แพทย์, หมายเหตุ...">
        </div>
        <div class="card-body">
          <div id="dash-table"></div>
        </div>
      </div>
    </div>
  `;

  attachThaiDatePickers(container);
  const elDate = container.querySelector('#dash-date');
  const elCln = container.querySelector('#dash-cln');
  const elMode = container.querySelector('#dash-mode');
  const elSearch = container.querySelector('#dash-search');

  function applyTableFilter() {
    if (!state.lastData) return;
    const allRows = state.lastData.appointments || [];
    let filtered = allRows;
    if (state.filterSlotId !== null) {
      filtered = allRows.filter(a => Number(a.slot_id) === Number(state.filterSlotId));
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

      // Populate clinic select & quick tag pills
      const curVal = state.cln;
      elCln.innerHTML =
        data.clinics.map(c => `<option value="${escapeHtml(c.cln)}">${escapeHtml(c.cln)} - ${escapeHtml(c.clinic_name)}</option>`).join('') +
        `<option value="ALL">ทุกคลินิกในระบบ Slot (${data.clinics.length} คลินิก)</option>`;
      elCln.value = curVal;

      const pillsWrap = container.querySelector('#dash-clinic-pills');
      pillsWrap.innerHTML =
        data.clinics.map(c => `
          <button type="button" class="tag-toggle ${state.cln === c.cln ? 'active' : ''}" data-pill-cln="${escapeHtml(c.cln)}">
            ${escapeHtml(c.clinic_name)}
          </button>
        `).join('') +
        `<button type="button" class="tag-toggle ${state.cln === 'ALL' ? 'active' : ''}" data-pill-cln="ALL">ทุกคลินิก</button>`;

      pillsWrap.querySelectorAll('[data-pill-cln]').forEach(btn => {
        btn.onclick = () => {
          state.cln = btn.dataset.pillCln;
          state.filterSlotId = null;
          saveSelectedClinic(state.cln, { syncDash: true });
          loadDashboard();
        };
      });

      // Workday strip (non-holiday)
      const wdWrap = container.querySelector('#dash-workdays');
      wdWrap.innerHTML = (data.upcomingWorkdays || []).map(w => `
        <div class="workday-pill ${w.date === data.date ? 'active' : ''}" data-wd="${w.date}">
          <div class="wd-dow">${getDayShort(w.date)}</div>
          <div class="wd-date">${formatThaiDate(w.date).replace(/ \d{4}$/, '')}</div>
        </div>
      `).join('');
      wdWrap.querySelectorAll('[data-wd]').forEach(p => {
        p.onclick = () => {
          state.date = p.dataset.wd;
          loadDashboard();
        };
      });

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

      // KPIs
      const t = data.totals;
      container.querySelector('#dash-kpis').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">ผู้ป่วยนัดต่อเนื่อง (ยังไม่มา)</div>
          <div class="kpi-value">${t.pendingFollowup.toLocaleString()}</div>
          <div class="kpi-sub">วันที่ ${escapeHtml(formatThaiDate(data.date))}</div>
        </div>
        <div class="kpi-card indigo">
          <div class="kpi-label">นัดผ่านระบบ Slot Time</div>
          <div class="kpi-value">${t.slottedCount.toLocaleString()}</div>
          <div class="kpi-sub">จากรายการทั้งหมด ${t.totalAppointments.toLocaleString()} ราย</div>
        </div>
        <div class="kpi-card success">
          <div class="kpi-label">โควต้า Slot ว่างคงเหลือ</div>
          <div class="kpi-value">${t.remainingQuota.toLocaleString()}</div>
          <div class="kpi-sub">โควต้ารวม ${t.totalQuota.toLocaleString()} ราย</div>
        </div>
        <div class="kpi-card warning">
          <div class="kpi-label">มาตามนัดแล้ว (fuok=1)</div>
          <div class="kpi-value">${t.arrivedCount.toLocaleString()}</div>
          <div class="kpi-sub">คลินิกที่เปิดใช้ ${data.clinics.length} คลินิก</div>
        </div>
      `;

      // Clinic / Slot Utilization Matrix
      const cGrid = container.querySelector('#dash-clinic-grid');
      const showAllSlotsBtn = container.querySelector('#dash-show-all-slots');
      const matrixTitle = container.querySelector('#dash-matrix-title');
      const matrixHint = container.querySelector('#dash-matrix-hint');

      if (state.cln !== 'ALL' && data.clinicStats?.length === 1) {
        // Single clinic selected -> show spacious individual Slot cards!
        const cs = data.clinicStats[0];
        matrixTitle.textContent = `สถานะ Slot — ${cs.clinic_name} (${cs.cln})`;
        matrixHint.textContent = 'คลิกการ์ด Slot เพื่อกรองรายชื่อคนไข้ใน Slot นั้น';
        showAllSlotsBtn.classList.remove('hidden');
        showAllSlotsBtn.className = state.filterSlotId === null ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-outline';
        showAllSlotsBtn.textContent = `แสดงนัดทั้งหมด (${(data.appointments || []).length})`;

        cGrid.className = 'slot-grid';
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
        matrixHint.textContent = 'คลิกการ์ดคลินิกเพื่อเลือกดูเฉพาะคลินิกนั้น';
        showAllSlotsBtn.classList.add('hidden');
        cGrid.className = 'grid grid-auto';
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
      layout: 'fitDataFill',
      pagination: 'local',
      paginationSize: 20,
      paginationSizeSelector: [20, 50, 100],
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
              : `<span class="badge badge-neutral">${escapeHtml(c.getValue())}</span>`;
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
            return parts.length ? parts.join(' ') : '<span class="text-muted">-</span>';
          },
        },
        { title: 'ผู้นัด', field: 'dctName', width: 115, minWidth: 85, formatter: c => `<span class="cell-ellipsis" title="${escapeHtml(c.getValue() || '')}">${escapeHtml(c.getValue() || '-')}</span>` },
        { title: 'หมายเหตุ (dscrptn)', field: 'dscrptn', width: 220, minWidth: 220, formatter: c => `<span class="cell-ellipsis" title="${escapeHtml(c.getValue() || '')}">${escapeHtml(c.getValue() || '-')}</span>` },
        {
          title: 'สถานะ', field: 'fuok', hozAlign: 'center',
          formatter: c => {
            const d = c.getRow().getData();
            if (Number(d.fuok) === 1) return '<span class="badge badge-neutral">มาตามนัด</span>';
            if (getAppointmentRowClass(d) === 'appt-row-overdue') return '<span class="badge badge-danger">ไม่มาตามนัด</span>';
            return d.slot_id
              ? '<span class="badge badge-success">นัด Slot</span>'
              : '<span class="badge badge-warning">รอนัด</span>';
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

  // Event bindings
  elDate.onchange = () => { state.date = elDate.value; state.filterSlotId = null; loadDashboard(); };
  elCln.onchange = () => {
    state.cln = elCln.value;
    state.filterSlotId = null;
    saveSelectedClinic(state.cln, { syncDash: true });
    loadDashboard();
  };
  elMode.onchange = () => { state.mode = elMode.value; state.filterSlotId = null; loadDashboard(); };
  container.querySelector('#dash-show-all-slots').onclick = () => {
    state.filterSlotId = null;
    container.querySelectorAll('[data-dash-slot]').forEach(el => el.classList.remove('selected'));
    container.querySelector('#dash-show-all-slots').className = 'btn btn-sm btn-primary';
    applyTableFilter();
  };
  container.querySelector('#dash-refresh').onclick = loadDashboard;
  container.querySelector('#dash-exec-report').onclick = () => {
    openExecutiveReportModal({
      cln: state.cln || 'ALL',
      isAdmin: Boolean(appCtx.getUser?.()?.isAdmin),
    });
  };
  container.querySelector('#dash-new-book').onclick = () => appCtx.navigate('booking');
  container.querySelector('#dash-export').onclick = () => {
    if (table) table.download('csv', `hislot-appointments-${state.date}.csv`, { bom: true });
  };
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
