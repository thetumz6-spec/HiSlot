import { api, escapeHtml, showToast, attach24hTimeInputs, normalize24hTime } from '../api.js';
import { attachEnterFocus } from '../enter-focus.js';

const WEEKDAYS = [
  { id: '1', label: 'จ' },
  { id: '2', label: 'อ' },
  { id: '3', label: 'พ' },
  { id: '4', label: 'พฤ' },
  { id: '5', label: 'ศ' },
  { id: '6', label: 'ส' },
  { id: '7', label: 'อา' },
];

const PRESET_LAB_TIMES = ['06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00'];
const SLOT_SYNC_KEY = 'hislot_slot_setup_updated';
const DEFAULT_CLINIC_CONTACT_TEL = '045-424250 ต่อ 3';

function notifySlotSetupChanged(clnOrAll = 'ALL') {
  const payload = { ts: Date.now(), cln: String(clnOrAll || 'ALL') };
  try {
    localStorage.setItem(SLOT_SYNC_KEY, JSON.stringify(payload));
  } catch { /* ignore storage errors */ }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel('hislot_sync');
      bc.postMessage({ type: 'SLOT_SETUP_UPDATED', ...payload });
      bc.close();
    }
  } catch { /* ignore BroadcastChannel errors */ }
}

function splitCsv(str) {
  return String(str || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function renderLabTagsHtml(labTimesStr, allowLab) {
  if (!allowLab) return '<span class="text-muted text-sm">ปิด</span>';
  const list = splitCsv(labTimesStr);
  if (!list.length) return '<span class="tag-pill tag-amber">เปิด (ไม่ระบุเวลา)</span>';
  return `<div class="tag-list">${list.map(t => `<span class="tag-pill tag-amber font-mono">${escapeHtml(t)}</span>`).join('')}</div>`;
}

function renderDayTagsHtml(activeDaysStr) {
  const set = new Set(splitCsv(activeDaysStr || '1,2,3,4,5'));
  const tags = WEEKDAYS.filter(w => set.has(w.id)).map(w => {
    const cls = w.id === '6' || w.id === '7' ? 'tag-rose' : 'tag-sky';
    return `<span class="tag-pill ${cls}">${w.label}</span>`;
  });
  return tags.length ? `<div class="tag-list">${tags.join('')}</div>` : '<span class="text-muted">-</span>';
}

const IMPACT_TYPE_LABELS = {
  QUOTA_REDUCED: 'ลดโควต้าต่ำกว่าจำนวนนัดเดิม',
  SLOT_DEACTIVATED: 'ปิดใช้งาน Slot ที่มีนัดอยู่',
  SLOT_TO_BREAK: 'เปลี่ยน Slot ที่มีนัดเป็นช่วงพัก',
  ACTIVE_DAYS_REMOVED: 'ยกเลิกวันทำการที่มีนัดอยู่',
  TIME_CHANGED: 'เปลี่ยนช่วงเวลา Slot ที่มีนัดอยู่',
  SLOT_DELETED: 'ลบ Slot ที่มีนัดอยู่',
};

function showSlotImpactModal(data) {
  const impacts = Array.isArray(data?.impacts) ? data.impacts : [];
  const headline = data?.error || 'ไม่สามารถบันทึกการเปลี่ยนแปลงได้ เนื่องจากจะส่งผลกระทบต่อนัดหมายที่มีอยู่แล้ว';

  const itemsHtml = impacts.map(imp => {
    const badge = IMPACT_TYPE_LABELS[imp.type] || 'กระทบกับนัดหมายเดิม';
    const clinicTxt = imp.clinicName
      ? `${escapeHtml(imp.cln)} - ${escapeHtml(imp.clinicName)}`
      : escapeHtml(imp.cln || '');
    const quotaHint = imp.type === 'QUOTA_REDUCED' && imp.minRequiredQuota > 0
      ? `<div class="text-sm mt-1" style="color:#991b1b;"><strong>โควต้าที่ขอตั้ง:</strong> ${Number(imp.requestedQuota)} ราย • <strong>โควต้าขั้นต่ำที่ตั้งได้:</strong> ${Number(imp.minRequiredQuota)} ราย</div>`
      : '';
    const dates = Array.isArray(imp.sampleDates) ? imp.sampleDates : [];
    const extraCount = Math.max(0, Number(imp.affectedDatesCount || dates.length) - dates.length);
    const datesHtml = dates.length
      ? `
        <div class="tag-list mt-2" style="gap:0.35rem; flex-wrap:wrap;">
          ${dates.map(d => `<span class="tag-pill tag-rose font-mono">${escapeHtml(d.dayTh ? `${d.dayTh} ` : '')}${escapeHtml(d.dateTh || d.date)}: ${Number(d.booked)} ราย</span>`).join('')}
          ${extraCount > 0 ? `<span class="tag-pill tag-slate">+ อีก ${extraCount} วัน</span>` : ''}
        </div>
      `
      : '';
    return `
      <div style="padding:0.75rem; border:1px solid #fecaca; background:#fef2f2; border-radius:10px; margin-bottom:0.65rem;">
        <div class="flex justify-between items-center gap-2" style="flex-wrap:wrap;">
          <div>
            <strong>Slot ${escapeHtml(imp.slotLabel || '-')}</strong>
            ${clinicTxt ? `<span class="text-sm text-muted"> (${clinicTxt})</span>` : ''}
          </div>
          <span class="tag-pill tag-rose">${escapeHtml(badge)}</span>
        </div>
        <div class="text-sm mt-1" style="color:#7f1d1d;">${escapeHtml(imp.message || '')}</div>
        ${quotaHint}
        ${datesHtml}
      </div>
    `;
  }).join('');

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.style.zIndex = '1100';
  backdrop.innerHTML = `
    <div class="modal-box" style="max-width:640px;">
      <div class="modal-header" style="background:#fef2f2; border-bottom:1px solid #fecaca;">
        <h3 class="card-title" style="color:#991b1b;">⚠️ แจ้งเตือน: กระทบกับนัดหมายที่มีอยู่แล้ว</h3>
        <button type="button" class="btn btn-ghost btn-sm" id="sim-close">&times;</button>
      </div>
      <div class="modal-body">
        <div class="alert alert-warning mb-3" style="margin-bottom:0.85rem;">
          <strong>ระบบป้องกันการแก้ไขนี้ไว้</strong> เพื่อไม่ให้ผู้ป่วยที่มีนัดหมายอยู่ก่อนแล้วได้รับผลกระทบ กรุณาปรับค่าโควต้า/ช่วงเวลาให้รองรับนัดเดิม หรือย้ายนัดผู้ป่วยก่อนดำเนินการ
        </div>
        ${impacts.length ? itemsHtml : `<div class="alert alert-danger">${escapeHtml(headline)}</div>`}
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" id="sim-ok">รับทราบ</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.querySelector('#sim-close').onclick = close;
  backdrop.querySelector('#sim-ok').onclick = close;
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
}

export async function renderSlotSetupView(container) {
  let table = null;
  let clinics = [];
  let currentCln = '';
  const autoActiveDays = new Set(['1', '2', '3', '4', '5']);

  container.innerHTML = `
    <div id="ss-root" data-enter-scope>
      <!-- Auto Calculate Card -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">คำนวณตาราง Slot อัตโนมัติ (<code>hi.slot_setup</code>)</h3>
          <span class="text-sm text-muted">ค่าเริ่มต้น 09:00 - 14:00 ทุก 1 ชม. • พักเที่ยง 12:00 - 13:00</span>
        </div>
        <div class="card-body">
          <div class="grid grid-4">
            <div class="form-group">
              <label class="form-label">เลือกคลินิก</label>
              <select id="ss-cln" class="form-select"></select>
            </div>
            <div class="form-group">
              <label class="form-label">เวลาเริ่มตรวจ (24 ชม.)</label>
              <input id="ss-start" type="text" data-time24 class="form-control font-mono" value="09:00">
            </div>
            <div class="form-group">
              <label class="form-label">เวลาสิ้นสุด (24 ชม.)</label>
              <input id="ss-end" type="text" data-time24 class="form-control font-mono" value="14:00">
            </div>
            <div class="form-group">
              <label class="form-label">ระยะเวลาต่อ Slot (นาที)</label>
              <select id="ss-interval" class="form-select">
                <option value="60" selected>60 นาที (ทุก 1 ชม.)</option>
                <option value="30">30 นาที</option>
                <option value="45">45 นาที</option>
                <option value="90">90 นาที</option>
                <option value="120">120 นาที</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">เวลาเริ่มพักเที่ยง (24 ชม.)</label>
              <input id="ss-brk-start" type="text" data-time24 class="form-control font-mono" value="12:00">
            </div>
            <div class="form-group">
              <label class="form-label">เวลาสิ้นสุดพักเที่ยง (24 ชม.)</label>
              <input id="ss-brk-end" type="text" data-time24 class="form-control font-mono" value="13:00">
            </div>
            <div class="form-group">
              <label class="form-label">จำนวนรับต่อ Slot (โควต้า)</label>
              <input id="ss-quota" type="number" class="form-control" value="20" min="1" max="500">
            </div>
            <div class="form-group">
              <label class="form-label">วันทำการ (เลือก Tag)</label>
              <div class="tag-toggle-group" id="ss-auto-days">
                ${WEEKDAYS.map(w => `
                  <button type="button" class="tag-toggle ${autoActiveDays.has(w.id) ? 'active' : ''}" data-day="${w.id}">${w.label}</button>
                `).join('')}
              </div>
            </div>
          </div>

          <div class="flex justify-between items-center mt-3" style="padding-top:0.75rem; border-top:1px solid var(--border); flex-wrap:wrap; gap:0.75rem;">
            <label class="toggle-switch">
              <input id="ss-apply-all" type="checkbox">
              <span class="toggle-track"></span>
              <span>ใช้ตารางนี้กับทุกคลินิกในระบบ</span>
            </label>
            <button id="ss-btn-auto" type="button" class="btn btn-primary" data-enter-submit>คำนวณ Slot อัตโนมัติ</button>
          </div>
        </div>
      </div>

      <!-- Per-Clinic Contact Phone Card -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">เบอร์ติดต่อคลินิก (แสดงในใบนัด A5 และแจ้งเตือน LINE)</h3>
          <span id="ss-tel-clinic-badge" class="tag-pill tag-sky">-</span>
        </div>
        <div class="card-body">
          <div class="flex items-center gap-2" style="flex-wrap:wrap;">
            <input id="ss-contact-tel" type="text" maxlength="100" class="form-control" style="max-width:340px;" placeholder="045-424250 ต่อ 3" data-enter-ignore="1">
            <button id="ss-btn-save-tel" type="button" class="btn btn-primary btn-sm">บันทึกเบอร์ติดต่อ</button>
            <span class="text-sm text-muted">ค่าเริ่มต้น: <code>045-424250 ต่อ 3</code> (เว้นว่างแล้วบันทึกเพื่อคืนค่าเริ่มต้น)</span>
          </div>
        </div>
      </div>

      <!-- Manual Tabulator Table -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">ตาราง Slot แบบ Manual (ปรับเวลา / โควต้า / เงื่อนไข LAB-XRAY เองได้)</h3>
          <button id="ss-btn-add" type="button" class="btn btn-success btn-sm">+ เพิ่ม Slot เอง (Manual)</button>
        </div>
        <div class="card-body">
          <div id="ss-table"></div>
        </div>
      </div>
    </div>
  `;

  attachEnterFocus(container.querySelector('#ss-root'));
  attach24hTimeInputs(container.querySelector('#ss-root'));
  const elCln = container.querySelector('#ss-cln');
  const elContactTel = container.querySelector('#ss-contact-tel');
  const elTelBadge = container.querySelector('#ss-tel-clinic-badge');
  const btnSaveTel = container.querySelector('#ss-btn-save-tel');

  function syncClinicContactTel() {
    const found = clinics.find(c => c.cln === currentCln);
    if (elTelBadge) {
      elTelBadge.textContent = found ? `${found.cln} - ${found.clinic_name}` : (currentCln || '-');
    }
    if (elContactTel) {
      elContactTel.value = (found?.contact_tel || '').trim() || DEFAULT_CLINIC_CONTACT_TEL;
    }
  }

  async function saveClinicContactTel() {
    if (!currentCln || !btnSaveTel || !elContactTel) return;
    btnSaveTel.disabled = true;
    try {
      const res = await api('/api/slots/clinic-contact', {
        method: 'PUT',
        body: {
          cln: currentCln,
          contact_tel: elContactTel.value.trim(),
        },
      });
      const updated = res.clinic;
      if (updated) {
        const idx = clinics.findIndex(c => c.cln === currentCln);
        if (idx >= 0) clinics[idx] = { ...clinics[idx], ...updated };
        elContactTel.value = (updated.contact_tel || '').trim() || DEFAULT_CLINIC_CONTACT_TEL;
      }
      showToast(res.message || 'บันทึกเบอร์ติดต่อคลินิกเรียบร้อยแล้ว', 'success');
    } catch (err) {
      if (err.code === 'SLOT_IMPACT_EXISTING_APPOINTMENTS') {
        showSlotImpactModal(err.data);
      } else {
        showToast(err.message, 'error');
      }
    } finally {
      btnSaveTel.disabled = false;
    }
  }

  if (btnSaveTel) btnSaveTel.onclick = saveClinicContactTel;
  if (elContactTel) {
    elContactTel.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveClinicContactTel();
      }
    };
  }

  container.querySelectorAll('#ss-auto-days [data-day]').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.day;
      if (autoActiveDays.has(id)) autoActiveDays.delete(id);
      else autoActiveDays.add(id);
      btn.classList.toggle('active', autoActiveDays.has(id));
    };
  });

  async function loadClinics() {
    const res = await api('/api/master/slot-clinics');
    clinics = res.clinics || [];
    elCln.innerHTML = clinics
      .map(c => `<option value="${escapeHtml(c.cln)}">${escapeHtml(c.cln)} - ${escapeHtml(c.clinic_name)} (oapp: ${escapeHtml(c.oapp_cln_code)})</option>`)
      .join('');
    if (clinics.length) {
      currentCln = clinics[0].cln;
      await loadSlots();
    }
  }

  async function loadSlots() {
    currentCln = elCln.value;
    syncClinicContactTel();
    if (!currentCln) return;
    const res = await api(`/api/slots/setup?cln=${encodeURIComponent(currentCln)}`);
    const rows = res.slots || [];

    const target = container.querySelector('#ss-table');
    if (table) {
      table.setData(rows).then(() => table.redraw(true));
      return;
    }

    table = new Tabulator(target, {
      data: rows,
      layout: 'fitDataFill',
      placeholder: 'ยังไม่มีการตั้งค่า Slot สำหรับคลินิกนี้ กดปุ่ม "คำนวณ Slot อัตโนมัติ" หรือ "+ เพิ่ม Slot เอง"',
      columnDefaults: {
        vertAlign: 'middle',
        resizable: true,
      },
      columns: [
        { title: '#', field: 'slot_no', hozAlign: 'center' },
        {
          title: 'ช่วงเวลา Slot', field: 'slot_label',
          formatter: c => {
            const d = c.getRow().getData();
            return `<div><strong>${escapeHtml(d.slot_label)}</strong></div><div class="text-sm text-muted font-mono" style="font-size:0.72rem;">${String(d.start_time || '').slice(0, 5)} - ${String(d.end_time || '').slice(0, 5)}</div>`;
          },
        },
        {
          title: 'โควต้า', field: 'max_quota', hozAlign: 'center',
          formatter: c => c.getRow().getData().is_break
            ? '<span class="tag-pill tag-slate">พัก</span>'
            : `<strong>${c.getValue()}</strong>`,
        },
        {
          title: 'วันทำการ', field: 'active_days',
          formatter: c => renderDayTagsHtml(c.getValue()),
        },
        {
          title: 'เวลาเจาะ LAB', field: 'lab_times',
          formatter: c => renderLabTagsHtml(c.getValue(), c.getRow().getData().allow_lab),
        },
        {
          title: 'X-RAY', field: 'allow_xray', hozAlign: 'center',
          formatter: c => {
            const d = c.getRow().getData();
            return d.allow_xray ? `<span class="tag-pill tag-indigo">ก่อน ${d.xray_before_mins} น.</span>` : '<span class="text-muted text-sm">ปิด</span>';
          },
        },
        { title: 'หมายเหตุ (dscrptn)', field: 'note_template' },
        {
          title: 'สถานะ', field: 'is_active', hozAlign: 'center',
          formatter: c => Number(c.getValue()) === 1
            ? '<span class="tag-pill tag-emerald">เปิด</span>'
            : '<span class="tag-pill tag-rose">ปิด</span>',
        },
        {
          title: 'จัดการ', hozAlign: 'center', headerSort: false,
          formatter: () => `
            <button class="btn btn-sm btn-outline" data-act="edit">แก้ไข</button>
            <button class="btn btn-sm btn-danger" data-act="del">ลบ</button>
          `,
          cellClick: async (e, cell) => {
            const act = e.target.closest('button')?.dataset.act;
            const d = cell.getRow().getData();
            if (act === 'edit') openSlotModal(d);
            else if (act === 'del') {
              if (!confirm(`ยืนยันลบ Slot "${d.slot_label}" ?`)) return;
              try {
                await api(`/api/slots/setup/${d.id}`, { method: 'DELETE' });
                notifySlotSetupChanged(currentCln);
                showToast('ลบ Slot เรียบร้อย', 'success');
                loadSlots();
              } catch (err) {
                if (err.code === 'SLOT_IMPACT_EXISTING_APPOINTMENTS') {
                  showSlotImpactModal(err.data);
                } else {
                  showToast(err.message, 'error');
                }
              }
            }
          },
        },
      ],
    });
  }

  function openSlotModal(existing = null) {
    const isEdit = Boolean(existing);
    const d = existing || {
      slot_label: '',
      start_time: '09:00:00',
      end_time: '10:00:00',
      max_quota: 20,
      is_break: 0,
      allow_lab: 1,
      lab_times: '06:30,07:00,07:30',
      allow_xray: 1,
      xray_before_mins: 60,
      note_template: 'นัดตรวจตามเวลา 09.00 (กรุณามาตรงเวลานัดหมาย)',
      print_instruction: 'กรุณามาตรงเวลานัดหมาย หากมีนัด X-RAY ให้มาก่อนตรวจ 1 ชม.',
      active_days: '1,2,3,4,5',
      is_active: 1,
    };

    const selectedDays = new Set(splitCsv(d.active_days || '1,2,3,4,5'));
    const selectedLabTimes = new Set(splitCsv(d.lab_times || ''));

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-box">
        <div class="modal-header">
          <h3 class="card-title">${isEdit ? 'แก้ไข Slot' : 'เพิ่ม Slot แบบ Manual'} (คลินิก ${escapeHtml(currentCln)})</h3>
          <button class="btn btn-ghost btn-sm" id="sm-close">&times;</button>
        </div>
        <div class="modal-body" data-enter-scope>
          <div class="grid grid-3">
            <div class="form-group">
              <label class="form-label">เวลาเริ่ม (24 ชม.)</label>
              <input id="sm-start" type="text" data-time24 class="form-control font-mono" value="${escapeHtml(String(d.start_time).slice(0, 5))}">
            </div>
            <div class="form-group">
              <label class="form-label">เวลาสิ้นสุด (24 ชม.)</label>
              <input id="sm-end" type="text" data-time24 class="form-control font-mono" value="${escapeHtml(String(d.end_time).slice(0, 5))}">
            </div>
            <div class="form-group">
              <label class="form-label">โควต้ารับสูงสุด</label>
              <input id="sm-quota" type="number" class="form-control" value="${Number(d.max_quota)}" min="0">
            </div>
          </div>

          <div class="grid grid-2 mt-3">
            <div class="form-group">
              <label class="form-label">ชื่อแสดงช่วงเวลา</label>
              <input id="sm-label" class="form-control" value="${escapeHtml(d.slot_label)}" placeholder="เช่น 09:00 - 10:00">
            </div>
            <div class="form-group">
              <label class="form-label">วันทำการ (คลิกเลือก Tag)</label>
              <div class="tag-toggle-group" id="sm-days-tags">
                ${WEEKDAYS.map(w => `
                  <button type="button" class="tag-toggle ${selectedDays.has(w.id) ? 'active' : ''}" data-day="${w.id}">${w.label}</button>
                `).join('')}
              </div>
            </div>
          </div>

          <!-- LAB Section with Tag Picker + Custom Time Tag Input -->
          <div style="margin-top:0.85rem; padding:0.75rem; border:1px solid #fde68a; background:#fffdf5; border-radius:10px;">
            <label class="toggle-switch">
              <input id="sm-allow-lab" type="checkbox" ${d.allow_lab ? 'checked' : ''}>
              <span class="toggle-track"></span>
              <span>เปิดนัดเจาะ LAB ในช่วงเวลานี้</span>
            </label>
            <div id="sm-lab-tag-area" class="mt-2 ${d.allow_lab ? '' : 'hidden'}">
              <div class="form-label mb-2">เลือกเวลาเจาะ LAB (คลิก Tag หรือพิมพ์เวลาเพิ่มแล้วกด Enter):</div>
              <div class="tag-toggle-group mb-2" id="sm-lab-presets">
                ${PRESET_LAB_TIMES.map(t => `
                  <button type="button" class="tag-toggle amber font-mono ${selectedLabTimes.has(t) ? 'active' : ''}" data-preset-time="${t}">${t}</button>
                `).join('')}
              </div>
              <div class="tag-input-box" id="sm-lab-tag-box">
                <div class="tag-list" id="sm-lab-selected-tags"></div>
                <input id="sm-lab-custom-input" placeholder="เพิ่มเวลาอื่น เช่น 06:45 + Enter..." data-enter-ignore="1">
              </div>
            </div>
          </div>

          <!-- X-RAY Section -->
          <div style="margin-top:0.75rem; padding:0.75rem; border:1px solid #c7d2fe; background:#f8f9ff; border-radius:10px;">
            <div class="flex justify-between items-center gap-3" style="flex-wrap:wrap;">
              <label class="toggle-switch">
                <input id="sm-allow-xray" type="checkbox" ${d.allow_xray ? 'checked' : ''}>
                <span class="toggle-track"></span>
                <span>เปิดนัด X-RAY ก่อนตรวจ</span>
              </label>
              <div class="flex items-center gap-2">
                <span class="text-sm text-muted">ก่อนเวลาตรวจ (นาที):</span>
                <input id="sm-xray-mins" type="number" class="form-control" style="width:95px;" value="${Number(d.xray_before_mins ?? 60)}">
              </div>
            </div>
          </div>

          <div class="form-group mt-3">
            <label class="form-label">ข้อความหมายเหตุตั้งต้น (oapp.dscrptn ไม่เกิน 90 อักษร)</label>
            <input id="sm-note" class="form-control" maxlength="90" value="${escapeHtml(d.note_template || '')}">
          </div>
          <div class="form-group mt-2">
            <label class="form-label">คำแนะนำเพิ่มเติมสำหรับใบนัด A5</label>
            <textarea id="sm-instr" class="form-control" rows="2">${escapeHtml(d.print_instruction || '')}</textarea>
          </div>
          <div class="flex gap-4 mt-3" style="flex-wrap:wrap;">
            <label class="toggle-switch">
              <input id="sm-break" type="checkbox" ${d.is_break ? 'checked' : ''}>
              <span class="toggle-track"></span>
              <span>เป็นช่วงพักเที่ยง</span>
            </label>
            <label class="toggle-switch success">
              <input id="sm-active" type="checkbox" ${d.is_active ? 'checked' : ''}>
              <span class="toggle-track"></span>
              <span>เปิดใช้งาน</span>
            </label>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-outline" id="sm-cancel">ยกเลิก</button>
          <button class="btn btn-primary" id="sm-save">บันทึก Slot</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    attachEnterFocus(backdrop);
    attach24hTimeInputs(backdrop);

    // Auto-sync start/end time changes into slot_label and note_template (both initially and on edit)
    const elStart = backdrop.querySelector('#sm-start');
    const elEnd = backdrop.querySelector('#sm-end');
    const elLabel = backdrop.querySelector('#sm-label');
    const elNote = backdrop.querySelector('#sm-note');
    const elBreak = backdrop.querySelector('#sm-break');
    let lastStart = normalize24hTime(String(d.start_time || '').slice(0, 5), '09:00');
    let lastEnd = normalize24hTime(String(d.end_time || '').slice(0, 5), '10:00');

    function isCompleteTimeInput(val) {
      return /^\d{1,2}[:.]\d{2}$/.test(String(val || '').trim());
    }

    function syncTimeToLabelAndNote({ forceNote = false, fromTyping = false } = {}) {
      if (fromTyping && !isCompleteTimeInput(elStart.value)) return;
      const newStart = normalize24hTime(elStart.value, lastStart);
      const newEnd = isCompleteTimeInput(elEnd.value) || !fromTyping
        ? normalize24hTime(elEnd.value, lastEnd)
        : lastEnd;
      const oldStartDot = lastStart.replace(':', '.');
      const newStartDot = newStart.replace(':', '.');

      const curLabel = elLabel.value.trim();
      const prevAutoLabel = `${lastStart} - ${lastEnd}`;
      if (!curLabel || curLabel === prevAutoLabel || /^\d{2}:\d{2}\s*-\s*\d{2}:\d{2}$/.test(curLabel)) {
        elLabel.value = `${newStart} - ${newEnd}`;
      }

      if (!elBreak.checked && (forceNote || newStart !== lastStart)) {
        const curNote = elNote.value;
        if (!curNote.trim()) {
          elNote.value = `นัดตรวจตามเวลา ${newStartDot} (กรุณามาตรงเวลานัดหมาย)`;
        } else if (curNote.includes(oldStartDot) && oldStartDot !== newStartDot) {
          elNote.value = curNote.replaceAll(oldStartDot, newStartDot);
        } else if (curNote.includes(lastStart) && lastStart !== newStart) {
          elNote.value = curNote.replaceAll(lastStart, newStart);
        } else if (/\b\d{1,2}\.\d{2}\b/.test(curNote)) {
          elNote.value = curNote.replace(/\b\d{1,2}\.\d{2}\b/, newStartDot);
        } else if (/\b\d{1,2}:\d{2}\b/.test(curNote)) {
          elNote.value = curNote.replace(/\b\d{1,2}:\d{2}\b/, newStart);
        }
      }

      lastStart = newStart;
      lastEnd = newEnd;
    }

    // Sync immediately on open so note_template always matches initial เวลาเริ่ม (24 ชม.)
    syncTimeToLabelAndNote({ forceNote: true });

    elStart.addEventListener('input', () => syncTimeToLabelAndNote({ forceNote: true, fromTyping: true }));
    elStart.addEventListener('change', () => syncTimeToLabelAndNote({ forceNote: true }));
    elStart.addEventListener('blur', () => syncTimeToLabelAndNote({ forceNote: true }));
    elEnd.addEventListener('input', () => syncTimeToLabelAndNote({ fromTyping: true }));
    elEnd.addEventListener('change', () => syncTimeToLabelAndNote());
    elEnd.addEventListener('blur', () => syncTimeToLabelAndNote());

    // Day tag toggles
    backdrop.querySelectorAll('#sm-days-tags [data-day]').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.day;
        if (selectedDays.has(id)) selectedDays.delete(id);
        else selectedDays.add(id);
        btn.classList.toggle('active', selectedDays.has(id));
      };
    });

    // LAB tag picker + custom input
    const elAllowLab = backdrop.querySelector('#sm-allow-lab');
    const elLabArea = backdrop.querySelector('#sm-lab-tag-area');
    const elLabTagsWrap = backdrop.querySelector('#sm-lab-selected-tags');
    const elLabCustomInput = backdrop.querySelector('#sm-lab-custom-input');

    function renderSelectedLabTags() {
      const sorted = [...selectedLabTimes].sort();
      elLabTagsWrap.innerHTML = sorted.map(t => `
        <span class="tag-pill tag-amber font-mono">
          ${escapeHtml(t)}
          <button type="button" class="tag-rm" data-rm-time="${escapeHtml(t)}">&times;</button>
        </span>
      `).join('');
      elLabTagsWrap.querySelectorAll('[data-rm-time]').forEach(btn => {
        btn.onclick = () => {
          selectedLabTimes.delete(btn.dataset.rmTime);
          renderSelectedLabTags();
        };
      });
      backdrop.querySelectorAll('#sm-lab-presets [data-preset-time]').forEach(btn => {
        btn.classList.toggle('active', selectedLabTimes.has(btn.dataset.presetTime));
      });
    }

    backdrop.querySelectorAll('#sm-lab-presets [data-preset-time]').forEach(btn => {
      btn.onclick = () => {
        const t = btn.dataset.presetTime;
        if (selectedLabTimes.has(t)) selectedLabTimes.delete(t);
        else selectedLabTimes.add(t);
        renderSelectedLabTags();
      };
    });

    elLabCustomInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        const raw = elLabCustomInput.value.trim().replace('.', ':');
        const m = raw.match(/^(\d{1,2}):(\d{2})$/);
        if (m) {
          const norm = `${m[1].padStart(2, '0')}:${m[2]}`;
          selectedLabTimes.add(norm);
          elLabCustomInput.value = '';
          renderSelectedLabTags();
        } else if (raw) {
          showToast('กรุณาระบุเวลาในรูปแบบ HH:MM เช่น 06:45', 'warning');
        }
      }
    });

    elAllowLab.onchange = () => {
      elLabArea.classList.toggle('hidden', !elAllowLab.checked);
    };
    renderSelectedLabTags();

    const close = () => backdrop.remove();
    backdrop.querySelector('#sm-close').onclick = close;
    backdrop.querySelector('#sm-cancel').onclick = close;
    const btnSave = backdrop.querySelector('#sm-save');
    btnSave.onclick = async () => {
      if (btnSave.disabled) return;
      syncTimeToLabelAndNote();
      const sTime = normalize24hTime(elStart.value, '09:00');
      const eTime = normalize24hTime(elEnd.value, '10:00');
      const daysArr = WEEKDAYS.map(w => w.id).filter(id => selectedDays.has(id));
      const body = {
        cln: currentCln,
        start_time: sTime,
        end_time: eTime,
        slot_label: backdrop.querySelector('#sm-label').value.trim() || `${sTime} - ${eTime}`,
        max_quota: Number(backdrop.querySelector('#sm-quota').value || 0),
        active_days: daysArr.length ? daysArr.join(',') : '1,2,3,4,5',
        allow_lab: elAllowLab.checked,
        lab_times: [...selectedLabTimes].sort().join(','),
        allow_xray: backdrop.querySelector('#sm-allow-xray').checked,
        xray_before_mins: Number(backdrop.querySelector('#sm-xray-mins').value || 60),
        note_template: backdrop.querySelector('#sm-note').value.trim(),
        print_instruction: backdrop.querySelector('#sm-instr').value.trim(),
        is_break: backdrop.querySelector('#sm-break').checked,
        is_active: backdrop.querySelector('#sm-active').checked,
      };
      btnSave.disabled = true;
      try {
        if (isEdit) {
          await api(`/api/slots/setup/${d.id}`, { method: 'PUT', body });
        } else {
          await api('/api/slots/setup', { method: 'POST', body });
        }
        notifySlotSetupChanged(currentCln);
        showToast('บันทึกข้อมูล Slot เรียบร้อยแล้ว', 'success');
        close();
        loadSlots();
      } catch (err) {
        if (err.code === 'SLOT_IMPACT_EXISTING_APPOINTMENTS') {
          showSlotImpactModal(err.data);
        } else {
          showToast(err.message, 'error');
        }
      } finally {
        btnSave.disabled = false;
      }
    };
  }

  elCln.onchange = loadSlots;
  container.querySelector('#ss-btn-add').onclick = () => openSlotModal(null);
  const btnAuto = container.querySelector('#ss-btn-auto');
  btnAuto.onclick = async () => {
    if (btnAuto.disabled) return;
    const applyAll = container.querySelector('#ss-apply-all').checked;
    const daysArr = WEEKDAYS.map(w => w.id).filter(id => autoActiveDays.has(id));
    const msg = applyAll
      ? 'ยืนยันคำนวณและแทนที่ตาราง Slot ของทุกคลินิกในระบบ?'
      : `ยืนยันคำนวณและแทนที่ตาราง Slot ของคลินิก ${currentCln}?`;
    if (!confirm(msg)) return;

    const origText = btnAuto.textContent;
    btnAuto.disabled = true;
    btnAuto.textContent = 'กำลังคำนวณและบันทึก...';
    try {
      const res = await api('/api/slots/auto-generate', {
        method: 'POST',
        body: {
          cln: currentCln,
          startTime: normalize24hTime(container.querySelector('#ss-start').value, '09:00'),
          endTime: normalize24hTime(container.querySelector('#ss-end').value, '14:00'),
          breakStart: normalize24hTime(container.querySelector('#ss-brk-start').value, '12:00'),
          breakEnd: normalize24hTime(container.querySelector('#ss-brk-end').value, '13:00'),
          intervalMins: Number(container.querySelector('#ss-interval').value),
          maxQuota: Number(container.querySelector('#ss-quota').value),
          activeDays: daysArr.length ? daysArr.join(',') : '1,2,3,4,5',
          applyToAllClinics: applyAll,
        },
      });
      notifySlotSetupChanged(applyAll ? 'ALL' : currentCln);
      showToast(`คำนวณ Slot สำเร็จ ${res.count} ช่วงเวลา (${res.clinicsUpdated} คลินิก)`, 'success');
      await loadSlots();
    } catch (err) {
      if (err.code === 'SLOT_IMPACT_EXISTING_APPOINTMENTS') {
        showSlotImpactModal(err.data);
      } else {
        showToast(err.message, 'error');
      }
    } finally {
      btnAuto.disabled = false;
      btnAuto.textContent = origText;
    }
  };

  await loadClinics();
}
