import { api, escapeHtml, formatThaiDate, showToast } from '../api.js';
import { attachThaiDatePickers } from './thai-datepicker.js';

const DEFAULT_LAB_TIMES = ['06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00'];
const PRINT_AFTER_STORAGE_KEY = 'hislot_print_after_save';

function getSavedPrintAfterPref() {
  try {
    const val = localStorage.getItem(PRINT_AFTER_STORAGE_KEY);
    return val === null ? true : val === '1';
  } catch {
    return true;
  }
}

function savePrintAfterPref(checked) {
  try {
    localStorage.setItem(PRINT_AFTER_STORAGE_KEY, checked ? '1' : '0');
  } catch { /* ignore storage errors */ }
}

function getSiblingBadge(itemType) {
  if (itemType === 'LAB') return '<span class="badge badge-warning">LAB</span>';
  if (itemType === 'XRAY') return '<span class="badge badge-indigo">X-RAY</span>';
  if (itemType === 'PRCD') return '<span class="badge badge-violet">หัตถการ</span>';
  if (itemType === 'CLINIC') return '<span class="badge badge-primary">คลินิกอื่น</span>';
  return '<span class="badge badge-neutral">อื่นๆ</span>';
}

/**
 * Open the Appointment Reschedule & LAB Planning Modal.
 * Allows changing clinic, date, available slot, description,
 * moving/removing existing sibling LAB/X-RAY items, and adding new LAB items.
 */
