import { escapeHtml } from '../api.js';

export const CLINIC_STORAGE_KEY = 'hislot_selected_cln';
export const DASH_CLINIC_STORAGE_KEY = 'hislot_dash_cln';

/**
 * Retrieve remembered clinic code if it still exists in active Slot clinics.
 */
export function getSavedClinic(clinics = [], { allowAll = false, preferDash = false } = {}) {
  const keys = preferDash
    ? [DASH_CLINIC_STORAGE_KEY, CLINIC_STORAGE_KEY]
    : [CLINIC_STORAGE_KEY, DASH_CLINIC_STORAGE_KEY];

  for (const key of keys) {
    let raw = '';
    try {
      raw = String(localStorage.getItem(key) || '').trim();
    } catch {
      raw = '';
    }
    if (!raw) continue;
    if (allowAll && raw === 'ALL') return 'ALL';
    const match = clinics.find(c => c.cln === raw || c.oapp_cln_code === raw);
    if (match) return match.cln;
  }
  return '';
}

/**
 * Persist clinic selection to localStorage.
 */
export function saveSelectedClinic(clnCode, { syncDash = true } = {}) {
  const val = String(clnCode || '').trim();
  if (!val) return;
  try {
    if (val === 'ALL') {
      localStorage.setItem(DASH_CLINIC_STORAGE_KEY, 'ALL');
      return;
    }
    localStorage.setItem(CLINIC_STORAGE_KEY, val);
    if (syncDash) {
      localStorage.setItem(DASH_CLINIC_STORAGE_KEY, val);
    }
  } catch {
    // ignore storage quota/privacy errors
  }
}

/**
 * Mandatory first-time Clinic Picker Modal.
 * Cannot be dismissed until the user selects a clinic.
 *
 * @param {Array<{cln: string, clinic_name: string}>} clinics
 * @param {object} [opts]
 * @param {boolean} [opts.allowAll=false]
 * @param {string} [opts.title]
 * @param {string} [opts.subtitle]
 * @returns {Promise<string>} selected clinic code (or 'ALL' if allowAll)
 */
export function openRequireClinicModal(clinics = [], {
  allowAll = false,
  title = 'กรุณาเลือกคลินิกที่ใช้งานก่อนเริ่มต้น',
  subtitle = 'ระบบจะจำคลินิกที่คุณเลือกไว้สำหรับการใช้งานครั้งต่อไป และสามารถเปลี่ยนคลินิกได้ตลอดเวลา',
} = {}) {
  return new Promise((resolve) => {
    if (!clinics.length) {
      resolve(allowAll ? 'ALL' : '');
      return;
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop clinic-pick-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'clinic-pick-title');

    const showSearch = clinics.length >= 6;

    backdrop.innerHTML = `
      <div class="modal-box clinic-pick-modal">
        <div class="modal-header clinic-pick-header">
          <div class="clinic-pick-title-wrap">
            <span class="clinic-pick-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 21h18"></path>
                <path d="M5 21V7l8-4v18"></path>
                <path d="M19 21V11l-6-4"></path>
                <path d="M9 9v.01"></path>
                <path d="M9 12v.01"></path>
                <path d="M9 15v.01"></path>
                <path d="M9 18v.01"></path>
              </svg>
            </span>
            <div>
              <h3 id="clinic-pick-title" class="card-title" style="margin:0;">${escapeHtml(title)}</h3>
              <div class="text-sm text-muted" style="margin-top:0.15rem;">${escapeHtml(subtitle)}</div>
            </div>
          </div>
        </div>
        <div class="modal-body clinic-pick-body">
          ${showSearch ? `
            <div class="clinic-pick-search-wrap">
              <input type="text" id="clinic-pick-search" class="form-control" placeholder="ค้นหารหัสหรือชื่อคลินิก..." autocomplete="off">
            </div>
          ` : ''}
          <div class="clinic-pick-grid" id="clinic-pick-grid"></div>
          ${allowAll ? `
            <div class="clinic-pick-all-wrap">
              <button type="button" class="btn btn-outline clinic-pick-all-btn" data-pick-cln="ALL">
                แสดงทุกคลินิก (รวมทั้งหมด)
              </button>
            </div>
          ` : ''}
        </div>
        <div class="modal-footer clinic-pick-footer">
          <span class="text-sm text-muted">* จำเป็นต้องเลือกคลินิกอย่างน้อย 1 คลินิกก่อนเข้าใช้งาน</span>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const gridEl = backdrop.querySelector('#clinic-pick-grid');
    const searchEl = backdrop.querySelector('#clinic-pick-search');

    const pick = (code) => {
      backdrop.remove();
      resolve(code);
    };

    const renderList = (keyword = '') => {
      const q = String(keyword || '').trim().toLowerCase();
      const filtered = clinics.filter(c =>
        !q ||
        String(c.cln || '').toLowerCase().includes(q) ||
        String(c.clinic_name || '').toLowerCase().includes(q)
      );

      if (!filtered.length) {
        gridEl.innerHTML = '<div class="text-muted text-sm" style="grid-column:1/-1; padding:1rem; text-align:center;">ไม่พบคลินิกที่ตรงกับคำค้นหา</div>';
        return;
      }

      gridEl.innerHTML = filtered.map(c => `
        <button type="button" class="clinic-pick-item" data-pick-cln="${escapeHtml(c.cln)}">
          <span class="clinic-pick-code font-mono">${escapeHtml(c.cln)}</span>
          <span class="clinic-pick-name">${escapeHtml(c.clinic_name)}</span>
          <span class="clinic-pick-arrow" aria-hidden="true">→</span>
        </button>
      `).join('');

      gridEl.querySelectorAll('[data-pick-cln]').forEach(btn => {
        btn.onclick = () => pick(btn.dataset.pickCln);
      });
    };

    renderList('');

    const allBtn = backdrop.querySelector('.clinic-pick-all-btn');
    if (allBtn) {
      allBtn.onclick = () => pick('ALL');
    }

    if (searchEl) {
      searchEl.oninput = () => renderList(searchEl.value);
      setTimeout(() => searchEl.focus(), 50);
    }
  });
}
