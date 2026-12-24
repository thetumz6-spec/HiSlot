import { api, escapeHtml, formatThaiDate, showToast } from '../api.js';

function getItemTypeMeta(itemType, isSlot, isHiSlotPrep = false) {
  if (!isSlot && !isHiSlotPrep) {
    return { label: 'นัดปกติ (ไม่ใช่ระบบ Slot)', cls: 'badge-warning' };
  }
  const suffix = isSlot ? 'Slot' : 'HiSlot';
  if (itemType === 'LAB') return { label: `นัด LAB (${suffix})`, cls: 'badge-warning' };
  if (itemType === 'XRAY') return { label: `นัด X-RAY (${suffix})`, cls: 'badge-indigo' };
  if (itemType === 'PRCD') return { label: `นัดหัตถการ (${suffix})`, cls: 'badge-violet' };
  return { label: 'นัดคลินิก (Slot)', cls: 'badge-success' };
}

function getStatusBadge(ap) {
  if (Number(ap.fuok) === 1) return '<span class="badge badge-neutral">มาตามนัด</span>';
  if (ap.isPastDate) return '<span class="badge badge-danger">ไม่มาตามนัด</span>';
  if (ap.isSlot) return '<span class="badge badge-success">นัด Slot</span>';
  return '<span class="badge badge-warning">นัดปกติ</span>';
}

function getSiblingTypeBadge(itemType) {
  if (itemType === 'LAB') return '<span class="badge badge-warning">LAB</span>';
  if (itemType === 'XRAY') return '<span class="badge badge-indigo">X-RAY</span>';
  if (itemType === 'PRCD') return '<span class="badge badge-violet">หัตถการ</span>';
  if (itemType === 'CLINIC') return '<span class="badge badge-primary">คลินิกอื่น</span>';
  return '<span class="badge badge-neutral">อื่นๆ</span>';
}

/**
 * Open a confirmation modal displaying full appointment details before deleting.
 * Enforces Slot-only deletion both visually and via backend API.
 *
 * @param {object} opts
 * @param {number} opts.oappId - oapp.id to delete
 * @param {string} [opts.scopeCln] - clinic scope when locked via GET param
 * @param {string} [opts.actorDct] - actor dct code for audit log
 * @param {boolean} [opts.defaultDeleteSiblings=false] - whether sibling LAB/XRAY/PRCD checkbox starts checked
 * @returns {Promise<{ deleted: boolean, deletedSiblings?: number }>}
 */