export function openRescheduleOappModal({
  oappId,
  clinics = [],
  scopeCln = '',
  actorDct = '',
} = {}) {
  return new Promise(async (resolve) => {
    document.querySelector('#bw-reschedule-modal')?.remove();

    let info;
    let slotClinics = clinics;
    try {
      const [delInfo, clnRes] = await Promise.all([
        api(`/api/oapp/${Number(oappId)}/delete-info${scopeCln ? `?scopeCln=${encodeURIComponent(scopeCln)}` : ''}`),
        slotClinics.length ? Promise.resolve({ clinics: slotClinics }) : api('/api/master/slot-clinics'),
      ]);
      info = delInfo;
      slotClinics = clnRes.clinics || [];
    } catch (err) {
      showToast(err.message || 'ไม่สามารถโหลดข้อมูลนัดหมายได้', 'error');
      resolve({ rescheduled: false });
      return;
    }

    const ap = info?.appointment;
    if (!ap) {
      showToast('ไม่พบรายการนัดหมาย', 'error');
      resolve({ rescheduled: false });
      return;
    }
    const isConvertingNormal = !ap.isSlot;
    if (ap.itemType !== 'CLINIC' || String(ap.cln || '').trim() === '0') {
      showToast('ย้ายนัดเป็นระบบ Slot ได้เฉพาะรายการนัดคลินิกเท่านั้น', 'warning');
      resolve({ rescheduled: false });
      return;
    }

    const initialCln = ap.slotCln || slotClinics.find(c => c.cln === ap.cln || c.oapp_cln_code === ap.cln)?.cln || (scopeCln || slotClinics[0]?.cln || '');
    const initialSiblings = (info.siblings || []).map(s => ({
      ...s,
      action: 'move', // 'move' | 'delete'
    }));

    const local = {
      cln: initialCln,
      date: ap.fudate,
      slots: [],
      isWorkday: true,
      holidayReason: '',
      selectedSlotId: ap.slot_id || null,
      selectedSlot: null,
      labTime: initialSiblings.find(s => s.itemType === 'LAB')?.futimeText?.replace(/[^0-9:]/g, '') || '07:00',
      siblings: initialSiblings,
      addedLabs: [],
      labDropdownItems: [],
      labActiveIdx: 0,
      targetDateAppts: [],
      hasBlockingConflict: false,
      blockingConflictMsg: '',
      timeOverlaps: [],
      otherClinics: [],
      userEditedDesc: Boolean(String(ap.dscrptn || '').trim()),
      saving: false,
    };

    const modalTitle = isConvertingNormal
      ? 'ย้ายนัดปกติ → นัด Slot (และจัดการ LAB)'
      : 'วางแผนย้ายนัดหมาย (Slot & LAB)';
    const modalSub = isConvertingNormal
      ? 'เปลี่ยนรายการนัดปกติเป็นระบบ Slot Time พร้อมตรวจสอบนัดซ้ำและจัดการย้ายหรือเพิ่มรายการ LAB'
      : 'เลือกคลินิก วันที่ Slot ที่ว่าง และจัดการย้ายหรือเพิ่มรายการ LAB ได้ในหน้าเดียว';
    const origTypeBadge = isConvertingNormal
      ? '<span class="badge badge-warning" style="margin-right:0.35rem;">นัดปกติ</span>'
      : '<span class="badge badge-success" style="margin-right:0.35rem;">นัด Slot</span>';
    const origTimeLabel = ap.isSlot
      ? ap.slotLabel
      : (ap.futimeText && ap.futimeText !== '-' ? `เวลา ${ap.futimeText} น.` : 'ไม่ระบุเวลา');
    const saveBtnLabel = isConvertingNormal ? 'ยืนยันย้ายเป็นนัด Slot' : 'ยืนยันย้ายนัด';

    const backdrop = document.createElement('div');
    backdrop.id = 'bw-reschedule-modal';
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-box rsm-modal-box">
        <div class="modal-header rsm-modal-header">
          <div>
            <h3 class="card-title" style="margin:0; color:#0c4a6e;">${modalTitle}</h3>
            <div class="text-sm text-muted">${modalSub}</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="rsm-close" aria-label="ปิด">&times;</button>
        </div>

        <div class="modal-body rsm-modal-body">
          <!-- Current Appointment Summary Strip -->
          <div class="rsm-current-strip">
            <div class="rsm-strip-item">
              <span class="rsm-strip-lbl">ผู้ป่วย</span>
              <strong><span class="font-mono">HN ${escapeHtml(ap.hn)}</span> — ${escapeHtml(ap.patientName)}</strong>
            </div>
            <div class="rsm-strip-item">
              <span class="rsm-strip-lbl">นัดเดิม</span>
              <strong>${origTypeBadge}${escapeHtml(ap.clinicName)} • ${escapeHtml(formatThaiDate(ap.fudate, true))} • <span class="font-mono">${escapeHtml(origTimeLabel)}</span></strong>
            </div>
          </div>

          <div class="rsm-grid">
            <!-- LEFT: Target Clinic, Date, Available Slots, Note -->
            <div class="rsm-col">
              <div class="rsm-section-title">1. เลือกคลินิก วันที่ และ Slot ปลายทาง</div>

              <div class="rsm-form-row">
                <div class="form-group" style="flex:1.2;">
                  <label class="form-label" for="rsm-cln">คลินิกปลายทาง</label>
                  <select id="rsm-cln" class="form-select" ${scopeCln ? 'disabled' : ''}>
                    ${slotClinics.map(c => `
                      <option value="${escapeHtml(c.cln)}" ${c.cln === local.cln ? 'selected' : ''}>
                        ${escapeHtml(c.cln)} - ${escapeHtml(c.clinic_name)}
                      </option>
                    `).join('')}
                  </select>
                </div>
                <div class="form-group" style="flex:1;">
                  <label class="form-label" for="rsm-date">วันที่นัดใหม่</label>
                  <input id="rsm-date" type="date" data-thai-date class="form-control" value="${escapeHtml(local.date)}">
                </div>
              </div>

              <div class="rsm-quick-dates">
                <span class="text-sm text-muted">เลื่อนเร็ว:</span>
                <button type="button" class="btn btn-sm btn-outline" data-rsm-off="7">+1 สัปดาห์</button>
                <button type="button" class="btn btn-sm btn-outline" data-rsm-off="14">+2 สัปดาห์</button>
                <button type="button" class="btn btn-sm btn-outline" data-rsm-off="30">+1 เดือน</button>
                <button type="button" class="btn btn-sm btn-outline" data-rsm-off="90">+3 เดือน</button>
              </div>

              <div id="rsm-holiday-alert" class="alert alert-danger hidden" style="margin:0.45rem 0; font-size:0.84rem;"></div>
              <div id="rsm-conflict-alert" class="alert hidden" style="margin:0.45rem 0; font-size:0.82rem;"></div>

              <div class="form-group" style="margin-top:0.5rem;">
                <label class="form-label">เลือกช่วงเวลา Slot ที่ว่าง</label>
                <div id="rsm-slot-grid" class="rsm-slot-grid">
                  <div class="text-sm text-muted">กำลังโหลดตาราง Slot...</div>
                </div>
              </div>

              <div class="form-group" style="margin-top:0.65rem;">
                <label class="form-label" for="rsm-desc">หมายเหตุคลินิก</label>
                <input id="rsm-desc" class="form-control" maxlength="90" value="${escapeHtml(ap.dscrptn || '')}" placeholder="หมายเหตุใบนัด...">
              </div>
            </div>

            <!-- RIGHT: Existing Siblings (Move/Delete) + Add New LAB -->
            <div class="rsm-col">
              <div class="rsm-section-title">2. จัดการย้าย LAB / เพิ่ม LAB ใหม่</div>

              <div class="rsm-lab-time-box">
                <span class="rsm-lab-time-lbl">เวลาเจาะ LAB:</span>
                <div id="rsm-lab-time-pills" class="pill-group"></div>
              </div>

              <div class="rsm-sub-block">
                <div class="rsm-sub-head">
                  <span>รายการ LAB / X-RAY เดิมในนัดนี้ (${local.siblings.length})</span>
                  <span class="text-sm text-muted">ติ๊กถูก = ย้ายไปวันใหม่</span>
                </div>
                <div id="rsm-siblings-list" class="rsm-item-list"></div>
              </div>

              <div class="rsm-sub-block" style="margin-top:0.65rem;">
                <div class="rsm-sub-head">
                  <span>เพิ่มรายการ LAB ใหม่</span>
                  <span class="text-sm text-muted">พิมพ์ชื่อหรือรหัส เช่น CBC, FBS</span>
                </div>
                <div class="search-wrap" style="margin-bottom:0.45rem;">
                  <input id="rsm-lab-search" class="form-control" placeholder="ค้นหารายการ LAB + กด Enter หรือคลิกเพื่อเพิ่ม..." autocomplete="off">
                  <div id="rsm-lab-results" class="search-results hidden"></div>
                </div>
                <div id="rsm-added-labs-list" class="rsm-item-list"></div>
              </div>
            </div>
          </div>
        </div>

        <div class="modal-footer rsm-modal-footer">
          <label class="bw-print-chk" for="rsm-chk-print" style="margin-right:auto;" title="จดจำค่าไว้ในเบราว์เซอร์นี้">
            <input id="rsm-chk-print" type="checkbox" ${getSavedPrintAfterPref() ? 'checked' : ''}>
            <span>พิมพ์ใบนัดใหม่หลังย้ายนัด</span>
          </label>
          <button type="button" class="btn btn-outline" id="rsm-cancel">ยกเลิก (Esc)</button>
          <button type="button" class="btn btn-primary" id="rsm-save">${saveBtnLabel}</button>
        </div>
      </div>
    `;

    attachThaiDatePickers(backdrop);

    const elCln = backdrop.querySelector('#rsm-cln');
    const elDate = backdrop.querySelector('#rsm-date');
    const elHoliday = backdrop.querySelector('#rsm-holiday-alert');
    const elConflict = backdrop.querySelector('#rsm-conflict-alert');
    const elSlotGrid = backdrop.querySelector('#rsm-slot-grid');
    const elDesc = backdrop.querySelector('#rsm-desc');
    const elLabPills = backdrop.querySelector('#rsm-lab-time-pills');
    const elSibList = backdrop.querySelector('#rsm-siblings-list');
    const elLabSearch = backdrop.querySelector('#rsm-lab-search');
    const elLabResults = backdrop.querySelector('#rsm-lab-results');
    const elAddedList = backdrop.querySelector('#rsm-added-labs-list');
    const elSave = backdrop.querySelector('#rsm-save');
    const elChkPrint = backdrop.querySelector('#rsm-chk-print');
    if (elDesc) {
      elDesc.addEventListener('input', () => {
        local.userEditedDesc = Boolean(elDesc.value.trim());
      });
    }
    if (elChkPrint) {
      elChkPrint.onchange = () => {
        savePrintAfterPref(elChkPrint.checked);
        const mainChk = document.querySelector('#bw-chk-print-after');
        if (mainChk) mainChk.checked = elChkPrint.checked;
      };
    }

    let settled = false;
    let labSearchTimer = null;

    const cleanup = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(labSearchTimer);
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      resolve(result);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!elLabResults.classList.contains('hidden')) {
          elLabResults.classList.add('hidden');
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        cleanup({ rescheduled: false });
      }
    };

    function renderLabTimePills() {
      const slot = local.selectedSlot;
      const opts = (slot?.labTimeOptions && slot.labTimeOptions.length) ? slot.labTimeOptions : DEFAULT_LAB_TIMES;
      if (!opts.includes(local.labTime)) {
        local.labTime = slot?.recommendedLabTime && opts.includes(slot.recommendedLabTime) ? slot.recommendedLabTime : opts[0];
      }
      const loadMap = new Map((slot?.labLoad || []).map(x => [x.time, x]));
      elLabPills.innerHTML = opts.map(t => {
        const info = loadMap.get(t);
        const cntTxt = info ? ` (${info.count})` : '';
        return `<button type="button" class="choice-pill lab ${local.labTime === t ? 'active' : ''}" data-rsm-ltime="${t}">${t}${cntTxt}</button>`;
      }).join('');
      elLabPills.querySelectorAll('[data-rsm-ltime]').forEach(btn => {
        btn.onclick = () => {
          local.labTime = btn.dataset.rsmLtime;
          renderLabTimePills();
          renderSiblings();
          renderAddedLabs();
        };
      });
    }

    function renderSiblings() {
      if (!local.siblings.length) {
        elSibList.innerHTML = '<div class="rsm-empty">ไม่มีรายการ LAB / X-RAY เดิมในนัดนี้</div>';
        return;
      }
      elSibList.innerHTML = local.siblings.map((s, idx) => {
        const isMove = s.action === 'move';
        const timeDisplay = (s.itemType === 'LAB' && isMove) ? local.labTime : (s.futimeText || '-');
        return `
          <label class="rsm-item-row ${isMove ? 'is-move' : 'is-del'}">
            <input type="checkbox" data-sib-idx="${idx}" ${isMove ? 'checked' : ''}>
            ${getSiblingBadge(s.itemType)}
            <span class="rsm-item-name">${escapeHtml(s.dscrptn || s.cln)}</span>
            <span class="font-mono rsm-item-time">${escapeHtml(timeDisplay)}</span>
          </label>
        `;
      }).join('');
      elSibList.querySelectorAll('[data-sib-idx]').forEach(chk => {
        chk.onchange = () => {
          const i = Number(chk.dataset.sibIdx);
          local.siblings[i].action = chk.checked ? 'move' : 'delete';
          renderSiblings();
          renderTargetConflictBanner();
        };
      });
    }

    function renderAddedLabs() {
      if (!local.addedLabs.length) {
        elAddedList.innerHTML = '<div class="rsm-empty">ยังไม่ได้เพิ่มรายการ LAB ใหม่</div>';
        return;
      }
      elAddedList.innerHTML = local.addedLabs.map((it, idx) => `
        <div class="rsm-item-row is-added">
          <span class="badge badge-warning">LAB ใหม่</span>
          <span class="rsm-item-name">${escapeHtml(it.name)} <span class="text-muted font-mono">(${escapeHtml(it.oappCln || it.code)})</span></span>
          <span class="font-mono rsm-item-time">${escapeHtml(local.labTime)}</span>
          <button type="button" class="btn-icon-del" data-rm-added="${idx}" title="เอาออก">&times;</button>
        </div>
      `).join('');
      elAddedList.querySelectorAll('[data-rm-added]').forEach(btn => {
        btn.onclick = () => {
          local.addedLabs.splice(Number(btn.dataset.rmAdded), 1);
          renderAddedLabs();
          renderTargetConflictBanner();
        };
      });
    }

    function addNewLabItem(item) {
      const targetOapp = String(item.oappCln || `7${item.code}`).trim();
      const dupInAdded = local.addedLabs.some(x => String(x.oappCln || `7${x.code}`).trim() === targetOapp || x.code === item.code);
      const dupInSiblings = local.siblings.some(s => s.action === 'move' && String(s.cln || '').trim() === targetOapp);
      if (dupInAdded || dupInSiblings) {
        showToast(`มีรายการ LAB "${item.name}" อยู่ในแผนย้ายนัดนี้แล้ว`, 'warning');
        return;
      }
      local.addedLabs.push({
        code: item.code,
        oappCln: targetOapp,
        name: item.name,
      });
      elLabSearch.value = '';
      elLabResults.classList.add('hidden');
      renderAddedLabs();
      renderTargetConflictBanner();
      elLabSearch.focus();
    }

    function renderLabDropdown(items) {
      local.labDropdownItems = items;
      local.labActiveIdx = 0;
      if (!items.length) {
        elLabResults.innerHTML = '<div class="search-result-item text-muted">ไม่พบรายการ LAB</div>';
      } else {
        elLabResults.innerHTML = items.slice(0, 20).map((it, idx) => `
          <div class="search-result-item ${idx === 0 ? 'is-active' : ''}" data-lidx="${idx}">
            <span>${escapeHtml(it.name)}</span>
            <span class="search-result-code">${escapeHtml(it.oappCln || it.code)}</span>
          </div>
        `).join('');
        elLabResults.querySelectorAll('[data-lidx]').forEach(el => {
          el.onclick = () => addNewLabItem(items[Number(el.dataset.lidx)]);
        });
      }
      elLabResults.classList.remove('hidden');
    }

    function parseTimeToMins(t) {
      if (t === null || t === undefined || t === '') return null;
      if (typeof t === 'number' && Number.isFinite(t) && t > 0) {
        const h = Math.floor(t / 100);
        const m = t % 100;
        if (h >= 0 && h < 24 && m >= 0 && m < 60) return h * 60 + m;
      }
      const str = String(t).trim();
      const m = str.match(/^(\d{1,2}):(\d{2})/);
      if (m) return Number(m[1]) * 60 + Number(m[2]);
      return null;
    }

    function syncSaveButtonState() {
      if (local.saving) return;
      elSave.disabled = !local.isWorkday || !local.selectedSlotId || local.hasBlockingConflict;
    }

    function renderTargetConflictBanner() {
      if (!elConflict) return;
      const appts = local.targetDateAppts || [];
      local.hasBlockingConflict = false;
      local.blockingConflictMsg = '';
      local.timeOverlaps = [];
      local.otherClinics = [];

      if (!appts.length) {
        elConflict.classList.add('hidden');
        elConflict.innerHTML = '';
        syncSaveButtonState();
        return;
      }

      const targetShort = /^[0-9]/.test(String(local.cln || '')) ? String(local.cln).charAt(0) : String(local.cln || '').slice(0, 5);
      const isSameClinic = (a) => {
        const c = String(a.cln || '').trim();
        const sc = String(a.slotCln || '').trim();
        return sc === local.cln || c === local.cln || (targetShort && c === targetShort);
      };

      const sameClinic = appts.filter(a => a.itemType === 'CLINIC' && isSameClinic(a));
      const otherClinics = appts.filter(a => a.itemType === 'CLINIC' && !isSameClinic(a) && String(a.cln || '').trim() !== '0');
      local.otherClinics = otherClinics;

      let timeOverlaps = [];
      if (local.selectedSlot && otherClinics.length) {
        const sStart = parseTimeToMins(local.selectedSlot.start_time || local.selectedSlot.startShort || local.selectedSlot.futime_int);
        const sEnd = parseTimeToMins(local.selectedSlot.end_time) || (sStart !== null ? sStart + 60 : null);
        if (sStart !== null && sEnd !== null) {
          timeOverlaps = otherClinics.filter(a => {
            const aMin = parseTimeToMins(a.futimeText || a.futime);
            return aMin !== null && aMin >= (sStart - 30) && aMin <= sEnd;
          });
        }
      }
      local.timeOverlaps = timeOverlaps;

      // Check moving sibling LAB/X-RAY duplicates at destination date (when moving to another date)
      const movingSibIds = new Set(local.siblings.filter(s => s.action === 'move').map(s => Number(s.id)));
      const deletedSibIds = new Set(local.siblings.filter(s => s.action === 'delete').map(s => Number(s.id)));
      const dupSibNames = [];
      if (local.date !== ap.fudate) {
        const existingOrderMap = new Map(
          appts
            .filter(a => !movingSibIds.has(Number(a.id)) && !deletedSibIds.has(Number(a.id)) && a.cln && a.cln !== '0')
            .map(a => [String(a.cln).trim(), a.dscrptn || a.cln])
        );
        for (const s of local.siblings) {
          if (s.action !== 'move') continue;
          const sc = String(s.cln || '').trim();
          if (existingOrderMap.has(sc)) {
            dupSibNames.push(s.dscrptn || existingOrderMap.get(sc));
          }
        }
      }

      // Check newly added LAB items against existing appointments at destination date
      const dupAddedLabNames = [];
      if (local.addedLabs.length > 0) {
        const existingLabMap = new Map(
          appts
            .filter(a => !deletedSibIds.has(Number(a.id)) && a.cln && a.cln !== '0')
            .map(a => [String(a.cln).trim(), a.dscrptn || a.cln])
        );
        for (const it of local.addedLabs) {
          const lc = String(it.oappCln || `7${it.code}`).trim();
          if (existingLabMap.has(lc)) {
            dupAddedLabNames.push(it.name || existingLabMap.get(lc));
          }
        }
      }

      const parts = [];
      if (sameClinic.length > 0) {
        const times = sameClinic.map(a => `${a.slotId > 0 ? 'Slot ' : 'นัดปกติ '}${a.slotLabel || a.futimeText || 'ไม่ระบุเวลา'}`).join(', ');
        const msg = `ผู้ป่วยมีนัดคลินิกนี้ในวันที่ ${formatThaiDate(local.date)} (${times}) อยู่แล้ว`;
        local.hasBlockingConflict = true;
        local.blockingConflictMsg = `ห้ามย้ายซ้ำคลินิกเดิม! ${msg}`;
        parts.push(`<div><strong>ห้ามย้ายซ้ำคลินิกเดิม!</strong> ${escapeHtml(msg)}</div>`);
      }
      if (dupSibNames.length > 0) {
        local.hasBlockingConflict = true;
        if (!local.blockingConflictMsg) local.blockingConflictMsg = `รายการร่วมซ้ำในวันปลายทาง: ${dupSibNames.join(', ')}`;
        parts.push(`<div><strong>รายการร่วมซ้ำในวันปลายทาง:</strong> ${escapeHtml(dupSibNames.join(', '))} (กรุณาเอาติ๊กเลือกออกก่อนย้าย)</div>`);
      }
      if (dupAddedLabNames.length > 0) {
        local.hasBlockingConflict = true;
        if (!local.blockingConflictMsg) local.blockingConflictMsg = `รายการ LAB ที่เพิ่มใหม่ซ้ำในวันปลายทาง: ${dupAddedLabNames.join(', ')}`;
        parts.push(`<div><strong>รายการ LAB ที่เพิ่มใหม่ซ้ำในวันปลายทาง:</strong> ${escapeHtml(dupAddedLabNames.join(', '))} (กรุณาลบรายการที่ซ้ำออกก่อน)</div>`);
      }
      if (timeOverlaps.length > 0) {
        const ovList = timeOverlaps.map(a => `${a.clinicName || a.cln} (${a.futimeText || '-'})`).join(', ');
        parts.push(`<div><strong>⚠ เวลาชนกับ Slot ที่เลือก (${escapeHtml(local.selectedSlot?.slot_label || '')})!</strong> ผู้ป่วยมีนัดคลินิกอื่น: <strong>${escapeHtml(ovList)}</strong></div>`);
      } else if (otherClinics.length > 0) {
        const list = otherClinics.map(a => `${a.clinicName || a.cln}${a.futimeText ? ` (${a.futimeText})` : ''}`).join(', ');
        parts.push(`<div><strong>แจ้งเตือนนัดคลินิกอื่นวันเดียวกัน:</strong> ${escapeHtml(list)}</div>`);
      }

      if (!parts.length) {
        elConflict.classList.add('hidden');
        elConflict.innerHTML = '';
        syncSaveButtonState();
        return;
      }

      const hasDanger = local.hasBlockingConflict || timeOverlaps.length > 0;
      elConflict.className = `alert ${hasDanger ? 'alert-danger' : 'alert-warning'}`;
      elConflict.innerHTML = `<div style="display:flex; flex-direction:column; gap:0.2rem;">${parts.join('')}</div>`;
      syncSaveButtonState();
    }

    async function loadSlotsForTarget() {
      if (!local.cln || !local.date) return;
      elSlotGrid.innerHTML = '<div class="text-sm text-muted">กำลังตรวจสอบตาราง Slot ที่ว่าง...</div>';
      elHoliday.classList.add('hidden');
      elConflict.classList.add('hidden');
      try {
        const [data, dayApptsRes] = await Promise.all([
          api(`/api/slots/availability?cln=${encodeURIComponent(local.cln)}&date=${encodeURIComponent(local.date)}`),
          api(`/api/oapp/patient/${encodeURIComponent(ap.hn)}/date-appts?date=${encodeURIComponent(local.date)}&excludeId=${encodeURIComponent(ap.id)}`).catch(() => ({ appointments: [] })),
        ]);
        local.targetDateAppts = dayApptsRes.appointments || [];
        local.isWorkday = data.isWorkday !== false;
        local.holidayReason = data.isHoliday ? `วันหยุดราชการ: ${data.holidayName}` : 'วันหยุดเสาร์-อาทิตย์';
        const visibleSlots = (data.slots || []).filter(s => !s.is_break);
        local.slots = visibleSlots;

        if (!local.isWorkday) {
          elHoliday.textContent = `วันที่ ${formatThaiDate(local.date, true)} เป็น${local.holidayReason} — ไม่สามารถย้ายนัดได้`;
          elHoliday.classList.remove('hidden');
        }

        if (!visibleSlots.length) {
          local.selectedSlotId = null;
          local.selectedSlot = null;
          elSlotGrid.innerHTML = '<div class="alert alert-warning" style="margin:0;">คลินิกนี้ยังไม่ได้ตั้งค่าตาราง Slot</div>';
          elSave.disabled = true;
          renderLabTimePills();
          renderTargetConflictBanner();
          return;
        }

        const stillExists = visibleSlots.find(s => s.id === local.selectedSlotId);
        const picked = stillExists || visibleSlots.find(s => s.status !== 'full') || visibleSlots[0];
        local.selectedSlotId = picked ? picked.id : null;
        local.selectedSlot = picked || null;
        if (isConvertingNormal && !local.userEditedDesc && picked?.note_template) {
          elDesc.value = picked.note_template;
        }
        renderSlots();
        renderLabTimePills();
        renderSiblings();
        renderTargetConflictBanner();
        syncSaveButtonState();
      } catch (err) {
        elSlotGrid.innerHTML = `<div class="alert alert-danger" style="margin:0;">${escapeHtml(err.message)}</div>`;
        elSave.disabled = true;
      }
    }

    function renderSlots() {
      elSlotGrid.innerHTML = local.slots.map(s => {
        const isSel = s.id === local.selectedSlotId;
        const isFull = s.status === 'full';
        const badge = isFull
          ? `<span class="badge badge-danger">เต็ม (${s.booked}/${s.max_quota})</span>`
          : `<span class="badge badge-success">ว่าง ${s.remaining}/${s.max_quota}</span>`;
        return `
          <button type="button" class="rsm-slot-card ${isSel ? 'selected' : ''} ${isFull ? 'is-full' : ''}" data-rsm-sid="${s.id}">
            <span class="rsm-slot-time font-mono">${escapeHtml(s.slot_label)}</span>
            ${badge}
          </button>
        `;
      }).join('');
      elSlotGrid.querySelectorAll('[data-rsm-sid]').forEach(btn => {
        btn.onclick = () => {
          const sid = Number(btn.dataset.rsmSid);
          const found = local.slots.find(x => x.id === sid);
          if (!found) return;
          local.selectedSlotId = found.id;
          local.selectedSlot = found;
          if (isConvertingNormal && !local.userEditedDesc && found.note_template) {
            elDesc.value = found.note_template;
          }
          renderSlots();
          renderLabTimePills();
          renderSiblings();
          renderTargetConflictBanner();
          syncSaveButtonState();
        };
      });
    }

    elCln.onchange = () => {
      local.cln = elCln.value;
      local.selectedSlotId = null;
      loadSlotsForTarget();
    };
    elDate.onchange = () => {
      local.date = elDate.value;
      loadSlotsForTarget();
    };
    backdrop.querySelectorAll('[data-rsm-off]').forEach(btn => {
      btn.onclick = async () => {
        const off = Number(btn.dataset.rsmOff);
        try {
          const res = await api(`/api/master/next-workday?offsetDays=${off}`);
          if (res?.date) {
            local.date = res.date;
            elDate.value = res.date;
            elDate.dispatchEvent(new Event('change', { bubbles: true }));
          }
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    elLabSearch.addEventListener('input', () => {
      clearTimeout(labSearchTimer);
      const q = elLabSearch.value.trim();
      if (!q) {
        elLabResults.classList.add('hidden');
        return;
      }
      labSearchTimer = setTimeout(async () => {
        try {
          const res = await api(`/api/master/lab?q=${encodeURIComponent(q)}`);
          renderLabDropdown(res.items || []);
        } catch {
          elLabResults.classList.add('hidden');
        }
      }, 180);
    });

    elLabSearch.addEventListener('keydown', async (e) => {
      const isOpen = !elLabResults.classList.contains('hidden');
      if (e.key === 'ArrowDown' && isOpen && local.labDropdownItems.length) {
        e.preventDefault();
        const max = Math.min(20, local.labDropdownItems.length);
        local.labActiveIdx = (local.labActiveIdx + 1) % max;
        elLabResults.querySelectorAll('[data-lidx]').forEach((el, i) => el.classList.toggle('is-active', i === local.labActiveIdx));
        return;
      }
      if (e.key === 'ArrowUp' && isOpen && local.labDropdownItems.length) {
        e.preventDefault();
        const max = Math.min(20, local.labDropdownItems.length);
        local.labActiveIdx = (local.labActiveIdx - 1 + max) % max;
        elLabResults.querySelectorAll('[data-lidx]').forEach((el, i) => el.classList.toggle('is-active', i === local.labActiveIdx));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (isOpen && local.labDropdownItems[local.labActiveIdx]) {
          addNewLabItem(local.labDropdownItems[local.labActiveIdx]);
          return;
        }
        const q = elLabSearch.value.trim();
        const res = await api(`/api/master/lab?q=${encodeURIComponent(q)}`);
        const items = res.items || [];
        const qLow = q.toLowerCase();
        const exact = q ? items.find(i =>
          String(i.name || '').trim().toLowerCase() === qLow ||
          String(i.code || '').trim().toLowerCase() === qLow ||
          String(i.oappCln || '').trim().toLowerCase() === qLow
        ) : null;
        if (exact) addNewLabItem(exact);
        else renderLabDropdown(items);
      }
    });

    elSave.onclick = async () => {
      if (local.saving) return;
      if (!local.isWorkday) {
        showToast('ไม่สามารถย้ายนัดไปวันหยุดได้', 'error');
        return;
      }
      if (!local.selectedSlotId) {
        showToast('กรุณาเลือกช่วงเวลา Slot', 'warning');
        return;
      }
      if (local.hasBlockingConflict) {
        showToast(local.blockingConflictMsg || 'พบรายการนัดซ้ำในวันปลายทาง ไม่สามารถย้ายนัดได้', 'error');
        return;
      }
      if (local.timeOverlaps?.length > 0) {
        const ovList = local.timeOverlaps.map(a => `${a.clinicName || a.cln} (${a.futimeText || '-'})`).join(', ');
        if (!confirm(`⚠ เวลาชนกับนัดคลินิกอื่น (${ovList}) ในวันที่ ${formatThaiDate(local.date)} ยืนยันดำเนินการต่อหรือไม่?`)) {
          return;
        }
      }
      if (local.selectedSlot?.status === 'full') {
        if (!confirm(`Slot ${local.selectedSlot.slot_label} เต็มโควต้าแล้ว (${local.selectedSlot.booked}/${local.selectedSlot.max_quota}) ยืนยันย้ายนัดเกินโควต้าหรือไม่?`)) {
          return;
        }
      }

      local.saving = true;
      elSave.disabled = true;
      elSave.textContent = 'กำลังบันทึก...';
      try {
        const res = await api(`/api/oapp/${Number(oappId)}/reschedule`, {
          method: 'POST',
          body: {
            cln: local.cln,
            fudate: local.date,
            slot_id: local.selectedSlotId,
            dscrptn: elDesc.value.trim(),
            labTime: local.labTime,
            moveSiblingIds: local.siblings.filter(s => s.action === 'move').map(s => s.id),
            deleteSiblingIds: local.siblings.filter(s => s.action === 'delete').map(s => s.id),
            addLabItems: local.addedLabs.map(x => ({
              code: x.code,
              name: x.name,
              futime: local.labTime,
              dscrptn: x.name,
            })),
            scopeCln,
            actorDct,
          },
        });
        showToast(isConvertingNormal ? 'ย้ายนัดปกติเป็นนัด Slot เรียบร้อยแล้ว' : 'ย้ายนัดหมายเรียบร้อยแล้ว', 'success');
        cleanup({
          rescheduled: true,
          id: res.id || Number(oappId),
          printAfter: Boolean(elChkPrint.checked),
          newDate: local.date,
          newCln: local.cln,
        });
      } catch (err) {
        showToast(err.message || 'ย้ายนัดไม่สำเร็จ', 'error');
        local.saving = false;
        elSave.textContent = saveBtnLabel;
        syncSaveButtonState();
      }
    };

    backdrop.querySelector('#rsm-close').onclick = () => cleanup({ rescheduled: false });
    backdrop.querySelector('#rsm-cancel').onclick = () => cleanup({ rescheduled: false });
    backdrop.onclick = (e) => {
      if (e.target === backdrop) cleanup({ rescheduled: false });
      else if (!elLabSearch.contains(e.target) && !elLabResults.contains(e.target)) {
        elLabResults.classList.add('hidden');
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(backdrop);

    renderSiblings();
    renderAddedLabs();
    await loadSlotsForTarget();
  });
}