export function openDeleteOappModal({
  oappId,
  scopeCln = '',
  actorDct = '',
  defaultDeleteSiblings = false,
} = {}) {
  return new Promise((resolve) => {
    const id = Number(oappId);
    if (!Number.isInteger(id) || id <= 0) {
      showToast('รหัสรายการนัดไม่ถูกต้อง', 'error');
      resolve({ deleted: false });
      return;
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'del-oapp-modal-title');

    backdrop.innerHTML = `
      <div class="modal-box del-oapp-modal">
        <div class="modal-header del-oapp-header">
          <div class="del-oapp-title-wrap">
            <span class="del-oapp-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </span>
            <div>
              <h3 id="del-oapp-modal-title" class="card-title" style="margin:0;">ยืนยันการลบนัดหมาย</h3>
              <div class="text-sm text-muted">ตรวจสอบข้อมูลรายการนัดก่อนยืนยันการลบ</div>
            </div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="del-oapp-close" aria-label="ปิด">&times;</button>
        </div>
        <div class="modal-body" id="del-oapp-body">
          <div class="text-muted text-sm" style="padding:1.25rem 0; text-align:center;">
            กำลังโหลดข้อมูลรายการนัด #${escapeHtml(id)}...
          </div>
        </div>
        <div class="modal-footer" id="del-oapp-footer">
          <button type="button" class="btn btn-outline" id="del-oapp-cancel">ยกเลิก</button>
          <button type="button" class="btn btn-danger" id="del-oapp-confirm" disabled>ยืนยันลบนัดนี้</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const bodyEl = backdrop.querySelector('#del-oapp-body');
    const btnClose = backdrop.querySelector('#del-oapp-close');
    const btnCancel = backdrop.querySelector('#del-oapp-cancel');
    const btnConfirm = backdrop.querySelector('#del-oapp-confirm');

    let isBusy = false;
    let isClosed = false;

    const closeModal = (result = { deleted: false }) => {
      if (isClosed) return;
      isClosed = true;
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
      resolve(result);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isBusy) {
        closeModal({ deleted: false });
      }
    };
    document.addEventListener('keydown', onKeyDown);

    btnClose.onclick = () => { if (!isBusy) closeModal({ deleted: false }); };
    btnCancel.onclick = () => { if (!isBusy) closeModal({ deleted: false }); };
    backdrop.onclick = (e) => {
      if (e.target === backdrop && !isBusy) closeModal({ deleted: false });
    };

    // Load exact appointment details from backend
    const infoQs = new URLSearchParams();
    if (scopeCln) infoQs.set('scopeCln', scopeCln);
    const infoUrl = `/api/oapp/${id}/delete-info${infoQs.toString() ? `?${infoQs.toString()}` : ''}`;

    api(infoUrl)
      .then((res) => {
        if (isClosed) return;
        const ap = res.appointment;
        const siblings = res.siblings || [];
        const canDelete = Boolean(res.canDelete);
        const typeMeta = getItemTypeMeta(ap.itemType, ap.isSlot, ap.isHiSlotPrep);

        const patientSubParts = [];
        if (ap.sex && ap.sex !== '-') patientSubParts.push(ap.sex);
        if (ap.ageText && ap.ageText !== '-') patientSubParts.push(`อายุ ${ap.ageText}`);
        if (ap.pttypeName && ap.pttypeName !== '-') patientSubParts.push(ap.pttypeName);

        const timeDisplay = ap.slotLabel && ap.slotLabel !== ap.futimeText
          ? `${ap.slotLabel} (เวลา ${ap.futimeText} น.)`
          : (ap.slotLabel || `${ap.futimeText} น.`);

        const siblingsHtml = siblings.length > 0
          ? `
            <div class="del-oapp-siblings">
              <label class="del-oapp-siblings-toggle">
                <input type="checkbox" id="del-oapp-chk-siblings" ${defaultDeleteSiblings ? 'checked' : ''} ${canDelete ? '' : 'disabled'}>
                <span>ลบนัดเตรียมตรวจที่ผูกกับ Slot นี้ร่วมด้วย (${siblings.length} รายการ)</span>
              </label>
              <ul class="del-oapp-siblings-list">
                ${siblings.map(s => `
                  <li>
                    ${getSiblingTypeBadge(s.itemType)}
                    <span class="del-oapp-sib-desc">${escapeHtml(s.dscrptn || s.cln)}</span>
                    <span class="font-mono text-muted text-sm">${escapeHtml(s.futimeText)} น.</span>
                  </li>
                `).join('')}
              </ul>
            </div>
          `
          : '';

        const alertHtml = canDelete
          ? `
            <div class="alert alert-danger del-oapp-alert">
              <strong>คำเตือน:</strong> เมื่อยืนยันลบแล้ว รายการนัดนี้จะถูกลบออกจากระบบทันทีและไม่สามารถกู้คืนได้
            </div>
          `
          : `
            <div class="alert alert-warning del-oapp-alert">
              <strong>ไม่สามารถลบรายการนัดนี้ได้:</strong> ${escapeHtml(res.blockReason || 'ลบได้เฉพาะรายการนัดที่เป็นระบบ Slot เท่านั้น')}
            </div>
          `;

        bodyEl.innerHTML = `
          ${alertHtml}
          <div class="del-oapp-card">
            <div class="del-oapp-patient-bar">
              <div>
                <div class="del-oapp-patient-name">
                  <span class="font-mono del-oapp-hn">HN ${escapeHtml(ap.hn)}</span>
                  <strong>${escapeHtml(ap.patientName)}</strong>
                </div>
                ${patientSubParts.length ? `<div class="text-sm text-muted">${escapeHtml(patientSubParts.join(' • '))}</div>` : ''}
              </div>
              <div class="del-oapp-badges">
                <span class="badge ${typeMeta.cls}">${escapeHtml(typeMeta.label)}</span>
                <span class="font-mono text-muted text-sm">#${escapeHtml(ap.id)}</span>
              </div>
            </div>

            <div class="del-oapp-grid">
              <div class="del-oapp-field">
                <div class="del-oapp-label">วันที่นัด</div>
                <div class="del-oapp-value">
                  <strong>${escapeHtml(formatThaiDate(ap.fudate, true))}</strong>
                  ${ap.isPastDate ? '<span class="badge badge-danger" style="margin-left:0.35rem;">เลยวันนัด</span>' : ''}
                </div>
              </div>
              <div class="del-oapp-field">
                <div class="del-oapp-label">ช่วงเวลา Slot</div>
                <div class="del-oapp-value">
                  <span class="badge badge-primary">${escapeHtml(timeDisplay)}</span>
                </div>
              </div>
              <div class="del-oapp-field">
                <div class="del-oapp-label">คลินิก / รายการตรวจ</div>
                <div class="del-oapp-value">
                  <strong>${escapeHtml(ap.clinicName)}</strong>
                  <span class="font-mono text-muted text-sm">(${escapeHtml(ap.cln)})</span>
                </div>
              </div>
              <div class="del-oapp-field">
                <div class="del-oapp-label">ผู้นัด / แพทย์</div>
                <div class="del-oapp-value" title="${escapeHtml(ap.dctFullTitle || ap.dct || '-')}">
                  ${escapeHtml(ap.dctFullTitle || ap.dctName || '-')}
                </div>
              </div>
              <div class="del-oapp-field">
                <div class="del-oapp-label">สถานะ</div>
                <div class="del-oapp-value">${getStatusBadge(ap)}</div>
              </div>
              <div class="del-oapp-field del-oapp-field-full">
                <div class="del-oapp-label">หมายเหตุ (dscrptn)</div>
                <div class="del-oapp-value del-oapp-note">${escapeHtml(ap.dscrptn || '-')}</div>
              </div>
            </div>
          </div>
          ${siblingsHtml}
        `;

        if (!canDelete) {
          btnConfirm.style.display = 'none';
          btnCancel.textContent = 'ปิด';
          return;
        }

        btnConfirm.disabled = false;
        btnConfirm.onclick = async () => {
          if (isBusy) return;
          isBusy = true;
          btnConfirm.disabled = true;
          btnCancel.disabled = true;
          btnClose.disabled = true;
          const origText = btnConfirm.textContent;
          btnConfirm.textContent = 'กำลังลบนัด...';

          try {
            const delQs = new URLSearchParams();
            if (scopeCln) delQs.set('scopeCln', scopeCln);
            if (actorDct) delQs.set('actorDct', actorDct);
            const chkSib = backdrop.querySelector('#del-oapp-chk-siblings');
            if (chkSib && chkSib.checked) {
              delQs.set('siblings', '1');
            }
            const qsStr = delQs.toString() ? `?${delQs.toString()}` : '';
            const delRes = await api(`/api/oapp/${id}${qsStr}`, { method: 'DELETE' });
            const sibCount = Number(delRes?.deletedSiblings || 0);
            showToast(
              sibCount > 0
                ? `ลบนัด Slot และรายการเตรียมตรวจ (${sibCount} รายการ) เรียบร้อยแล้ว`
                : 'ลบนัด Slot เรียบร้อยแล้ว',
              'success'
            );
            isBusy = false;
            closeModal({ deleted: true, deletedSiblings: sibCount });
          } catch (err) {
            isBusy = false;
            btnConfirm.disabled = false;
            btnCancel.disabled = false;
            btnClose.disabled = false;
            btnConfirm.textContent = origText;
            showToast(err.message || 'ไม่สามารถลบนัดได้', 'error');
          }
        };
      })
      .catch((err) => {
        if (isClosed) return;
        bodyEl.innerHTML = `
          <div class="alert alert-danger" style="margin:0;">
            ไม่สามารถโหลดข้อมูลรายการนัดได้: ${escapeHtml(err.message || 'เกิดข้อผิดพลาด')}
          </div>
        `;
        btnConfirm.style.display = 'none';
        btnCancel.textContent = 'ปิด';
      });
  });
}
