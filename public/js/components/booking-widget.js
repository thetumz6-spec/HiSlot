import {
  api,
  formatThaiDate,
  escapeHtml,
  showToast,
  encodeClinicPreview,
  getAppointmentRowClass,
  attach24hTimeInputs,
  normalize24hTime,
  THAI_MONTHS_FULL,
  THAI_MONTHS_SHORT,
  renderSlotBlocksHtml,
  renderSlotLegendHtml,
  attachDragScroll,
} from '../api.js';
import { attachEnterFocus } from '../enter-focus.js';
import { openA5PrintModal } from './a5-print.js';
import { openDeleteOappModal } from './delete-oapp-modal.js';
import { openRescheduleOappModal } from './reschedule-modal.js';
import { openLabHistoryModal } from './lab-history-modal.js';
import { getSavedClinic, saveSelectedClinic, openRequireClinicModal } from './clinic-picker-modal.js';
import { attachThaiDatePickers } from './thai-datepicker.js';
import { startGuidedTour, getBookingSteps } from './guided-tour.js';

const ALL_LAB_TIMES = ['06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00'];
const PRINT_AFTER_STORAGE_KEY = 'hislot_print_after_save';
const DAY_VIEW_MODE_STORAGE_KEY = 'hislot_day_view_mode';

function getSavedDayViewMode() {
  try {
    const val = localStorage.getItem(DAY_VIEW_MODE_STORAGE_KEY);
    return val === 'slot_only' ? 'slot_only' : 'all';
  } catch {
    return 'all';
  }
}

function saveDayViewMode(mode) {
  try {
    localStorage.setItem(DAY_VIEW_MODE_STORAGE_KEY, mode === 'slot_only' ? 'slot_only' : 'all');
  } catch { /* ignore storage errors */ }
}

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

// Short 1-digit clinic shortcuts (0-9) matching hi.cln
const SHORT_CLINIC_MAP = {
  '0': { cln: '00100', name: 'รายละเอียดเพิ่มเติม / อื่นๆ', kind: 'CLINIC' },
  '1': { cln: '10100', name: 'คลินิกตรวจโรคทั่วไป', kind: 'CLINIC' },
  '2': { cln: '20100', name: 'หัตถการ / ER (2+รหัส)', kind: 'PRCD' },
  '3': { cln: '30100', name: 'ห้องผ่าตัด', kind: 'CLINIC' },
  '4': { cln: '40100', name: 'คลินิกทันตกรรม', kind: 'CLINIC' },
  '5': { cln: '50100', name: 'ส่งเสริมสุขภาพ', kind: 'CLINIC' },
  '6': { cln: '60100', name: 'คลินิกวัณโรค (TB)', kind: 'CLINIC' },
  '7': { cln: '70100', name: 'คลินิกชันสูตร (LAB)', kind: 'LAB' },
  '8': { cln: '80100', name: 'คลินิกเอกซเรย์ (X-RAY)', kind: 'XRAY' },
  '9': { cln: '90100', name: 'คลินิกเบาหวาน-ความดัน', kind: 'CLINIC' },
};

function subtractMinutes(hhmm, mins) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '08:00';
  let total = Number(m[1]) * 60 + Number(m[2]) - Number(mins || 0);
  if (total < 0) total = 0;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function getTodayYmdLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function calcAppointmentDayDiff(fromYmd, toYmd) {
  const f = String(fromYmd || '').slice(0, 10);
  const t = String(toYmd || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const [fy, fm, fd] = f.split('-').map(Number);
  const [ty, tm, td] = t.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

function formatDayDiffBreakdown(diff) {
  if (diff === null || diff === undefined) return { main: '', sub: '', tone: 'future' };
  if (diff === 0) return { main: 'วันนี้', sub: '0 วัน', tone: 'today' };
  if (diff < 0) {
    const abs = Math.abs(diff);
    return { main: `ผ่านมา ${abs} วัน`, sub: '', tone: 'past' };
  }
  let sub = '';
  if (diff >= 30) {
    const months = Math.floor(diff / 30);
    const rem = diff % 30;
    sub = rem > 0 ? `${months} เดือน ${rem} วัน` : `${months} เดือน`;
  } else if (diff >= 7) {
    const weeks = Math.floor(diff / 7);
    const rem = diff % 7;
    sub = rem > 0 ? `${weeks} สัปดาห์ ${rem} วัน` : `${weeks} สัปดาห์`;
  }
  return { main: `${diff} วัน`, sub, tone: 'future' };
}

function shiftMonthStr(ym, deltaMonths) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1 + deltaMonths, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function detectClinicKind(code) {
  const s = String(code || '').trim();
  if (s === '7' || s.startsWith('7')) return 'LAB';
  if (s === '8' || s.startsWith('8')) return 'XRAY';
  if (s === '2' || s.startsWith('2')) return 'PRCD';
  return 'CLINIC';
}

export async function mountBookingWidget(container, options = {}) {
  const {
    legacyMode = false,
    initialVn = '',
    initialHn = '',
    initialCln = '',
    initialDct = '',
    currentUser = null,
    defaultDctFormat = '4',
  } = options;

  const isAdmin = Boolean(currentUser?.isAdmin);
  const hasPassedPatient = Boolean(String(initialHn || '').trim()) || Boolean(String(initialVn || '').trim());
  const lockHn = hasPassedPatient;
  const lockVn = hasPassedPatient;
  const lockCln = Boolean(String(initialCln || '').trim());
  const lockDct = Boolean(String(initialDct || '').trim());
  const hideAllPatientInputs = hasPassedPatient;

  // Guard: If opened via GET with a `cln` that is NOT enabled for Slot Time -> display notice page immediately
  if (lockCln) {
    try {
      const [slotRes, allRes] = await Promise.all([
        api('/api/master/slot-clinics'),
        api('/api/master/all-his-clinics'),
      ]);
      const enabledClinics = slotRes.clinics || [];
      const incoming = String(initialCln || '').trim();
      const matchedActive = enabledClinics.find(c =>
        c.cln === incoming || (incoming.length === 1 && c.oapp_cln_code === incoming)
      );

      if (!matchedActive) {
        const hisList = allRes.clinics || [];
        const hisMatch = hisList.find(c =>
          String(c.cln || '').trim() === incoming ||
          (incoming.length === 1 && String(c.cln || '').trim().startsWith(incoming))
        );
        const clinicDisplay = hisMatch
          ? `${hisMatch.cln} - ${(hisMatch.dspname || hisMatch.namecln || '').trim()}`
          : incoming;

        container.innerHTML = `
          <div style="min-height:calc(100vh - var(--topbar-h) - 3rem); display:flex; align-items:center; justify-content:center; padding:1.5rem;">
            <div class="card" style="max-width:560px; width:100%; text-align:center; border-top:4px solid var(--warning); box-shadow:var(--shadow-lg);">
              <div class="card-body" style="padding:2.25rem 2rem;">
                <div style="width:68px; height:68px; margin:0 auto 1.1rem; border-radius:50%; background:#fef3c7; color:#d97706; display:flex; align-items:center; justify-content:center;">
                  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="12" y1="8" x2="12" y2="12"></line>
                    <line x1="12" y1="16" x2="12.01" y2="16"></line>
                  </svg>
                </div>
                <h2 style="margin:0; font-size:1.45rem; font-weight:800; color:var(--text-primary);">
                  ยังไม่ได้เปิดใช้งานแบบ SLOT TIME
                </h2>
                <p style="margin:0.55rem 0 1.4rem; font-size:1.05rem; color:var(--text-secondary); font-weight:600;">
                  กรุณาติดต่อผู้ดูแลระบบ
                </p>

                <div style="background:#f8fafc; border:1px solid var(--border); border-radius:10px; padding:0.9rem 1.1rem; text-align:left; font-size:0.9rem;">
                  <div class="flex justify-between" style="padding:0.25rem 0; border-bottom:1px solid #f1f5f9;">
                    <span class="text-muted">คลินิกที่ส่งมา (cln):</span>
                    <strong class="font-mono" style="color:var(--text-primary);">${escapeHtml(clinicDisplay)}</strong>
                  </div>
                  ${initialHn ? `
                    <div class="flex justify-between" style="padding:0.25rem 0; border-bottom:1px solid #f1f5f9;">
                      <span class="text-muted">HN:</span>
                      <strong class="font-mono">${escapeHtml(initialHn)}</strong>
                    </div>
                  ` : ''}
                  ${initialVn ? `
                    <div class="flex justify-between" style="padding:0.25rem 0;">
                      <span class="text-muted">VN:</span>
                      <strong class="font-mono">${escapeHtml(initialVn)}</strong>
                    </div>
                  ` : ''}
                </div>

                <div class="flex justify-center gap-2 mt-3" style="justify-content:center; margin-top:1.35rem;">
                  <a href="/login" class="btn btn-primary">เข้าสู่ระบบผู้ดูแล (Admin)</a>
                  <button type="button" class="btn btn-outline" id="btn-close-window">ปิดหน้าต่าง</button>
                </div>
              </div>
            </div>
          </div>
        `;
        const closeBtn = container.querySelector('#btn-close-window');
        if (closeBtn) closeBtn.onclick = () => window.close();
        return;
      }
    } catch (err) {
      showToast(`ตรวจสอบสถานะคลินิกไม่สำเร็จ: ${err.message}`, 'error');
    }
  }

  const todayYmd = getTodayYmdLocal();
  const initialStartMonth = todayYmd.slice(0, 7);

  const state = {
    clinics: [],
    allHisClinics: [],
    allowOtherClinicBooking: false,
    patient: null,
    patientAppointments: [],
    patientAllAppointments: [], // upcoming + past 3 months
    visit: null,
    selectedCln: '',
    initialOwnCln: '',
    resolvedClinicLabel: initialCln || '',
    resolvedDctText: initialDct || '',
    resolvedDctTitle: initialDct || '',
    dctResolveCache: new Map(),
    selectedDate: '',
    calStartMonth: initialStartMonth,
    calQuarterOffset: 0,
    calData: null,
    availability: null,
    dayPatients: [],
    dayPtsPage: 1,
    dayPtsPageSize: 25,
    filterSlotId: null, // null = แสดงนัดทั้งหมด (default); number = เฉพาะรายชื่อใน Slot ที่คลิก
    showDayPatients: true,
    selectedSlot: null,
    includeMainSlot: true,
    selectedDoctor: null,
    dctFormat: defaultDctFormat || '4',
    // Unified Staging Basket items added via Smart Combobox (other clinics, LAB, XRAY, PRCD)
    // Each item: { uid, kind: 'OTHER_CLINIC'|'LAB'|'XRAY'|'PRCD', cln, oappCln, code, name, futime, dscrptn }
    basketItems: [],
    // Active entry state in Smart Combobox
    entryClinic: null, // { cln, name, kind, oappCln }
    entrySubItem: null, // { code, oappCln, name }
    entryLabTime: '07:00',
    entryLabFasting: 'fasting',
    labRoutinesCache: null,
    userEditedDesc: false,
    upcomingTable: null,
    upcomingPageSize: 25,
    upcomingScope: 'all', // 'all' | 'clinic'
    upcomingTimeRange: 'past3m', // 'upcoming' | 'past3m'
    dayViewMode: getSavedDayViewMode(), // 'all' | 'slot_only'
    mockDayData: isAdmin && new URLSearchParams(window.location.search).get('mock') === '1',
    selectedBasketKey: null, // 'main' | String(uid)
  };

  container.innerHTML = `
    <div id="bw-root" class="cockpit-root" data-enter-scope>
      <!-- ================= TOP FULL-WIDTH PATIENT STRIP ================= -->
      ${hideAllPatientInputs ? `
        <input id="bw-hn" type="hidden" value="${escapeHtml(initialHn)}">
        <input id="bw-vn" type="hidden" value="${escapeHtml(initialVn)}">
        <input id="bw-cln" type="hidden" value="${escapeHtml(initialCln)}">
        <div id="bw-patient-card" class="cockpit-patient-wrap">
          <div class="patient-banner compact">
            <div class="text-sm" style="color:#cbd5e1;">กำลังโหลดข้อมูลผู้ป่วย (HN ${escapeHtml(initialHn || '-')} / VN ${escapeHtml(initialVn || '-')})...</div>
          </div>
        </div>
      ` : `
        <div class="card cockpit-lookup-card">
          <div class="card-body" style="padding:0.55rem 0.85rem;">
            <input id="bw-cln" type="hidden" value="${escapeHtml(initialCln)}">
            <div class="grid grid-3" style="align-items:end; gap:0.55rem;">
              <div class="form-group">
                <label class="form-label">HN ผู้ป่วย</label>
                <input id="bw-hn" class="form-control font-mono" placeholder="กรอก HN" value="${escapeHtml(initialHn)}" data-enter-trigger="#bw-btn-lookup" autocomplete="off">
              </div>
              <div class="form-group">
                <label class="form-label">VN</label>
                <input id="bw-vn" class="form-control font-mono" placeholder="ดึงอัตโนมัติจาก Visit ล่าสุด" value="${escapeHtml(initialVn)}" readonly tabindex="-1" data-enter-skip="1" style="background:#f8fafc; cursor:default;" autocomplete="off">
              </div>
              <div class="form-group">
                <button id="bw-btn-lookup" type="button" class="btn btn-primary" style="width:100%;">ค้นหาผู้ป่วย (Enter)</button>
              </div>
            </div>
            <div id="bw-patient-card" class="mt-2 hidden"></div>
          </div>
        </div>
      `}

      <!-- ================= CLINIC SELECTOR CARD (ACTIVE SLOT CLINICS FROM SETTINGS) ================= -->
      ${!lockCln ? `
        <div class="card cockpit-clinic-card" id="bw-clinic-card">
          <div class="cockpit-clinic-card-inner">
            <div class="cockpit-clinic-head">
              <span class="cockpit-clinic-title">คลินิกนัด</span>
              <span class="badge badge-primary" id="bw-clinic-count">0 คลินิก</span>
            </div>
            <div class="cockpit-clinic-grid" id="bw-clinic-grid" role="radiogroup" aria-label="เลือกคลินิกนัด">
              <span class="text-sm text-muted">กำลังโหลดคลินิกที่เปิดนัด Slot...</span>
            </div>
          </div>
        </div>
      ` : ''}

      <!-- ================= SINGLE-SCREEN COCKPIT (CALENDAR LEFT + FULL-WIDTH SLOT ROW + 2-COL BOTTOM) ================= -->
      <div class="booking-cockpit">
        <!-- COL 1: 3-MONTH SELECTABLE CALENDAR -->
        <aside class="cal12-sidebar cockpit-cal">
          <div class="cal12-header">
            <div class="cal12-nav-row">
              <div class="cal12-title">ปฏิทินนัด</div>
              <div class="flex gap-1">
                <button type="button" class="btn btn-sm btn-outline" id="cal12-prev" title="ย้อน 3 เดือน">&lsaquo;</button>
                <button type="button" class="btn btn-sm btn-outline" id="cal12-today" title="กลับมา 3 เดือนปัจจุบัน">วันนี้</button>
                <button type="button" class="btn btn-sm btn-outline" id="cal12-next" title="ถัดไป 3 เดือน">&rsaquo;</button>
              </div>
            </div>

            <div class="cal3-selector" id="cal3-selector"></div>

            <div class="cal-view-mode-bar" role="group" aria-label="เลือกการแสดงนัดในปฏิทินและรายชื่อ">
              <label class="upcoming-chk-opt ${state.dayViewMode === 'all' ? 'active' : ''}" title="แสดงทั้งนัด Slot และนัดปกติ">
                <input type="checkbox" name="bw-day-view-mode" value="all" ${state.dayViewMode === 'all' ? 'checked' : ''}>
                <span id="cal-mode-lbl-all">ทั้งหมด</span>
              </label>
              <label class="upcoming-chk-opt ${state.dayViewMode === 'slot_only' ? 'active' : ''}" title="แสดงเฉพาะรายการนัดที่เป็นระบบ Slot เท่านั้น">
                <input type="checkbox" name="bw-day-view-mode" value="slot_only" ${state.dayViewMode === 'slot_only' ? 'checked' : ''}>
                <span id="cal-mode-lbl-slot">เฉพาะ Slot</span>
              </label>
            </div>

            <div class="cal12-legend">
              <div class="cal12-legend-row">
                <span class="cal12-legend-item"><i class="cal12-swatch is-avail"></i>Slot ว่าง</span>
                <span class="cal12-legend-item"><i class="cal12-swatch is-normal"></i>นัดปกติ</span>
                <span class="cal12-legend-item"><i class="cal12-swatch is-warn"></i>ใกล้เต็ม</span>
                <span class="cal12-legend-item"><i class="cal12-swatch is-full"></i>เต็ม</span>
                <span class="cal12-legend-item"><i class="cal12-swatch is-hol"></i>วันหยุด</span>
              </div>
              <div class="cal12-legend-row">
                <span class="cal12-legend-item"><i class="cal12-pin is-slot"></i>มีนัด Slot</span>
                <span class="cal12-legend-item"><i class="cal12-pin is-other"></i>นัดปกติ/อื่น</span>
                <span class="cal12-legend-item"><i class="cal12-swatch is-today"></i>วันนี้</span>
              </div>
            </div>

            <div id="bw-day-countdown" class="day-countdown-hero hidden" aria-live="polite"></div>
          </div>

          <div id="cal12-months" class="cal12-months-scroll">
            <div class="text-muted text-sm" style="padding:1rem;">กำลังโหลดปฏิทิน...</div>
          </div>
        </aside>

        <!-- RIGHT WORKSPACE: 50/50 SPLIT (LEFT = SLOT ROW + PATIENT TABLES | RIGHT = LAB/XRAY + BASKET + SAVE) -->
        <div class="cockpit-workspace-split">
          <!-- COL 2 (50%): TOP SINGLE-ROW SLOT CARDS + BOTTOM TABBED TABLES -->
          <div class="cockpit-col-mid">
            <!-- Slot Picker Card (same width as table below, 1 horizontal row) -->
            <div class="card cockpit-slots-card">
              <div class="card-header cockpit-card-head">
                <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                  <h3 class="card-title">เลือกช่วงเวลา Slot</h3>
                  <button type="button" id="bw-btn-help-guide" class="btn-hint-help" title="คู่มือการใช้งานและ Flow ระบบจัดการนัดผู้ป่วยตามเวลา (Slot Time)" aria-label="คู่มือการใช้งานระบบ">?</button>
                  ${renderSlotLegendHtml()}
                </div>
                <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                  ${isAdmin ? `
                    <label class="mock-day-toggle" title="จำลองข้อมูลผู้ป่วยใน Slot เพื่อทดสอบหน้าจอ (Admin เท่านั้น — ไม่กระทบฐานข้อมูลจริง)">
                      <input type="checkbox" id="bw-toggle-mock-day" ${state.mockDayData ? 'checked' : ''}>
                      <span>Mock</span>
                    </label>
                  ` : ''}
                  <input id="bw-fudate" type="text" data-thai-date data-block-holidays="1" class="form-control" style="width:128px; padding:0.22rem 0.45rem; font-size:0.8rem;">
                  <span id="bw-cln-encoding-badge" class="hidden"></span>
                </div>
              </div>
              <div class="card-body cockpit-slots-body">
                <div id="bw-holiday-alert" class="alert alert-danger hidden" style="margin-bottom:0.4rem; padding:0.4rem 0.65rem;"></div>
                <div id="bw-conflict-alert" class="alert hidden" style="margin-bottom:0.4rem; padding:0.4rem 0.65rem; font-size:0.84rem;"></div>

                <div id="bw-day-hero" class="day-hero-bar cockpit-day-hero">
                  <div style="min-width:0;">
                    <div id="bw-day-hero-date" class="day-hero-date">กรุณาจิ้มเลือกวันที่จากปฏิทินด้านซ้าย</div>
                    <div id="bw-day-hero-sub" class="text-sm text-muted">คลิกที่ Slot เพื่อเลือกเวลาและดูรายชื่อคนไข้ใน Slot นั้น</div>
                  </div>
                  <div id="bw-day-mini-kpis" class="day-mini-kpis"></div>
                </div>

                <div id="bw-slot-grid" class="slot-grid cockpit-slot-row">
                  <div class="text-muted">กำลังโหลดตาราง Slot...</div>
                </div>
              </div>
            </div>

            <!-- Tabbed Multi-Table Card (Day Patients | Day Clinic Summary | Patient All Appointments) -->
            <div class="card cockpit-tables-card" id="bw-upcoming-card">
              <div class="cockpit-tab-bar">
                <button type="button" class="cockpit-tab-btn" id="bw-tab-day-clinics" data-ctab="clinics">
                  <span id="bw-day-clinics-title">สรุปนัดรายคลินิก (0)</span>
                </button>
                <button type="button" class="cockpit-tab-btn" id="bw-tab-day-pts" data-ctab="day">
                  <span id="bw-day-pts-title">รายชื่อคนไข้วันนี้ (0 ราย)</span>
                </button>
                <button type="button" class="cockpit-tab-btn active" id="bw-tab-upcoming" data-ctab="upcoming">
                  <span id="bw-upcoming-title">รายการนัดทั้งหมดของผู้ป่วย</span>
                </button>
              </div>

              <!-- Panel 1: Day Patients -->
              <div id="bw-panel-day-pts" class="cockpit-tab-panel hidden">
                <div class="cockpit-panel-toolbar">
                  <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                    <button type="button" class="btn btn-sm btn-primary" id="bw-btn-show-all-appts" title="ยกเลิกการกรองตาม Slot เพื่อแสดงคนไข้ทุกคนของวันนี้">ดูทุก Slot</button>
                    <div class="upcoming-time-checks" role="group" aria-label="กรองประเภทนัดวันนี้">
                      <label class="upcoming-chk-opt ${state.dayViewMode === 'all' ? 'active' : ''}" title="แสดงทั้งนัด Slot และนัดปกติ">
                        <input type="checkbox" name="bw-day-view-mode" value="all" ${state.dayViewMode === 'all' ? 'checked' : ''}>
                        <span id="bw-day-mode-lbl-all">ทั้งหมด</span>
                      </label>
                      <label class="upcoming-chk-opt ${state.dayViewMode === 'slot_only' ? 'active' : ''}" title="แสดงเฉพาะรายการนัดระบบ Slot">
                        <input type="checkbox" name="bw-day-view-mode" value="slot_only" ${state.dayViewMode === 'slot_only' ? 'checked' : ''}>
                        <span id="bw-day-mode-lbl-slot">เฉพาะ Slot</span>
                      </label>
                    </div>
                    <span id="bw-day-pts-counts" class="flex items-center gap-1"></span>
                    <span class="cal12-legend-item text-sm" style="font-weight:500;"><i class="cal12-dot" style="background:#fff; border:1px solid #94a3b8;"></i>นัดปกติ / มาตามนัด</span>
                    <span class="cal12-legend-item text-sm" style="font-weight:500;"><i class="cal12-dot" style="background:#dcfce7; border:1px solid #16a34a;"></i>นัด Slot</span>
                    <span class="cal12-legend-item text-sm" style="font-weight:500;"><i class="cal12-dot" style="background:#fce7f3; border:1px solid #db2777;"></i>ไม่มาตามนัด</span>
                  </div>
                  <div class="flex items-center gap-1">
                    <input id="bw-day-pts-filter" class="form-control" style="width:140px; padding:0.2rem 0.45rem; font-size:0.78rem;" placeholder="กรอง HN / ชื่อ..." data-enter-ignore="1">
                    <button type="button" class="btn btn-sm btn-outline hidden" id="bw-toggle-day-pts">ซ่อน</button>
                  </div>
                </div>
                <div id="bw-day-pts-body" class="cockpit-table-scroll"></div>
                <div id="bw-day-pts-pager" class="hidden" style="display:flex; align-items:center; justify-content:space-between; gap:0.5rem; flex-wrap:wrap; padding:0.4rem 0.65rem; border-top:1px solid var(--border); background:#f8fafc; font-size:0.78rem; flex-shrink:0;"></div>
              </div>

              <!-- Panel 2: Daily Clinic Appointment Summary -->
              <div id="bw-panel-day-clinics" class="cockpit-tab-panel hidden">
                <div class="cockpit-panel-toolbar">
                  <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                    <span id="bw-day-clinics-date-label" style="font-weight:700; color:#0f172a; font-size:0.84rem;">วันที่ -</span>
                    <span id="bw-day-clinics-badges" class="flex items-center gap-1"></span>
                  </div>
                  <div class="flex items-center gap-1">
                    <input id="bw-day-clinics-filter" class="form-control" style="width:150px; padding:0.2rem 0.45rem; font-size:0.78rem;" placeholder="กรองชื่อคลินิก..." data-enter-ignore="1">
                  </div>
                </div>
                <div id="bw-day-clinics-leaves" class="hidden" style="background:#fdf2f8; border-bottom:1.5px solid #f9a8d4; color:#b91c1c; padding:0.45rem 0.7rem; font-size:0.84rem; font-weight:700; flex-shrink:0;"></div>
                <div id="bw-day-clinics-body" class="cockpit-table-scroll"></div>
              </div>

              <!-- Panel 3: Patient's All Appointments -->
              <div id="bw-panel-upcoming" class="cockpit-tab-panel">
                <div class="cockpit-panel-toolbar">
                  <div class="upcoming-filter-bar">
                    <div class="upcoming-scope-radios" id="bw-upcoming-scope-group" role="radiogroup" aria-label="กรองคลินิก">
                      <label class="upcoming-radio-opt active">
                        <input type="radio" name="bw-upcoming-scope" value="all" checked>
                        <span id="bw-upcoming-lbl-all">นัดทั้งหมด</span>
                      </label>
                      <label class="upcoming-radio-opt">
                        <input type="radio" name="bw-upcoming-scope" value="clinic">
                        <span id="bw-upcoming-lbl-clinic">นัดคลินิกนี้</span>
                      </label>
                    </div>
                    <div class="upcoming-time-checks" id="bw-upcoming-time-group" role="group" aria-label="ช่วงเวลารายการนัด">
                      <label class="upcoming-chk-opt" title="แสดงเฉพาะรายการนัดที่ยังไม่มาถึง (ตั้งแต่วันนี้เป็นต้นไป)">
                        <input type="checkbox" name="bw-upcoming-time" value="upcoming">
                        <span id="bw-time-lbl-upcoming">นัดที่ยังไม่มาถึง</span>
                      </label>
                      <label class="upcoming-chk-opt active" title="แสดงรายการนัดที่ยังไม่มาถึง ร่วมกับนัดที่ผ่านมาแล้วภายใน 3 เดือนย้อนหลัง">
                        <input type="checkbox" name="bw-upcoming-time" value="past3m" checked>
                        <span id="bw-time-lbl-past3m">รวมผ่านมา 3 เดือนย้อนหลัง</span>
                      </label>
                    </div>
                  </div>
                  <span id="bw-upcoming-counts" class="flex items-center gap-1" style="margin-left:auto;"></span>
                  <span class="text-sm text-muted">คลิกเพื่อดูและพิมพ์ใบนัด PDF</span>
                </div>
                <div class="cockpit-table-scroll" style="padding:0.35rem 0.5rem;">
                  <div id="bw-upcoming-table"></div>
                </div>
              </div>
            </div>
          </div>

          <!-- COL 3 (50%): LAB / X-RAY ENTRY + CLINIC NOTE + BASKET + SAVE & PRINT -->
          <div class="cockpit-col-right">
            <div class="card cockpit-order-card" id="bw-order-card" style="position:relative;">
              <div id="bw-order-lock-overlay" class="${hasPassedPatient ? 'hidden' : ''}" style="position:absolute; inset:0; z-index:25; background:rgba(248,250,252,0.88); backdrop-filter:blur(2px); border-radius:inherit; display:flex; flex-direction:column; align-items:center; justify-content:flex-start; gap:0.65rem; padding:2rem 1.5rem 1.5rem; text-align:center;">
                <div style="width:52px; height:52px; border-radius:50%; background:#e0f2fe; color:#0284c7; display:flex; align-items:center; justify-content:center;">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                    <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                  </svg>
                </div>
                <div style="font-size:1.02rem; font-weight:800; color:#0f172a;">กรุณากรอกและค้นหา HN ผู้ป่วยก่อน</div>
                <div class="text-sm text-muted" style="max-width:300px;">ระบบจะเปิดฟอร์มเพิ่มนัด (F9) เมื่อระบุและค้นหาข้อมูลผู้ป่วยเรียบร้อยแล้ว</div>
                <button type="button" id="bw-btn-focus-hn" class="btn btn-primary btn-sm" style="margin-top:0.2rem;">ไปที่ช่องกรอก HN</button>
              </div>
              <div class="card-header cockpit-card-head">
                <h3 class="card-title" id="bw-sec3-title">เพิ่มนัด (F9)</h3>
                <div class="flex items-center gap-2" style="margin-left:auto; flex-wrap:wrap; justify-content:flex-end;">
                  <span class="text-sm text-muted" id="bw-sec3-sub"></span>
                  <button id="bw-btn-lab-history" type="button" class="btn btn-sm btn-lab-history" title="ดูประวัติผลตรวจ LAB ย้อนหลังของผู้ป่วย (กดปุ่ม F1 หรือคลิก)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                      <polyline points="14 2 14 8 20 8"></polyline>
                      <path d="M8 13h2l1.5-3 2 6 1.5-3h1"></path>
                    </svg>
                    <span>ประวัติแลป</span>
                    <kbd class="btn-lab-history-kbd">F1</kbd>
                  </button>
                  <button id="bw-btn-lab-routine" type="button" class="btn btn-sm btn-lab-routine" title="เลือกรายการ LAB เป็นชุดจากตาราง Routine Lab (กดปุ่ม Insert หรือคลิก)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M9 3h6"></path>
                      <path d="M10 3v6.2a2 2 0 0 1-.4 1.2L5.2 16.5A2 2 0 0 0 6.8 19.7h10.4a2 2 0 0 0 1.6-3.2l-4.4-6.1a2 2 0 0 1-.4-1.2V3"></path>
                      <path d="M7.5 14h9"></path>
                    </svg>
                    <span>Lab Routine</span>
                    <kbd class="btn-lab-routine-kbd">Ins</kbd>
                  </button>
                </div>
              </div>
              <div class="cockpit-order-entry">
                <div class="grid grid-2" style="gap:0.45rem; align-items:end;">
                  <div class="form-group search-wrap">
                    <label class="form-label" id="bw-other-cln-label">(0 = อื่นๆ, 7 = LAB, 8 = X-RAY)</label>
                    <div class="input-clear-wrap">
                      <input id="bw-other-cln-input" class="form-control" placeholder="พิมพ์ 7 หรือ 8 + Enter... (F9)" title="กด F9 เพื่อมาที่ช่องนี้ได้ทันที" autocomplete="off" data-enter-ignore="1">
                      <button type="button" id="bw-other-cln-clear" class="input-clear-btn hidden" tabindex="-1" title="ล้างค่า" aria-label="ล้างค่า">&times;</button>
                    </div>
                    <div id="bw-other-cln-results" class="search-results hidden"></div>
                  </div>
                  <div class="form-group search-wrap" id="bw-other-sub-wrap">
                    <label class="form-label" id="bw-other-sub-label">รายการ LAB / X-RAY</label>
                    <input id="bw-other-sub-input" class="form-control" placeholder="เลือก 7 หรือ 8 ก่อน" autocomplete="off" disabled data-enter-ignore="1">
                    <div id="bw-other-sub-results" class="search-results hidden"></div>
                  </div>
                </div>
                <div class="flex gap-2 mt-1" style="align-items:end;">
                  <div class="form-group" style="flex:1; min-width:0;">
                    <label class="form-label">รายละเอียดตามหลัง</label>
                    <input id="bw-other-detail" class="form-control" maxlength="90" placeholder="รายละเอียดเพิ่มเติม (Enter เพิ่ม)..." data-enter-ignore="1">
                  </div>
                  <div class="form-group" style="width:76px; flex-shrink:0;">
                    <label class="form-label">เวลา</label>
                    <input id="bw-other-time" type="text" data-time24 class="form-control font-mono" value="08:00" placeholder="HH:MM" style="text-align:center; padding-left:0.25rem; padding-right:0.25rem;" data-enter-ignore="1">
                  </div>
                  <button id="bw-btn-add-item" type="button" class="btn btn-primary" style="flex-shrink:0;">+ เพิ่ม</button>
                </div>

                <!-- LAB Time & Fasting Quick Bar -->
                <div id="bw-entry-lab-bar" class="flex items-center gap-2 mt-2 hidden" style="flex-wrap:wrap; padding-top:0.45rem; border-top:1px dashed #cbd5e1;">
                  <span class="text-sm" style="font-weight:700; color:#92400e;">เวลาเจาะ:</span>
                  <div class="pill-group" id="bw-lab-time-pills"></div>
                  <div class="flex gap-2 text-sm">
                    <label class="flex items-center gap-1"><input type="radio" name="bw-fasting" value="fasting" checked> งดอาหาร ดื่มน้ำเปล่าได้</label>
                    <label class="flex items-center gap-1"><input type="radio" name="bw-fasting" value="nonfasting"> ไม่ต้องงด</label>
                  </div>
                </div>
              </div>

              <!-- Middle: Clinic Note + Staging Basket Table -->
              <div class="cockpit-basket-section">
                <div class="form-group" id="bw-main-desc-wrap" style="margin-bottom:0.45rem;">
                  <div class="flex items-center gap-2">
                    <input id="bw-dscrptn" class="form-control" style="flex:1; min-width:0;" maxlength="90" placeholder="หมายเหตุคลินิก เช่น นัดตรวจตามเวลา 09.00 (กรุณามาตรงเวลานัดหมาย)">
                    <span id="bw-desc-counter" class="badge badge-neutral" style="font-size:0.74rem; flex-shrink:0;">0 / 90</span>
                  </div>
                </div>

                <div class="cockpit-basket-scroll" id="bw-basket-wrap" tabindex="0" aria-label="ตารางรายการนัดรวม (ใช้ลูกศรขึ้น/ลงเลือกแถว และกด Delete เพื่อลบ)">
                  <table class="basket-table basket-table-compact">
                    <thead>
                      <tr>
                        <th class="col-fit">ประเภท</th>
                        <th class="col-fit" style="text-align:center;">รหัส</th>
                        <th class="col-fit">รายการ</th>
                        <th class="col-fit" style="text-align:center;">เวลา</th>
                        <th class="col-desc-compact">รายละเอียด</th>
                        <th class="col-fit" style="text-align:center;">ลบ</th>
                      </tr>
                    </thead>
                    <tbody id="bw-basket-tbody"></tbody>
                  </table>
                </div>
                <div class="text-sm text-muted" style="font-size:0.72rem; margin-top:0.25rem; display:flex; justify-content:space-between; gap:0.5rem;">
                  <span>ชี้เมาส์หรือคลิก "รายละเอียด" เพื่อดูข้อความเต็ม</span>
                  <span>↑ / ↓ เลือกแถว • <strong>Del</strong> ลบ</span>
                </div>
              </div>

              <!-- Bottom Pinned Actions -->
              <div class="cockpit-order-footer">
                <button id="bw-btn-reset" type="button" class="btn btn-outline">ล้างฟอร์ม</button>
                <label class="bw-print-chk" for="bw-chk-print-after" title="เปิดหน้าพิมพ์ใบนัด A5 อัตโนมัติหลังบันทึก (จดจำค่าไว้ในเบราว์เซอร์นี้)">
                  <input id="bw-chk-print-after" type="checkbox" ${getSavedPrintAfterPref() ? 'checked' : ''}>
                  <span>พิมพ์ใบนัด</span>
                </label>
                <button id="bw-btn-save-print" type="button" class="btn btn-success btn-lg" style="flex:1;" title="กด F10 เพื่อบันทึกนัด" data-enter-submit>บันทึก (F10)</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const root = container.querySelector('#bw-root');
  attachEnterFocus(root);
  attach24hTimeInputs(root);
  attachThaiDatePickers(root);
  attachDragScroll(root.querySelector('#cal12-months'), { axis: 'y' });
  attachDragScroll(root.querySelector('#bw-slot-grid'), { axis: 'both' });

  const elHn = root.querySelector('#bw-hn');
  const elVn = root.querySelector('#bw-vn');
  const elCln = root.querySelector('#bw-cln');
  const elDate = root.querySelector('#bw-fudate');
  const elDesc = root.querySelector('#bw-dscrptn');
  const elDescCounter = root.querySelector('#bw-desc-counter');
  const elDayPtsFilter = root.querySelector('#bw-day-pts-filter');
  const elBtnShowAll = root.querySelector('#bw-btn-show-all-appts');

  // Smart Combobox elements
  const elOtherCln = root.querySelector('#bw-other-cln-input');
  const elOtherClnClear = root.querySelector('#bw-other-cln-clear');
  const elOtherClnResults = root.querySelector('#bw-other-cln-results');
  const elOtherSub = root.querySelector('#bw-other-sub-input');
  const elOtherSubLabel = root.querySelector('#bw-other-sub-label');
  const elOtherSubResults = root.querySelector('#bw-other-sub-results');
  const elOtherDetail = root.querySelector('#bw-other-detail');
  const elOtherTime = root.querySelector('#bw-other-time');
  const elEntryLabBar = root.querySelector('#bw-entry-lab-bar');

  // ================= 3-MONTH SELECTABLE CALENDAR LOGIC =================
  async function load12MonthCalendar() {
    const cln = elCln.value;
    if (!cln) return;
    const monthsEl = root.querySelector('#cal12-months');
    const qs = new URLSearchParams({ cln, startMonth: state.calStartMonth });
    if (state.patient?.hn) qs.set('hn', String(state.patient.hn));

    try {
      const data = await api(`/api/slots/calendar-12m?${qs.toString()}`);
      state.calData = data;
      render12MonthCalendar();
    } catch (err) {
      monthsEl.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
    }
  }

  function render12MonthCalendar() {
    const data = state.calData;
    if (!data) return;
    const monthsEl = root.querySelector('#cal12-months');
    const [sYear, sMon] = data.startMonth.split('-').map(Number);

    const segWrap = root.querySelector('#cal3-selector');
    const segs = [0, 3, 6].map(off => {
      const mStart = new Date(sYear, sMon - 1 + off, 1);
      const mEnd = new Date(sYear, sMon - 1 + off + 2, 1);
      const y1 = String((mStart.getFullYear() + 543) % 100).padStart(2, '0');
      const y2 = String((mEnd.getFullYear() + 543) % 100).padStart(2, '0');
      const label = y1 === y2
        ? `${THAI_MONTHS_SHORT[mStart.getMonth()]}-${THAI_MONTHS_SHORT[mEnd.getMonth()]} ${y2}`
        : `${THAI_MONTHS_SHORT[mStart.getMonth()]}${y1}-${THAI_MONTHS_SHORT[mEnd.getMonth()]}${y2}`;
      return `<button type="button" class="cal3-seg-btn ${state.calQuarterOffset === off ? 'active' : ''}" data-qoff="${off}">${label}</button>`;
    });
    segWrap.innerHTML = segs.join('');
    segWrap.querySelectorAll('[data-qoff]').forEach(btn => {
      btn.onclick = () => {
        state.calQuarterOffset = Number(btn.dataset.qoff);
        render12MonthCalendar();
      };
    });

    const dailyQuota = data.dailyQuota || 80;
    const htmlParts = [];
    let quarterSlotTotal = 0;
    let quarterAllTotal = 0;

    for (let offset = state.calQuarterOffset; offset < state.calQuarterOffset + 3; offset++) {
      const mDate = new Date(sYear, sMon - 1 + offset, 1);
      const y = mDate.getFullYear();
      const moIdx = mDate.getMonth();
      const moNum = moIdx + 1;
      const ymKey = `${y}-${String(moNum).padStart(2, '0')}`;
      const daysInMonth = new Date(y, moIdx + 1, 0).getDate();
      const firstDow = mDate.getDay();

      let monthTotal = 0;
      let monthSlotTotal = 0;
      let monthNormalTotal = 0;
      let hasSelected = false;
      const dayCells = [];

      for (let pad = 0; pad < firstDow; pad++) {
        dayCells.push('<div class="cal-day is-empty"></div>');
      }

      for (let d = 1; d <= daysInMonth; d++) {
        const ymd = `${ymKey}-${String(d).padStart(2, '0')}`;
        const dow = (firstDow + d - 1) % 7;
        const isWeekend = dow === 0 || dow === 6;
        const holName = data.holidays?.[ymd] || '';
        const isHoliday = Boolean(holName);
        const cntObj = data.counts?.[ymd];
        const total = cntObj ? Number(cntObj.total || 0) : 0;
        const slotted = cntObj ? Number(cntObj.slotted || 0) : 0;
        const normal = cntObj ? Number(cntObj.normal || 0) : 0;
        const showNormal = state.dayViewMode !== 'slot_only';
        const visibleNormal = showNormal ? normal : 0;
        const visibleTotal = slotted + visibleNormal;
        monthTotal += visibleTotal;
        monthSlotTotal += slotted;
        monthNormalTotal += visibleNormal;
        quarterSlotTotal += slotted;
        quarterAllTotal += total;
        const ptCnt = data.patientDates?.[ymd] || 0;
        const ptInfo = data.patientDateDetails?.[ymd] || null;
        const hasPtSlot = Boolean(ptInfo && ptInfo.slotCnt > 0);
        const hasPtOther = Boolean((ptInfo && ptInfo.otherCnt > 0) || (ptCnt > 0 && !hasPtSlot));
        const isSelected = state.selectedDate === ymd;
        if (isSelected) hasSelected = true;

        const classes = ['cal-day'];
        if (ymd < todayYmd) classes.push('is-past');
        if (ymd === todayYmd) classes.push('is-today');
        if (isHoliday) classes.push('is-holiday');
        else if (isWeekend) classes.push('is-weekend');

        if (!isHoliday && slotted > 0) {
          const ratio = dailyQuota > 0 ? slotted / dailyQuota : 0;
          if (ratio >= 1) classes.push('load-full');
          else if (ratio >= 0.8) classes.push('load-high');
          else if (ratio >= 0.5) classes.push('load-mid');
          else classes.push('load-low');
        } else if (!isHoliday && visibleNormal > 0) {
          classes.push('has-normal-only');
        }
        const isDisabledDay = isHoliday || isWeekend;
        if (isDisabledDay) classes.push('is-disabled');
        if (hasPtSlot) classes.push('has-pt-slot');
        if (hasPtOther) classes.push('has-pt-other');
        if (isSelected && !isDisabledDay) classes.push('is-selected');

        const tipParts = [formatThaiDate(ymd, true)];
        if (isHoliday) tipParts.push(`วันหยุดราชการ: ${holName} (ไม่สามารถนัดได้)`);
        else if (isWeekend) tipParts.push(`${dow === 0 ? 'วันอาทิตย์' : 'วันเสาร์'} (ไม่สามารถนัดได้)`);
        if (slotted > 0 && visibleNormal > 0) {
          tipParts.push(`นัด Slot ${slotted}/${dailyQuota} ราย + นัดปกติ ${visibleNormal} ราย (รวม ${visibleTotal} ราย)`);
        } else if (slotted > 0) {
          tipParts.push(`นัด Slot ${slotted} / ${dailyQuota} ราย (รอตรวจ ${cntObj.pending})`);
        } else if (visibleNormal > 0) {
          tipParts.push(`นัดปกติ ${visibleNormal} ราย (Slot ว่าง ${dailyQuota} ราย)`);
        } else if (!isDisabledDay) {
          tipParts.push(`ว่าง ${dailyQuota} ราย`);
        }
        if (hasPtSlot && hasPtOther) tipParts.push(`ผู้ป่วยรายนี้มีนัด Slot (${ptInfo.slotCnt}) และนัดปกติ/คลินิกอื่น (${ptInfo.otherCnt})`);
        else if (hasPtSlot) tipParts.push(`ผู้ป่วยรายนี้มีนัด Slot แล้ว (${ptInfo.slotCnt} รายการ)`);
        else if (hasPtOther) tipParts.push(`ผู้ป่วยรายนี้มีนัดปกติ/คลินิกอื่น (${ptInfo?.otherCnt || ptCnt} รายการ)`);

        const badgeContent = isHoliday
          ? '<span class="cal-day-cnt">หยุด</span>'
          : (slotted > 0 && visibleNormal > 0)
            ? `<span class="cal-day-cnt-wrap"><span class="cal-day-cnt">${slotted}</span><span class="cal-day-cnt is-normal">${visibleNormal}</span></span>`
            : slotted > 0
              ? `<span class="cal-day-cnt">${slotted}</span>`
              : visibleNormal > 0
                ? `<span class="cal-day-cnt is-normal">${visibleNormal}</span>`
                : '';

        const ptDotsHtml = (hasPtSlot || hasPtOther)
          ? `<span class="cal-pt-dots" aria-hidden="true">${hasPtSlot ? '<i class="cal-pt-dot slot"></i>' : ''}${hasPtOther ? '<i class="cal-pt-dot other"></i>' : ''}</span>`
          : '';

        dayCells.push(`
          <button type="button" class="${classes.join(' ')}" ${isDisabledDay ? 'disabled aria-disabled="true"' : `data-cal-date="${ymd}"`} title="${escapeHtml(tipParts.join(' | '))}">
            ${ptDotsHtml}
            <span class="cal-day-num">${d}</span>
            ${badgeContent}
          </button>
        `);
      }

      const monthSumParts = [];
      if (monthSlotTotal > 0) {
        monthSumParts.push(`<span class="cal-month-sum is-slot" title="นัด Slot ในเดือนนี้">Slot ${monthSlotTotal.toLocaleString()}</span>`);
      }
      if (monthNormalTotal > 0) {
        monthSumParts.push(`<span class="cal-month-sum is-normal" title="นัดปกติในเดือนนี้">ปกติ ${monthNormalTotal.toLocaleString()}</span>`);
      }

      htmlParts.push(`
        <div class="cal-month-card ${hasSelected ? 'has-selected' : ''}" data-month="${ymKey}">
          <div class="cal-month-head">
            <span class="cal-month-name">${THAI_MONTHS_FULL[moIdx]} ${y + 543}</span>
            ${monthSumParts.length ? `<span class="cal-month-sums">${monthSumParts.join('')}</span>` : ''}
          </div>
          <div class="cal-weekdays">
            <span>อา</span><span>จ</span><span>อ</span><span>พ</span><span>พฤ</span><span>ศ</span><span>ส</span>
          </div>
          <div class="cal-days-grid">${dayCells.join('')}</div>
        </div>
      `);
    }

    const calLblAll = root.querySelector('#cal-mode-lbl-all');
    const calLblSlot = root.querySelector('#cal-mode-lbl-slot');
    if (calLblAll) calLblAll.textContent = `ทั้งหมด (${quarterAllTotal.toLocaleString()})`;
    if (calLblSlot) calLblSlot.textContent = `เฉพาะ Slot (${quarterSlotTotal.toLocaleString()})`;

    monthsEl.innerHTML = htmlParts.join('');
    monthsEl.querySelectorAll('[data-cal-date]').forEach(btn => {
      btn.onclick = () => selectAppointmentDate(btn.dataset.calDate, false, { promptIfExisting: true, openClinicsTab: true });
    });

    if (!monthsEl.dataset.arrowNavBound) {
      monthsEl.dataset.arrowNavBound = '1';
      monthsEl.addEventListener('keydown', (e) => {
        const key = e.key;
        if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(key)) {
          return;
        }
        const activeBtn = e.target.closest('[data-cal-date]');
        const baseYmd = activeBtn?.dataset.calDate || state.selectedDate || todayYmd;
        if (!baseYmd) return;

        e.preventDefault();
        let nextYmd = '';
        if (key === 'ArrowRight') nextYmd = findNextWorkdayFrom(baseYmd, 1);
        else if (key === 'ArrowLeft') nextYmd = findNextWorkdayFrom(baseYmd, -1);
        else if (key === 'ArrowDown') nextYmd = findNextWorkdayFrom(baseYmd, 7);
        else if (key === 'ArrowUp') nextYmd = findNextWorkdayFrom(baseYmd, -7);
        else if (key === 'PageDown') {
          const dt = new Date(`${baseYmd}T00:00:00`);
          dt.setMonth(dt.getMonth() + 1);
          nextYmd = findNextWorkdayFrom(toYmdLocal(dt), 0, 1);
        } else if (key === 'PageUp') {
          const dt = new Date(`${baseYmd}T00:00:00`);
          dt.setMonth(dt.getMonth() - 1);
          nextYmd = findNextWorkdayFrom(toYmdLocal(dt), 0, -1);
        } else if (key === 'Home') {
          nextYmd = findNextWorkdayFrom(`${baseYmd.slice(0, 7)}-01`, 0, 1);
        } else if (key === 'End') {
          const [yy, mm] = baseYmd.split('-').map(Number);
          const lastDay = new Date(yy, mm, 0).getDate();
          nextYmd = findNextWorkdayFrom(`${baseYmd.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`, 0, -1);
        }

        if (nextYmd && nextYmd !== state.selectedDate) {
          selectAppointmentDate(nextYmd, true, {
            promptIfExisting: false,
            openClinicsTab: true,
            focusCal: true,
            debounceAvailability: true,
          });
        } else if (nextYmd) {
          focusCalendarDateButton(nextYmd);
        }
      });
    }
  }

  function toYmdLocal(dt) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function isCalendarDayDisabled(ymd) {
    const dt = new Date(`${ymd}T00:00:00`);
    const dow = dt.getDay();
    if (dow === 0 || dow === 6) return true;
    return Boolean(state.calData?.holidays?.[ymd]);
  }

  function findNextWorkdayFrom(baseYmd, deltaDays = 0, fallbackDir = 0) {
    const dt = new Date(`${baseYmd}T00:00:00`);
    if (Number.isNaN(dt.getTime())) return baseYmd;
    if (deltaDays !== 0) dt.setDate(dt.getDate() + deltaDays);
    const step = fallbackDir || (deltaDays < 0 ? -1 : 1);
    for (let i = 0; i < 45; i++) {
      const cand = toYmdLocal(dt);
      if (!isCalendarDayDisabled(cand)) return cand;
      dt.setDate(dt.getDate() + step);
    }
    return baseYmd;
  }

  function focusCalendarDateButton(ymd) {
    const monthsEl = root.querySelector('#cal12-months');
    const btn = monthsEl?.querySelector(`[data-cal-date="${ymd}"]`);
    if (btn) btn.focus();
  }

  let calArrowAvailTimer = null;

  function highlightSelectedDayInCalendar(scrollIntoView = false) {
    const monthsEl = root.querySelector('#cal12-months');
    if (!monthsEl) return;
    monthsEl.querySelectorAll('.cal-day.is-selected').forEach(el => el.classList.remove('is-selected'));
    monthsEl.querySelectorAll('.cal-month-card.has-selected').forEach(el => el.classList.remove('has-selected'));

    const target = monthsEl.querySelector(`[data-cal-date="${state.selectedDate}"]`);
    if (target) {
      target.classList.add('is-selected');
      const card = target.closest('.cal-month-card');
      if (card) {
        card.classList.add('has-selected');
        if (scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }

  async function selectAppointmentDate(ymd, scrollCal = true, {
    promptIfExisting = false,
    openClinicsTab = false,
    focusCal = false,
    debounceAvailability = false,
  } = {}) {
    if (!ymd) return;
    // Block selecting weekends or holidays (e.g. if typed manually in date input)
    const dtCheck = new Date(`${ymd}T00:00:00`);
    const dowCheck = dtCheck.getDay();
    const holName = state.calData?.holidays?.[ymd] || '';
    if (holName || dowCheck === 0 || dowCheck === 6) {
      const reason = holName || (dowCheck === 0 ? 'วันอาทิตย์' : 'วันเสาร์');
      showToast(`วันที่ ${formatThaiDate(ymd)} เป็นวันหยุด (${reason}) ไม่สามารถลงนัดได้`, 'warning');
      if (state.selectedDate) elDate.value = state.selectedDate;
      return;
    }

    state.selectedDate = ymd;
    state.filterSlotId = null; // Default to ALL appointments on newly selected day
    elDate.value = ymd;

    if (state.calData && (ymd < state.calData.startDate || ymd > state.calData.endDate)) {
      state.calStartMonth = ymd.slice(0, 7);
      state.calQuarterOffset = 0;
      await load12MonthCalendar();
    } else if (state.calData) {
      const [sY, sM] = state.calData.startMonth.split('-').map(Number);
      const [tY, tM] = ymd.slice(0, 7).split('-').map(Number);
      const diffM = (tY - sY) * 12 + (tM - sM);
      const targetQ = Math.max(0, Math.min(6, Math.floor(diffM / 3) * 3));
      if (targetQ !== state.calQuarterOffset) {
        state.calQuarterOffset = targetQ;
        render12MonthCalendar();
      } else {
        highlightSelectedDayInCalendar(scrollCal);
      }
    }
    if (focusCal) {
      focusCalendarDateButton(ymd);
    }
    if (openClinicsTab) {
      switchCenterTab('clinics');
    }

    if (calArrowAvailTimer) {
      clearTimeout(calArrowAvailTimer);
      calArrowAvailTimer = null;
    }
    if (debounceAvailability) {
      calArrowAvailTimer = setTimeout(async () => {
        calArrowAvailTimer = null;
        await loadAvailability();
      }, 120);
      return;
    }

    await loadAvailability();
    if (promptIfExisting && state.patient && getPatientAppointmentsOnDate(ymd).length > 0) {
      openDayExistingAppointmentsModal(ymd);
    }
  }

  root.querySelector('#cal12-prev').onclick = () => {
    if (state.calQuarterOffset >= 3) {
      state.calQuarterOffset -= 3;
      render12MonthCalendar();
    } else {
      state.calStartMonth = shiftMonthStr(state.calStartMonth, -3);
      state.calQuarterOffset = 0;
      load12MonthCalendar();
    }
  };
  root.querySelector('#cal12-today').onclick = () => {
    state.calStartMonth = initialStartMonth;
    state.calQuarterOffset = 0;
    load12MonthCalendar();
  };
  root.querySelector('#cal12-next').onclick = () => {
    if (state.calQuarterOffset <= 3) {
      state.calQuarterOffset += 3;
      render12MonthCalendar();
    } else {
      state.calStartMonth = shiftMonthStr(state.calStartMonth, 3);
      state.calQuarterOffset = 6;
      load12MonthCalendar();
    }
  };

  // ================= CLINICS LOADING =================
  function renderClinicCards() {
    const gridEl = root.querySelector('#bw-clinic-grid');
    const countEl = root.querySelector('#bw-clinic-count');
    if (countEl) {
      countEl.textContent = `${state.clinics.length} คลินิก`;
    }
    if (!gridEl) return;

    if (!state.clinics.length) {
      gridEl.innerHTML = '<span class="text-sm text-danger">ยังไม่มีคลินิกที่เปิดใช้งาน Slot ในหน้าตั้งค่า</span>';
      return;
    }

    gridEl.innerHTML = state.clinics.map(c => {
      const isActive = state.selectedCln === c.cln;
      return `
        <button type="button"
          class="cockpit-clinic-btn ${isActive ? 'active' : ''}"
          data-slot-cln="${escapeHtml(c.cln)}"
          role="radio"
          aria-checked="${isActive ? 'true' : 'false'}"
          data-enter-ignore="1"
          title="${escapeHtml(c.cln)} - ${escapeHtml(c.clinic_name)} (ใช้ลูกศร ← / → เลือก, กด Enter ไปที่ Slot)">
          <span class="cockpit-clinic-code font-mono">${escapeHtml(c.cln)}</span>
          <span class="cockpit-clinic-name">${escapeHtml(c.clinic_name)}</span>
        </button>
      `;
    }).join('');

    const clinicBtns = [...gridEl.querySelectorAll('[data-slot-cln]')];
    clinicBtns.forEach((btn, idx) => {
      btn.onclick = () => {
        const nextCln = btn.dataset.slotCln;
        if (!nextCln || nextCln === state.selectedCln) return;
        selectClinic(nextCln, { reload: true });
      };
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          if (!clinicBtns.length) return;
          e.preventDefault();
          const nextIdx = e.key === 'ArrowRight'
            ? (idx + 1) % clinicBtns.length
            : (idx - 1 + clinicBtns.length) % clinicBtns.length;
          const nextBtn = clinicBtns[nextIdx];
          nextBtn.focus();
          const nextCln = nextBtn.dataset.slotCln;
          if (nextCln && nextCln !== state.selectedCln) {
            selectClinic(nextCln, { reload: true });
          }
          return;
        }
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          focusFirstSlotCard();
          return;
        }
        if (e.key === 'ArrowUp' && !lockHn && elHn) {
          e.preventDefault();
          elHn.focus();
          elHn.select();
        }
      });
    });
  }

  function selectClinic(clnCode, { reload = false, persist = !lockCln } = {}) {
    const match = state.clinics.find(c => c.cln === clnCode || c.oapp_cln_code === clnCode);
    const resolvedCode = match ? match.cln : clnCode;
    const labelText = match ? `${match.cln} - ${match.clinic_name}` : clnCode;
    elCln.value = resolvedCode;
    state.selectedCln = resolvedCode;
    if (lockCln) {
      if (!state.initialOwnCln && resolvedCode) {
        state.initialOwnCln = resolvedCode;
      }
    } else if (resolvedCode) {
      state.initialOwnCln = resolvedCode;
    }
    state.resolvedClinicLabel = labelText;

    if (persist && !lockCln && resolvedCode) {
      saveSelectedClinic(resolvedCode);
    }

    const txtEl = root.querySelector('#bw-cln-text');
    if (txtEl) txtEl.textContent = labelText;
    const bannerClnEl = root.querySelector('#bw-banner-cln');
    if (bannerClnEl) bannerClnEl.textContent = labelText;
    syncIncludeMainSlotRule();

    const gridEl = root.querySelector('#bw-clinic-grid');
    if (gridEl) {
      gridEl.querySelectorAll('[data-slot-cln]').forEach(btn => {
        const isActive = btn.dataset.slotCln === resolvedCode;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
      });
    }

    if (reload) {
      state.filterSlotId = null;
      state.selectedSlot = null;
      state.userEditedDesc = false;
      load12MonthCalendar();
      loadAvailability();
      renderBasketTable();
      updateUpcomingFilterUI();
    } else {
      renderBasketTable();
      updateUpcomingFilterUI();
    }
  }

  function setLockedClinicDisplay(clnCode) {
    selectClinic(clnCode, { reload: false });
  }

  function applyBookingPolicyUi() {
    const allowed = state.allowOtherClinicBooking;
    const titleEl = root.querySelector('#bw-sec3-title');
    const subEl = root.querySelector('#bw-sec3-sub');
    const lblEl = root.querySelector('#bw-other-cln-label');
    if (allowed) {
      titleEl.textContent = 'เพิ่มนัด (F9)';
      subEl.innerHTML = 'พิมพ์รหัสย่อ <strong>0-9</strong> หรือรหัสเต็ม <strong>5 หลัก</strong> (กด <strong>Enter</strong> เพื่อเปิดรายการหรือเลือกทันที)';
      lblEl.textContent = 'รหัสคลินิก (0=อื่นๆ, 1-9, 7=LAB, 8=XRAY, หรือ 5 หลัก)';
      elOtherCln.placeholder = 'พิมพ์ 0, 7, 8, 9, E0100 หรือกด Enter...';
    } else {
      titleEl.textContent = 'เพิ่มนัด (F9)';
      subEl.innerHTML = '';
      lblEl.textContent = '(0 = อื่นๆ, 7 = LAB, 8 = X-RAY)';
      elOtherCln.placeholder = 'พิมพ์ 0 (อื่นๆ), 7 (LAB) หรือ 8 (X-RAY) หรือกด Enter...';
    }
  }

  async function loadClinics() {
    const [slotRes, allRes, pubRes] = await Promise.all([
      api('/api/master/slot-clinics'),
      api('/api/master/all-his-clinics'),
      api('/api/auth/public-info').catch(() => ({ allowOtherClinicBooking: false })),
    ]);
    state.allowOtherClinicBooking = lockCln ? false : (pubRes.allowOtherClinicBooking === true);
    applyBookingPolicyUi();

    state.clinics = slotRes.clinics || [];
    state.allHisClinics = (allRes.clinics || []).map(c => ({
      cln: String(c.cln || '').trim(),
      shortCode: /^[0-9]/.test(String(c.cln || '')) ? String(c.cln).charAt(0) : '',
      name: String(c.dspname || c.namecln || c.cln || '').trim(),
      kind: detectClinicKind(c.cln),
      oappCln: encodeClinicPreview(c.cln),
    }));

    if (lockCln) {
      setLockedClinicDisplay(initialCln);
      return;
    }
    if (state.clinics.length && !state.selectedCln) {
      const savedCln = getSavedClinic(state.clinics, { allowAll: false });
      if (savedCln) {
        selectClinic(savedCln, { reload: false, persist: false });
      }
    }
    renderClinicCards();
  }

  function updateDescCounter() {
    const len = elDesc.value.length;
    elDescCounter.textContent = `${len} / 90 ตัวอักษร`;
    elDescCounter.className = `badge ${len > 82 ? 'badge-warning' : 'badge-neutral'}`;
    renderBasketTable();
  }

  function rebuildAutoDesc() {
    if (state.userEditedDesc) return;
    const slot = state.selectedSlot;
    if (!slot) return;
    const startDot = (slot.startShort || '09:00').replace(':', '.');
    const parts = [slot.note_template || `นัดตรวจ ${startDot} (กรุณามาตรงเวลานัดหมาย)`];

    const firstLab = state.basketItems.find(i => i.kind === 'LAB');
    const firstXray = state.basketItems.find(i => i.kind === 'XRAY');
    if (firstLab && firstLab.futime) {
      parts.push(`LAB ${firstLab.futime.replace(':', '.')}${state.entryLabFasting === 'fasting' ? '(งดอาหาร ดื่มน้ำเปล่าได้)' : ''}`);
    }
    if (firstXray) {
      const xt = (firstXray.futime || slot.xrayRecommendedTime || '').replace(':', '.');
      parts.push(xt ? `XRAY ${xt}` : 'XRAY ก่อนตรวจ 1 ชม.');
    }

    let text = parts.join(' ').trim();
    if (text.length > 90) {
      const compact = [`นัดตรวจ ${startDot}`];
      if (firstLab && firstLab.futime) compact.push(`LAB ${firstLab.futime.replace(':', '.')}`);
      if (firstXray && firstXray.futime) compact.push(`XRAY ${firstXray.futime.replace(':', '.')}`);
      text = compact.join(' ').slice(0, 90);
    }
    elDesc.value = text;
    updateDescCounter();
  }

  // ================= SMART COMBOBOX: CLINIC (1-9 / FULL) & LAB / X-RAY / PRCD =================
  let clnDropdownItems = [];
  let clnActiveIdx = 0;

  function buildClinicChoices(rawQuery) {
    const q = String(rawQuery || '').trim();
    const qLow = q.toLowerCase();

    // When Admin disables other clinic booking, allow 0 (รายละเอียดเพิ่มเติม / อื่นๆ), 7 (LAB), and 8 (X-RAY)
    const allowedDigits = state.allowOtherClinicBooking
      ? Object.entries(SHORT_CLINIC_MAP)
      : Object.entries(SHORT_CLINIC_MAP).filter(([d]) => d === '0' || d === '7' || d === '8');

    const quickList = allowedDigits.map(([digit, info]) => ({
      displayCode: `${digit} / ${info.cln}`,
      cln: info.cln,
      shortCode: digit,
      name: info.name,
      kind: info.kind,
      oappCln: digit,
    }));

    const fullList = state.allowOtherClinicBooking
      ? state.allHisClinics
          .filter(c => !Object.values(SHORT_CLINIC_MAP).some(s => s.cln === c.cln))
          .map(c => ({
            displayCode: c.cln,
            cln: c.cln,
            shortCode: c.shortCode,
            name: c.name,
            kind: c.kind,
            oappCln: c.oappCln,
          }))
      : [];

    const combined = [...quickList, ...fullList];
    if (!q) return combined.slice(0, 40);

    return combined.filter(c =>
      c.shortCode === q ||
      c.cln.toLowerCase().includes(qLow) ||
      c.name.toLowerCase().includes(qLow)
    ).slice(0, 35);
  }

  function findExactClinicMatch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) return null;
    if (!state.allowOtherClinicBooking) {
      if (q === '0' || q === '00100') {
        const info = SHORT_CLINIC_MAP['0'];
        return { cln: info.cln, shortCode: '0', name: info.name, kind: 'CLINIC', oappCln: '0' };
      }
      if (q === '7' || q === '70100') {
        const info = SHORT_CLINIC_MAP['7'];
        return { cln: info.cln, shortCode: '7', name: info.name, kind: 'LAB', oappCln: '7' };
      }
      if (q === '8' || q === '80100') {
        const info = SHORT_CLINIC_MAP['8'];
        return { cln: info.cln, shortCode: '8', name: info.name, kind: 'XRAY', oappCln: '8' };
      }
      return null;
    }
    // 1-digit shortcut 0-9
    if (/^[0-9]$/.test(q) && SHORT_CLINIC_MAP[q]) {
      const info = SHORT_CLINIC_MAP[q];
      return { cln: info.cln, shortCode: q, name: info.name, kind: info.kind, oappCln: q };
    }
    // Exact 5-char match (case-sensitive first, then insensitive)
    const exactBin = state.allHisClinics.find(c => c.cln === q);
    if (exactBin) return exactBin;
    const exactCi = state.allHisClinics.find(c => c.cln.toLowerCase() === q.toLowerCase());
    if (exactCi) return exactCi;
    return null;
  }

  function renderClinicDropdown(items) {
    clnDropdownItems = items;
    clnActiveIdx = 0;
    if (!items.length) {
      elOtherClnResults.innerHTML = '<div class="search-result-item text-muted">ไม่พบคลินิก</div>';
    } else {
      elOtherClnResults.innerHTML = items.map((it, idx) => `
        <div class="search-result-item ${idx === 0 ? 'is-active' : ''}" data-cidx="${idx}">
          <span>${escapeHtml(it.name)}</span>
          <span class="search-result-code">${escapeHtml(it.displayCode)}</span>
        </div>
      `).join('');
      elOtherClnResults.querySelectorAll('[data-cidx]').forEach(el => {
        el.onclick = () => chooseEntryClinic(items[Number(el.dataset.cidx)]);
      });
    }
    elOtherClnResults.classList.remove('hidden');
  }

  function syncOtherClnClearBtn() {
    elOtherClnClear.classList.toggle('hidden', !elOtherCln.value);
  }

  function syncOtherTimeReadonly() {
    const isLab = state.entryClinic?.kind === 'LAB';
    elOtherTime.readOnly = isLab;
    elOtherTime.style.background = isLab ? '#f8fafc' : '';
    elOtherTime.style.cursor = isLab ? 'default' : '';
    if (isLab) {
      elOtherTime.removeAttribute('list');
      elOtherTime.title = 'เวลาเจาะ LAB เลือกจากปุ่มเวลาเจาะด้านล่าง (Readonly)';
    } else {
      elOtherTime.setAttribute('list', 'hislot-time-24h');
      elOtherTime.removeAttribute('title');
    }
  }

  function clearOtherClinicInput({ focus = true } = {}) {
    state.entryClinic = null;
    state.entrySubItem = null;
    elOtherCln.value = '';
    syncOtherClnClearBtn();
    elOtherClnResults.classList.add('hidden');
    elOtherSubLabel.textContent = 'รายการ LAB / X-RAY';
    elOtherSub.value = '';
    elOtherSub.disabled = true;
    elOtherSub.placeholder = 'เลือก 7 หรือ 8 ก่อน';
    elOtherSubResults.classList.add('hidden');
    elEntryLabBar.classList.add('hidden');
    syncOtherTimeReadonly();
    if (focus) elOtherCln.focus();
  }

  function chooseEntryClinic(choice) {
    state.entryClinic = choice;
    state.entrySubItem = null;
    elOtherCln.value = `${choice.shortCode || choice.cln} - ${choice.name}`;
    syncOtherClnClearBtn();
    elOtherClnResults.classList.add('hidden');
    elOtherSub.value = '';
    elOtherSubResults.classList.add('hidden');

    const isOwnClinic = choice.cln === elCln.value || encodeClinicPreview(choice.cln) === encodeClinicPreview(elCln.value);
    syncOtherTimeReadonly();

    if (choice.kind === 'LAB') {
      elOtherSubLabel.textContent = 'ค้นหารายการ LAB';
      elOtherSub.disabled = false;
      elOtherSub.placeholder = 'พิมพ์ CBC, FBS, 001 หรือกด Enter...';
      elEntryLabBar.classList.remove('hidden');
      renderLabTimePills(state.selectedSlot);
      elOtherTime.value = state.entryLabTime || '07:00';
      elOtherSub.focus();
    } else if (choice.kind === 'XRAY') {
      elOtherSubLabel.textContent = 'ค้นหารายการ X-RAY';
      elOtherSub.disabled = false;
      elOtherSub.placeholder = 'พิมพ์ CXR, KUB, 0152 หรือกด Enter...';
      elEntryLabBar.classList.add('hidden');
      const xrBefore = Number(state.selectedSlot?.xray_before_mins || 60);
      const xrRec = state.selectedSlot?.xrayRecommendedTime || subtractMinutes(state.selectedSlot?.startShort || '09:00', xrBefore);
      elOtherTime.value = xrRec || '08:00';
      elOtherSub.focus();
    } else if (choice.kind === 'PRCD') {
      elOtherSubLabel.textContent = 'ค้นหาหัตถการ (2+codeprcd) หรือเว้นว่างเพื่อนัด ER';
      elOtherSub.disabled = false;
      elOtherSub.placeholder = 'พิมพ์ EKG, IV หรือเว้นว่างกด Enter...';
      elEntryLabBar.classList.add('hidden');
      elOtherTime.value = state.selectedSlot?.startShort || '09:00';
      elOtherSub.focus();
    } else if (choice.shortCode === '0' || choice.cln === '00100') {
      elOtherSubLabel.textContent = 'รายละเอียดเพิ่มเติม / อื่นๆ (รหัส 0)';
      elOtherSub.disabled = true;
      elOtherSub.placeholder = 'พิมพ์รายละเอียดเพิ่มเติมในช่องด้านล่าง';
      elEntryLabBar.classList.add('hidden');
      elOtherTime.value = state.selectedSlot?.startShort || '08:00';
      elOtherDetail.focus();
    } else {
      elOtherSubLabel.textContent = 'ประเภทการนัดคลินิก';
      elOtherSub.disabled = true;
      elOtherSub.placeholder = isOwnClinic ? 'คลินิกตัวเอง (ใช้ Slot ด้านบน)' : 'นัดคลินิกอื่น (ระบบเดิม ไม่ผูก Slot)';
      elEntryLabBar.classList.add('hidden');
      elOtherTime.value = '08:00';
      elOtherDetail.focus();
    }
  }

  elOtherCln.addEventListener('input', () => {
    state.entryClinic = null;
    syncOtherClnClearBtn();
    syncOtherTimeReadonly();
    renderClinicDropdown(buildClinicChoices(elOtherCln.value));
  });

  elOtherCln.addEventListener('focus', () => {
    if (elOtherCln.value) {
      elOtherCln.select();
    }
  });

  elOtherCln.addEventListener('click', () => {
    if (state.entryClinic && elOtherCln.value) {
      elOtherCln.select();
    }
  });

  elOtherClnClear.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });

  elOtherClnClear.onclick = (e) => {
    e.stopPropagation();
    clearOtherClinicInput({ focus: true });
  };

  elOtherCln.addEventListener('keydown', (e) => {
    const isOpen = !elOtherClnResults.classList.contains('hidden');
    if (e.key === 'ArrowDown' && isOpen && clnDropdownItems.length) {
      e.preventDefault();
      clnActiveIdx = (clnActiveIdx + 1) % clnDropdownItems.length;
      elOtherClnResults.querySelectorAll('[data-cidx]').forEach((el, i) => {
        el.classList.toggle('is-active', i === clnActiveIdx);
        if (i === clnActiveIdx) el.scrollIntoView({ block: 'nearest' });
      });
      return;
    }
    if (e.key === 'ArrowUp' && isOpen && clnDropdownItems.length) {
      e.preventDefault();
      clnActiveIdx = (clnActiveIdx - 1 + clnDropdownItems.length) % clnDropdownItems.length;
      elOtherClnResults.querySelectorAll('[data-cidx]').forEach((el, i) => {
        el.classList.toggle('is-active', i === clnActiveIdx);
        if (i === clnActiveIdx) el.scrollIntoView({ block: 'nearest' });
      });
      return;
    }
    if (e.key === 'ArrowDown' && !isOpen) {
      e.preventDefault();
      if (!elOtherSub.disabled) elOtherSub.focus();
      else elOtherDetail.focus();
      return;
    }
    if (e.key === 'ArrowUp' && !isOpen) {
      e.preventDefault();
      focusActiveSlotCard();
      return;
    }
    if (e.key === 'ArrowLeft' && !elOtherCln.value) {
      e.preventDefault();
      elOtherClnResults.classList.add('hidden');
      focusActiveSlotCard();
      return;
    }
    if (e.key === 'Escape') {
      elOtherClnResults.classList.add('hidden');
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      // If dropdown is already open -> Enter selects the highlighted item!
      if (isOpen && clnDropdownItems[clnActiveIdx]) {
        chooseEntryClinic(clnDropdownItems[clnActiveIdx]);
        return;
      }
      const raw = elOtherCln.value.trim();
      if (!raw || state.entryClinic) {
        // Empty (or already selected clinic) + Enter -> open full clinic dropdown list!
        renderClinicDropdown(buildClinicChoices(''));
        return;
      }
      // Exact short (1-9) or exact full 5-char -> select immediately without dropdown!
      const exact = findExactClinicMatch(raw);
      if (exact) {
        chooseEntryClinic(exact);
        return;
      }
      const matches = buildClinicChoices(raw);
      if (!state.allowOtherClinicBooking && matches.length === 0) {
        showToast('ผู้ดูแลระบบปิดการนัดคลินิกอื่น นัดได้เฉพาะ Slot คลินิกตัวเอง และ LAB (7) / X-RAY (8) เท่านั้น', 'warning');
        elOtherCln.select();
        return;
      }
      renderClinicDropdown(matches);
    }
  });

  // ---- Smart Sub-Item Lookup (LAB / X-RAY / PRCD) ----
  // Rule from user:
  //   - If Enter pressed when empty -> show lookup dropdown
  //   - If typed exact match (e.g. "cbc" or "001" or "kub") -> select immediately WITHOUT showing dropdown!
  //   - If typed partial text -> show filtered lookup dropdown to select!
  let subDropdownItems = [];
  let subActiveIdx = 0;
  let subFetchTimer = null;

  function getSubEndpoint(kind) {
    if (kind === 'LAB') return '/api/master/lab';
    if (kind === 'XRAY') return '/api/master/xray';
    return '/api/master/prcd';
  }

  function checkDuplicateOrder(kind, item) {
    if (kind !== 'LAB' && kind !== 'XRAY') return null;
    const targetCln = String(item?.oappCln || '').trim();
    const targetCode = String(item?.code || '').trim();
    if (!targetCln && !targetCode) return null;

    const inBasket = state.basketItems.some(b =>
      b.kind === kind && (b.oappCln === targetCln || b.code === targetCode)
    );
    if (inBasket) {
      return `รายการ ${kind} "${item.name}" (${targetCln}) ถูกเพิ่มในตารางแล้ว ไม่สามารถสั่งซ้ำได้`;
    }

    const selDate = elDate.value || state.selectedDate || '';
    if (selDate && state.patientAppointments.length) {
      const inExisting = state.patientAppointments.some(a =>
        String(a.fudate || '') === selDate && String(a.cln || '').trim() === targetCln
      );
      if (inExisting) {
        return `ผู้ป่วยมีนัด ${kind} "${item.name}" (${targetCln}) ในวันที่ ${formatThaiDate(selDate)} อยู่แล้ว ไม่สามารถสั่งซ้ำได้`;
      }
    }
    return null;
  }

  function renderSubDropdown(items) {
    const kind = state.entryClinic?.kind || '';
    subDropdownItems = items;
    subActiveIdx = 0;
    if (!items.length) {
      elOtherSubResults.innerHTML = '<div class="search-result-item text-muted">ไม่พบรายการที่ค้นหา</div>';
    } else {
      elOtherSubResults.innerHTML = items.slice(0, 35).map((it, idx) => {
        const dupMsg = checkDuplicateOrder(kind, it);
        return `
          <div class="search-result-item ${idx === 0 ? 'is-active' : ''}" data-sidx="${idx}" style="${dupMsg ? 'opacity:0.55;' : ''}">
            <span>${escapeHtml(it.name)} ${dupMsg ? '<span class="badge badge-warning" style="margin-left:0.35rem;">สั่งแล้ว</span>' : ''}</span>
            <span class="search-result-code">${escapeHtml(it.oappCln)}</span>
          </div>
        `;
      }).join('');
      elOtherSubResults.querySelectorAll('[data-sidx]').forEach(el => {
        el.onclick = () => chooseSubItem(items[Number(el.dataset.sidx)]);
      });
    }
    elOtherSubResults.classList.remove('hidden');
  }

  function chooseSubItem(item) {
    const kind = state.entryClinic?.kind || '';
    const dupMsg = checkDuplicateOrder(kind, item);
    if (dupMsg) {
      showToast(dupMsg, 'warning');
      state.entrySubItem = null;
      elOtherSub.value = '';
      elOtherSubResults.classList.add('hidden');
      elOtherSub.focus();
      return;
    }
    state.entrySubItem = item;
    elOtherSub.value = `${item.name} (${item.oappCln})`;
    elOtherSubResults.classList.add('hidden');
    elOtherDetail.focus();
  }

  elOtherSub.addEventListener('input', () => {
    state.entrySubItem = null;
    if (!state.entryClinic) return;
    const kind = state.entryClinic.kind;
    clearTimeout(subFetchTimer);
    const q = elOtherSub.value.trim();
    if (!q) {
      elOtherSubResults.classList.add('hidden');
      return;
    }
    subFetchTimer = setTimeout(async () => {
      try {
        const res = await api(`${getSubEndpoint(kind)}?q=${encodeURIComponent(q)}`);
        const items = res.items || [];
        // Check if exact match exists — if user typed exact match, keep dropdown closed unless they want to browse!
        const qLow = q.toLowerCase();
        const exact = items.find(i =>
          String(i.name || '').trim().toLowerCase() === qLow ||
          String(i.code || '').trim().toLowerCase() === qLow ||
          String(i.oappCln || '').trim().toLowerCase() === qLow
        );
        if (exact && items.length === 1) {
          elOtherSubResults.classList.add('hidden');
          subDropdownItems = items;
        } else {
          renderSubDropdown(items);
        }
      } catch {
        elOtherSubResults.classList.add('hidden');
      }
    }, 180);
  });

  elOtherSub.addEventListener('keydown', async (e) => {
    if (!state.entryClinic) return;
    const kind = state.entryClinic.kind;
    const isOpen = !elOtherSubResults.classList.contains('hidden');

    if (e.key === 'ArrowDown' && isOpen && subDropdownItems.length) {
      e.preventDefault();
      subActiveIdx = (subActiveIdx + 1) % subDropdownItems.length;
      elOtherSubResults.querySelectorAll('[data-sidx]').forEach((el, i) => el.classList.toggle('is-active', i === subActiveIdx));
      return;
    }
    if (e.key === 'ArrowUp' && isOpen && subDropdownItems.length) {
      e.preventDefault();
      subActiveIdx = (subActiveIdx - 1 + subDropdownItems.length) % subDropdownItems.length;
      elOtherSubResults.querySelectorAll('[data-sidx]').forEach((el, i) => el.classList.toggle('is-active', i === subActiveIdx));
      return;
    }
    if (e.key === 'ArrowDown' && !isOpen) {
      e.preventDefault();
      elOtherDetail.focus();
      return;
    }
    if (e.key === 'ArrowUp' && !isOpen) {
      e.preventDefault();
      focusOtherClinicInput();
      return;
    }
    if (e.key === 'ArrowLeft' && !elOtherSub.value) {
      e.preventDefault();
      elOtherSubResults.classList.add('hidden');
      focusOtherClinicInput();
      return;
    }
    if (e.key === 'Escape') {
      elOtherSubResults.classList.add('hidden');
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      // If dropdown is already open -> Enter selects the highlighted sub-item!
      if (isOpen && subDropdownItems[subActiveIdx]) {
        chooseSubItem(subDropdownItems[subActiveIdx]);
        return;
      }
      const q = elOtherSub.value.trim();

      // If empty + Enter -> open lookup list!
      if (!q) {
        const res = await api(`${getSubEndpoint(kind)}?q=`);
        renderSubDropdown(res.items || []);
        return;
      }

      // If already selected, jump to detail
      if (state.entrySubItem) {
        elOtherDetail.focus();
        return;
      }

      // Fetch live to check exact match vs partial match
      const res = await api(`${getSubEndpoint(kind)}?q=${encodeURIComponent(q)}`);
      const items = res.items || [];
      const qLow = q.toLowerCase();
      const exact = items.find(i =>
        String(i.name || '').trim().toLowerCase() === qLow ||
        String(i.code || '').trim().toLowerCase() === qLow ||
        String(i.oappCln || '').trim().toLowerCase() === qLow
      );

      if (exact) {
        // Exact match (e.g. "CBC" or "001" or "KUB") -> auto-select immediately WITHOUT showing dropdown!
        chooseSubItem(exact);
      } else if (isOpen && subDropdownItems[subActiveIdx]) {
        chooseSubItem(subDropdownItems[subActiveIdx]);
      } else {
        // Partial match -> display lookup dropdown for user to select!
        renderSubDropdown(items);
      }
    }
  });

  // Clicking outside closes comboboxes
  document.addEventListener('click', (e) => {
    if (!elOtherCln.contains(e.target) && !elOtherClnResults.contains(e.target)) {
      elOtherClnResults.classList.add('hidden');
    }
    if (!elOtherSub.contains(e.target) && !elOtherSubResults.contains(e.target)) {
      elOtherSubResults.classList.add('hidden');
    }
  });

  // Add item into Unified Staging Basket
  function addEntryToBasket() {
    if (!state.entryClinic) {
      const exact = findExactClinicMatch(elOtherCln.value);
      if (exact) chooseEntryClinic(exact);
      else {
        showToast('กรุณาเลือกคลินิกหรือรหัส (1-9 / 5 หลัก) ก่อน', 'warning');
        elOtherCln.focus();
        return;
      }
    }

    const clnObj = state.entryClinic;
    const detail = elOtherDetail.value.trim();
    const tVal = normalize24hTime(elOtherTime.value, '08:00');
    elOtherTime.value = tVal;

    if (clnObj.kind === 'LAB') {
      if (!state.entrySubItem) {
        showToast('กรุณาเลือกรายการ LAB (เช่น CBC, FBS)', 'warning');
        elOtherSub.focus();
        return;
      }
      const dupMsg = checkDuplicateOrder('LAB', state.entrySubItem);
      if (dupMsg) {
        showToast(dupMsg, 'warning');
        state.entrySubItem = null;
        elOtherSub.value = '';
        elOtherSub.focus();
        return;
      }
      const dscrptn = detail ? `${state.entrySubItem.name} ${detail}` : state.entrySubItem.name;
      state.basketItems.push({
        uid: Date.now() + Math.random(),
        kind: 'LAB',
        cln: clnObj.cln,
        code: state.entrySubItem.code,
        oappCln: state.entrySubItem.oappCln,
        name: state.entrySubItem.name,
        futime: state.entryLabTime || tVal,
        dscrptn: dscrptn.slice(0, 90),
      });
    } else if (clnObj.kind === 'XRAY') {
      if (!state.entrySubItem) {
        showToast('กรุณาเลือกรายการ X-RAY (เช่น CXR, KUB)', 'warning');
        elOtherSub.focus();
        return;
      }
      const dupMsg = checkDuplicateOrder('XRAY', state.entrySubItem);
      if (dupMsg) {
        showToast(dupMsg, 'warning');
        state.entrySubItem = null;
        elOtherSub.value = '';
        elOtherSub.focus();
        return;
      }
      const dscrptn = detail ? `${state.entrySubItem.name} ${detail}` : state.entrySubItem.name;
      state.basketItems.push({
        uid: Date.now() + Math.random(),
        kind: 'XRAY',
        cln: clnObj.cln,
        code: state.entrySubItem.code,
        oappCln: state.entrySubItem.oappCln,
        name: state.entrySubItem.name,
        futime: tVal,
        dscrptn: dscrptn.slice(0, 90),
      });
    } else if (clnObj.kind === 'PRCD' && state.entrySubItem) {
      const dscrptn = detail ? `${state.entrySubItem.name} ${detail}` : state.entrySubItem.name;
      state.basketItems.push({
        uid: Date.now() + Math.random(),
        kind: 'PRCD',
        cln: clnObj.cln,
        code: state.entrySubItem.code,
        oappCln: state.entrySubItem.oappCln,
        name: state.entrySubItem.name,
        futime: tVal,
        dscrptn: dscrptn.slice(0, 90),
      });
    } else if (clnObj.shortCode === '0' || clnObj.cln === '00100') {
      if (!detail) {
        showToast('กรุณากรอกรายละเอียดเพิ่มเติม / อื่นๆ', 'warning');
        elOtherDetail.focus();
        return;
      }
      state.basketItems.push({
        uid: Date.now() + Math.random(),
        kind: 'OTHER_CLINIC',
        cln: '00100',
        code: '0',
        oappCln: '0',
        name: 'รายละเอียดเพิ่มเติม / อื่นๆ',
        futime: tVal,
        dscrptn: detail.slice(0, 90),
      });
    } else {
      // Check if own clinic -> own clinic uses Slot above!
      if (clnObj.cln === elCln.value || encodeClinicPreview(clnObj.cln) === encodeClinicPreview(elCln.value)) {
        syncIncludeMainSlotRule();
        if (hasExistingMainClinicAppt()) {
          showToast('ผู้ป่วยมีนัดคลินิกหลักในวันที่เลือกแล้ว ไม่ต้องลงนัดคลินิกหลักซ้ำ (สามารถสั่ง LAB / X-RAY เพิ่มได้)', 'info');
        } else {
          if (detail) {
            elDesc.value = detail.slice(0, 90);
            state.userEditedDesc = true;
            updateDescCounter();
          }
          showToast('คลินิกตัวเองใช้การนัดแบบ Slot ด้านบนแล้ว', 'info');
        }
      } else {
        state.basketItems.push({
          uid: Date.now() + Math.random(),
          kind: 'OTHER_CLINIC',
          cln: clnObj.cln,
          code: clnObj.cln,
          oappCln: encodeClinicPreview(clnObj.cln),
          name: clnObj.name,
          futime: tVal,
          dscrptn: detail.slice(0, 90),
        });
      }
    }

    // Reset sub-entry for rapid next input
    state.entrySubItem = null;
    elOtherSub.value = '';
    elOtherDetail.value = '';
    rebuildAutoDesc();
    renderBasketTable();

    // If LAB/XRAY keep clinic ready for adding another test, else focus back to clinic box
    if (clnObj.kind === 'LAB' || clnObj.kind === 'XRAY') {
      elOtherSub.focus();
    } else {
      state.entryClinic = null;
      elOtherCln.value = '';
      syncOtherClnClearBtn();
      elOtherSub.disabled = true;
      elEntryLabBar.classList.add('hidden');
      syncOtherTimeReadonly();
      elOtherCln.focus();
    }
  }

  if (!lockHn && elHn) {
    elHn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!focusActiveClinicBtn()) focusActiveSlotCard();
      }
    });
  }

  function syncOrderFormLockState() {
    const locked = !Boolean(state.patient?.hn);
    const overlay = root.querySelector('#bw-order-lock-overlay');
    if (overlay) {
      overlay.classList.toggle('hidden', !locked);
      overlay.style.display = locked ? 'flex' : 'none';
    }
    elOtherCln.disabled = locked;
    elOtherSub.disabled = locked || !state.entryClinic;
    elOtherDetail.disabled = locked;
    elOtherTime.disabled = locked;
    elDesc.disabled = locked;
    const lockIds = ['#bw-btn-add-item', '#bw-btn-lab-history', '#bw-btn-lab-routine', '#bw-btn-reset', '#bw-btn-save-print', '#bw-chk-print-after'];
    for (const sel of lockIds) {
      const el = root.querySelector(sel);
      if (el) el.disabled = locked;
    }
  }

  const btnFocusHn = root.querySelector('#bw-btn-focus-hn');
  if (btnFocusHn) {
    btnFocusHn.onclick = () => {
      if (!lockHn && elHn) {
        elHn.focus();
        elHn.select();
      }
    };
  }
  syncOrderFormLockState();

  root.querySelector('#bw-btn-add-item').onclick = addEntryToBasket;
  root.querySelector('#bw-btn-lab-history').onclick = () => openPatientLabHistory();
  root.querySelector('#bw-btn-lab-routine').onclick = () => openLabRoutineModal();

  function openPatientLabHistory() {
    if (!state.patient?.hn) {
      showToast('กรุณากรอกและค้นหา HN ผู้ป่วยก่อนดูประวัติแลป (F1)', 'warning');
      if (!lockHn && elHn) {
        elHn.focus();
        elHn.select();
      }
      return;
    }
    const allowedTimes = (state.selectedSlot?.labTimeOptions && state.selectedSlot.labTimeOptions.length)
      ? state.selectedSlot.labTimeOptions
      : ALL_LAB_TIMES;
    const autoRecTime = state.selectedSlot?.recommendedLabTime;
    const defaultLabTime = (autoRecTime && allowedTimes.includes(autoRecTime))
      ? autoRecTime
      : ((state.entryLabTime && allowedTimes.includes(state.entryLabTime))
          ? state.entryLabTime
          : (allowedTimes[0] || '07:00'));

    openLabHistoryModal({
      patient: state.patient,
      checkDuplicateLab: (labcode) => checkDuplicateOrder('LAB', { code: labcode, oappCln: `7${labcode}`.slice(0, 5) }),
      onOrderLab: (item) => {
        const dup = checkDuplicateOrder('LAB', item);
        if (dup) {
          showToast(dup, 'warning');
          return false;
        }
        state.basketItems.push({
          uid: Date.now() + Math.random(),
          kind: 'LAB',
          cln: SHORT_CLINIC_MAP['7'].cln,
          code: item.code,
          oappCln: item.oappCln,
          name: item.name,
          futime: defaultLabTime,
          dscrptn: item.name.slice(0, 90),
        });
        rebuildAutoDesc();
        renderBasketTable();
        showToast(`เพิ่มรายการ LAB "${item.name}" ลงตะกร้านัดแล้ว`, 'success');
        return true;
      },
    });
  }

  function focusOtherClinicInput() {
    if (!state.patient?.hn) {
      showToast('กรุณากรอกและค้นหา HN ผู้ป่วยก่อนเปิดฟอร์มเพิ่มนัด (F9)', 'warning');
      if (!lockHn && elHn) {
        elHn.focus();
        elHn.select();
      }
      return;
    }
    elOtherCln.focus();
    if (elOtherCln.value) elOtherCln.select();
  }

  function focusActiveClinicBtn() {
    const activeBtn = root.querySelector('#bw-clinic-grid .cockpit-clinic-btn.active') || root.querySelector('#bw-clinic-grid .cockpit-clinic-btn');
    if (activeBtn) {
      activeBtn.focus();
      return true;
    }
    return false;
  }

  function focusActiveSlotCard() {
    const activeCard = root.querySelector('#bw-slot-grid .slot-card.selected') || root.querySelector('#bw-slot-grid .slot-card');
    if (activeCard) {
      activeCard.focus();
      return true;
    }
    return false;
  }

  function focusFirstSlotCard() {
    if (state.isLoadingSlots) {
      state.pendingFocusFirstSlot = true;
      return;
    }
    const firstCard = root.querySelector('#bw-slot-grid .slot-card');
    if (!firstCard) {
      state.pendingFocusFirstSlot = true;
      return;
    }
    state.pendingFocusFirstSlot = false;
    firstCard.click();
    firstCard.focus();
  }

  // Keyboard shortcuts: F1 -> Lab History modal, Insert -> Lab Routine modal, F9 -> focus #bw-other-cln-input, F10 -> save
  const onWidgetInsertKey = (e) => {
    if (!root.isConnected) {
      document.removeEventListener('keydown', onWidgetInsertKey);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (document.querySelector('.modal-backdrop')) return;
    if (e.key === 'F1') {
      e.preventDefault();
      openPatientLabHistory();
    } else if (e.key === 'Insert') {
      e.preventDefault();
      openLabRoutineModal();
    } else if (e.key === 'F9') {
      e.preventDefault();
      focusOtherClinicInput();
    } else if (e.key === 'F10') {
      e.preventDefault();
      const saveBtn = root.querySelector('#bw-btn-save-print');
      if (saveBtn && !saveBtn.disabled) saveBtn.click();
    }
  };
  document.addEventListener('keydown', onWidgetInsertKey);
  elOtherDetail.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addEntryToBasket();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const descWrap = root.querySelector('#bw-main-desc-wrap');
      if (descWrap && !descWrap.classList.contains('hidden')) elDesc.focus();
      else root.querySelector('#bw-btn-save-print')?.focus();
    } else if (e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && !elOtherDetail.value)) {
      e.preventDefault();
      if (!elOtherSub.disabled) elOtherSub.focus();
      else focusOtherClinicInput();
    }
  });
  elDesc.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const keys = getBasketRowKeys();
      if (keys.length && basketWrapEl) {
        state.selectedBasketKey = keys[0];
        renderBasketTable();
        basketWrapEl.focus();
        basketWrapEl.querySelector(`tr[data-bkey="${state.selectedBasketKey}"]`)?.scrollIntoView({ block: 'nearest' });
      } else {
        root.querySelector('#bw-btn-save-print')?.focus();
      }
    } else if (e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && !elDesc.value)) {
      e.preventDefault();
      elOtherDetail.focus();
    }
  });
  root.querySelector('#bw-btn-save-print').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const keys = getBasketRowKeys();
      if (keys.length && basketWrapEl) {
        state.selectedBasketKey = keys[keys.length - 1];
        renderBasketTable();
        basketWrapEl.focus();
        basketWrapEl.querySelector(`tr[data-bkey="${state.selectedBasketKey}"]`)?.scrollIntoView({ block: 'nearest' });
        return;
      }
      const descWrap = root.querySelector('#bw-main-desc-wrap');
      if (descWrap && !descWrap.classList.contains('hidden')) elDesc.focus();
      else elOtherDetail.focus();
    }
  });
  elOtherTime.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addEntryToBasket();
    } else if (e.key === 'ArrowLeft' && !elOtherTime.value) {
      e.preventDefault();
      elOtherDetail.focus();
    }
  });

  // ================= LAB ROUTINE PICKER MODAL (rtnlfu/rtnlfudt + rtnl/rtnldt) =================
  async function openLabRoutineModal() {
    if (!state.patient?.hn) {
      showToast('กรุณากรอกและค้นหา HN ผู้ป่วยก่อนเปิดฟอร์มเพิ่มนัด (F9)', 'warning');
      if (!lockHn && elHn) {
        elHn.focus();
        elHn.select();
      }
      return;
    }
    document.querySelectorAll('.lab-routine-modal').forEach(el => el.remove());

    if (!state.labRoutinesCache) {
      try {
        state.labRoutinesCache = await api('/api/master/lab-routines');
      } catch (err) {
        showToast(`ไม่สามารถโหลดรายการ Lab Routine ได้: ${err.message}`, 'error');
        return;
      }
    }

    const data = state.labRoutinesCache || { rtnlfu: [], rtnl: [] };
    const rtnlfuList = (data.rtnlfu || []).map(r => ({ ...r, _src: 'rtnlfu' }));
    const rtnlList = (data.rtnl || []).map(r => ({ ...r, _src: 'rtnl' }));
    const allList = [...rtnlfuList, ...rtnlList];
    let activeSource = 'all';

    const allowedTimes = (state.selectedSlot?.labTimeOptions && state.selectedSlot.labTimeOptions.length)
      ? state.selectedSlot.labTimeOptions
      : ALL_LAB_TIMES;
    const autoRecTime = state.selectedSlot?.recommendedLabTime;
    let modalLabTime = (autoRecTime && allowedTimes.includes(autoRecTime))
      ? autoRecTime
      : ((state.entryLabTime && allowedTimes.includes(state.entryLabTime))
          ? state.entryLabTime
          : (allowedTimes[0] || '07:00'));
    let modalFasting = state.entryLabFasting || 'fasting';

    let searchTerm = '';
    let filteredRoutines = [];
    let activeIdx = 0;
    // Map<labcode, boolean> for currently selected routine checkboxes
    let checkedMap = new Map();

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop lab-routine-modal';
    backdrop.innerHTML = `
      <div class="modal-box lrm-box" role="dialog" aria-modal="true" aria-labelledby="lrm-title">
        <div class="modal-header lrm-header">
          <div class="lrm-header-left">
            <div class="lrm-title-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M9 3h6"></path>
                <path d="M10 3v6.2a2 2 0 0 1-.4 1.2L5.2 16.5A2 2 0 0 0 6.8 19.7h10.4a2 2 0 0 0 1.6-3.2l-4.4-6.1a2 2 0 0 1-.4-1.2V3"></path>
                <path d="M7.5 14h9"></path>
              </svg>
            </div>
            <div>
              <h3 class="card-title" id="lrm-title" style="margin:0;">เลือก ROUTINE LAB</h3>
              <div class="lrm-subtitle">เลือกรายการตรวจ LAB เป็นชุด • คลิกเลือก หรือกด Enter / ดับเบิลคลิก เพื่อเพิ่มทันที</div>
            </div>
          </div>
          <div class="lrm-header-right">
            <div class="lrm-source-tabs" role="tablist" aria-label="แหล่งข้อมูล Routine Lab">
              <button type="button" class="lrm-tab active" data-lrm-src="all" role="tab" aria-selected="true">
                ทั้งหมด <span class="lrm-tab-cnt">${allList.length}</span>
              </button>
              <button type="button" class="lrm-tab" data-lrm-src="rtnlfu" role="tab" aria-selected="false">
                Routine นัด (rtnlfudt) <span class="lrm-tab-cnt">${rtnlfuList.length}</span>
              </button>
              <button type="button" class="lrm-tab" data-lrm-src="rtnl" role="tab" aria-selected="false">
                Routine ทั่วไป (rtnldt) <span class="lrm-tab-cnt">${rtnlList.length}</span>
              </button>
            </div>
            <button type="button" class="btn btn-sm btn-outline" id="lrm-close" aria-label="ปิด">ปิด (Esc)</button>
          </div>
        </div>

        <div class="lrm-toolbar">
          <div class="lrm-search-wrap">
            <svg class="lrm-search-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input id="lrm-search" type="text" class="form-control lrm-search-input" placeholder="ค้นหาชื่อ Routine หรือชื่อรายการ LAB (เช่น DM, CKD, CBC)..." autocomplete="off">
            <button type="button" id="lrm-search-clear" class="lrm-search-clear hidden" title="ล้างคำค้นหา" aria-label="ล้างคำค้นหา">&times;</button>
          </div>
          <div class="lrm-time-bar">
            <span class="lrm-time-lbl">เวลาเจาะ:</span>
            <div class="pill-group" id="lrm-time-pills"></div>
            <div class="lrm-fasting-group">
              <label class="lrm-fasting-opt"><input type="radio" name="lrm-fasting" value="fasting" ${modalFasting === 'fasting' ? 'checked' : ''}> งดอาหาร ดื่มน้ำเปล่าได้</label>
              <label class="lrm-fasting-opt"><input type="radio" name="lrm-fasting" value="nonfasting" ${modalFasting === 'nonfasting' ? 'checked' : ''}> ไม่ต้องงด</label>
            </div>
          </div>
        </div>

        <div class="lrm-split">
          <!-- Left Pane: Routine Names -->
          <div class="lrm-pane lrm-pane-left">
            <div class="lrm-pane-head">
              <span>ชื่อ Routine</span>
              <span class="lrm-pane-badge" id="lrm-left-count">0 ชุด</span>
            </div>
            <div class="lrm-scroll" id="lrm-left-scroll">
              <table class="lrm-table lrm-table-routines">
                <tbody id="lrm-left-tbody"></tbody>
              </table>
            </div>
          </div>

          <!-- Right Pane: LAB Items in selected Routine -->
          <div class="lrm-pane lrm-pane-right">
            <div class="lrm-pane-head">
              <div class="lrm-right-title-wrap">
                <label class="lrm-chk-all-wrap" title="เลือก/ยกเลิกทั้งหมดในชุดนี้">
                  <input type="checkbox" id="lrm-chk-all" checked>
                  <span>Name (รายการ LAB)</span>
                </label>
                <span class="lrm-active-routine-chip" id="lrm-active-name">-</span>
              </div>
              <span class="lrm-pane-badge lrm-pane-badge-green" id="lrm-right-count">0 รายการ</span>
            </div>
            <div class="lrm-scroll" id="lrm-right-scroll">
              <table class="lrm-table lrm-table-labs">
                <thead>
                  <tr>
                    <th style="width:36px; text-align:center;">เลือก</th>
                    <th style="width:74px; text-align:center;">รหัส</th>
                    <th>ชื่อรายการ LAB (Name)</th>
                    <th style="width:86px; text-align:right;">สถานะ</th>
                  </tr>
                </thead>
                <tbody id="lrm-right-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="modal-footer lrm-footer">
          <div class="lrm-kbd-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> เลือกชุด Routine</span>
            <span><kbd>Enter</kbd> หรือ <strong>ดับเบิลคลิก</strong> เพิ่มรายการ</span>
            <span><kbd>Esc</kbd> ปิดหน้าต่าง</span>
          </div>
          <div class="lrm-footer-actions">
            <button type="button" class="btn btn-outline" id="lrm-cancel">ยกเลิก</button>
            <button type="button" class="btn btn-success" id="lrm-confirm">เพิ่มรายการ LAB ที่เลือก</button>
          </div>
        </div>
      </div>
    `;

    const elSearch = backdrop.querySelector('#lrm-search');
    const elSearchClear = backdrop.querySelector('#lrm-search-clear');
    const elLeftTbody = backdrop.querySelector('#lrm-left-tbody');
    const elLeftCount = backdrop.querySelector('#lrm-left-count');
    const elRightTbody = backdrop.querySelector('#lrm-right-tbody');
    const elRightCount = backdrop.querySelector('#lrm-right-count');
    const elActiveName = backdrop.querySelector('#lrm-active-name');
    const elChkAll = backdrop.querySelector('#lrm-chk-all');
    const elConfirm = backdrop.querySelector('#lrm-confirm');
    const elTimePills = backdrop.querySelector('#lrm-time-pills');

    const renderModalTimePills = () => {
      const loadMap = new Map((state.selectedSlot?.labLoad || []).map(x => [x.time, x]));
      const recTime = state.selectedSlot?.recommendedLabTime || '';
      elTimePills.innerHTML = allowedTimes.map(t => {
        const info = loadMap.get(t);
        const cntTxt = info ? ` (${info.count})` : '';
        const star = recTime === t ? ' ★' : '';
        const tip = info
          ? `เวลาเจาะ ${t} น. — นัดแล้ว ${info.count} ราย${recTime === t ? ' (ระบบแนะนำ: เคสน้อยสุด)' : ''}`
          : `เวลาเจาะ ${t} น.`;
        return `<button type="button" class="choice-pill lab ${modalLabTime === t ? 'active' : ''}" data-lrm-time="${t}" title="${escapeHtml(tip)}">${t}${cntTxt}${star}</button>`;
      }).join('');
      elTimePills.querySelectorAll('[data-lrm-time]').forEach(btn => {
        btn.onclick = () => {
          modalLabTime = btn.dataset.lrmTime;
          renderModalTimePills();
        };
      });
    };
    renderModalTimePills();

    backdrop.querySelectorAll('input[name="lrm-fasting"]').forEach(r => {
      r.onchange = () => { modalFasting = r.value; };
    });

    const getSourceList = () => {
      if (activeSource === 'rtnlfu') return rtnlfuList;
      if (activeSource === 'rtnl') return rtnlList;
      return allList;
    };

    backdrop.querySelectorAll('[data-lrm-src]').forEach(tabBtn => {
      tabBtn.onclick = () => {
        activeSource = tabBtn.dataset.lrmSrc || 'all';
        backdrop.querySelectorAll('[data-lrm-src]').forEach(b => {
          const isAct = b.dataset.lrmSrc === activeSource;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        renderLeftPane(true);
        elSearch.focus();
      };
    });

    const initCheckedForRoutine = (routine) => {
      checkedMap = new Map();
      if (!routine) return;
      for (const item of routine.items) {
        const isDup = Boolean(checkDuplicateOrder('LAB', item));
        checkedMap.set(item.code, !isDup);
      }
    };

    const updateConfirmButton = () => {
      const routine = filteredRoutines[activeIdx] || null;
      if (!routine) {
        elConfirm.disabled = true;
        elConfirm.textContent = 'เพิ่มรายการ LAB ที่เลือก';
        return;
      }
      const selectable = routine.items.filter(it => !checkDuplicateOrder('LAB', it));
      const selectedCount = selectable.filter(it => checkedMap.get(it.code)).length;
      elChkAll.checked = selectable.length > 0 && selectedCount === selectable.length;
      elChkAll.indeterminate = selectedCount > 0 && selectedCount < selectable.length;
      elChkAll.disabled = selectable.length === 0;

      elConfirm.disabled = selectedCount === 0;
      elConfirm.textContent = selectedCount > 0
        ? `เพิ่มชุด "${routine.name}" (${selectedCount} รายการ) [Enter]`
        : `รายการในชุด "${routine.name}" ถูกสั่งครบแล้ว`;
    };

    const renderRightPane = () => {
      const routine = filteredRoutines[activeIdx] || null;
      if (!routine) {
        elActiveName.textContent = '-';
        elRightCount.textContent = '0 รายการ';
        elRightTbody.innerHTML = '<tr><td colspan="4" class="lrm-empty-cell">ไม่พบชุด Routine LAB ที่ตรงกับคำค้นหา</td></tr>';
        updateConfirmButton();
        return;
      }

      elActiveName.textContent = routine.name;
      elRightCount.textContent = `${routine.items.length} รายการ`;

      elRightTbody.innerHTML = routine.items.map((it, idx) => {
        const dupMsg = checkDuplicateOrder('LAB', it);
        const isDup = Boolean(dupMsg);
        const isChecked = !isDup && Boolean(checkedMap.get(it.code));
        return `
          <tr class="lrm-lab-row ${idx % 2 === 1 ? 'is-alt' : ''} ${isDup ? 'is-dup' : ''} ${isChecked ? 'is-checked' : ''}" data-lab-code="${escapeHtml(it.code)}" title="${isDup ? escapeHtml(dupMsg) : 'คลิกเพื่อเลือก/ยกเลิกรายการนี้'}">
            <td style="text-align:center;">
              <input type="checkbox" class="lrm-item-chk" data-chk-code="${escapeHtml(it.code)}" ${isChecked ? 'checked' : ''} ${isDup ? 'disabled' : ''}>
            </td>
            <td class="font-mono" style="text-align:center;">
              <span class="lrm-code-pill">${escapeHtml(it.oappCln)}</span>
            </td>
            <td class="lrm-lab-name">${escapeHtml(it.name)}</td>
            <td style="text-align:right;">
              ${isDup
                ? '<span class="badge badge-warning">สั่งแล้ว</span>'
                : (it.price > 0 ? `<span class="lrm-price">${it.price.toLocaleString()} ฿</span>` : '<span class="text-muted text-sm">-</span>')}
            </td>
          </tr>
        `;
      }).join('');

      elRightTbody.querySelectorAll('tr.lrm-lab-row:not(.is-dup)').forEach(tr => {
        tr.onclick = (e) => {
          const code = tr.dataset.labCode;
          const chk = tr.querySelector('.lrm-item-chk');
          const nextVal = e.target === chk ? chk.checked : !checkedMap.get(code);
          checkedMap.set(code, nextVal);
          if (chk) chk.checked = nextVal;
          tr.classList.toggle('is-checked', nextVal);
          updateConfirmButton();
        };
      });

      updateConfirmButton();
    };

    const selectRoutineIndex = (idx, scrollIntoView = false) => {
      if (!filteredRoutines.length) {
        activeIdx = 0;
        renderRightPane();
        return;
      }
      activeIdx = Math.max(0, Math.min(filteredRoutines.length - 1, idx));
      elLeftTbody.querySelectorAll('tr.lrm-rtn-row').forEach((tr, i) => {
        tr.classList.toggle('is-active', i === activeIdx);
      });
      if (scrollIntoView) {
        const activeRow = elLeftTbody.querySelector('tr.lrm-rtn-row.is-active');
        activeRow?.scrollIntoView({ block: 'nearest' });
      }
      initCheckedForRoutine(filteredRoutines[activeIdx]);
      renderRightPane();
    };

    const renderLeftPane = (resetIndex = true) => {
      const q = searchTerm.trim().toLowerCase();
      const src = getSourceList();
      filteredRoutines = !q
        ? src
        : src.filter(r =>
            r.name.toLowerCase().includes(q) ||
            r.items.some(it =>
              it.name.toLowerCase().includes(q) ||
              it.code.toLowerCase().includes(q) ||
              it.oappCln.toLowerCase().includes(q)
            )
          );

      elLeftCount.textContent = `${filteredRoutines.length} ชุด`;
      if (resetIndex || activeIdx >= filteredRoutines.length) activeIdx = 0;

      if (!filteredRoutines.length) {
        elLeftTbody.innerHTML = '<tr><td class="lrm-empty-cell">ไม่พบรายการที่ค้นหา</td></tr>';
        renderRightPane();
        return;
      }

      elLeftTbody.innerHTML = filteredRoutines.map((r, idx) => `
        <tr class="lrm-rtn-row ${idx % 2 === 1 ? 'is-alt' : ''} ${idx === activeIdx ? 'is-active' : ''}" data-ridx="${idx}">
          <td class="lrm-rtn-cell">
            <span class="lrm-rtn-name">${escapeHtml(r.name)}</span>
            <span class="lrm-rtn-cnt">${r.items.length}</span>
          </td>
        </tr>
      `).join('');

      elLeftTbody.querySelectorAll('tr.lrm-rtn-row').forEach(tr => {
        tr.onclick = () => {
          selectRoutineIndex(Number(tr.dataset.ridx), false);
        };
        tr.ondblclick = () => {
          selectRoutineIndex(Number(tr.dataset.ridx), false);
          confirmSelectedRoutine();
        };
      });

      initCheckedForRoutine(filteredRoutines[activeIdx]);
      renderRightPane();
    };

    const confirmSelectedRoutine = () => {
      const routine = filteredRoutines[activeIdx];
      if (!routine) return;

      const selectedItems = routine.items.filter(it => checkedMap.get(it.code) && !checkDuplicateOrder('LAB', it));
      if (!selectedItems.length) {
        showToast(`ไม่มีรายการ LAB ใหม่ที่จะเพิ่มจากชุด "${routine.name}" (อาจสั่งซ้ำครบแล้ว)`, 'warning');
        return;
      }

      // Sync LAB time & fasting state with main widget
      state.entryLabTime = modalLabTime;
      state.entryLabFasting = modalFasting;
      renderLabTimePills(state.selectedSlot);
      root.querySelectorAll('input[name="bw-fasting"]').forEach(r => {
        r.checked = r.value === modalFasting;
      });
      if (state.entryClinic?.kind === 'LAB') {
        elOtherTime.value = modalLabTime;
      }

      const labClinicCode = SHORT_CLINIC_MAP['7'].cln;
      let addedCount = 0;
      let skippedCount = 0;

      for (const item of selectedItems) {
        if (checkDuplicateOrder('LAB', item)) {
          skippedCount++;
          continue;
        }
        state.basketItems.push({
          uid: Date.now() + Math.random(),
          kind: 'LAB',
          cln: labClinicCode,
          code: item.code,
          oappCln: item.oappCln,
          name: item.name,
          futime: modalLabTime,
          dscrptn: item.name.slice(0, 90),
        });
        addedCount++;
      }

      const totalSkipped = (routine.items.length - selectedItems.length) + skippedCount;
      rebuildAutoDesc();
      renderBasketTable();
      closeModal();

      if (addedCount > 0) {
        const skipNote = totalSkipped > 0 ? ` (ข้าม ${totalSkipped} รายการ)` : '';
        showToast(`เพิ่มชุด LAB "${routine.name}" เรียบร้อย ${addedCount} รายการ${skipNote}`, 'success');
      } else {
        showToast(`รายการในชุด "${routine.name}" ถูกสั่งไว้แล้ว`, 'warning');
      }
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filteredRoutines.length) {
          selectRoutineIndex((activeIdx + 1) % filteredRoutines.length, true);
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filteredRoutines.length) {
          selectRoutineIndex((activeIdx - 1 + filteredRoutines.length) % filteredRoutines.length, true);
        }
        return;
      }
      if (e.key === 'Enter') {
        // Don't hijack Enter if user explicitly focused Close/Cancel or tab button
        const activeEl = document.activeElement;
        if (activeEl && (activeEl.id === 'lrm-close' || activeEl.id === 'lrm-cancel' || activeEl.classList.contains('lrm-tab') || activeEl.classList.contains('choice-pill'))) {
          return;
        }
        e.preventDefault();
        confirmSelectedRoutine();
      }
    };

    const closeModal = () => {
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
    };

    // Wire events
    backdrop.querySelector('#lrm-close').onclick = closeModal;
    backdrop.querySelector('#lrm-cancel').onclick = closeModal;
    elConfirm.onclick = confirmSelectedRoutine;
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });

    elChkAll.onchange = () => {
      const routine = filteredRoutines[activeIdx];
      if (!routine) return;
      const checked = elChkAll.checked;
      for (const it of routine.items) {
        if (!checkDuplicateOrder('LAB', it)) {
          checkedMap.set(it.code, checked);
        }
      }
      renderRightPane();
    };

    elSearch.addEventListener('input', () => {
      searchTerm = elSearch.value;
      elSearchClear.classList.toggle('hidden', !searchTerm);
      renderLeftPane(true);
    });
    elSearchClear.onclick = () => {
      elSearch.value = '';
      searchTerm = '';
      elSearchClear.classList.add('hidden');
      renderLeftPane(true);
      elSearch.focus();
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(backdrop);
    renderLeftPane(true);
    setTimeout(() => elSearch.focus(), 30);
  }

  // Show full detail popover/modal when user clicks truncated detail cell
  function showBasketDetailModal(title, fullText) {
    document.querySelectorAll('.basket-detail-modal').forEach(el => el.remove());
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop basket-detail-modal';
    backdrop.innerHTML = `
      <div class="modal-box" style="max-width:480px;">
        <div class="modal-header">
          <h3 class="card-title">${escapeHtml(title || 'รายละเอียดรายการนัด')}</h3>
          <button type="button" class="btn btn-sm btn-outline" id="bdm-close">ปิด</button>
        </div>
        <div class="modal-body" style="padding:1rem 1.15rem; font-size:0.95rem; line-height:1.65; color:#0f172a; word-break:break-word;">
          ${escapeHtml(fullText || '-')}
        </div>
        <div class="modal-footer" style="justify-content:flex-end;">
          <button type="button" class="btn btn-primary btn-sm" id="bdm-ok">ตกลง</button>
        </div>
      </div>
    `;
    const close = () => backdrop.remove();
    backdrop.querySelector('#bdm-close').onclick = close;
    backdrop.querySelector('#bdm-ok').onclick = close;
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    document.body.appendChild(backdrop);
  }

  function removeBasketByKey(key) {
    if (!key) return;
    // Remember index to keep selection on adjacent row after delete
    const keys = getBasketRowKeys();
    const curIdx = keys.indexOf(key);

    if (key === 'main') {
      if (!hasExistingMainClinicAppt()) {
        showToast('บังคับรวมนัดคลินิกหลัก (Slot) เนื่องจากผู้ป่วยยังไม่มีนัดคลินิกนี้ในวันที่เลือก', 'warning');
        return;
      }
      state.includeMainSlot = false;
      root.querySelector('#bw-main-desc-wrap').classList.add('hidden');
    } else {
      const uid = Number(key);
      state.basketItems = state.basketItems.filter(x => x.uid !== uid);
      rebuildAutoDesc();
    }

    const nextKeys = getBasketRowKeys();
    if (nextKeys.length) {
      state.selectedBasketKey = nextKeys[Math.min(curIdx, nextKeys.length - 1)];
    } else {
      state.selectedBasketKey = null;
    }
    renderBasketTable();
    root.querySelector('#bw-basket-wrap')?.focus();
  }

  function getBasketRowKeys() {
    const keys = [];
    if (state.includeMainSlot && elCln.value) keys.push('main');
    for (const it of state.basketItems) keys.push(String(it.uid));
    return keys;
  }

  // Render Unified Staging Basket Table
  function renderBasketTable() {
    const tbody = root.querySelector('#bw-basket-tbody');
    const rowsHtml = [];
    const validKeys = getBasketRowKeys();
    if (state.selectedBasketKey && !validKeys.includes(state.selectedBasketKey)) {
      state.selectedBasketKey = validKeys[0] || null;
    }

    if (state.includeMainSlot && elCln.value) {
      const ownClinicObj = state.clinics.find(c => c.cln === elCln.value);
      const ownName = ownClinicObj ? ownClinicObj.clinic_name : elCln.value;
      const ownCode = encodeClinicPreview(elCln.value);
      const slotTime = state.selectedSlot ? state.selectedSlot.slot_label : 'ยังไม่เลือก Slot';
      const descText = elDesc.value || '-';
      const isSel = state.selectedBasketKey === 'main';
      rowsHtml.push(`
        <tr class="appt-row-slot ${isSel ? 'basket-row-selected' : ''}" data-bkey="main" data-btitle="Slot — ${escapeHtml(ownName)}" data-bdesc="${escapeHtml(descText)}">
          <td class="col-fit"><span class="badge badge-success">Slot</span></td>
          <td class="col-fit font-mono" style="text-align:center;"><strong>${escapeHtml(ownCode)}</strong></td>
          <td class="col-fit"><strong>${escapeHtml(ownName)}</strong></td>
          <td class="col-fit font-mono" style="text-align:center;">${escapeHtml(slotTime)}</td>
          <td class="col-desc-compact" data-view-desc="1" title="${escapeHtml(descText)} (คลิกเพื่อดูเต็ม)">${escapeHtml(descText)}</td>
          <td class="col-fit" style="text-align:center;">
            <span class="badge badge-neutral" style="font-size:0.68rem;" title="บังคับรวมนัดคลินิกหลักเนื่องจากผู้ป่วยยังไม่มีนัดคลินิกนี้ในวันที่เลือก">บังคับ</span>
          </td>
        </tr>
      `);
    }

    for (const it of state.basketItems) {
      const badge =
        it.kind === 'LAB' ? '<span class="badge badge-warning">LAB</span>' :
        it.kind === 'XRAY' ? '<span class="badge badge-indigo">X-RAY</span>' :
        it.kind === 'PRCD' ? '<span class="badge badge-violet">หัตถการ</span>' :
        '<span class="badge badge-neutral">คลินิกอื่น (เดิม)</span>';
      const descText = it.dscrptn || '-';
      const keyStr = String(it.uid);
      const isSel = state.selectedBasketKey === keyStr;

      rowsHtml.push(`
        <tr class="${isSel ? 'basket-row-selected' : ''}" data-bkey="${keyStr}" data-btitle="${escapeHtml(it.kind)} — ${escapeHtml(it.name)}" data-bdesc="${escapeHtml(descText)}">
          <td class="col-fit">${badge}</td>
          <td class="col-fit font-mono" style="text-align:center;"><strong>${escapeHtml(it.oappCln)}</strong></td>
          <td class="col-fit">${escapeHtml(it.name)}</td>
          <td class="col-fit font-mono" style="text-align:center;">${escapeHtml(it.futime || '-')}</td>
          <td class="col-desc-compact" data-view-desc="1" title="${escapeHtml(descText)} (คลิกเพื่อดูเต็ม)">${escapeHtml(descText)}</td>
          <td class="col-fit" style="text-align:center;">
            <button type="button" class="btn-icon-del" data-rm-uid="${it.uid}" title="ลบรายการนี้ออกจากตาราง (Del)" aria-label="ลบรายการ">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </td>
        </tr>
      `);
    }

    if (!rowsHtml.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-muted" style="text-align:center; padding:0.75rem;">ยังไม่มีรายการนัด</td></tr>';
      return;
    }

    tbody.innerHTML = rowsHtml.join('');

    // Row click selects row (for keyboard ArrowUp/ArrowDown + Delete) and clicking detail cell opens full view
    tbody.querySelectorAll('tr[data-bkey]').forEach(tr => {
      tr.onclick = (e) => {
        if (e.target.closest('button')) return;
        state.selectedBasketKey = tr.dataset.bkey;
        tbody.querySelectorAll('tr[data-bkey]').forEach(r =>
          r.classList.toggle('basket-row-selected', r.dataset.bkey === state.selectedBasketKey)
        );
        root.querySelector('#bw-basket-wrap')?.focus();
        if (e.target.closest('[data-view-desc]')) {
          showBasketDetailModal(tr.dataset.btitle, tr.dataset.bdesc);
        }
      };
    });

    const rmMainBtn = tbody.querySelector('#bw-rm-main-slot');
    if (rmMainBtn) {
      rmMainBtn.onclick = (e) => {
        e.stopPropagation();
        removeBasketByKey('main');
      };
    }
    tbody.querySelectorAll('[data-rm-uid]').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        removeBasketByKey(String(btn.dataset.rmUid));
      };
    });
  }

  // Keyboard navigation on Basket Table: ArrowUp / ArrowDown to select row, Delete to remove
  const basketWrapEl = root.querySelector('#bw-basket-wrap');
  if (basketWrapEl) {
    basketWrapEl.addEventListener('focus', () => {
      const keys = getBasketRowKeys();
      if (keys.length && (!state.selectedBasketKey || !keys.includes(state.selectedBasketKey))) {
        state.selectedBasketKey = keys[0];
        renderBasketTable();
      }
    });
    basketWrapEl.addEventListener('keydown', (e) => {
      const keys = getBasketRowKeys();
      if (!keys.length) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const curIdx = keys.indexOf(state.selectedBasketKey);
        if (curIdx >= keys.length - 1) {
          root.querySelector('#bw-btn-save-print')?.focus();
          return;
        }
        const nextIdx = curIdx < 0 ? 0 : curIdx + 1;
        state.selectedBasketKey = keys[nextIdx];
        renderBasketTable();
        basketWrapEl.querySelector(`tr[data-bkey="${state.selectedBasketKey}"]`)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const curIdx = keys.indexOf(state.selectedBasketKey);
        if (curIdx <= 0) {
          const descWrap = root.querySelector('#bw-main-desc-wrap');
          if (descWrap && !descWrap.classList.contains('hidden')) elDesc.focus();
          else elOtherDetail.focus();
          return;
        }
        state.selectedBasketKey = keys[curIdx - 1];
        renderBasketTable();
        basketWrapEl.querySelector(`tr[data-bkey="${state.selectedBasketKey}"]`)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Delete') {
        if (!state.selectedBasketKey) return;
        e.preventDefault();
        removeBasketByKey(state.selectedBasketKey);
      } else if (e.key === 'Enter' && state.selectedBasketKey) {
        e.preventDefault();
        const tr = basketWrapEl.querySelector(`tr[data-bkey="${state.selectedBasketKey}"]`);
        if (tr) showBasketDetailModal(tr.dataset.btitle, tr.dataset.bdesc);
      }
    });
  }

  function hasExistingMainClinicAppt(dateStr = elDate.value) {
    if (!dateStr || !state.patient || !elCln.value) return false;
    const { sameClinicSlots, sameClinicNormal } = getPatientDateConflicts(dateStr);
    return sameClinicSlots.length > 0 || sameClinicNormal.length > 0;
  }

  function syncIncludeMainSlotRule(dateStr = elDate.value) {
    const alreadyHasMain = hasExistingMainClinicAppt(dateStr);
    const shouldInclude = !alreadyHasMain;
    const changed = state.includeMainSlot !== shouldInclude;

    state.includeMainSlot = shouldInclude;
    root.querySelector('#bw-main-desc-wrap')?.classList.toggle('hidden', !shouldInclude);

    if (changed) {
      renderBasketTable();
    }
  }

  // ================= DAY OVERVIEW + SLOT CARDS + FILTERABLE DAY PATIENTS =================
  const MOCK_FIRST_NAMES = [
    'นายสมชาย', 'นางสมใจ', 'นายประเสริฐ', 'นางมาลี', 'นายบุญมี', 'นางลำไย',
    'นายวิชัย', 'นางสุภาพร', 'นายอำนวย', 'นางจันทร์เพ็ญ', 'นายทองดี', 'นางสมศรี',
    'นายประสิทธิ์', 'นางวันเพ็ญ', 'นายสุรชัย', 'นางปราณี', 'นายถวิล', 'นางบุญเรือน',
    'นายจำรัส', 'นางสายฝน', 'นายณรงค์', 'นางกัลยา', 'นายมานะ', 'นางอรุณ',
    'นายสำราญ', 'นางรำไพ', 'นายนิคม', 'นางพยอม', 'นายสมบัติ', 'นางคำปุ่น',
  ];
  const MOCK_LAST_NAMES = [
    'ใจดี', 'สุขใจ', 'มั่นคง', 'ศรีสุข', 'พงษ์สวัสดิ์', 'แก้วมณี',
    'บุญช่วย', 'วงศ์ษา', 'ทองคำ', 'ชัยชนะ', 'รุ่งเรือง', 'สว่างจิตต์',
    'เจริญสุข', 'อินทร์แก้ว', 'โพธิ์ทอง', 'แสงจันทร์', 'คำมี', 'ศรีวิไล',
  ];

  function buildMockDayOverlay(realData, dateStr) {
    const ratios = [0.70, 1.00, 0.40, 0.25, 0.55, 0.30];
    const mockPatients = [];
    const mockLabCounts = {};
    let seq = 1;

    const clonedSlots = (realData.slots || []).map((s, idx) => {
      if (s.is_break) return { ...s };
      const quota = Math.max(1, Number(s.max_quota) || 20);
      const ratio = ratios[idx % ratios.length];
      const booked = Math.min(quota, Math.max(1, Math.round(quota * ratio)));
      const remaining = Math.max(0, quota - booked);
      const status = remaining === 0 ? 'full' : booked / quota >= 0.8 ? 'warning' : 'available';

      for (let i = 0; i < booked; i++) {
        const hnNum = 590000 + seq;
        const fn = MOCK_FIRST_NAMES[(seq - 1) % MOCK_FIRST_NAMES.length];
        const ln = MOCK_LAST_NAMES[(seq * 3) % MOCK_LAST_NAMES.length];
        const hasLab = s.allow_lab && (i % 2 === 0);
        const hasXray = s.allow_xray && (i % 3 === 0);
        const fuok = idx === 0 && i < Math.floor(booked * 0.45) ? 1 : 0;
        const labTime = hasLab && s.labTimeOptions?.length ? s.labTimeOptions[i % s.labTimeOptions.length] : '';
        if (labTime) mockLabCounts[labTime] = (mockLabCounts[labTime] || 0) + 1;
        const noteParts = [`นัดตรวจตามเวลา ${s.slot_label} (กรุณามาตรงเวลานัดหมาย)`];
        if (labTime) noteParts.push(`เจาะ LAB ${labTime}`);
        if (hasXray && s.xrayRecommendedTime) noteParts.push(`X-RAY ${s.xrayRecommendedTime}`);

        mockPatients.push({
          id: -seq,
          isMock: true,
          hn: String(hnNum),
          patientName: `${fn} ${ln}`,
          slot_id: s.id,
          slotLabel: s.slot_label,
          fudate: dateStr,
          futime: s.futime_int || 900,
          fuok,
          labCount: hasLab ? (i % 4 === 0 ? 3 : 2) : 0,
          xrayCount: hasXray ? 1 : 0,
          prcdCount: 0,
          dscrptn: noteParts.join(' '),
        });
        seq++;
      }

      return { ...s, booked, remaining, status };
    });

    // Attach balanced labLoad & recommendedLabTime to mock slots
    for (const s of clonedSlots) {
      const opts = s.labTimeOptions || [];
      if (opts.length) {
        const target = Math.max(1, Math.ceil((Number(s.max_quota) || 20) / opts.length));
        s.labLoad = opts.map(t => ({ time: t, count: mockLabCounts[t] || 0, target }));
        let best = s.labLoad[0];
        for (const item of s.labLoad) {
          if (item.count < best.count) best = item;
        }
        s.recommendedLabTime = best.time;
      }
    }

    return {
      data: {
        ...realData,
        slots: clonedSlots,
        totalClinicAppointments: mockPatients.length,
        isMock: true,
      },
      patients: mockPatients,
    };
  }

  async function loadAvailability() {
    const cln = elCln.value;
    const date = elDate.value;
    if (!cln || !date) return;

    const grid = root.querySelector('#bw-slot-grid');
    state.isLoadingSlots = true;
    const saveBtnLoading = root.querySelector('#bw-btn-save-print');
    if (saveBtnLoading) saveBtnLoading.disabled = true;
    grid.innerHTML = '<div class="text-muted">กำลังตรวจสอบตาราง Slot และรายชื่อคนไข้วันนี้...</div>';

    try {
      const [rawData, dayPtsRes, dayClinicsRes] = await Promise.all([
        api(`/api/slots/availability?cln=${encodeURIComponent(cln)}&date=${encodeURIComponent(date)}`),
        api(`/api/slots/day-patients?cln=${encodeURIComponent(cln)}&date=${encodeURIComponent(date)}`),
        api(`/api/slots/day-clinic-summary?date=${encodeURIComponent(date)}`).catch(() => ({ date, totalPatients: 0, totalRows: 0, totalClinicPatients: 0, clinics: [] })),
      ]);

      let data = rawData;
      let patients = dayPtsRes.patients || [];
      if (isAdmin && state.mockDayData) {
        const mocked = buildMockDayOverlay(rawData, date);
        data = mocked.data;
        patients = mocked.patients;
      }

      state.availability = data;
      state.dayPatients = patients;
      state.dayClinicSummary = dayClinicsRes;
      renderDayClinicSummary();

      const holAlert = root.querySelector('#bw-holiday-alert');
      const saveBtn = root.querySelector('#bw-btn-save-print');
      if (!data.isWorkday) {
        const reason = data.isHoliday ? `วันหยุดราชการ: ${data.holidayName}` : 'วันหยุดเสาร์-อาทิตย์';
        holAlert.classList.remove('hidden');
        holAlert.innerHTML = `
          <div><strong>วันหยุด — ไม่สามารถลงนัดได้!</strong> วันที่ ${escapeHtml(formatThaiDate(date, true))} เป็น <strong>${escapeHtml(reason)}</strong></div>
          <button type="button" class="btn btn-sm btn-warning" id="bw-jump-workday">เลื่อนไปวันทำการถัดไป</button>
        `;
        holAlert.querySelector('#bw-jump-workday').onclick = async () => {
          const nw = await api(`/api/master/next-workday?date=${encodeURIComponent(date)}&offsetDays=1`);
          await selectAppointmentDate(nw.date, true);
        };
        if (saveBtn) saveBtn.disabled = true;
      } else {
        holAlert.classList.add('hidden');
        if (saveBtn) saveBtn.disabled = false;
      }

      const activeSlots = (data.slots || []).filter(s => !s.is_break);
      const totalQuota = activeSlots.reduce((s, x) => s + Number(x.max_quota || 0), 0);
      const bookedTotal = data.totalClinicAppointments || 0;
      const normalTotal = Number(data.unslottedCount || 0);
      const remainTotal = Math.max(0, totalQuota - bookedTotal);
      const pctTotal = totalQuota > 0 ? Math.round((bookedTotal / totalQuota) * 100) : 0;
      const clinicName = data.clinic?.clinic_name || cln;

      root.querySelector('#bw-day-hero-date').textContent = formatThaiDate(date, true);
      const countdownEl = root.querySelector('#bw-day-countdown');
      if (countdownEl) {
        const diffDays = calcAppointmentDayDiff(todayYmd, date);
        if (diffDays !== null) {
          const info = formatDayDiffBreakdown(diffDays);
          countdownEl.className = `day-countdown-hero is-${info.tone}`;
          countdownEl.title = `นับจากวันนี้ (${formatThaiDate(todayYmd)}) จนถึงวันที่นัด (${formatThaiDate(date)}) = ${diffDays} วัน`;
          countdownEl.innerHTML = `
            <span class="day-countdown-num">${escapeHtml(info.main)}</span>${info.sub ? `<span class="day-countdown-sub">(${escapeHtml(info.sub)})</span>` : ''}
          `;
        } else {
          countdownEl.className = 'day-countdown-hero hidden';
          countdownEl.innerHTML = '';
        }
      }
      renderDateConflictBanner(date);
      const mockBadge = state.mockDayData
        ? ' <span class="badge badge-warning">โหมดข้อมูลจำลอง (Mock Data)</span>'
        : '';
      root.querySelector('#bw-day-hero-sub').innerHTML =
        `คลินิก: <strong>${escapeHtml(clinicName)}</strong> ${data.isWorkday ? '<span class="badge badge-success">วันทำการปกติ</span>' : '<span class="badge badge-danger">วันหยุด</span>'}${mockBadge}`;

      renderDayHeroKpis();
      renderSlotCards(data.slots || []);
      renderDayPatientsList();
    } catch (err) {
      grid.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
    } finally {
      state.isLoadingSlots = false;
      const saveBtnDone = root.querySelector('#bw-btn-save-print');
      if (saveBtnDone && (!state.availability || state.availability.isWorkday !== false)) {
        saveBtnDone.disabled = false;
      }
    }
  }

  function renderDayHeroKpis() {
    const data = state.availability;
    const kpiEl = root.querySelector('#bw-day-mini-kpis');
    if (!kpiEl || !data) return;
    const activeSlots = (data.slots || []).filter(s => !s.is_break);
    const totalQuota = activeSlots.reduce((s, x) => s + Number(x.max_quota || 0), 0);
    const bookedTotal = data.totalClinicAppointments || 0;
    const normalTotal = Number(data.unslottedCount || 0);
    const remainTotal = Math.max(0, totalQuota - bookedTotal);
    const pctTotal = totalQuota > 0 ? Math.round((bookedTotal / totalQuota) * 100) : 0;
    const showNormalKpi = state.dayViewMode !== 'slot_only' && normalTotal > 0;

    kpiEl.innerHTML = `
      <div class="day-mini-kpi">
        <div class="v" style="color:var(--primary);">${bookedTotal}</div>
        <div class="l">นัด Slot</div>
      </div>
      ${showNormalKpi ? `
        <div class="day-mini-kpi is-normal-kpi" title="รายการนัดปกติ (นอกระบบ Slot) ของคลินิกนี้ในวันนี้">
          <div class="v" style="color:#334155;">${normalTotal}</div>
          <div class="l">นัดปกติ</div>
        </div>
      ` : ''}
      <div class="day-mini-kpi">
        <div class="v" style="color:var(--success);">${remainTotal}</div>
        <div class="l">ว่างคงเหลือ</div>
      </div>
      <div class="day-mini-kpi">
        <div class="v">${totalQuota}</div>
        <div class="l">โควต้ารวม</div>
      </div>
      <div class="day-mini-kpi">
        <div class="v" style="color:${pctTotal >= 100 ? 'var(--danger)' : pctTotal >= 80 ? 'var(--warning)' : 'var(--text-primary)'};">${pctTotal}%</div>
        <div class="l">ความหนาแน่น</div>
      </div>
    `;
  }

  function setDayViewMode(nextMode) {
    state.dayViewMode = nextMode === 'slot_only' ? 'slot_only' : 'all';
    saveDayViewMode(state.dayViewMode);
    root.querySelectorAll('input[name="bw-day-view-mode"]').forEach(chk => {
      const isActive = chk.value === state.dayViewMode;
      chk.checked = isActive;
      chk.closest('.upcoming-chk-opt')?.classList.toggle('active', isActive);
    });
    render12MonthCalendar();
    renderDayHeroKpis();
    renderDayPatientsList();
  }

  root.querySelectorAll('input[name="bw-day-view-mode"]').forEach(chk => {
    chk.addEventListener('change', () => {
      if (chk.checked) {
        setDayViewMode(chk.value);
      } else {
        setDayViewMode(chk.value === 'slot_only' ? 'all' : 'slot_only');
      }
    });
  });

  function renderDayPatientsList() {
    const q = (elDayPtsFilter.value || '').trim().toLowerCase();

    const modeScopedPatients = state.dayViewMode === 'slot_only'
      ? state.dayPatients.filter(p => Number(p.slot_id || 0) > 0)
      : state.dayPatients;

    // Filter by clicked Slot if state.filterSlotId is active, else default to mode-scoped appointments
    let baseList = modeScopedPatients;
    let activeSlotLabel = '';
    if (state.filterSlotId !== null) {
      const slotObj = (state.availability?.slots || []).find(s => s.id === state.filterSlotId);
      activeSlotLabel = slotObj ? slotObj.slot_label : '';
      baseList = modeScopedPatients.filter(p => Number(p.matchedSlotId || p.slot_id) === Number(state.filterSlotId));
    }

    const list = baseList.filter(p =>
      !q ||
      String(p.hn).includes(q) ||
      String(p.patientName || '').toLowerCase().includes(q) ||
      String(p.slotLabel || '').toLowerCase().includes(q) ||
      String(p.dscrptn || '').toLowerCase().includes(q)
    );

    const totalDayCount = state.dayPatients.length;
    const slotDayCount = state.dayPatients.filter(p => Number(p.slot_id || 0) > 0).length;
    const normalDayCount = totalDayCount - slotDayCount;

    const lblDayAll = root.querySelector('#bw-day-mode-lbl-all');
    const lblDaySlot = root.querySelector('#bw-day-mode-lbl-slot');
    if (lblDayAll) lblDayAll.textContent = `ทั้งหมด (${totalDayCount})`;
    if (lblDaySlot) lblDaySlot.textContent = `เฉพาะ Slot (${slotDayCount})`;

    const dayCountsEl = root.querySelector('#bw-day-pts-counts');
    if (dayCountsEl) {
      dayCountsEl.innerHTML = `
        <span class="badge badge-success" title="จำนวนนัดในระบบ Slot">Slot ${slotDayCount}</span>
        <span class="badge badge-normal-white" title="จำนวนนัดปกติ (นอกระบบ Slot)">นัดปกติ ${normalDayCount}</span>
      `;
    }

    const modeLabel = state.dayViewMode === 'slot_only' ? 'นัด Slot' : 'นัดทั้งหมด';
    if (state.filterSlotId !== null) {
      root.querySelector('#bw-day-pts-title').textContent =
        `Slot ${activeSlotLabel} (${list.length}) • Slot ${slotDayCount} | ปกติ ${normalDayCount}`;
      elBtnShowAll.className = 'btn btn-sm btn-outline';
      elBtnShowAll.textContent = `แสดง${modeLabel} (${modeScopedPatients.length})`;
    } else {
      root.querySelector('#bw-day-pts-title').textContent =
        `รายชื่อนัดวันนี้ (Slot ${slotDayCount} | ปกติ ${normalDayCount})`;
      elBtnShowAll.className = 'btn btn-sm btn-primary';
      elBtnShowAll.textContent = `แสดง${modeLabel} (${modeScopedPatients.length})`;
    }

    const body = root.querySelector('#bw-day-pts-body');
    const pager = root.querySelector('#bw-day-pts-pager');
    body.classList.toggle('hidden', !state.showDayPatients);
    root.querySelector('#bw-toggle-day-pts').textContent = state.showDayPatients ? 'ซ่อน' : `แสดง (${list.length})`;

    if (!list.length) {
      body.innerHTML = `<div class="text-muted text-sm" style="padding:0.75rem 0.9rem;">${
        state.filterSlotId !== null
          ? `ยังไม่มีผู้ป่วยใน Slot ${escapeHtml(activeSlotLabel)} (กด "แสดงนัด Slot ทั้งหมด" เพื่อดูรายการรวมทั้งหมด)`
          : 'ยังไม่มีผู้ป่วยนัดผ่านระบบ Slot ในคลินิกนี้ของวันที่เลือก'
      }</div>`;
      if (pager) {
        pager.classList.add('hidden');
        pager.style.display = 'none';
        pager.innerHTML = '';
      }
      return;
    }

    const pageSize = Number(state.dayPtsPageSize) || 25;
    const totalItems = list.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    if (state.dayPtsPage > totalPages) state.dayPtsPage = totalPages;
    if (state.dayPtsPage < 1) state.dayPtsPage = 1;
    const startIdx = (state.dayPtsPage - 1) * pageSize;
    const endIdx = Math.min(startIdx + pageSize, totalItems);
    const pageList = list.slice(startIdx, endIdx);

    body.innerHTML = `
      <table class="day-patients-table">
        <thead>
          <tr>
            <th class="col-fit">HN</th>
            <th class="col-fit">ชื่อ-สกุล</th>
            <th class="col-fit">ช่วงเวลา Slot</th>
            <th class="col-fit">เตรียมตรวจ</th>
            <th class="col-note-compact">หมายเหตุ</th>
            <th class="col-fit" style="text-align:center;">สถานะ</th>
            <th class="col-fit" style="text-align:center;">จัดการ</th>
          </tr>
        </thead>
        <tbody>
          ${pageList.map(p => {
            const isCurrentPt = state.patient && Number(p.hn) === Number(state.patient.hn);
            const rowCls = getAppointmentRowClass(p);
            const isPastDay = isPastAppointmentDate(p.fudate || state.selectedDate);
            const isSlotRow = Boolean(p.slot_id && Number(p.slot_id) > 0);
            const badges = [];
            const hasSplitLab = p.ownLabCount !== undefined || p.otherClinicLabs !== undefined || p.unlinkedLabCount !== undefined;
            if (hasSplitLab) {
              if (p.ownLabCount) {
                badges.push(`<span class="badge badge-warning" title="LAB แนบมากับคลินิกนี้">LAB ${p.ownLabCount}</span>`);
              }
              if (p.otherClinicLabs?.length) {
                for (const oc of p.otherClinicLabs) {
                  badges.push(`<span class="badge badge-danger" title="LAB แนบอยู่กับคลินิกอื่น (${escapeHtml(oc.clinicName)})">LAB ${escapeHtml(oc.clinicName)} ${oc.count}</span>`);
                }
              }
              if (p.unlinkedLabCount) {
                badges.push(`<span class="badge badge-neutral" title="LAB จาก HI เดิม (ไม่ผูก Slot)">LAB HI ${p.unlinkedLabCount}</span>`);
              }
            } else if (p.labCount) {
              badges.push(`<span class="badge badge-warning">LAB ${p.labCount}</span>`);
            }
            if (p.xrayCount) badges.push(`<span class="badge badge-indigo">XR ${p.xrayCount}</span>`);
            if (p.prcdCount) badges.push(`<span class="badge badge-violet">หัตถการ ${p.prcdCount}</span>`);
            if (p.clinic0Notes?.length) {
              badges.push(`<span class="badge badge-primary" title="${escapeHtml(`เพิ่มเติม: ${p.clinic0Notes.join(' / ')}`)}">เพิ่มเติม (${p.clinic0Notes.length})</span>`);
            }
            const noteDisplay = [
              String(p.dscrptn || '').trim(),
              ...(p.clinic0Notes || []).map(n => `[เพิ่มเติม] ${n}`),
            ].filter(Boolean).join(' • ');
            const statusText = p.fuok === 1
              ? '<span class="badge badge-neutral">มาตามนัด</span>'
              : rowCls === 'appt-row-overdue'
                ? '<span class="badge badge-danger">ไม่มาตามนัด</span>'
                : isSlotRow
                  ? '<span class="badge badge-success">นัด Slot</span>'
                  : '<span class="badge badge-normal-white">นัดปกติ</span>';
            const slotBadgeHtml = isSlotRow
              ? `<span class="badge badge-primary">${escapeHtml(p.slotLabel)}</span>`
              : `<span class="badge badge-normal-white">${escapeHtml(p.slotLabel)}</span>`;
            return `
              <tr class="${rowCls}" data-day-oapp-id="${p.id}" data-day-past="${isPastDay ? '1' : '0'}">
                <td class="col-fit font-mono"><strong>${escapeHtml(p.hn)}</strong></td>
                <td class="col-fit">${escapeHtml(p.patientName)} ${isCurrentPt ? '<span class="badge badge-violet">ผู้ป่วยคนนี้</span>' : ''}</td>
                <td class="col-fit">${slotBadgeHtml}</td>
                <td class="col-fit">${badges.length ? badges.join(' ') : '<span class="text-muted">-</span>'}</td>
                <td class="col-note-compact" title="${escapeHtml(noteDisplay || '-')}">${escapeHtml(noteDisplay || '-')}</td>
                <td class="col-fit" style="text-align:center;">${statusText}</td>
                <td class="col-fit" style="text-align:center;">
                  <div class="action-icon-group">
                    ${!isPastDay ? `
                      <button type="button" class="btn-icon-print" data-print-day-id="${p.id}" title="ดู / พิมพ์ใบนัด PDF" aria-label="พิมพ์ใบนัด">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                          <polyline points="6 9 6 2 18 2 18 9"></polyline>
                          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                          <rect x="6" y="14" width="12" height="8"></rect>
                        </svg>
                      </button>
                    ` : ''}
                    ${!isPastDay ? `
                      <button type="button" class="btn-icon-move" data-move-day-id="${p.id}" title="${isSlotRow ? 'ย้ายนัด / จัดการ LAB' : 'ย้ายนัดปกติ → นัด Slot'}" aria-label="${isSlotRow ? 'ย้ายนัด' : 'ย้ายนัดปกติเป็น Slot'}">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                          <line x1="16" y1="2" x2="16" y2="6"></line>
                          <line x1="8" y1="2" x2="8" y2="6"></line>
                          <line x1="3" y1="10" x2="21" y2="10"></line>
                          <path d="M9 16l2 2 4-4"></path>
                        </svg>
                      </button>
                    ` : ''}
                    ${isSlotRow && ((isAdmin && !lockCln) || !getOwnClinicCode() || elCln.value === getOwnClinicCode()) ? `
                      <button type="button" class="btn-icon-del" data-del-day-id="${p.id}" data-del-slot-id="${p.slot_id}" title="ลบนัด Slot" aria-label="ลบนัด Slot">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                          <line x1="18" y1="6" x2="6" y2="18"></line>
                          <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                      </button>
                    ` : ''}
                  </div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;

    body.querySelectorAll('[data-print-day-id]').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const oid = Number(btn.dataset.printDayId);
        if (oid < 0) {
          showToast('รายการนี้เป็นข้อมูลจำลอง (Mock Data) สำหรับทดสอบหน้าจอเท่านั้น', 'info');
          return;
        }
        openA5PrintModal(oid, false);
      };
    });
    body.querySelectorAll('[data-move-day-id]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const moveId = Number(btn.dataset.moveDayId);
        if (moveId < 0) {
          showToast('รายการนี้เป็นข้อมูลจำลอง (Mock Data) ปิดสวิตช์ Mock เพื่อกลับสู่ข้อมูลจริง', 'info');
          return;
        }
        const actor = initialDct || currentUser?.dct || '';
        const res = await openRescheduleOappModal({
          oappId: moveId,
          clinics: state.clinics,
          scopeCln: lockCln ? elCln.value : '',
          actorDct: actor,
        });
        if (res?.rescheduled) {
          await syncViewAfterReschedule(res);
          if (res.printAfter && res.id) openA5PrintModal(res.id, false);
        }
      };
    });
    body.querySelectorAll('[data-del-day-id]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const delId = Number(btn.dataset.delDayId);
        if (delId < 0) {
          showToast('รายการนี้เป็นข้อมูลจำลอง (Mock Data) ปิดสวิตช์ Mock เพื่อกลับสู่ข้อมูลจริง', 'info');
          return;
        }
        const delSlotId = Number(btn.dataset.delSlotId || 0);
        if (!delSlotId || delSlotId <= 0) {
          showToast('ลบได้เฉพาะรายการนัดที่เป็นระบบ Slot เท่านั้น', 'warning');
          return;
        }
        const ownCln = getOwnClinicCode();
        if (!(isAdmin && !lockCln) && ownCln && elCln.value !== ownCln) {
          showToast(
            lockCln
              ? 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ ลบได้เฉพาะคลินิกที่ล็อกไว้เท่านั้น'
              : 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ กรุณาสลับไปยังคลินิกนั้นก่อนลบ',
            'warning'
          );
          return;
        }
        const actor = initialDct || currentUser?.dct || '';
        const res = await openDeleteOappModal({
          oappId: delId,
          scopeCln: (isAdmin && !lockCln) ? '' : ownCln,
          actorDct: actor,
          defaultDeleteSiblings: true,
        });
        if (res?.deleted) {
          if (state.patient?.hn) {
            await lookupPatient(state.patient.hn, elVn.value, lockCln ? initialCln : elCln.value);
          } else {
            await Promise.all([load12MonthCalendar(), loadAvailability()]);
          }
        }
      };
    });
    if (pager) {
      const showPager = state.showDayPatients && totalItems > 0;
      pager.classList.toggle('hidden', !showPager);
      pager.style.display = showPager ? 'flex' : 'none';
      if (showPager) {
        const curPage = state.dayPtsPage;
        const maxPageBtns = 5;
        let pStart = Math.max(1, curPage - Math.floor(maxPageBtns / 2));
        let pEnd = Math.min(totalPages, pStart + maxPageBtns - 1);
        if (pEnd - pStart + 1 < maxPageBtns) {
          pStart = Math.max(1, pEnd - maxPageBtns + 1);
        }
        const pageBtns = [];
        for (let pg = pStart; pg <= pEnd; pg++) {
          pageBtns.push(`<button type="button" class="btn btn-sm ${pg === curPage ? 'btn-primary' : 'btn-outline'}" data-dp-page="${pg}" style="min-width:28px; padding:0.15rem 0.45rem; font-size:0.76rem;">${pg}</button>`);
        }
        const sizeOpts = [10, 25, 50, 100];
        pager.innerHTML = `
          <div class="text-muted" style="white-space:nowrap;">
            แสดง <strong>${startIdx + 1}-${endIdx}</strong> จาก <strong>${totalItems}</strong> รายการ
          </div>
          <div class="flex items-center gap-2" style="flex-wrap:wrap; margin-left:auto;">
            <label class="flex items-center gap-1 text-muted" style="margin:0; white-space:nowrap;">
              <span>แสดง</span>
              <select id="bw-day-pts-pagesize" class="form-select" style="width:auto; padding:0.14rem 1.5rem 0.14rem 0.45rem; font-size:0.76rem; height:auto;">
                ${sizeOpts.map(sz => `<option value="${sz}" ${sz === pageSize ? 'selected' : ''}>${sz}</option>`).join('')}
              </select>
              <span>รายการ/หน้า</span>
            </label>
            <div class="flex items-center gap-1">
              <button type="button" class="btn btn-sm btn-outline" data-dp-page="1" ${curPage <= 1 ? 'disabled' : ''} title="หน้าแรก" style="padding:0.15rem 0.4rem; font-size:0.76rem;">&laquo;</button>
              <button type="button" class="btn btn-sm btn-outline" data-dp-page="${curPage - 1}" ${curPage <= 1 ? 'disabled' : ''} title="หน้าก่อนหน้า" style="padding:0.15rem 0.45rem; font-size:0.76rem;">&lsaquo;</button>
              ${pageBtns.join('')}
              <button type="button" class="btn btn-sm btn-outline" data-dp-page="${curPage + 1}" ${curPage >= totalPages ? 'disabled' : ''} title="หน้าถัดไป" style="padding:0.15rem 0.45rem; font-size:0.76rem;">&rsaquo;</button>
              <button type="button" class="btn btn-sm btn-outline" data-dp-page="${totalPages}" ${curPage >= totalPages ? 'disabled' : ''} title="หน้าสุดท้าย" style="padding:0.15rem 0.4rem; font-size:0.76rem;">&raquo;</button>
            </div>
          </div>
        `;
        const sizeSel = pager.querySelector('#bw-day-pts-pagesize');
        if (sizeSel) {
          sizeSel.onchange = () => {
            state.dayPtsPageSize = Number(sizeSel.value) || 25;
            state.dayPtsPage = 1;
            renderDayPatientsList();
            body.scrollTop = 0;
          };
        }
        pager.querySelectorAll('[data-dp-page]').forEach(btn => {
          btn.onclick = () => {
            const nextP = Number(btn.dataset.dpPage);
            if (!nextP || nextP === state.dayPtsPage || nextP < 1 || nextP > totalPages) return;
            state.dayPtsPage = nextP;
            renderDayPatientsList();
            body.scrollTop = 0;
          };
        });
      }
    }
  }

  elBtnShowAll.onclick = () => {
    state.filterSlotId = null;
    state.dayPtsPage = 1;
    renderDayPatientsList();
  };
  root.querySelector('#bw-toggle-day-pts').onclick = () => {
    state.showDayPatients = !state.showDayPatients;
    renderDayPatientsList();
  };
  elDayPtsFilter.oninput = () => {
    state.dayPtsPage = 1;
    renderDayPatientsList();
  };

  function renderSlotCards(slots) {
    const grid = root.querySelector('#bw-slot-grid');
    const visibleSlots = (slots || []).filter(s => !s.is_break);
    if (!visibleSlots.length) {
      grid.innerHTML = '<div class="alert alert-warning">คลินิกนี้ยังไม่ได้ตั้งค่าตาราง Slot กรุณาตั้งค่าที่เมนู "ตั้งค่าตาราง Slot"</div>';
      return;
    }

    grid.innerHTML = visibleSlots.map(s => {
      const pct = s.max_quota > 0 ? Math.min(100, Math.round((s.booked / s.max_quota) * 100)) : 0;
      const barCls = s.status === 'full' ? 'full' : s.status === 'warning' ? 'warning' : '';
      const isSelected = state.selectedSlot && state.selectedSlot.id === s.id;
      const cls = `slot-card ${s.status === 'full' ? 'is-full' : ''} ${isSelected ? 'selected' : ''}`;

      const badgeHtml = s.status === 'full'
        ? '<span class="badge badge-danger">เต็ม</span>'
        : `<span class="badge badge-success">ว่าง ${s.remaining}</span>`;

      return `
        <div class="${cls}" data-slot-id="${s.id}" tabindex="0" role="radio" aria-checked="${isSelected ? 'true' : 'false'}" data-enter-ignore="1" title="ใช้ลูกศร ← / → เลือก Slot, กด Enter ไปช่องประเภทตรวจ">
          <div class="flex justify-between items-center gap-2">
            <div class="slot-time-title">${escapeHtml(s.slot_label)}</div>
            ${badgeHtml}
          </div>
          ${renderSlotBlocksHtml(s.booked, s.max_quota)}
        </div>
      `;
    }).join('');

    const slotCards = [...grid.querySelectorAll('.slot-card')];
    slotCards.forEach((card, idx) => {
      card.onclick = () => {
        const sid = Number(card.dataset.slotId);
        const found = visibleSlots.find(x => x.id === sid);
        if (found) {
          // Clicking a slot selects it for booking (following main clinic rule) and filters patient list
          state.filterSlotId = found.id;
          syncIncludeMainSlotRule();
          selectSlot(found, true);
          renderDayPatientsList();
        }
      };
      card.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          if (!slotCards.length) return;
          e.preventDefault();
          const nextIdx = e.key === 'ArrowRight'
            ? (idx + 1) % slotCards.length
            : (idx - 1 + slotCards.length) % slotCards.length;
          const nextCard = slotCards[nextIdx];
          nextCard.click();
          nextCard.focus();
          return;
        }
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          focusOtherClinicInput();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          focusActiveClinicBtn();
        }
      });
    });

    const stillValid = state.selectedSlot && visibleSlots.find(x => x.id === state.selectedSlot.id);
    if (stillValid) {
      selectSlot(stillValid, false);
    } else {
      const firstOpen = visibleSlots.find(x => x.status !== 'full') || visibleSlots[0];
      if (firstOpen) selectSlot(firstOpen, false);
    }

    if (state.pendingFocusFirstSlot && slotCards.length) {
      state.pendingFocusFirstSlot = false;
      slotCards[0].click();
      slotCards[0].focus();
    }
  }

  function selectSlot(slot, resetEdited = true) {
    state.selectedSlot = slot;
    if (resetEdited) state.userEditedDesc = false;

    root.querySelectorAll('.slot-card').forEach(el => {
      const isSelected = Number(el.dataset.slotId) === slot.id;
      el.classList.toggle('selected', isSelected);
      el.setAttribute('aria-checked', isSelected ? 'true' : 'false');
    });

    renderLabTimePills(slot, true);
    if (state.entryClinic?.kind === 'LAB' && state.entryLabTime) {
      elOtherTime.value = state.entryLabTime;
    }
    if (resetEdited && state.entryLabTime) {
      state.basketItems.forEach(it => {
        if (it.kind === 'LAB') it.futime = state.entryLabTime;
      });
    }
    if (slot.allow_xray && slot.xrayRecommendedTime) {
      if (state.entryClinic?.kind === 'XRAY') {
        elOtherTime.value = slot.xrayRecommendedTime;
      }
      if (resetEdited) {
        state.basketItems.forEach(it => {
          if (it.kind === 'XRAY') it.futime = slot.xrayRecommendedTime;
        });
      }
    }
    rebuildAutoDesc();
    renderBasketTable();
    if (elDate.value) renderDateConflictBanner(elDate.value);
  }

  function renderLabTimePills(slot, autoSelectBalanced = false) {
    const allowed = (slot?.labTimeOptions && slot.labTimeOptions.length)
      ? slot.labTimeOptions
      : ALL_LAB_TIMES;
    const loadMap = new Map((slot?.labLoad || []).map(x => [x.time, x]));
    const recTime = (slot?.recommendedLabTime && allowed.includes(slot.recommendedLabTime))
      ? slot.recommendedLabTime
      : (allowed[0] || '07:00');

    if (autoSelectBalanced || !state.entryLabTime || !allowed.includes(state.entryLabTime)) {
      state.entryLabTime = recTime;
    }

    const wrap = root.querySelector('#bw-lab-time-pills');
    wrap.innerHTML = allowed.map(t => {
      const info = loadMap.get(t);
      const cntTxt = info ? ` (${info.count})` : '';
      const star = recTime === t ? ' ★' : '';
      const tip = info
        ? `เวลาเจาะ ${t} น. — นัดแล้ว ${info.count} ราย${recTime === t ? ' (ระบบเฉลี่ยเคสแนะนำ)' : ''}`
        : `เวลาเจาะ ${t} น.`;
      return `<button type="button" class="choice-pill lab ${state.entryLabTime === t ? 'active' : ''}" data-lab-time="${t}" title="${escapeHtml(tip)}">${t}${cntTxt}${star}</button>`;
    }).join('');

    wrap.querySelectorAll('[data-lab-time]').forEach(btn => {
      btn.onclick = () => {
        state.entryLabTime = btn.dataset.labTime;
        elOtherTime.value = state.entryLabTime;
        wrap.querySelectorAll('[data-lab-time]').forEach(b => b.classList.toggle('active', b === btn));
        state.basketItems.forEach(it => {
          if (it.kind === 'LAB') it.futime = state.entryLabTime;
        });
        rebuildAutoDesc();
        renderBasketTable();
      };
    });
  }

  root.querySelectorAll('input[name="bw-fasting"]').forEach(r => {
    r.onchange = () => {
      state.entryLabFasting = r.value;
      rebuildAutoDesc();
    };
  });

  // ================= MULTI-CLINIC TODAY VISIT PICKER MODAL =================
  function openVisitPickerModal(patient, visits, currentVn = null) {
    return new Promise((resolve) => {
      document.querySelectorAll('.bw-visit-picker-modal').forEach(el => el.remove());

      const vstDate = visits[0]?.vstdate || todayYmd;
      let activeIdx = Math.max(0, visits.findIndex(v => Number(v.vn) === Number(currentVn)));

      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop bw-visit-picker-modal';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.innerHTML = `
        <div class="modal-box" style="max-width:780px; width:95%;">
          <div class="modal-header">
            <div>
              <h3 class="card-title" style="margin:0;">เลือกคลินิก / Visit (VN) ของวันนี้</h3>
              <div class="text-sm text-muted" style="margin-top:0.15rem;">
                HN <strong class="font-mono">${escapeHtml(patient?.hn || '-')}</strong>
                ${escapeHtml(patient?.fullName || '')}
                • พบลงทะเบียน <strong>${visits.length} รายการ</strong> วันนี้ (${escapeHtml(formatThaiDate(vstDate, true))})
              </div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="bw-vp-close" aria-label="ปิด">&times;</button>
          </div>
          <div class="modal-body" style="padding:0.85rem 1rem; max-height:68vh; overflow:auto;">
            <div class="text-sm text-muted" style="margin-bottom:0.6rem;">
              ผู้ป่วยมีการลงทะเบียนหลายคลินิกในวันนี้ กรุณาเลือกรายการที่ต้องการใช้ลงนัด (คลิกแถว หรือกดลูกศร ↑/↓ + Enter)
            </div>
            <div style="border:1px solid var(--border); border-radius:8px; overflow-x:auto;">
              <table class="day-patients-table" id="bw-vp-table" style="margin:0; width:100%;">
                <thead>
                  <tr>
                    <th class="col-fit" style="text-align:center;">#</th>
                    <th class="col-fit" style="text-align:center;">เวลาลงทะเบียน</th>
                    <th class="col-fit" style="text-align:center;">รหัส cln</th>
                    <th>ชื่อคลินิก</th>
                    <th class="col-fit" style="text-align:center;">VN</th>
                    <th class="col-fit" style="text-align:center;">HN</th>
                    <th class="col-fit" style="text-align:center;">เลือก</th>
                  </tr>
                </thead>
                <tbody id="bw-vp-list">
                  ${visits.map((v, idx) => {
                    const isSlotCln = Boolean(v.slotCln);
                    const regTime = v.vsttimeFull || v.vsttimeText || '-';
                    const rowHn = v.hn || patient?.hn || '-';
                    return `
                      <tr class="bw-vp-item" data-vp-idx="${idx}" tabindex="0" style="cursor:pointer; transition:background 0.12s;">
                        <td class="col-fit font-mono" style="text-align:center;">
                          <span class="badge badge-neutral font-mono" style="font-size:0.74rem;">${idx + 1}</span>
                        </td>
                        <td class="col-fit font-mono" style="text-align:center; font-weight:600; white-space:nowrap;">${escapeHtml(regTime)}</td>
                        <td class="col-fit font-mono" style="text-align:center; font-weight:700; color:#334155;">${escapeHtml(v.cln || '-')}</td>
                        <td>
                          <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                            <strong style="color:#0f172a;">${escapeHtml(v.clinicName || v.cln || '-')}</strong>
                            ${isSlotCln ? '<span class="badge badge-success" style="font-size:0.7rem;">ระบบ Slot</span>' : ''}
                          </div>
                        </td>
                        <td class="col-fit font-mono" style="text-align:center; font-weight:700; color:#0369a1;">${escapeHtml(v.vn)}</td>
                        <td class="col-fit font-mono" style="text-align:center; color:#334155;">${escapeHtml(rowHn)}</td>
                        <td class="col-fit" style="text-align:center;">
                          <button type="button" class="btn btn-sm btn-primary bw-vp-pick-btn" data-vp-idx="${idx}">เลือก</button>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
          <div class="modal-footer" style="justify-content:flex-end;">
            <button type="button" class="btn btn-outline btn-sm" id="bw-vp-cancel">ยกเลิก (Esc)</button>
          </div>
        </div>
      `;

      const rows = [...backdrop.querySelectorAll('tr.bw-vp-item')];
      const highlight = () => {
        rows.forEach((tr, idx) => {
          const isAct = idx === activeIdx;
          tr.style.background = isAct ? '#e0f2fe' : '';
          tr.style.outline = isAct ? '2px solid #0284c7' : '';
          tr.style.outlineOffset = isAct ? '-2px' : '';
        });
      };

      let settled = false;
      const cleanup = (chosen) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.remove();
        resolve(chosen);
      };

      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cleanup(null);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          activeIdx = (activeIdx + 1) % visits.length;
          highlight();
          rows[activeIdx]?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          activeIdx = (activeIdx - 1 + visits.length) % visits.length;
          highlight();
          rows[activeIdx]?.focus();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          cleanup(visits[activeIdx] || null);
        } else if (/^[1-9]$/.test(e.key)) {
          const n = Number(e.key) - 1;
          if (n >= 0 && n < visits.length) {
            e.preventDefault();
            e.stopPropagation();
            cleanup(visits[n]);
          }
        }
      };

      rows.forEach((tr, idx) => {
        tr.onmouseenter = () => { activeIdx = idx; highlight(); };
        tr.onclick = () => cleanup(visits[idx]);
      });
      backdrop.querySelectorAll('.bw-vp-pick-btn').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          cleanup(visits[Number(btn.dataset.vpIdx)]);
        };
      });

      backdrop.querySelector('#bw-vp-close').onclick = () => cleanup(null);
      backdrop.querySelector('#bw-vp-cancel').onclick = () => cleanup(null);
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) cleanup(null); });

      document.addEventListener('keydown', onKeyDown, true);
      document.body.appendChild(backdrop);
      highlight();
      setTimeout(() => rows[activeIdx]?.focus(), 20);
    });
  }

  // ================= PATIENT LOOKUP =================
  async function lookupPatient(hnVal, vnVal, clnVal = '', opts = {}) {
    const interactive = Boolean(opts?.interactive);
    const hn = String(hnVal !== undefined ? hnVal : (elHn.value || '')).trim();
    const vn = String(vnVal !== undefined ? vnVal : (elVn.value || '')).trim();
    if (!hn && !vn) {
      showToast('กรุณากรอก HN หรือ VN', 'warning');
      if (!lockHn) elHn.focus();
      return;
    }

    try {
      const qs = new URLSearchParams();
      if (hn) qs.set('hn', hn);
      if (vn) qs.set('vn', vn);
      const effectiveCln = lockCln ? initialCln : (clnVal || '');
      if (effectiveCln) qs.set('cln', effectiveCln);

      const data = await api(`/api/oapp/patient-context?${qs.toString()}`);
      const todayVisits = Array.isArray(data.todayVisits)
        ? data.todayVisits
        : (Array.isArray(data.sameDayVisits) ? data.sameDayVisits : []);
      state.sameDayVisits = todayVisits;

      // If interactive search (manual HN lookup) and patient registered multiple clinics/visits today, prompt user to pick
      let selectedVisit = data.visit;
      let pickedClinicCln = '';
      if (interactive && !hideAllPatientInputs && !vn && todayVisits.length >= 2) {
        const chosen = await openVisitPickerModal(data.patient, todayVisits, data.visit?.vn);
        if (chosen) {
          selectedVisit = chosen;
          if (!lockCln && chosen.slotCln && state.clinics.some(c => c.cln === chosen.slotCln)) {
            pickedClinicCln = chosen.slotCln;
          }
        }
      }

      state.patient = data.patient;
      state.visit = selectedVisit;
      syncOrderFormLockState();

      elHn.value = data.patient.hn;
      const hnTxt = root.querySelector('#bw-hn-text');
      if (hnTxt) hnTxt.textContent = data.patient.hn;

      if (selectedVisit?.vn) {
        elVn.value = selectedVisit.vn;
        const vnTxt = root.querySelector('#bw-vn-text');
        if (vnTxt) vnTxt.textContent = selectedVisit.vn;
      } else {
        elVn.value = '';
      }

      if (lockCln) {
        setLockedClinicDisplay(initialCln);
      } else if (pickedClinicCln) {
        selectClinic(pickedClinicCln, { reload: false, persist: false });
      } else if (clnVal && state.clinics.some(c => c.cln === clnVal || c.oapp_cln_code === clnVal)) {
        selectClinic(clnVal, { reload: false, persist: false });
      } else if (!elCln.value && data.resolvedClinic && state.clinics.some(c => c.cln === data.resolvedClinic.cln)) {
        selectClinic(data.resolvedClinic.cln, { reload: false, persist: false });
      }

      const card = root.querySelector('#bw-patient-card');
      card.classList.remove('hidden');
      const clinicLabel = state.resolvedClinicLabel || elCln.value || '';
      const rawInitDct = String(initialDct || '').trim();
      const rawVisitDct = String(selectedVisit?.dct || '').trim();
      const effectiveDct = (rawInitDct && rawInitDct.length < 4 && rawVisitDct.startsWith(rawInitDct))
        ? rawVisitDct
        : (rawInitDct || rawVisitDct || String(currentUser?.dct || '').trim());
      if (effectiveDct) {
        await resolveBannerDct(effectiveDct);
      } else if (currentUser?.fullName) {
        state.resolvedDctText = currentUser.fullName;
        state.resolvedDctTitle = currentUser.fullName;
      } else {
        state.resolvedDctText = '';
        state.resolvedDctTitle = '';
      }
      const dctLabel = state.resolvedDctText || '';
      const dctTitle = state.resolvedDctTitle || dctLabel;
      const allAppts3m = data.upcomingAppointments || [];
      const upcomingOnly = allAppts3m.filter(r => String(r.fudate || '') >= todayYmd);
      state.patientAllAppointments = allAppts3m;
      state.patientAppointments = upcomingOnly;
      const groupedUpcoming = groupPatientAppointmentsByVnAndCln(upcomingOnly);
      const upCount = groupedUpcoming.length;

      card.innerHTML = `
        <div class="patient-banner compact">
          <div class="flex items-center gap-2" style="flex-wrap:wrap; min-width:0; flex:1;">
            <span class="patient-hn-tag">HN ${escapeHtml(data.patient.hn)}</span>
            <strong style="font-size:1.04rem; white-space:nowrap;">${escapeHtml(data.patient.fullName)}</strong>
            <span class="badge badge-neutral" style="font-size:0.76rem;">${escapeHtml(data.patient.sex)} • ${escapeHtml(data.patient.ageText)}</span>
            <span class="text-sm" style="color:#cbd5e1;">
              | สิทธิ: <strong style="color:#fff;">${escapeHtml(data.patient.pttypeName)}</strong>
              ${selectedVisit ? ` | VN <strong id="bw-banner-vn" style="color:#fff;">${escapeHtml(selectedVisit.vn)}</strong>` : ''}
              ${(!hideAllPatientInputs && todayVisits.length >= 2) ? `
                <button type="button" id="bw-btn-switch-vn"
                  style="margin-left:0.25rem; padding:0.12rem 0.5rem; border-radius:999px; border:1px solid #38bdf8; background:rgba(56,189,248,0.18); color:#bae6fd; font-size:0.74rem; font-weight:700; cursor:pointer;"
                  title="ผู้ป่วยลงทะเบียน ${todayVisits.length} รายการในวันนี้ — คลิกเพื่อเลือกคลินิก / VN">เปลี่ยน VN วันนี้ (${todayVisits.length})</button>
              ` : ''}
              ${(hideAllPatientInputs && clinicLabel) ? ` | คลินิก: <strong id="bw-banner-cln" style="color:#7dd3fc;">${escapeHtml(clinicLabel)}</strong>` : ''}
              ${dctLabel ? ` | ผู้นัด: <strong id="bw-banner-dct" style="color:#7dd3fc;" title="${escapeHtml(dctTitle)}">${escapeHtml(dctLabel)}</strong>` : ''}
            </span>
          </div>
          <div style="flex-shrink:0;">
            ${upCount ? `
              <button type="button" id="bw-btn-view-upcoming"
                style="display:inline-flex; align-items:center; gap:0.35rem; padding:0.3rem 0.72rem; border-radius:999px; border:1.5px solid #fbbf24; background:rgba(251,191,36,0.16); color:#fde68a; font-weight:700; font-size:0.82rem; cursor:pointer; transition:all 0.15s;"
                title="คลิกเพื่อดูรายละเอียดรายการนัดล่วงหน้า">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                  <line x1="16" y1="2" x2="16" y2="6"></line>
                  <line x1="8" y1="2" x2="8" y2="6"></line>
                  <line x1="3" y1="10" x2="21" y2="10"></line>
                </svg>
                <span>พบนัดล่วงหน้า ${upCount} รายการ</span>
              </button>
            ` : ''}
          </div>
        </div>
      `;

      const btnSwitchVn = card.querySelector('#bw-btn-switch-vn');
      if (btnSwitchVn) {
        btnSwitchVn.onclick = async () => {
          const chosen = await openVisitPickerModal(data.patient, todayVisits, state.visit?.vn);
          if (!chosen || Number(chosen.vn) === Number(state.visit?.vn)) return;
          const nextCln = (!lockCln && chosen.slotCln && state.clinics.some(c => c.cln === chosen.slotCln))
            ? chosen.slotCln
            : (lockCln ? initialCln : elCln.value);
          await lookupPatient(data.patient.hn, chosen.vn, nextCln);
        };
      }

      const btnViewUp = card.querySelector('#bw-btn-view-upcoming');
      if (btnViewUp) {
        btnViewUp.onmouseenter = () => { btnViewUp.style.background = 'rgba(251,191,36,0.3)'; };
        btnViewUp.onmouseleave = () => { btnViewUp.style.background = 'rgba(251,191,36,0.16)'; };
        btnViewUp.onclick = () => openUpcomingAppointmentsModal(data.patient, groupedUpcoming);
      }

      const upTitle = root.querySelector('#bw-upcoming-title');
      if (upTitle) {
        const initCount = state.upcomingTimeRange === 'past3m' ? allAppts3m.length : upcomingOnly.length;
        upTitle.textContent = `รายการนัดของ HN ${data.patient.hn} (${initCount} รายการ)`;
      }

      if (opts?.focusVnApptDate && data.vnAppointmentDate && /^\d{4}-\d{2}-\d{2}$/.test(data.vnAppointmentDate)) {
        const targetYmd = data.vnAppointmentDate;
        state.selectedDate = targetYmd;
        elDate.value = targetYmd;
        const [sY, sM] = String(state.calStartMonth || todayYmd.slice(0, 7)).split('-').map(Number);
        const [tY, tM] = targetYmd.split('-').map(Number);
        const diffM = (tY - sY) * 12 + (tM - sM);
        if (diffM < 0 || diffM >= 9) {
          state.calStartMonth = targetYmd.slice(0, 7);
          state.calQuarterOffset = 0;
        } else {
          state.calQuarterOffset = Math.max(0, Math.min(6, Math.floor(diffM / 3) * 3));
        }
      }

      updateUpcomingFilterUI();
      renderBasketTable();
      await Promise.all([load12MonthCalendar(), loadAvailability()]);
      if (opts?.focusVnApptDate && data.vnAppointmentDate) {
        highlightSelectedDayInCalendar(true);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openUpcomingAppointmentsModal(patient, upcomingRows) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const sorted = [...(upcomingRows || [])].sort((a, b) => {
      const da = String(a.fudate || '').slice(0, 10);
      const db = String(b.fudate || '').slice(0, 10);
      if (da !== db) return da < db ? -1 : 1;
      const ta = Number(a.futime || 0);
      const tb = Number(b.futime || 0);
      if (ta !== tb) return ta - tb;
      return Number(a.id || 0) - Number(b.id || 0);
    });

    backdrop.innerHTML = `
      <div class="modal-box" style="max-width:860px; width:95%;">
        <div class="modal-header">
          <div>
            <h3 class="card-title">พบนัดล่วงหน้า ${sorted.length} รายการ — HN ${escapeHtml(patient.hn)} ${escapeHtml(patient.fullName)}</h3>
            <div class="text-sm text-muted">คลิกที่รายการหรือปุ่มเครื่องพิมพ์เพื่อเปิดดูใบนัด A5 PDF</div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="upm-close">&times;</button>
        </div>
        <div class="modal-body" style="padding:0.9rem 1.1rem; max-height:68vh; overflow:auto;">
          ${sorted.length ? `
            <div style="border:1px solid var(--border); border-radius:8px; overflow-x:auto;">
              <table class="day-patients-table">
                <thead>
                  <tr>
                    <th class="col-fit">วันที่นัด</th>
                    <th class="col-fit" style="text-align:center;">เวลา</th>
                    <th class="col-fit">คลินิก</th>
                    <th>หมายเหตุ / รายการ</th>
                    <th class="col-fit">ผู้นัด</th>
                    <th class="col-fit" style="text-align:center;">พิมพ์</th>
                  </tr>
                </thead>
                <tbody>
                  ${sorted.map(r => {
                    const rowCls = getAppointmentRowClass(r);
                    return `
                      <tr class="${rowCls}" data-upm-id="${r.id}" style="cursor:pointer;">
                        <td class="col-fit"><strong>${escapeHtml(formatThaiDate(r.fudate))}</strong></td>
                        <td class="col-fit font-mono" style="text-align:center;">${escapeHtml(r.futimeText || '-')}</td>
                        <td class="col-fit"><strong>${escapeHtml(r.clinicName || r.cln)}</strong> <span class="text-muted font-mono" style="font-size:0.74rem;">(${escapeHtml(r.cln)})</span></td>
                        <td>${escapeHtml(r.dscrptn || '-')}</td>
                        <td class="col-fit" title="${escapeHtml(r.dctFullTitle || r.dct || '')}">${escapeHtml(r.dctName || r.dct || '-')}</td>
                        <td class="col-fit" style="text-align:center;">
                          <button type="button" class="btn-icon-print" data-upm-print="${r.id}" title="ดู / พิมพ์ใบนัด PDF" aria-label="พิมพ์ใบนัด">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                              <polyline points="6 9 6 2 18 2 18 9"></polyline>
                              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                              <rect x="6" y="14" width="12" height="8"></rect>
                            </svg>
                          </button>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="text-muted text-sm">ไม่พบรายการนัดล่วงหน้า</div>'}
        </div>
        <div class="modal-footer" style="justify-content:space-between;">
          <button type="button" class="btn btn-outline" id="upm-scroll-all">ดูตารางรายการนัดทั้งหมดด้านล่าง</button>
          <button type="button" class="btn btn-primary" id="upm-ok">ปิดหน้าต่าง</button>
        </div>
      </div>
    `;

    const close = () => {
      document.removeEventListener('keydown', onEsc);
      backdrop.remove();
    };
    const onEsc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onEsc);

    backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
    backdrop.querySelector('#upm-close').onclick = close;
    backdrop.querySelector('#upm-ok').onclick = close;
    backdrop.querySelector('#upm-scroll-all').onclick = () => {
      close();
      switchCenterTab('upcoming');
    };
    backdrop.querySelectorAll('[data-upm-id]').forEach(tr => {
      tr.onclick = () => openA5PrintModal(Number(tr.dataset.upmId), false);
    });

    document.body.appendChild(backdrop);
  }

  function getOwnClinicCode() {
    if (lockCln) {
      return String(state.initialOwnCln || initialCln || elCln.value || '').trim();
    }
    return String(elCln.value || state.selectedCln || state.initialOwnCln || '').trim();
  }

  function getOwnClinicDisplayLabel() {
    const code = getOwnClinicCode();
    if (!code) return '-';
    const match = state.clinics.find(c => c.cln === code || c.oapp_cln_code === code);
    if (match) return `${match.cln} - ${match.clinic_name}`;
    return state.resolvedClinicLabel || code;
  }

  function isSameNumericClinicFamily(a, b) {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!/^[134569]/.test(sa) || !/^[134569]/.test(sb)) return false;
    return sa.charAt(0) === sb.charAt(0);
  }

  function isRowInOwnClinic(row) {
    const ownCln = getOwnClinicCode();
    if (!ownCln) return false;
    const rowCln = String(row.cln || '').trim();
    const rowSlotCln = String(row.slotCln || row.slot_cln || '').trim();
    const isHiSlotPrep = Boolean(row.isHiSlotPrep);
    const rawItemType = String(row.itemType || '').toUpperCase();
    const isSubPrep =
      rawItemType === 'LAB' ||
      rawItemType === 'XRAY' ||
      rawItemType === 'PRCD' ||
      (rowCln.length >= 2 && (rowCln.startsWith('7') || rowCln.startsWith('8') || rowCln.startsWith('2')));
    return (
      rowCln === ownCln ||
      rowCln === encodeClinicPreview(ownCln) ||
      isSameNumericClinicFamily(ownCln, rowCln) ||
      (rowSlotCln && rowSlotCln === ownCln) ||
      (isHiSlotPrep && (isSubPrep || rowCln === '0') && !rowSlotCln)
    );
  }

  function groupPatientAppointmentsByVnAndCln(rows = []) {
    const groups = new Map();
    for (const r of rows) {
      const fudate = String(r.fudate || '').slice(0, 10);
      const vnKey = Number(r.vn || 0) > 0 ? `VN:${r.vn}` : `HN:${r.hn || 0}`;
      const rawCln = String(r.cln || '').trim();
      const itemType = String(r.itemType || '').toUpperCase();
      const isLab = itemType === 'LAB' || (rawCln.length >= 2 && rawCln.startsWith('7'));
      const isXray = itemType === 'XRAY' || (rawCln.length >= 2 && rawCln.startsWith('8'));

      if (isLab || isXray) {
        const gType = isLab ? 'LAB' : 'XRAY';
        const gCln = isLab ? '7' : '8';
        const key = `${fudate}|${vnKey}|${gType}`;
        const label = String(r.dscrptn || rawCln).trim();
        if (!groups.has(key)) {
          groups.set(key, {
            ...r,
            cln: gCln,
            itemType: gType,
            clinicName: isLab ? 'คลินิกชันสูตร (LAB)' : 'คลินิกเอกซเรย์ (X-RAY)',
            groupedItems: label ? [label] : [],
            groupedIds: [r.id],
            groupedCount: 1,
            isGroupedSub: true,
          });
        } else {
          const g = groups.get(key);
          g.groupedIds.push(r.id);
          g.groupedCount += 1;
          if (label && !g.groupedItems.includes(label)) g.groupedItems.push(label);
          if (Number(r.futime || 0) > 0 && (!Number(g.futime || 0) || Number(r.futime) < Number(g.futime))) {
            g.futime = r.futime;
            g.futimeText = r.futimeText;
          }
          if (Number(r.slot_id || 0) > 0 && !Number(g.slot_id || 0)) {
            g.slot_id = r.slot_id;
            g.slotCln = r.slotCln || g.slotCln;
          }
          if (r.isHiSlotPrep) g.isHiSlotPrep = true;
        }
      } else {
        const isNote0 = rawCln === '0' || rawCln === '00100';
        const key = isNote0
          ? `${fudate}|${vnKey}|ID:${r.id}`
          : `${fudate}|${vnKey}|CLN:${rawCln}`;
        if (!groups.has(key)) {
          groups.set(key, { ...r, groupedIds: [r.id], groupedCount: 1, isGroupedSub: false });
        } else {
          const g = groups.get(key);
          g.groupedIds.push(r.id);
          g.groupedCount += 1;
          if (Number(r.slot_id || 0) > 0 && !Number(g.slot_id || 0)) {
            g.id = r.id;
            g.slot_id = r.slot_id;
            g.slotCln = r.slotCln;
            g.futime = r.futime;
            g.futimeText = r.futimeText;
            g.dscrptn = r.dscrptn || g.dscrptn;
          }
        }
      }
    }

    return [...groups.values()].map(g => {
      if (g.isGroupedSub) {
        const joined = g.groupedItems.join(', ');
        const suffix = g.groupedCount > 1 ? ` (${g.groupedCount} รายการ)` : '';
        return {
          ...g,
          dscrptn: joined ? `${joined}${suffix}` : `${g.itemType}${suffix}`,
        };
      }
      return g;
    });
  }

  function getPatientAppointmentsOnDate(dateStr) {
    const target = String(dateStr || '').slice(0, 10);
    if (!target) return [];
    const source = (state.patientAllAppointments && state.patientAllAppointments.length)
      ? state.patientAllAppointments
      : (state.patientAppointments || []);
    const onDate = source.filter(a => String(a.fudate || '').slice(0, 10) === target);
    return groupPatientAppointmentsByVnAndCln(onDate).sort((a, b) => {
      const ta = Number(a.futime || 0);
      const tb = Number(b.futime || 0);
      if (ta !== tb) return ta - tb;
      return Number(a.id || 0) - Number(b.id || 0);
    });
  }

  function openDayExistingAppointmentsModal(dateStr) {
    const targetDate = String(dateStr || '').slice(0, 10);
    if (!targetDate || !state.patient) return;
    const initialRows = getPatientAppointmentsOnDate(targetDate);
    if (!initialRows.length) return;

    document.querySelectorAll('#bw-day-existing-modal').forEach(el => el.remove());

    const backdrop = document.createElement('div');
    backdrop.id = 'bw-day-existing-modal';
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'bw-day-exist-title');

    let isClosed = false;
    const close = () => {
      if (isClosed) return;
      isClosed = true;
      document.removeEventListener('keydown', onEsc);
      backdrop.remove();
    };
    const onEsc = (e) => {
      if (e.key !== 'Escape') return;
      const allBackdrops = document.querySelectorAll('.modal-backdrop');
      if (allBackdrops.length && allBackdrops[allBackdrops.length - 1] !== backdrop) return;
      close();
    };
    document.addEventListener('keydown', onEsc);
    backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

    const getRowClinicTagHtml = (r, isOwn) => {
      const rawCln = String(r.cln || '').trim();
      const itemType = String(r.itemType || '').toUpperCase();
      if (itemType === 'LAB' || (rawCln.length >= 2 && rawCln.startsWith('7'))) {
        return `<span class="badge badge-warning" style="font-size:0.7rem;">LAB</span>${isOwn ? ' <span class="badge badge-success" style="font-size:0.7rem;">คลินิกตัวเอง</span>' : ''}`;
      }
      if (itemType === 'XRAY' || (rawCln.length >= 2 && rawCln.startsWith('8'))) {
        return `<span class="badge badge-indigo" style="font-size:0.7rem;">X-RAY</span>${isOwn ? ' <span class="badge badge-success" style="font-size:0.7rem;">คลินิกตัวเอง</span>' : ''}`;
      }
      if (itemType === 'PRCD' || (rawCln.length >= 2 && rawCln.startsWith('2'))) {
        return `<span class="badge badge-violet" style="font-size:0.7rem;">หัตถการ</span>${isOwn ? ' <span class="badge badge-success" style="font-size:0.7rem;">คลินิกตัวเอง</span>' : ''}`;
      }
      return isOwn
        ? '<span class="badge badge-success" style="font-size:0.7rem;">คลินิกตัวเอง</span>'
        : '<span class="badge badge-neutral" style="font-size:0.7rem;">คลินิกอื่น</span>';
    };

    const getRowStatusHtml = (r) => {
      const cls = getAppointmentRowClass(r);
      if (Number(r.fuok) === 1) return '<span class="badge badge-neutral">มาตามนัด</span>';
      if (cls === 'appt-row-overdue') return '<span class="badge badge-danger">ไม่มาตามนัด</span>';
      if (r.isGroupedSub && r.itemType === 'LAB') return `<span class="badge badge-warning">LAB${r.groupedCount > 1 ? ` (${r.groupedCount})` : ''}</span>`;
      if (r.isGroupedSub && r.itemType === 'XRAY') return `<span class="badge badge-indigo">X-RAY${r.groupedCount > 1 ? ` (${r.groupedCount})` : ''}</span>`;
      if (Number(r.slot_id || 0) > 0) return '<span class="badge badge-success">นัด Slot</span>';
      return '<span class="badge badge-normal-white">นัดปกติ</span>';
    };

    const renderContent = () => {
      if (isClosed) return;
      const rows = getPatientAppointmentsOnDate(targetDate);
      if (!rows.length) {
        close();
        return;
      }
      const ownLabel = getOwnClinicDisplayLabel();
      const ownCode = getOwnClinicCode();
      const isPast = isPastAppointmentDate(targetDate);

      backdrop.innerHTML = `
        <div class="modal-box wide" style="max-width:920px; width:96%;">
          <div class="modal-header" style="background:linear-gradient(90deg,#fffbeb,#f8fafc); border-bottom:1px solid #fde68a;">
            <div>
              <h3 id="bw-day-exist-title" class="card-title" style="margin:0; color:#92400e;">
                ผู้ป่วยมีนัดในวันที่ ${escapeHtml(formatThaiDate(targetDate, true))} อยู่แล้ว (${rows.length} รายการ)
              </h3>
              <div class="text-sm text-muted" style="margin-top:0.2rem;">
                <span class="font-mono" style="font-weight:700; color:#0f172a;">HN ${escapeHtml(state.patient.hn)}</span>
                ${escapeHtml(state.patient.fullName)} — เลือกจัดการ ย้ายนัด พิมพ์ใบนัด ลบนัด หรือปิดหน้าต่าง
              </div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="bw-day-exist-close" aria-label="ปิด">&times;</button>
          </div>
          <div class="modal-body" style="padding:0.9rem 1.1rem; max-height:68vh; overflow:auto;">
            <div class="alert alert-info" style="margin-bottom:0.75rem; padding:0.5rem 0.75rem; font-size:0.84rem; display:flex; align-items:center; justify-content:space-between; gap:0.5rem; flex-wrap:wrap;">
              <span>
                ${lockCln
                  ? `<strong>คลินิกตัวเอง (ล็อกตาม HIS):</strong> <span class="font-mono" style="font-weight:700;">${escapeHtml(ownLabel)}</span>`
                  : (isAdmin
                      ? `<strong>สิทธิ์ผู้ดูแลระบบ (Admin):</strong> สามารถลบรายการนัด Slot / HiSlot ได้ทุกคลินิก`
                      : `<strong>คลินิกที่กำลังเลือก:</strong> <span class="font-mono" style="font-weight:700;">${escapeHtml(ownLabel)}</span>`)}
              </span>
              <span class="text-sm">${lockCln
                ? 'ลบนัดได้เฉพาะรายการของคลินิกตัวเองที่เป็นระบบ Slot / HiSlot เท่านั้น'
                : (isAdmin
                    ? 'เลือกพิมพ์ ย้ายนัด หรือลบรายการนัดที่ต้องการได้ทันที'
                    : 'ลบนัดได้เฉพาะคลินิกที่กำลังเลือก (กดปุ่ม "สลับคลินิก" เพื่อจัดการหรือลบนัดคลินิกอื่น)')}</span>
            </div>
            <div style="border:1px solid var(--border); border-radius:8px; overflow-x:auto;">
              <table class="day-patients-table">
                <thead>
                  <tr>
                    <th class="col-fit" style="text-align:center;">เวลา</th>
                    <th class="col-fit">คลินิก / รายการ</th>
                    <th>หมายเหตุ / รายละเอียด</th>
                    <th class="col-fit">ผู้นัด</th>
                    <th class="col-fit" style="text-align:center;">สถานะ</th>
                    <th class="col-fit" style="text-align:center;">จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map(r => {
                    const rowCls = getAppointmentRowClass(r);
                    const isSlotRow = Boolean(r.slot_id && Number(r.slot_id) > 0);
                    const isHiSlotPrep = Boolean(r.isHiSlotPrep);
                    const isOwn = isRowInOwnClinic(r);
                    const rawClnStr = String(r.cln || '').trim();
                    const isSubOrder = Boolean(r.isGroupedSub) || (rawClnStr.length >= 2 && (rawClnStr.startsWith('7') || rawClnStr.startsWith('8') || rawClnStr.startsWith('2')));
                    const canMove = !isPast && !isSubOrder && rawClnStr !== '0' && (!lockCln || isOwn);
                    const canDel = (isSlotRow || isHiSlotPrep) && ((isAdmin && !lockCln) || isOwn);
                    const switchTargetObj = (!lockCln && !canDel && (isSlotRow || isHiSlotPrep) && !isOwn)
                      ? state.clinics.find(c =>
                          c.cln === String(r.slotCln || r.slot_cln || '').trim() ||
                          c.cln === rawClnStr ||
                          c.oapp_cln_code === rawClnStr
                        )
                      : null;
                    const noDelTip = !isOwn
                      ? (lockCln
                          ? `ลบได้เฉพาะคลินิกตัวเอง (${ownCode || '-'}) ที่ล็อกไว้เท่านั้น`
                          : `สลับไปยังคลินิกของรายการนี้ก่อนจึงจะลบได้`)
                      : 'ลบได้เฉพาะรายการนัดที่สร้างจากระบบ Slot / HiSlot เท่านั้น';

                    return `
                      <tr class="${rowCls}" data-dex-id="${r.id}">
                        <td class="col-fit font-mono" style="text-align:center;"><strong>${escapeHtml(r.futimeText || '-')}</strong></td>
                        <td class="col-fit">
                          <div style="display:flex; align-items:center; gap:0.3rem; flex-wrap:wrap;">
                            <strong>${escapeHtml(r.clinicName || r.cln)}</strong>
                            <span class="text-muted font-mono" style="font-size:0.74rem;">(${escapeHtml(r.cln)})</span>
                            ${getRowClinicTagHtml(r, isOwn)}
                          </div>
                        </td>
                        <td>${escapeHtml(r.dscrptn || '-')}</td>
                        <td class="col-fit" title="${escapeHtml(r.dctFullTitle || r.dct || '')}">${escapeHtml(r.dctName || r.dct || '-')}</td>
                        <td class="col-fit" style="text-align:center;">${getRowStatusHtml(r)}</td>
                        <td class="col-fit" style="text-align:center;">
                          <div class="action-icon-group">
                            ${!isPast ? `
                              <button type="button" class="btn-icon-print" data-dex-act="print" data-dex-row-id="${r.id}" title="ดู / พิมพ์ใบนัด PDF" aria-label="พิมพ์ใบนัด">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                                  <polyline points="6 9 6 2 18 2 18 9"></polyline>
                                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                                  <rect x="6" y="14" width="12" height="8"></rect>
                                </svg>
                              </button>
                            ` : ''}
                            ${canMove ? `
                              <button type="button" class="btn-icon-move" data-dex-act="move" data-dex-row-id="${r.id}" title="${isSlotRow ? 'จัดการ / ย้ายนัด / LAB' : 'ย้ายนัดปกติ → นัด Slot'}" aria-label="${isSlotRow ? 'จัดการนัด' : 'ย้ายนัดปกติเป็น Slot'}">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                                  <line x1="16" y1="2" x2="16" y2="6"></line>
                                  <line x1="8" y1="2" x2="8" y2="6"></line>
                                  <line x1="3" y1="10" x2="21" y2="10"></line>
                                  <path d="M9 16l2 2 4-4"></path>
                                </svg>
                              </button>
                            ` : ''}
                            ${canDel ? `
                              <button type="button" class="btn-icon-del" data-dex-act="del" data-dex-row-id="${r.id}" title="ลบนัด Slot" aria-label="ลบนัด">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                                  <line x1="18" y1="6" x2="6" y2="18"></line>
                                  <line x1="6" y1="6" x2="18" y2="18"></line>
                                </svg>
                              </button>
                            ` : (switchTargetObj ? `
                              <button type="button" class="btn btn-sm btn-outline" data-dex-act="switch-cln" data-dex-target-cln="${escapeHtml(switchTargetObj.cln)}" style="padding:0.15rem 0.45rem; font-size:0.72rem; white-space:nowrap;" title="สลับไปยังคลินิก ${escapeHtml(switchTargetObj.clinic_name)} เพื่อจัดการ/ลบนัดนี้">สลับคลินิก</button>
                            ` : `
                              <span class="badge badge-neutral" style="font-size:0.68rem; opacity:0.75; cursor:not-allowed;" title="${escapeHtml(noDelTip)}">${isOwn ? 'นัด HIS' : 'ลบไม่ได้'}</span>
                            `)}
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
          <div class="modal-footer" style="justify-content:space-between; gap:0.5rem; flex-wrap:wrap;">
            <span class="text-sm text-muted">หากต้องการลงนัดเพิ่มเติมหรือดูตาราง Slot ต่อ กดปุ่ม "ปิดหน้าต่าง"</span>
            <button type="button" class="btn btn-primary" id="bw-day-exist-ok">ปิดหน้าต่าง</button>
          </div>
        </div>
      `;

      backdrop.querySelector('#bw-day-exist-close').onclick = close;
      backdrop.querySelector('#bw-day-exist-ok').onclick = close;

      backdrop.querySelectorAll('[data-dex-act]').forEach(btn => {
        btn.onclick = async (e) => {
          e.stopPropagation();
          const act = btn.dataset.dexAct;
          const rowId = Number(btn.dataset.dexRowId);
          const rowObj = rows.find(x => Number(x.id) === rowId);
          if (!rowObj) return;

          if (act === 'print') {
            openA5PrintModal(rowId, false);
            return;
          }
          if (act === 'move') {
            const actor = initialDct || currentUser?.dct || '';
            const res = await openRescheduleOappModal({
              oappId: rowId,
              clinics: state.clinics,
              scopeCln: lockCln ? getOwnClinicCode() : '',
              actorDct: actor,
            });
            if (res?.rescheduled) {
              await syncViewAfterReschedule(res);
              if (res.printAfter && res.id) openA5PrintModal(res.id, false);
              if (res.newDate && res.newDate !== targetDate) {
                close();
              } else {
                renderContent();
              }
            }
            return;
          }
          if (act === 'switch-cln') {
            const targetCln = String(btn.dataset.dexTargetCln || '').trim();
            if (targetCln && !lockCln) {
              selectClinic(targetCln, { reload: true, persist: true });
              renderContent();
              showToast(`สลับไปยังคลินิก ${targetCln} แล้ว สามารถลบนัดได้ทันที`, 'info', 2500);
            }
            return;
          }
          if (act === 'del') {
            if (!(isAdmin && !lockCln) && !isRowInOwnClinic(rowObj)) {
              showToast(
                lockCln
                  ? 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ ลบได้เฉพาะคลินิกที่ล็อกไว้เท่านั้น'
                  : 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ กรุณากดปุ่ม "สลับคลินิก" ก่อนลบ',
                'warning'
              );
              return;
            }
            const actor = initialDct || currentUser?.dct || '';
            const res = await openDeleteOappModal({
              oappId: rowId,
              scopeCln: (isAdmin && !lockCln) ? '' : getOwnClinicCode(),
              actorDct: actor,
              defaultDeleteSiblings: true,
            });
            if (res?.deleted) {
              await lookupPatient(state.patient.hn, elVn.value, lockCln ? initialCln : elCln.value);
              renderContent();
            }
          }
        };
      });
    };

    renderContent();
    document.body.appendChild(backdrop);
  }

  function getPatientDateConflicts(dateStr) {
    const target = String(dateStr || '').slice(0, 10);
    if (!target || !state.patientAppointments?.length) {
      return { sameClinicSlots: [], sameClinicNormal: [], sameClinicAppts: [], otherClinicAppts: [] };
    }
    const onDate = state.patientAppointments.filter(a => String(a.fudate || '').slice(0, 10) === target);
    const sameClinicSlots = onDate.filter(a => isRowInCurrentClinic(a) && Number(a.slot_id || 0) > 0);
    const sameClinicNormal = onDate.filter(a => isRowInCurrentClinic(a) && !(Number(a.slot_id || 0) > 0));
    const otherClinicAppts = onDate.filter(a => {
      if (isRowInCurrentClinic(a)) return false;
      const c = String(a.cln || '').trim();
      // Exclude LAB (7xxx), X-RAY (8xxx), PRCD (2xxx) sub-orders
      if (c.length >= 2 && (c.startsWith('7') || c.startsWith('8') || c.startsWith('2'))) return false;
      return true;
    });
    return {
      sameClinicSlots,
      sameClinicNormal,
      sameClinicAppts: [...sameClinicSlots, ...sameClinicNormal],
      otherClinicAppts,
    };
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
    const num = Number(str);
    if (Number.isFinite(num) && num > 0) {
      const h = Math.floor(num / 100);
      const mn = num % 100;
      if (h >= 0 && h < 24 && mn >= 0 && mn < 60) return h * 60 + mn;
    }
    return null;
  }

  function findTimeOverlapsWithSelectedSlot(otherClinicAppts) {
    if (!state.includeMainSlot || !state.selectedSlot || !otherClinicAppts?.length) return [];
    const sStart = parseTimeToMins(state.selectedSlot.start_time || state.selectedSlot.startShort || state.selectedSlot.futime_int);
    const sEnd = parseTimeToMins(state.selectedSlot.end_time) || (sStart !== null ? sStart + 60 : null);
    if (sStart === null || sEnd === null) return [];
    return otherClinicAppts.filter(a => {
      const aMin = parseTimeToMins(a.futimeText || a.futime);
      if (aMin === null) return false;
      return aMin >= (sStart - 30) && aMin <= sEnd;
    });
  }

  function getFutureSameClinicOtherDates(dateStr) {
    const target = String(dateStr || '').slice(0, 10);
    if (!state.patientAppointments?.length) return [];
    return state.patientAppointments.filter(a => {
      const fd = String(a.fudate || '').slice(0, 10);
      if (!fd || fd < todayYmd || fd === target) return false;
      if (Number(a.fuok) === 1) return false;
      const c = String(a.cln || '').trim();
      if (!c || c === '0' || (c.length >= 2 && (c.startsWith('7') || c.startsWith('8') || c.startsWith('2')))) return false;
      return isRowInCurrentClinic(a);
    });
  }

  async function syncViewAfterReschedule(res) {
    if (res?.newCln && !lockCln && res.newCln !== elCln.value) {
      selectClinic(res.newCln, { reload: false, persist: true });
    }
    if (res?.newDate) {
      state.selectedDate = res.newDate;
      elDate.value = res.newDate;
    }
    if (state.patient?.hn) {
      await lookupPatient(state.patient.hn, elVn.value, lockCln ? initialCln : elCln.value);
    } else {
      await Promise.all([load12MonthCalendar(), loadAvailability()]);
    }
    highlightSelectedDayInCalendar(false);
  }

  function renderDateConflictBanner(dateStr) {
    syncIncludeMainSlotRule(dateStr);
    const el = root.querySelector('#bw-conflict-alert');
    if (!el) return;
    const { sameClinicSlots, sameClinicNormal, otherClinicAppts } = getPatientDateConflicts(dateStr);
    const timeOverlaps = findTimeOverlapsWithSelectedSlot(otherClinicAppts);
    const futureOtherDates = (!sameClinicSlots.length && !sameClinicNormal.length)
      ? getFutureSameClinicOtherDates(dateStr)
      : [];

    if (!sameClinicSlots.length && !sameClinicNormal.length && !otherClinicAppts.length && !futureOtherDates.length) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }

    const parts = [];
    if (sameClinicSlots.length > 0) {
      const times = sameClinicSlots.map(a => a.futimeText || '-').join(', ');
      parts.push(
        `<div><strong>ผู้ป่วยมีนัด Slot คลินิกนี้แล้ว!</strong> วันที่ ${escapeHtml(formatThaiDate(dateStr))} (เวลา ${escapeHtml(times)}) — ระบบไม่ต้องลงนัดคลินิกหลักซ้ำ <strong>สามารถสั่งเจาะ LAB / X-RAY เพิ่มได้เลย</strong></div>`
      );
    }
    if (sameClinicNormal.length > 0) {
      const details = sameClinicNormal
        .map(a => {
          const t = a.futimeText && a.futimeText !== '-' ? `เวลา ${a.futimeText}` : 'ไม่ระบุเวลา';
          const desc = a.dscrptn ? ` — ${a.dscrptn}` : '';
          return `${t}${desc}`;
        })
        .join(', ');
      parts.push(
        `<div class="flex items-center gap-2" style="flex-wrap:wrap;">
          <span><strong>ผู้ป่วยมีนัดปกติคลินิกนี้แล้ว!</strong> วันที่ ${escapeHtml(formatThaiDate(dateStr))} (${escapeHtml(details)}) — ระบบไม่ต้องลงนัดคลินิกหลักซ้ำ <strong>สามารถสั่งเจาะ LAB / X-RAY เพิ่มได้เลย</strong></span>
          <button type="button" class="btn btn-sm btn-primary" data-quick-reschedule-id="${sameClinicNormal[0].id}" style="padding:0.15rem 0.55rem; font-size:0.76rem;">ย้ายเป็นนัด Slot</button>
        </div>`
      );
    }
    if (timeOverlaps.length > 0) {
      const ovList = timeOverlaps
        .map(a => `${a.clinicName || a.cln} (เวลา ${a.futimeText || '-'})`)
        .join(', ');
      parts.push(
        `<div style="color:#b91c1c;"><strong>⚠ เวลาชนกับ Slot ที่เลือก (${escapeHtml(state.selectedSlot?.slot_label || '')})!</strong> ผู้ป่วยมีนัดคลินิกอื่นช่วงเวลาใกล้เคียง/ทับซ้อนกัน — <strong>${escapeHtml(ovList)}</strong></div>`
      );
    } else if (otherClinicAppts.length > 0) {
      const others = otherClinicAppts
        .map(a => `${a.clinicName || a.cln}${a.futimeText && a.futimeText !== '-' ? ` (${a.futimeText})` : ''}`)
        .join(', ');
      parts.push(
        `<div><strong>แจ้งเตือนนัดซ้อนคลินิกอื่น:</strong> ผู้ป่วยมีนัดคลินิกอื่นในวันเดียวกัน — <strong>${escapeHtml(others)}</strong></div>`
      );
    }
    if (futureOtherDates.length > 0) {
      const exist = futureOtherDates[0];
      const isExistSlot = Number(exist.slot_id || 0) > 0;
      parts.push(
        `<div class="flex items-center gap-2" style="flex-wrap:wrap;">
          <span><strong>หมายเหตุ:</strong> ผู้ป่วยมี${isExistSlot ? 'นัด Slot เดิม' : 'นัดปกติเดิม'}ของคลินิกนี้อยู่แล้ววันที่ <strong>${escapeHtml(formatThaiDate(exist.fudate))}</strong> (${escapeHtml(exist.futimeText || '-')})</span>
          <button type="button" class="btn btn-sm btn-warning" data-quick-reschedule-id="${exist.id}" style="padding:0.15rem 0.55rem; font-size:0.76rem;">${isExistSlot ? 'ย้ายนัดเดิมแทน' : 'ย้ายนัดปกติเป็น Slot แทน'}</button>
        </div>`
      );
    }

    const hasDayAppts = getPatientAppointmentsOnDate(dateStr).length > 0;
    const hasDanger = sameClinicSlots.length > 0 || sameClinicNormal.length > 0 || timeOverlaps.length > 0;
    el.className = `alert ${hasDanger ? 'alert-danger' : 'alert-warning'}`;
    el.innerHTML = `
      <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:0.6rem; flex-wrap:wrap;">
        <div style="display:flex; flex-direction:column; gap:0.25rem; flex:1; min-width:220px;">${parts.join('')}</div>
        ${hasDayAppts ? `<button type="button" class="btn btn-sm btn-outline" id="bw-btn-manage-day-appts" style="flex-shrink:0; background:#fff;">ดู / จัดการนัดวันนั้น</button>` : ''}
      </div>
    `;
    const btnManageDay = el.querySelector('#bw-btn-manage-day-appts');
    if (btnManageDay) {
      btnManageDay.onclick = () => openDayExistingAppointmentsModal(dateStr);
    }
    el.querySelectorAll('[data-quick-reschedule-id]').forEach(btn => {
      btn.onclick = async () => {
        const oid = Number(btn.dataset.quickRescheduleId);
        const actor = initialDct || currentUser?.dct || '';
        const res = await openRescheduleOappModal({
          oappId: oid,
          clinics: state.clinics,
          scopeCln: lockCln ? elCln.value : '',
          actorDct: actor,
        });
        if (res?.rescheduled) {
          await syncViewAfterReschedule(res);
          if (res.printAfter && res.id) openA5PrintModal(res.id, false);
        }
      };
    });
  }

  function isPastAppointmentDate(fudate) {
    const d = String(fudate || '').slice(0, 10);
    return Boolean(d && d < todayYmd);
  }

  function getCurrentClinicShortName() {
    const curCln = String(elCln.value || '').trim();
    const match = state.clinics.find(c => c.cln === curCln || c.oapp_cln_code === curCln);
    if (match && match.clinic_name) return match.clinic_name;
    if (state.resolvedClinicLabel) {
      const idx = state.resolvedClinicLabel.indexOf(' - ');
      return idx >= 0 ? state.resolvedClinicLabel.slice(idx + 3) : state.resolvedClinicLabel;
    }
    return curCln || 'คลินิกนี้';
  }

  function isRowInCurrentClinic(d) {
    const curCln = String(elCln.value || '').trim();
    if (!curCln) return true;
    const rowCln = String(d.cln || '').trim();
    return (
      rowCln === curCln ||
      rowCln === encodeClinicPreview(curCln) ||
      isSameNumericClinicFamily(curCln, rowCln) ||
      (d.slotCln && String(d.slotCln).trim() === curCln)
    );
  }

  function updateUpcomingFilterUI() {
    const all3mRows = groupPatientAppointmentsByVnAndCln(state.patientAllAppointments || []);
    const upcomingOnlyRows = all3mRows.filter(r => !isPastAppointmentDate(r.fudate));
    const timeFilteredRows = state.upcomingTimeRange === 'past3m' ? all3mRows : upcomingOnlyRows;
    const clinicRows = timeFilteredRows.filter(isRowInCurrentClinic);
    const clnName = getCurrentClinicShortName();

    const lblAll = root.querySelector('#bw-upcoming-lbl-all');
    const lblCln = root.querySelector('#bw-upcoming-lbl-clinic');
    if (lblAll) lblAll.textContent = `นัดทั้งหมด (${timeFilteredRows.length})`;
    if (lblCln) lblCln.textContent = `นัดคลินิก ${clnName} (${clinicRows.length})`;

    const lblTimeUpcoming = root.querySelector('#bw-time-lbl-upcoming');
    const lblTimePast3m = root.querySelector('#bw-time-lbl-past3m');
    if (lblTimeUpcoming) lblTimeUpcoming.textContent = `นัดที่ยังไม่มาถึง (${upcomingOnlyRows.length})`;
    if (lblTimePast3m) lblTimePast3m.textContent = `รวมผ่านมา 3 เดือนย้อนหลัง (${all3mRows.length})`;

    const displayedUpcoming = state.upcomingScope === 'clinic' ? clinicRows : timeFilteredRows;
    const upSlotCount = displayedUpcoming.filter(r => !r.isGroupedSub && Number(r.slot_id || 0) > 0).length;
    const upNormalCount = displayedUpcoming.filter(r => !r.isGroupedSub && !(Number(r.slot_id || 0) > 0)).length;

    const upCountsEl = root.querySelector('#bw-upcoming-counts');
    if (upCountsEl) {
      upCountsEl.innerHTML = `
        <span class="badge badge-success" title="จำนวนนัดในระบบ Slot (1 VN = 1 Slot)">Slot ${upSlotCount}</span>
        <span class="badge badge-normal-white" title="จำนวนนัดปกติ (นอกระบบ Slot)">นัดปกติ ${upNormalCount}</span>
      `;
    }

    if (state.patient) {
      const upTitle = root.querySelector('#bw-upcoming-title');
      if (upTitle) {
        upTitle.textContent = `รายการนัด HN ${state.patient.hn} (Slot ${upSlotCount} | ปกติ ${upNormalCount})`;
      }
    }

    root.querySelectorAll('#bw-upcoming-scope-group .upcoming-radio-opt').forEach((lbl) => {
      const inp = lbl.querySelector('input[type="radio"]');
      if (!inp) return;
      const isActive = inp.value === state.upcomingScope;
      inp.checked = isActive;
      lbl.classList.toggle('active', isActive);
    });

    root.querySelectorAll('#bw-upcoming-time-group .upcoming-chk-opt').forEach((lbl) => {
      const inp = lbl.querySelector('input[type="checkbox"]');
      if (!inp) return;
      const isActive = inp.value === state.upcomingTimeRange;
      inp.checked = isActive;
      lbl.classList.toggle('active', isActive);
    });

    if (state.patient) {
      renderUpcomingTable(state.upcomingScope === 'clinic' ? clinicRows : timeFilteredRows);
    }
  }

  root.querySelectorAll('input[name="bw-upcoming-scope"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      state.upcomingScope = radio.value;
      updateUpcomingFilterUI();
    });
  });

  root.querySelectorAll('input[name="bw-upcoming-time"]').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) {
        state.upcomingTimeRange = chk.value;
      } else {
        state.upcomingTimeRange = chk.value === 'past3m' ? 'upcoming' : 'past3m';
      }
      updateUpcomingFilterUI();
    });
  });

  function renderUpcomingTable(rows) {
    const target = root.querySelector('#bw-upcoming-table');
    if (state.upcomingTable) {
      state.upcomingTable.destroy();
      state.upcomingTable = null;
    }
    if (!rows.length) {
      const rangeSuffix = state.upcomingTimeRange === 'past3m' ? ' (รวม 3 เดือนย้อนหลัง)' : ' (ที่ยังไม่มาถึง)';
      const emptyMsg = state.upcomingScope === 'clinic'
        ? `ยังไม่มีรายการนัดของคลินิก ${escapeHtml(getCurrentClinicShortName())}${rangeSuffix} สำหรับผู้ป่วยรายนี้`
        : `ยังไม่มีรายการนัด${rangeSuffix}ของผู้ป่วยรายนี้`;
      target.innerHTML = `<div class="text-muted text-sm">${emptyMsg}</div>`;
      return;
    }
    const sortDir = state.upcomingTimeRange === 'past3m' ? 'desc' : 'asc';
    const sortedRows = [...rows].sort((a, b) => {
      const da = String(a.fudate || '').slice(0, 10);
      const db = String(b.fudate || '').slice(0, 10);
      if (da !== db) return sortDir === 'desc' ? (da > db ? -1 : 1) : (da < db ? -1 : 1);
      const ta = Number(a.futime || 0);
      const tb = Number(b.futime || 0);
      if (ta !== tb) return sortDir === 'desc' ? (tb - ta) : (ta - tb);
      return sortDir === 'desc' ? (Number(b.id || 0) - Number(a.id || 0)) : (Number(a.id || 0) - Number(b.id || 0));
    });
    state.upcomingTable = new Tabulator(target, {
      data: sortedRows,
      layout: 'fitDataFill',
      initialSort: [{ column: 'fudate', dir: sortDir }],
      pagination: 'local',
      paginationSize: state.upcomingPageSize || 25,
      paginationSizeSelector: [10, 25, 50, 100],
      paginationCounter: 'rows',
      columnDefaults: {
        vertAlign: 'middle',
        resizable: true,
      },
      rowFormatter: (row) => {
        const el = row.getElement();
        const rowData = row.getData();
        el.classList.remove('appt-row-arrived', 'appt-row-slot', 'appt-row-overdue', 'appt-row-legacy', 'appt-row-past', 'appt-row-cur-clinic');
        el.classList.add(getAppointmentRowClass(rowData));
        if (isPastAppointmentDate(rowData.fudate)) {
          el.classList.add('appt-row-past');
        }
        if (String(elCln.value || '').trim() && isRowInCurrentClinic(rowData)) {
          el.classList.add('appt-row-cur-clinic');
        }
      },
      columns: [
        {
          title: '',
          field: '_curClnMatch',
          width: 30,
          minWidth: 28,
          hozAlign: 'center',
          headerSort: false,
          resizable: false,
          formatter: (c) => {
            const hasSelectedCln = Boolean(String(elCln.value || '').trim());
            if (!hasSelectedCln) return '';
            const d = c.getRow().getData();
            if (!isRowInCurrentClinic(d)) return '';
            const curName = getCurrentClinicShortName();
            return `<span class="appt-cur-cln-mark" title="คลินิกตรงกับที่เลือกด้านบน (${escapeHtml(curName)})" aria-label="คลินิกตรงกับที่เลือก" style="display:inline-flex; align-items:center; justify-content:center; color:#d946ef;"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="#a21caf" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg></span>`;
          },
        },
        {
          title: 'วันที่นัด', field: 'fudate', hozAlign: 'center',
          sorter: (a, b, aRow, bRow) => {
            const da = String(a || '').slice(0, 10);
            const db = String(b || '').slice(0, 10);
            if (da !== db) return da < db ? -1 : 1;
            const d1 = aRow.getData();
            const d2 = bRow.getData();
            const t1 = Number(d1.futime || 0);
            const t2 = Number(d2.futime || 0);
            if (t1 !== t2) return t1 - t2;
            return Number(d1.id || 0) - Number(d2.id || 0);
          },
          formatter: c => `<span class="cell-nowrap">${escapeHtml(formatThaiDate(c.getValue()))}</span>`,
        },
        {
          title: 'เวลา', field: 'futimeText', hozAlign: 'center', headerSort: false,
          formatter: c => `<span class="font-mono cell-nowrap">${escapeHtml(c.getValue() || '-')}</span>`,
        },
        {
          title: 'คลินิก', field: 'clinicName', width: 135, minWidth: 90,
          formatter: c => {
            const d = c.getRow().getData();
            const name = d.clinicName || d.cln || '-';
            const full = `${name} (${d.cln})`;
            const isCurCln = Boolean(String(elCln.value || '').trim()) && isRowInCurrentClinic(d);
            return `<span class="cell-ellipsis" title="${escapeHtml(full)}"><strong${isCurCln ? ' style="color:#14532d;"' : ''}>${escapeHtml(name)}</strong> <span class="text-muted font-mono" style="font-size:0.74rem;">(${escapeHtml(d.cln)})</span></span>`;
          },
        },
        {
          title: 'หมายเหตุ', field: 'dscrptn', width: 175, minWidth: 175,
          formatter: c => {
            const v = c.getValue() || '-';
            return `<span class="cell-ellipsis" title="${escapeHtml(v)}">${escapeHtml(v)}</span>`;
          },
        },
        {
          title: 'ผู้นัด', field: 'dctName', width: 110, minWidth: 80,
          formatter: c => {
            const d = c.getRow().getData();
            const label = d.dctName || d.dct || '-';
            const tip = d.dctFullTitle || d.dct || '';
            return `<span class="cell-ellipsis" title="${escapeHtml(tip)}">${escapeHtml(label)}</span>`;
          },
        },
        {
          title: 'สถานะ', field: 'fuok', hozAlign: 'center', headerSort: false,
          formatter: c => {
            const d = c.getRow().getData();
            const cls = getAppointmentRowClass(d);
            if (Number(d.fuok) === 1) return '<span class="badge badge-neutral">มาตามนัด</span>';
            if (cls === 'appt-row-overdue') return '<span class="badge badge-danger">ไม่มาตามนัด</span>';
            if (d.isGroupedSub && d.itemType === 'LAB') return `<span class="badge badge-warning">LAB${d.groupedCount > 1 ? ` (${d.groupedCount})` : ''}</span>`;
            if (d.isGroupedSub && d.itemType === 'XRAY') return `<span class="badge badge-indigo">X-RAY${d.groupedCount > 1 ? ` (${d.groupedCount})` : ''}</span>`;
            if (d.slot_id) return '<span class="badge badge-success">นัด Slot</span>';
            return '<span class="badge badge-normal-white">นัดปกติ</span>';
          },
        },
        {
          title: 'จัดการ', hozAlign: 'center', headerSort: false,
          formatter: (c) => {
            const d = c.getRow().getData();
            const isPast = isPastAppointmentDate(d.fudate);
            const isSlotRow = Boolean(d.slot_id && Number(d.slot_id) > 0);
            const isHiSlotPrep = Boolean(d.isHiSlotPrep);
            const belongsToOwnCln = isRowInOwnClinic(d);
            const hasSelectedCln = Boolean(String(elCln.value || '').trim());
            const belongsToCurrentCln = hasSelectedCln && isRowInCurrentClinic(d);
            const canDel = (isSlotRow || isHiSlotPrep) && ((isAdmin && !lockCln) || belongsToOwnCln);
            const rawClnStr = String(d.cln || '').trim();
            const isSubOrder = Boolean(d.isGroupedSub) || (rawClnStr.length >= 2 && (rawClnStr.startsWith('7') || rawClnStr.startsWith('8') || rawClnStr.startsWith('2')));
            const canMove = !isPast && !isSubOrder && rawClnStr !== '0' && belongsToCurrentCln;
            if (isPast && !canDel) {
              return '<span class="text-muted text-sm" title="เลยวันนัดแล้ว ไม่สามารถพิมพ์ใบนัดได้">-</span>';
            }
            return `
              <div class="action-icon-group">
                ${!isPast ? `
                  <button type="button" class="btn-icon-print" data-act="print" title="ดู / พิมพ์ใบนัด PDF" aria-label="พิมพ์ใบนัด">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                      <polyline points="6 9 6 2 18 2 18 9"></polyline>
                      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                      <rect x="6" y="14" width="12" height="8"></rect>
                    </svg>
                  </button>
                ` : ''}
                ${canMove ? `
                  <button type="button" class="btn-icon-move" data-act="move" title="${isSlotRow ? 'ย้ายนัด / จัดการ LAB' : 'ย้ายนัดปกติ → นัด Slot'}" aria-label="${isSlotRow ? 'ย้ายนัด' : 'ย้ายนัดปกติเป็น Slot'}">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                      <line x1="16" y1="2" x2="16" y2="6"></line>
                      <line x1="8" y1="2" x2="8" y2="6"></line>
                      <line x1="3" y1="10" x2="21" y2="10"></line>
                      <path d="M9 16l2 2 4-4"></path>
                    </svg>
                  </button>
                ` : ''}
                ${canDel ? `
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
            e.stopPropagation();
            const act = e.target.closest('button')?.dataset.act;
            const rowData = cell.getRow().getData();
            if (act === 'print') {
              if (isPastAppointmentDate(rowData.fudate)) {
                showToast('ไม่สามารถพิมพ์ใบนัดที่เลยวันนัดแล้วได้', 'warning');
                return;
              }
              openA5PrintModal(rowData.id, false);
            } else if (act === 'move') {
              if (!String(elCln.value || '').trim() || !isRowInCurrentClinic(rowData)) {
                showToast('ไม่สามารถย้ายนัดของคลินิกอื่นได้ กรุณาเลือกคลินิกให้ตรงกับรายการนัดก่อน', 'warning');
                return;
              }
              const actor = initialDct || currentUser?.dct || '';
              const res = await openRescheduleOappModal({
                oappId: rowData.id,
                clinics: state.clinics,
                scopeCln: lockCln ? elCln.value : '',
                actorDct: actor,
              });
              if (res?.rescheduled) {
                await syncViewAfterReschedule(res);
                if (res.printAfter && res.id) openA5PrintModal(res.id, false);
              }
            } else if (act === 'del') {
              const isSlotRow = Boolean(rowData.slot_id && Number(rowData.slot_id) > 0);
              const isHiSlotPrep = Boolean(rowData.isHiSlotPrep);
              if (!isSlotRow && !isHiSlotPrep) {
                showToast('ลบได้เฉพาะรายการนัดที่เป็นระบบ Slot เท่านั้น', 'warning');
                return;
              }
              if (!(isAdmin && !lockCln) && !isRowInOwnClinic(rowData)) {
                showToast(
                  lockCln
                    ? 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ ลบได้เฉพาะคลินิกที่ล็อกไว้เท่านั้น'
                    : 'ไม่สามารถลบรายการนัดของคลินิกอื่นได้ กรุณาสลับไปยังคลินิกนั้นก่อนลบ',
                  'warning'
                );
                return;
              }
              const actor = initialDct || currentUser?.dct || '';
              const res = await openDeleteOappModal({
                oappId: rowData.id,
                scopeCln: (isAdmin && !lockCln) ? '' : getOwnClinicCode(),
                actorDct: actor,
                defaultDeleteSiblings: true,
              });
              if (res?.deleted) {
                await lookupPatient(state.patient.hn, elVn.value, lockCln ? initialCln : elCln.value);
              }
            }
          },
        },
      ],
    });
    state.upcomingTable.on('pageLoaded', () => {
      state.upcomingTable.redraw(true);
    });
    state.upcomingTable.on('pageSizeChanged', (size) => {
      state.upcomingPageSize = size;
      state.upcomingTable?.redraw(true);
    });
  }

  function formatDctBannerDisplay(res, fallbackCode = '') {
    if (!res) return fallbackCode || '';
    const nurse = String(res.nurseName || '').trim();
    const doc = String(res.doctorName || '').trim();
    if (nurse && doc) {
      return nurse === doc ? doc : `${nurse} / ${doc}`;
    }
    if (doc) return doc;
    if (nurse) return nurse;
    return String(res.displayText || fallbackCode || '').trim();
  }

  async function resolveBannerDct(dctCode) {
    const code = String(dctCode || '').trim();
    if (!code) return '';
    try {
      let res = state.dctResolveCache.get(code);
      if (!res) {
        res = await api(`/api/master/resolve-dct?dct=${encodeURIComponent(code)}`);
        state.dctResolveCache.set(code, res);
      }
      const display = formatDctBannerDisplay(res, code);
      const title = res?.displayText || display;
      state.resolvedDctText = display;
      state.resolvedDctTitle = title;
      const dctTxt = root.querySelector('#bw-dct-text');
      const dctBox = root.querySelector('#bw-dct-label');
      const bannerDct = root.querySelector('#bw-banner-dct');
      if (dctTxt) dctTxt.textContent = display;
      if (dctBox) dctBox.title = title;
      if (bannerDct) {
        bannerDct.textContent = display;
        bannerDct.title = title;
      }
      return display;
    } catch {
      state.resolvedDctText = code;
      state.resolvedDctTitle = code;
      return code;
    }
  }

  // Pre-resolve dct display name if passed via GET URL
  if (lockDct) {
    resolveBannerDct(initialDct);
  }

  // Cockpit Center Tab Switcher (Day Patients vs Patient All Appointments)
  function renderDayClinicSummary() {
    const summary = state.dayClinicSummary || { date: elDate.value, totalPatients: 0, totalRows: 0, totalClinicPatients: 0, clinics: [], doctorLeaves: [] };
    const titleEl = root.querySelector('#bw-day-clinics-title');
    const dateLbl = root.querySelector('#bw-day-clinics-date-label');
    const badgesEl = root.querySelector('#bw-day-clinics-badges');
    const leavesEl = root.querySelector('#bw-day-clinics-leaves');
    const bodyEl = root.querySelector('#bw-day-clinics-body');
    const filterEl = root.querySelector('#bw-day-clinics-filter');

    const rows = Array.isArray(summary.clinics) ? summary.clinics : [];
    const doctorLeaves = Array.isArray(summary.doctorLeaves) ? summary.doctorLeaves : [];
    const totalPatients = Number(summary.totalPatients || 0);
    const totalClinicPts = Number(summary.totalClinicPatients || 0);
    const dateStr = summary.date || elDate.value || '';

    if (titleEl) {
      titleEl.textContent = `สรุปนัดรายคลินิก (${rows.length} คลินิก • ${totalPatients} คน${doctorLeaves.length ? ` • แพทย์ลา ${doctorLeaves.length}` : ''})`;
    }
    if (dateLbl) {
      dateLbl.textContent = dateStr ? `วันที่ ${formatThaiDate(dateStr, true)}` : 'วันที่ -';
    }
    if (badgesEl) {
      badgesEl.innerHTML = `
        <span class="badge badge-primary" title="จำนวนผู้ป่วยทั้งหมดที่มีนัดในวันนี้ (ไม่ซ้ำ HN)">ผู้ป่วยรวม ${totalPatients.toLocaleString()} คน</span>
        <span class="badge badge-success" title="ผลรวมนัดคลินิกตรวจทั้งหมดในวันนี้">นัดคลินิก ${totalClinicPts.toLocaleString()} ราย</span>
        ${doctorLeaves.length ? `<span class="badge badge-danger" title="แจ้งเตือนแพทย์ลา / งดนัดในวันนี้">แพทย์ลา/งดนัด ${doctorLeaves.length}</span>` : ''}
      `;
    }
    if (leavesEl) {
      if (doctorLeaves.length > 0) {
        leavesEl.classList.remove('hidden');
        leavesEl.innerHTML = `
          <div style="display:flex; align-items:flex-start; gap:0.45rem; flex-wrap:wrap;">
            <span style="display:inline-flex; align-items:center; gap:0.25rem; background:#fce7f3; border:1px solid #f472b6; color:#be123c; padding:0.1rem 0.45rem; border-radius:999px; font-size:0.75rem; flex-shrink:0;">
              ⚠ แจ้งเตือนงดนัด (${doctorLeaves.length})
            </span>
            <div style="display:flex; flex-direction:column; gap:0.15rem; flex:1; min-width:200px; color:#b91c1c;">
              ${doctorLeaves.map(l => `<div>• ${escapeHtml(l.remark)}</div>`).join('')}
            </div>
          </div>
        `;
      } else {
        leavesEl.classList.add('hidden');
        leavesEl.innerHTML = '';
      }
    }
    if (!bodyEl) return;

    const q = String(filterEl?.value || '').trim().toLowerCase();
    const filtered = q
      ? rows.filter(r =>
          String(r.clinicName || '').toLowerCase().includes(q) ||
          String(r.clnKey || '').toLowerCase().includes(q)
        )
      : rows;

    if (!filtered.length) {
      bodyEl.innerHTML = `<div class="text-muted text-sm" style="padding:1rem; text-align:center;">${q ? 'ไม่พบคลินิกที่ตรงกับคำค้นหา' : 'ยังไม่มีรายการนัดในวันที่เลือก'}</div>`;
      return;
    }

    const curCln = String(elCln.value || '').trim();
    const sumSlot = filtered.reduce((acc, r) => acc + Number(r.slotCount || 0), 0);
    const sumNormal = filtered.reduce((acc, r) => acc + Number(r.normalCount || 0), 0);
    const sumRows = filtered.reduce((acc, r) => acc + Number(r.rowCount || 0), 0);

    bodyEl.innerHTML = `
      <table class="day-patients-table">
        <thead>
          <tr>
            <th>คลินิก</th>
            <th class="col-fit" style="text-align:right;">Slot</th>
            <th class="col-fit" style="text-align:right;">ปกติ</th>
            <th class="col-fit" style="text-align:right;">จำนวน</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map(r => {
            const isCurrent = Boolean(curCln && r.clnKey === curCln);
            const canSwitch = !lockCln && r.isSlotClinic && !isCurrent;
            const rowStyle = isCurrent
              ? 'background:#eff6ff; font-weight:700;'
              : (canSwitch ? 'cursor:pointer;' : '');
            const typeBadge = r.itemType === 'LAB'
              ? '<span class="badge badge-warning" style="font-size:0.68rem;">LAB</span>'
              : r.itemType === 'XRAY'
                ? '<span class="badge badge-indigo" style="font-size:0.68rem;">X-RAY</span>'
                : r.itemType === 'PRCD'
                  ? '<span class="badge badge-violet" style="font-size:0.68rem;">หัตถการ</span>'
                  : (isCurrent ? '<span class="badge badge-primary" style="font-size:0.68rem;">คลินิกนี้</span>' : '');
            const countDisplay = (r.itemType === 'LAB' || r.itemType === 'XRAY' || r.itemType === 'PRCD') && r.rowCount > r.patientCount
              ? `<strong>${r.rowCount.toLocaleString()}</strong> <span class="text-muted text-sm">(${r.patientCount} คน)</span>`
              : `<strong>${r.patientCount.toLocaleString()}</strong>`;
            return `
              <tr style="${rowStyle}" ${canSwitch ? `data-sum-switch-cln="${escapeHtml(r.clnKey)}" title="คลิกเพื่อสลับไปดูคลินิก ${escapeHtml(r.clinicName)}"` : ''}>
                <td>
                  <div style="display:flex; align-items:center; gap:0.35rem; flex-wrap:wrap;">
                    <span>${escapeHtml(r.clinicName)}</span>
                    ${r.itemType === 'CLINIC' ? `<span class="text-muted font-mono" style="font-size:0.74rem;">(${escapeHtml(r.clnKey)})</span>` : ''}
                    ${typeBadge}
                  </div>
                </td>
                <td class="col-fit font-mono" style="text-align:right; color:#15803d;">${r.slotCount > 0 ? r.slotCount.toLocaleString() : '-'}</td>
                <td class="col-fit font-mono" style="text-align:right; color:#64748b;">${r.normalCount > 0 ? r.normalCount.toLocaleString() : '-'}</td>
                <td class="col-fit font-mono" style="text-align:right; color:#0f172a;">${countDisplay}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
        <tfoot>
          <tr style="background:#f8fafc; font-weight:700; border-top:2px solid #cbd5e1;">
            <td>รวมทั้งหมด (${filtered.length} รายการคลินิก)</td>
            <td class="col-fit font-mono" style="text-align:right; color:#15803d;">${sumSlot.toLocaleString()}</td>
            <td class="col-fit font-mono" style="text-align:right; color:#475569;">${sumNormal.toLocaleString()}</td>
            <td class="col-fit font-mono" style="text-align:right; color:#0c4a6e;">${sumRows.toLocaleString()}</td>
          </tr>
        </tfoot>
      </table>
    `;

    bodyEl.querySelectorAll('[data-sum-switch-cln]').forEach(tr => {
      tr.onclick = () => {
        const targetCln = String(tr.dataset.sumSwitchCln || '').trim();
        if (targetCln && !lockCln) {
          selectClinic(targetCln, { reload: true, persist: true });
        }
      };
    });
  }

  function switchCenterTab(tab) {
    const isDay = tab === 'day';
    const isClinics = tab === 'clinics';
    const isUpcoming = !isDay && !isClinics;
    root.querySelector('#bw-tab-day-pts')?.classList.toggle('active', isDay);
    root.querySelector('#bw-tab-day-clinics')?.classList.toggle('active', isClinics);
    root.querySelector('#bw-tab-upcoming')?.classList.toggle('active', isUpcoming);
    root.querySelector('#bw-panel-day-pts')?.classList.toggle('hidden', !isDay);
    root.querySelector('#bw-panel-day-clinics')?.classList.toggle('hidden', !isClinics);
    root.querySelector('#bw-panel-upcoming')?.classList.toggle('hidden', !isUpcoming);
    if (isClinics) {
      renderDayClinicSummary();
    }
    if (isUpcoming && state.upcomingTable) {
      setTimeout(() => {
        state.upcomingTable?.setSort('fudate', state.upcomingTimeRange === 'past3m' ? 'desc' : 'asc');
        state.upcomingTable?.redraw(true);
      }, 20);
    }
  }
  root.querySelector('#bw-tab-day-pts')?.addEventListener('click', () => switchCenterTab('day'));
  root.querySelector('#bw-tab-day-clinics')?.addEventListener('click', () => switchCenterTab('clinics'));
  root.querySelector('#bw-tab-upcoming')?.addEventListener('click', () => switchCenterTab('upcoming'));
  root.querySelector('#bw-day-clinics-filter')?.addEventListener('input', () => renderDayClinicSummary());

  // Events
  const elToggleMockDay = root.querySelector('#bw-toggle-mock-day');
  if (isAdmin && elToggleMockDay) {
    elToggleMockDay.onchange = () => {
      state.mockDayData = elToggleMockDay.checked;
      state.filterSlotId = null;
      if (isAdmin && state.mockDayData) {
        showToast('เปิดโหมดข้อมูลจำลอง (Mock Data) สำหรับทดสอบหน้าจอ — ไม่กระทบฐานข้อมูลจริง', 'info');
      } else {
        showToast('ปิดโหมดข้อมูลจำลอง — แสดงข้อมูลจริงจาก HIS', 'success');
      }
      loadAvailability();
    };
  }
  const btnHelpGuide = root.querySelector('#bw-btn-help-guide');
  if (btnHelpGuide) btnHelpGuide.onclick = openSlotGuideModal;

  function openSlotGuideModal() {
    document.querySelectorAll('.slot-guide-modal').forEach(el => el.remove());
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop slot-guide-modal';
    backdrop.innerHTML = `
      <div class="modal-box wide" style="max-width:920px; max-height:92vh; display:flex; flex-direction:column; overflow:hidden;">
        <div class="modal-header" style="background:linear-gradient(135deg, #0f2544 0%, #1d4ed8 100%); color:#fff; border-bottom:0;">
          <div class="flex items-center gap-2">
            <span style="display:inline-flex; align-items:center; justify-content:center; width:28px; height:28px; border-radius:999px; background:rgba(255,255,255,0.2); font-weight:900; font-size:1rem;">?</span>
            <div>
              <h3 class="card-title" style="color:#fff; margin:0; font-size:1.05rem;">คู่มือการใช้งานระบบจัดการนัดผู้ป่วยตามเวลา (Slot Time)</h3>
              <div style="font-size:0.78rem; color:#bae6fd;">สรุปโครงสร้างหน้าจอ คีย์ลัด การย้ายนัด กฎความปลอดภัย และ Flow การทำงานของระบบ</div>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" class="btn btn-sm" id="sg-start-tour" style="background:#0284c7; color:#fff; border:1px solid #38bdf8; font-weight:700;">🧭 พาทัวร์หน้านี้</button>
            <a href="https://www.youtube.com/watch?v=xIT37QfzXKE" target="_blank" rel="noopener noreferrer" class="btn btn-sm" style="background:#dc2626; color:#fff; border:1px solid #f87171; text-decoration:none; font-weight:700;" title="วีดีโอสอนใช้งาน HiSlot ระบบนัดผู้ป่วยตามช่วงเวลา (ฉบับเจ้าหน้าที่)">▶ วีดีโอสอนใช้งานระบบ</a>
            <a href="/docs/hislot-user-manual-slides.html" target="_blank" rel="noopener" class="btn btn-sm" style="background:rgba(255,255,255,0.16); color:#fff; border:1px solid rgba(255,255,255,0.3); text-decoration:none;">เปิดสไลด์คู่มือ</a>
            <a href="/docs/hislot-user-manual-slides.pdf" download="HiSlot-User-Manual-Slides.pdf" class="btn btn-sm" style="background:#16a34a; color:#fff; border:1px solid #22c55e; text-decoration:none; font-weight:700;">⬇ ดาวน์โหลด PDF</a>
            <button type="button" class="btn btn-sm" id="sg-close" style="background:rgba(255,255,255,0.16); color:#fff; border:1px solid rgba(255,255,255,0.3);">ปิด</button>
          </div>
        </div>

        <!-- Guide Tabs -->
        <div class="guide-tab-bar" role="tablist">
          <button type="button" class="guide-tab-btn active" data-gtab="manual" role="tab" aria-selected="true">คู่มือการใช้งาน &amp; คีย์ลัด</button>
          <button type="button" class="guide-tab-btn" data-gtab="flow" role="tab" aria-selected="false">Flow การทำงานของระบบ</button>
        </div>

        <div class="modal-body" style="overflow-y:auto; padding:1rem 1.2rem; background:#f8fafc;">
          <!-- ==================== TAB 1: USER MANUAL ==================== -->
          <div id="sg-panel-manual" style="display:flex; flex-direction:column; gap:0.95rem;">
            <!-- 1. Zone Color Map -->
            <div>
              <div class="guide-sec-title">1. โครงสร้างหน้าจอแยกตามสีโซน (มองเห็นครบในหน้าเดียว)</div>
              <div class="guide-zones-grid">
                <div class="guide-zone-card" style="border-top:3.5px solid #0f2544; background:#f0f4fa;">
                  <div class="guide-zone-badge" style="background:#0f2544; color:#fff;">โซนซ้าย (Navy)</div>
                  <strong>ปฏิทินนัด 3 เดือน &amp; นับวันนัด</strong>
                  <div class="text-sm text-muted">เลือกวันทำการ (เปิดแท็บสรุปนัดรายคลินิกอัตโนมัติ) • ล็อกวันหยุด • แสดงกรอบสีวันที่มีนัดเดิมและตัวนับจำนวนวัน</div>
                </div>
                <div class="guide-zone-card" style="border-top:3.5px solid #0284c7; background:#f0f9ff;">
                  <div class="guide-zone-badge" style="background:#0284c7; color:#fff;">โซนกลางบน (ฟ้า)</div>
                  <strong>เลือกช่วงเวลา Slot</strong>
                  <div class="text-sm text-muted">แสดงคิวเป็นรูปคน • แจ้งเตือนนัดซ้ำ/เวลาชนข้ามคลินิก • มีปุ่มลัด <strong>ย้ายเป็นนัด Slot</strong> เมื่อมีนัดเดิม</div>
                </div>
                <div class="guide-zone-card" style="border-top:3.5px solid #4f46e5; background:#eef2ff;">
                  <div class="guide-zone-badge" style="background:#4f46e5; color:#fff;">โซนกลางล่าง (Indigo)</div>
                  <strong>สรุปนัดรายคลินิก • คนไข้วันนี้ • นัดของ HN</strong>
                  <div class="text-sm text-muted">ครบ 3 แท็บ: ยอดนัดรายคลินิกพร้อมแถบแจ้งเตือน <strong>แพทย์ลา/งดนัด</strong> (คลิกสลับคลินิกได้), คนไข้วันนี้ และนัดของ HN พร้อมปุ่ม พิมพ์ / ย้ายนัด / ลบ</div>
                </div>
                <div class="guide-zone-card" style="border-top:3.5px solid #16a34a; background:#f0fdf4;">
                  <div class="guide-zone-badge" style="background:#16a34a; color:#fff;">โซนขวา (เขียว)</div>
                  <strong>สั่ง LAB / X-RAY &amp; บันทึก</strong>
                  <div class="text-sm text-muted">พิมพ์ 7/8 สั่งตรวจ (หรือกด F9) • ตรวจตารางรวม • เลือกติ๊กพิมพ์ใบนัด แล้วกด บันทึก (F10)</div>
                </div>
              </div>
            </div>

            <!-- 2. Steps & Keyboard Shortcuts -->
            <div>
              <div class="guide-sec-title">2. ขั้นตอนการลงนัดหมาย &amp; การย้ายนัด</div>
              <div class="guide-steps-grid">
                <div class="guide-step-card">
                  <span class="guide-step-num" style="background:#0f2544;">1</span>
                  <div>
                    <strong>เลือกคลินิก &amp; ช่วงเวลา Slot</strong>
                    <div class="text-sm text-muted">เมื่อเปิดหน้าและมีคลินิกแล้ว ระบบโฟกัสที่ Slot ทันที ใช้ลูกศร <strong>← / →</strong> เลือก Slot และกด <strong>Enter</strong> เพื่อไปช่องสั่งตรวจ</div>
                  </div>
                </div>
                <div class="guide-step-card">
                  <span class="guide-step-num" style="background:#16a34a;">2</span>
                  <div>
                    <strong>เพิ่มนัด LAB (7) / X-RAY (8) (F9)</strong>
                    <div class="text-sm text-muted">กด <strong>F9</strong> มาช่องประเภทตรวจ • กด <strong>Enter</strong> เปิด list และกด <strong>Enter</strong> อีกครั้งเพื่อเลือก (หรือพิมพ์ <code>7</code>/<code>8</code>) • กด <strong>Ins</strong> เพื่อเลือกชุด Lab Routine</div>
                  </div>
                </div>
                <div class="guide-step-card">
                  <span class="guide-step-num" style="background:#0284c7;">3</span>
                  <div>
                    <strong>กดบันทึก (F10) &amp; ยืนยันรายละเอียด</strong>
                    <div class="text-sm text-muted">ติ๊ก/ไม่ติ๊กช่อง <strong>พิมพ์ใบนัด</strong> ข้างปุ่มบันทึกได้ตามต้องการ • เมื่อกด <strong>F10</strong> จะขึ้นหน้าต่างสรุปรายการ กด <strong>Enter</strong> เพื่อยืนยันทันที</div>
                  </div>
                </div>
                <div class="guide-step-card">
                  <span class="guide-step-num" style="background:#d97706;">4</span>
                  <div>
                    <strong>ย้ายนัด / ย้ายนัดปกติ → Slot &amp; จัดการ LAB ในหน้าเดียว</strong>
                    <div class="text-sm text-muted">กดปุ่ม <strong>ย้ายนัด (ไอคอนสีเหลืองข้าง Printer)</strong> ได้ทั้งนัด Slot และ <strong>นัดปกติจาก HIS</strong> เพื่อเปลี่ยนเป็น Slot ว่าง พร้อมติ๊กย้าย/ลบ LAB-XRAY เดิม และเพิ่ม LAB ใหม่ได้ทันที</div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 2b. Keyboard Shortcuts Bar -->
            <div class="guide-info-box">
              <div class="guide-sec-title" style="margin-bottom:0.45rem;">คีย์ลัดหลักสำหรับทำงานเร็ว</div>
              <div class="guide-kbd-grid">
                <div class="guide-kbd-item"><kbd>←</kbd> <kbd>→</kbd><span>เลื่อนเลือกคลินิก / Slot (และย้อนกลับเมื่อช่องว่าง)</span></div>
                <div class="guide-kbd-item"><kbd>↑</kbd> <kbd>↓</kbd><span>เลื่อนขึ้น-ลงระหว่างโซน และเลือกแถวในตารางรวม (มีลูกศร ▶)</span></div>
                <div class="guide-kbd-item"><kbd>F9</kbd><span>ข้ามมาช่องเพิ่มนัด LAB (7) / X-RAY (8) ทันที</span></div>
                <div class="guide-kbd-item"><kbd>F1</kbd><span>เปิดหน้าต่างดูประวัติผล LAB ย้อนหลังของผู้ป่วย</span></div>
                <div class="guide-kbd-item"><kbd>Ins</kbd><span>เปิดหน้าต่างเลือกชุด Lab Routine</span></div>
                <div class="guide-kbd-item"><kbd>Del</kbd><span>ลบแถวที่เลือกอยู่ในตารางรายการนัดรวม</span></div>
                <div class="guide-kbd-item"><kbd>F10</kbd> → <kbd>Enter</kbd><span>เปิดหน้าต่างยืนยันบันทึก และกด Enter เพื่อยืนยันทันที</span></div>
              </div>
            </div>

            <!-- 3. Step-by-Step Schedule Table -->
            <div>
              <div class="guide-sec-title">3. ตารางเวลานัดตรวจ + เจาะเลือด (LAB) + เอกซเรย์ (X-RAY) แบบขั้นบันได</div>
              <div class="guide-table-wrap" style="background:#fff;">
                <table class="guide-table">
                  <thead>
                    <tr>
                      <th>ช่วงเวลาตรวจ (Slot)</th>
                      <th>เวลานัดเจาะเลือด (LAB)</th>
                      <th>เวลานัดเอกซเรย์ (X-RAY)</th>
                      <th>เหตุผลการกระจายเวลา</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><span class="badge badge-success">09:00 - 10:00 น.</span></td>
                      <td><span class="badge badge-warning">06:30 / 07:00 / 07:30</span></td>
                      <td><span class="badge badge-indigo">08:00 น.</span> (ก่อน 1 ชม.)</td>
                      <td>เจาะเลือดเสร็จรอผลทันพบแพทย์ 09:00 น.</td>
                    </tr>
                    <tr>
                      <td><span class="badge badge-success">10:00 - 11:00 น.</span></td>
                      <td><span class="badge badge-warning">07:30 / 08:00 / 08:30</span></td>
                      <td><span class="badge badge-indigo">09:00 น.</span> (ก่อน 1 ชม.)</td>
                      <td>ลดความแออัดห้องเจาะเลือดช่วง 06:30–07:00 น.</td>
                    </tr>
                    <tr>
                      <td><span class="badge badge-success">11:00 - 12:00 น.</span></td>
                      <td><span class="badge badge-warning">09:00 / 09:30 / 10:00</span></td>
                      <td><span class="badge badge-indigo">10:00 น.</span> (ก่อน 1 ชม.)</td>
                      <td>เจาะเลือดเสร็จรอผลทันพบแพทย์ 11:00 น.</td>
                    </tr>
                    <tr>
                      <td><span class="badge badge-success">13:00 - 14:00 น.</span></td>
                      <td><span class="badge badge-warning">11:00</span></td>
                      <td><span class="badge badge-indigo">12:00 น.</span> (ก่อน 1 ชม.)</td>
                      <td>เจาะเลือดก่อนพักเที่ยง รอผลทันพบแพทย์ 13:00 น.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- 4. Color Legend & Safety Rules -->
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:0.75rem;">
              <div class="guide-info-box">
                <div class="guide-sec-title" style="margin-bottom:0.45rem;">4. ความหมายสีและสัญลักษณ์</div>
                <div class="guide-swatch-list">
                  <div class="guide-swatch-row"><span class="guide-swatch" style="background:#fff; border:2.5px solid #16a34a;"></span><span><strong>ปฏิทินกรอบเขียว:</strong> ผู้ป่วยมีนัดแบบ Slot ในวันนั้น</span></div>
                  <div class="guide-swatch-row"><span class="guide-swatch" style="background:#fff; border:2.5px solid #eab308;"></span><span><strong>ปฏิทินกรอบเหลือง:</strong> ผู้ป่วยมีนัดคลินิกอื่นในวันนั้น</span></div>
                  <div class="guide-swatch-row"><span class="guide-swatch" style="background:#dcfce7; border:1px solid #16a34a;"></span><span><strong>แถวสีเขียวอ่อน:</strong> รายการนัดแบบ Slot Time</span></div>
                  <div class="guide-swatch-row"><span class="guide-swatch" style="background:#fff; border:1px solid #94a3b8;"></span><span><strong>แถวสีขาว:</strong> ผู้ป่วยมาตามนัดแล้ว</span></div>
                  <div class="guide-swatch-row"><span class="guide-swatch" style="background:#fce7f3; border:1px solid #db2777;"></span><span><strong>แถวสีชมพู:</strong> เลยวันนัดแล้วและยังไม่มา</span></div>
                </div>
              </div>

              <div class="guide-info-box">
                <div class="guide-sec-title" style="margin-bottom:0.45rem;">5. ระบบป้องกันข้อผิดพลาด &amp; สิทธิ์การใช้งาน</div>
                <ul class="text-sm" style="margin:0; padding-left:1.15rem; line-height:1.72; color:#334155;">
                  <li><strong>จัดการนัดคลินิกหลักอัตโนมัติ:</strong> หากยังไม่มีนัดวันนั้นจะบังคับรวม Slot อัตโนมัติ แต่ถ้ามีนัดคลินิกนี้แล้วจะสลับเป็นโหมดสั่งเพิ่มเฉพาะ LAB / X-RAY ทันที</li>
                  <li><strong>ตรวจเวลาชนข้ามคลินิก (ทั้งลงนัด &amp; ย้ายนัด):</strong> แจ้งเตือนสีแดงทันทีหากเวลาของนัดคลินิกอื่นทับซ้อนกับ Slot ที่เลือก</li>
                  <li><strong>กันเผลอนัดใหม่แทนย้ายนัด:</strong> หากผู้ป่วยมีนัดเดิมของคลินิกนี้ (ทั้ง Slot และนัดปกติ) จะมีปุ่มลัด <strong>"ย้ายนัดเดิมแทน"</strong> / <strong>"ย้ายเป็นนัด Slot"</strong></li>
                  <li><strong>แจ้งเตือนแพทย์ลา &amp; ซิงก์เรียลไทม์:</strong> แสดงแถบแจ้งเตือน <strong>แพทย์ลา/งดนัด</strong> (<code>psn_dct_la</code>) ในแท็บสรุปนัดรายคลินิก และซิงก์ตาราง Slot ข้ามแท็บอัตโนมัติเมื่อ Admin ปรับตั้งค่า</li>
                  <li><strong>กันซ้ำครบวงจร &amp; ล็อกการเขียนชนกัน:</strong> บล็อกวันหยุด/วันย้อนหลัง/LAB-XRAY-หัตถการซ้ำ (รวมถึงตอนย้ายรายการร่วม) และใช้ DB Lock กันกดบันทึกพร้อมกัน</li>
                  <li><strong>ดักจับรายการค้าง &amp; Audit Log:</strong> เตือนหากพิมพ์ LAB/X-RAY ค้างไว้แล้วยังไม่ได้กด <code>+ เพิ่ม</code> และบันทึกประวัติทุกการสร้าง/ย้าย/ลบ</li>
                </ul>
              </div>
            </div>
          </div>

          <!-- ==================== TAB 2: SYSTEM FLOW ==================== -->
          <div id="sg-panel-flow" class="hidden" style="display:flex; flex-direction:column; gap:1rem;">
            <!-- Flow 1: New Booking -->
            <div class="guide-flow-section">
              <div class="guide-flow-head" style="border-left:4px solid #0284c7;">
                <strong>Flow 1: ขั้นตอนการลงนัดหมายใหม่ (New Slot Booking)</strong>
                <span class="badge badge-primary">ใช้งานหลัก</span>
              </div>
              <div class="guide-flow-track">
                <div class="guide-flow-node">
                  <div class="guide-flow-step">1</div>
                  <div class="guide-flow-title">รับ HN / เลือกคลินิก</div>
                  <div class="guide-flow-desc">โหลดประวัติผู้ป่วยและนัดล่วงหน้า อัตโนมัติโฟกัสที่ Slot</div>
                </div>
                <div class="guide-flow-arrow">→</div>
                <div class="guide-flow-node">
                  <div class="guide-flow-step">2</div>
                  <div class="guide-flow-title">เลือกวัน &amp; Slot ว่าง</div>
                  <div class="guide-flow-desc">ข้ามวันหยุดอัตโนมัติ • เลือกช่วงเวลาด้วย <code>← / →</code></div>
                </div>
                <div class="guide-flow-arrow">→</div>
                <div class="guide-flow-node">
                  <div class="guide-flow-step">3</div>
                  <div class="guide-flow-title">สั่ง LAB / X-RAY (ถ้ามี)</div>
                  <div class="guide-flow-desc">กด <code>F9</code> พิมพ์ 7/8 หรือกด <code>Ins</code> เลือก Lab Routine</div>
                </div>
                <div class="guide-flow-arrow">→</div>
                <div class="guide-flow-node is-check">
                  <div class="guide-flow-step">4</div>
                  <div class="guide-flow-title">ตรวจเช็กความปลอดภัย</div>
                  <div class="guide-flow-desc">กันนัดซ้ำ • เตือนเวลาชนข้ามคลินิก • ดักจับรายการค้างในช่อง</div>
                </div>
                <div class="guide-flow-arrow">→</div>
                <div class="guide-flow-node is-done">
                  <div class="guide-flow-step">5</div>
                  <div class="guide-flow-title">ยืนยัน &amp; บันทึก (F10)</div>
                  <div class="guide-flow-desc">ตรวจสรุปใน Modal กด <code>Enter</code> → บันทึก HIS + พิมพ์ใบนัด A5 (แสดงเวลาเริ่มนัดชัดเจน)</div>
                </div>
              </div>
            </div>

            <!-- Flow 2: Reschedule & LAB Planning -->
            <div class="guide-flow-section">
              <div class="guide-flow-head" style="border-left:4px solid #d97706;">
                <strong>Flow 2: ขั้นตอนการย้ายนัด &amp; ย้ายนัดปกติ → Slot (Reschedule Planning)</strong>
                <span class="badge badge-warning">ปุ่มสีเหลืองข้าง Printer</span>
              </div>
              <div class="guide-flow-track">
                <div class="guide-flow-node">
                  <div class="guide-flow-step" style="background:#d97706;">1</div>
                  <div class="guide-flow-title">เปิดหน้าต่างย้ายนัด</div>
                  <div class="guide-flow-desc">คลิกปุ่มย้ายนัดได้ทั้ง <strong>นัด Slot</strong> และ <strong>นัดปกติจาก HIS</strong> หรือปุ่มลัด <strong>"ย้ายเป็นนัด Slot"</strong></div>
                </div>
                <div class="guide-flow-arrow">→</div>
                <div class="guide-flow-node">
                  <div class="guide-flow-step" style="background:#d97706;">2</div>
                  <div class="guide-flow-title">เลือกปลายทางใหม่</div>
                  <div class="guide-flow-desc">เลือกคลินิก • วันที่ใหม่ (มีปุ่มเลื่อนเร็ว) • Slot ที่ว่าง</div>
                </div>
                <div class="guide-flow-arrow">→</div>
                <div class="guide-flow-node">
                  <div class="guide-flow-step" style="background:#d97706;">3</div>
                  <div class="guide-flow-title">จัดการรายการร่วม</div>
                  <div class="guide-flow-desc">ติ๊กเลือกรายการร่วม (LAB/X-RAY) ที่ต้องการย้ายตามไป หรือเอาติ๊กออกเพื่อลบ + เพิ่ม LAB ใหม่ได้ทันที (เช็กซ้ำวันปลายทางอัตโนมัติ)</div>
                </div>
                <div class="guide-flow-arrow">→</div>
                <div class="guide-flow-node is-done">
                  <div class="guide-flow-step" style="background:#16a34a;">4</div>
                  <div class="guide-flow-title">บันทึก Transaction เดียว</div>
                  <div class="guide-flow-desc">อัปเดตฐานข้อมูลพร้อม Audit Log • Sync หน้าหลัก • พิมพ์ใบนัดใหม่</div>
                </div>
              </div>
            </div>

            <!-- Flow 3: Conflict & Delete Protection -->
            <div class="guide-flow-section">
              <div class="guide-flow-head" style="border-left:4px solid #dc2626;">
                <strong>Flow 3: เงื่อนไขการแจ้งเตือน &amp; สิทธิ์การยกเลิก/ลบนัด</strong>
                <span class="badge badge-danger">ความปลอดภัยข้อมูล HIS</span>
              </div>
              <div class="guide-rule-cards">
                <div class="guide-rule-card" style="border-top:3px solid #dc2626;">
                  <strong style="color:#b91c1c;">บล็อกห้ามบันทึกทันที</strong>
                  <ul class="text-sm" style="margin:0.35rem 0 0; padding-left:1.1rem; line-height:1.65;">
                    <li>วันหยุดราชการ / เสาร์-อาทิตย์ / วันที่ผ่านมาแล้ว (ย้อนหลัง)</li>
                    <li>นัดซ้ำคลินิกเดิมในวันเดียวกัน (ทั้ง Slot และนัดปกติ)</li>
                    <li>สั่งรายการ LAB / X-RAY / หัตถการ ซ้ำในวันเดียวกัน (รวมถึงตอนย้ายนัด)</li>
                  </ul>
                </div>
                <div class="guide-rule-card" style="border-top:3px solid #d97706;">
                  <strong style="color:#b45309;">แจ้งเตือนก่อนยืนยัน</strong>
                  <ul class="text-sm" style="margin:0.35rem 0 0; padding-left:1.1rem; line-height:1.65;">
                    <li>มีนัดคลินิกอื่นในวันเดียวกัน / <strong>เวลาชนกับ Slot ที่เลือก</strong></li>
                    <li>ผู้ป่วยมีนัด Slot เดิมของคลินิกนี้ในวันอื่น (แนะนำให้ย้ายแทน)</li>
                    <li>Slot เต็มโควต้าแล้ว หรือมีรายการค้างในช่องยังไม่ได้กด + เพิ่ม</li>
                  </ul>
                </div>
                <div class="guide-rule-card" style="border-top:3px solid #16a34a;">
                  <strong style="color:#15803d;">สิทธิ์การลบ &amp; ยกเลิกนัด</strong>
                  <ul class="text-sm" style="margin:0.35rem 0 0; padding-left:1.1rem; line-height:1.65;">
                    <li>ลบได้เฉพาะนัดที่สร้างจาก <strong>Slot / HiSlot-Web</strong> (ติ๊กลบ LAB / X-RAY / คลินิกอื่นร่วมได้)</li>
                    <li><strong>Admin</strong> (เมื่อไม่ล็อกคลินิก) ลบได้ทุกคลินิก • ผู้ใช้ทั่วไปกด <strong>"สลับคลินิก"</strong> เพื่อจัดการ/ลบได้ (โหมดล็อกคลินิกจาก HIS ลบได้เฉพาะคลินิกตนเอง)</li>
                    <li>นัดเดิมที่คีย์จาก HIS โดยตรงจะถูกล็อกไม่ให้ลบ (แต่สามารถกดย้ายเป็นนัด Slot ได้) และเก็บ Audit Log ทุกครั้ง</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="modal-footer" style="justify-content:space-between; background:#fff;">
          <span class="text-sm text-muted">ทิป: กด <kbd>F9</kbd> สั่ง LAB/X-RAY • กด <kbd>F10</kbd> บันทึก • กด <kbd>Esc</kbd> ปิดหน้าต่าง</span>
          <button type="button" class="btn btn-primary" id="sg-ok">เข้าใจแล้ว</button>
        </div>
      </div>
    `;

    const close = () => {
      document.removeEventListener('keydown', onEsc);
      backdrop.remove();
    };
    const btnStartTour = backdrop.querySelector('#sg-start-tour');
    if (btnStartTour) {
      btnStartTour.onclick = () => {
        close();
        startGuidedTour(getBookingSteps(), { navigate: null, getCurrentView: () => 'booking' });
      };
    }
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', onEsc);

    const panelManual = backdrop.querySelector('#sg-panel-manual');
    const panelFlow = backdrop.querySelector('#sg-panel-flow');
    backdrop.querySelectorAll('[data-gtab]').forEach(btn => {
      btn.onclick = () => {
        const isFlow = btn.dataset.gtab === 'flow';
        backdrop.querySelectorAll('[data-gtab]').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        panelManual.classList.toggle('hidden', isFlow);
        panelFlow.classList.toggle('hidden', !isFlow);
      };
    });

    backdrop.querySelector('#sg-close').onclick = close;
    backdrop.querySelector('#sg-ok').onclick = close;
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    document.body.appendChild(backdrop);
  }

  const btnLookup = root.querySelector('#bw-btn-lookup');
  if (btnLookup) btnLookup.onclick = () => lookupPatient(elHn.value, '', '', { interactive: true });
  elDate.onchange = () => selectAppointmentDate(elDate.value, true, { promptIfExisting: true });
  elDesc.oninput = () => { state.userEditedDesc = true; updateDescCounter(); };

  function openConfirmSaveModal({
    patient,
    dateYmd,
    clinicName,
    slotLabel,
    includeMainSlot,
    mainDesc,
    basketItems,
    printAfter,
    warnings = [],
  }) {
    return new Promise((resolve) => {
      document.querySelector('#bw-confirm-save-modal')?.remove();

      const itemRows = [];
      if (includeMainSlot) {
        itemRows.push(`
          <tr>
            <td><span class="badge badge-success">Slot</span></td>
            <td><strong>${escapeHtml(clinicName)}</strong></td>
            <td class="font-mono" style="text-align:center;">${escapeHtml(slotLabel || '-')}</td>
            <td>${escapeHtml(mainDesc || '-')}</td>
          </tr>
        `);
      }
      for (const it of basketItems) {
        const badge =
          it.kind === 'LAB' ? '<span class="badge badge-warning">LAB</span>' :
          it.kind === 'XRAY' ? '<span class="badge badge-indigo">X-RAY</span>' :
          it.kind === 'PRCD' ? '<span class="badge badge-violet">หัตถการ</span>' :
          '<span class="badge badge-neutral">คลินิกอื่น</span>';
        itemRows.push(`
          <tr>
            <td>${badge}</td>
            <td>${escapeHtml(it.name)}</td>
            <td class="font-mono" style="text-align:center;">${escapeHtml(it.futime || '-')}</td>
            <td>${escapeHtml(it.dscrptn || '-')}</td>
          </tr>
        `);
      }

      const warnHtml = warnings.length
        ? `<div class="alert alert-warning" style="margin-bottom:0.75rem; font-size:0.86rem;">
            ${warnings.map(w => `<div>• ${escapeHtml(w)}</div>`).join('')}
          </div>`
        : '';

      const backdrop = document.createElement('div');
      backdrop.id = 'bw-confirm-save-modal';
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `
        <div class="modal-box" style="max-width:620px;">
          <div class="modal-header" style="background:linear-gradient(90deg,#f0fdf4,#f8fafc); border-bottom-color:#bbf7d0;">
            <h3 class="card-title" style="color:#14532d; margin:0;">ยืนยันการบันทึกนัดหมาย</h3>
            <button type="button" class="btn btn-sm btn-outline" id="bw-cfm-close" aria-label="ปิด">&times;</button>
          </div>
          <div class="modal-body">
            ${warnHtml}
            <div style="display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:0.55rem 0.9rem; padding:0.75rem 0.9rem; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; margin-bottom:0.85rem; font-size:0.9rem;">
              <div>
                <div class="text-sm text-muted">ผู้ป่วย</div>
                <div><strong class="font-mono">HN ${escapeHtml(patient.hn)}</strong> — <strong>${escapeHtml(patient.fullName || '')}</strong></div>
              </div>
              <div>
                <div class="text-sm text-muted">วันที่นัด</div>
                <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
                  <strong style="color:#0369a1;">${escapeHtml(formatThaiDate(dateYmd, true))}</strong>
                  ${(() => {
                    const d = calcAppointmentDayDiff(todayYmd, dateYmd);
                    if (d === null) return '';
                    const info = formatDayDiffBreakdown(d);
                    return `<span class="day-countdown-inline is-${info.tone}">${escapeHtml(info.main)}${d >= 7 ? ` (${escapeHtml(info.sub)})` : ''}</span>`;
                  })()}
                </div>
              </div>
              <div>
                <div class="text-sm text-muted">จำนวนรายการ</div>
                <div><strong>${itemRows.length} รายการ</strong></div>
              </div>
              <div>
                <div class="text-sm text-muted">หลังบันทึก</div>
                <div>${printAfter ? '<span class="badge badge-success">พิมพ์ใบนัด A5</span>' : '<span class="badge badge-neutral">บันทึกอย่างเดียว (ไม่พิมพ์)</span>'}</div>
              </div>
            </div>
            <div style="border:1px solid #e2e8f0; border-radius:10px; overflow:hidden;">
              <table class="basket-table" style="margin:0; font-size:0.85rem;">
                <thead>
                  <tr>
                    <th style="width:78px;">ประเภท</th>
                    <th>รายการ</th>
                    <th style="width:86px; text-align:center;">เวลา</th>
                    <th>รายละเอียด</th>
                  </tr>
                </thead>
                <tbody>${itemRows.join('')}</tbody>
              </table>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="bw-cfm-cancel">ยกเลิก (Esc)</button>
            <button type="button" class="btn btn-success" id="bw-cfm-ok">ยืนยันบันทึก (Enter)</button>
          </div>
        </div>
      `;

      let settled = false;
      const cleanup = (result) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.remove();
        resolve(result);
      };

      const onKeyDown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          cleanup(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cleanup(false);
        }
      };

      backdrop.querySelector('#bw-cfm-ok').onclick = () => cleanup(true);
      backdrop.querySelector('#bw-cfm-cancel').onclick = () => cleanup(false);
      backdrop.querySelector('#bw-cfm-close').onclick = () => cleanup(false);
      backdrop.onclick = (e) => { if (e.target === backdrop) cleanup(false); };

      document.addEventListener('keydown', onKeyDown, true);
      document.body.appendChild(backdrop);
      setTimeout(() => backdrop.querySelector('#bw-cfm-ok')?.focus(), 20);
    });
  }

  // Save & Print Handler (saves unified basket: own clinic Slot + other clinics legacy + LAB + XRAY + PRCD)
  async function saveAppointment(printAfter = true) {
    if (state.isLoadingSlots) {
      showToast('กำลังโหลดข้อมูล Slot ของวันที่เลือก กรุณารอสักครู่แล้วกดบันทึกอีกครั้ง', 'warning');
      return;
    }
    if (!state.patient) {
      showToast('กรุณาค้นหาและเลือกผู้ป่วย (HN) ก่อนบันทึก', 'warning');
      if (!lockHn) elHn.focus();
      return;
    }
    // Guard against unadded LAB/X-RAY/other-clinic entry sitting in the input fields
    if (state.entrySubItem) {
      const pendingName = state.entrySubItem.name || state.entrySubItem.code || '';
      if (confirm(`มีรายการ "${pendingName}" ค้างอยู่ในช่อง ยังไม่ได้กด "+ เพิ่ม" ลงตาราง\n\nกด OK เพื่อเพิ่มลงตารางและดำเนินการบันทึกต่อ (หรือ Cancel เพื่อกลับไปแก้ไข)`)) {
        addEntryToBasket();
      } else {
        elOtherSub.focus();
        return;
      }
    } else if (state.entryClinic && (state.entryClinic.kind === 'LAB' || state.entryClinic.kind === 'XRAY') && elOtherSub.value.trim()) {
      showToast(`มีข้อความ "${elOtherSub.value.trim()}" ค้างอยู่ในช่องรายการ ${state.entryClinic.kind} กรุณากด Enter เพื่อเลือกและเพิ่มลงตารางก่อน หรือล้างช่องออก`, 'warning');
      elOtherSub.focus();
      return;
    }
    if (!elCln.value || !elDate.value) {
      showToast('กรุณาเลือกคลินิกและวันที่นัด', 'warning');
      return;
    }
    if (state.availability && !state.availability.isWorkday) {
      const reason = state.availability.isHoliday ? state.availability.holidayName : 'วันหยุดเสาร์-อาทิตย์';
      showToast(`วันที่ ${formatThaiDate(elDate.value)} เป็นวันหยุด (${reason}) ไม่สามารถบันทึกนัดได้`, 'error');
      return;
    }
    syncIncludeMainSlotRule(elDate.value);
    if (state.includeMainSlot && !state.selectedSlot) {
      showToast('กรุณาเลือกช่วงเวลา Slot', 'warning');
      return;
    }
    if (!state.includeMainSlot && state.basketItems.length === 0) {
      showToast('ผู้ป่วยมีนัดคลินิกนี้ในวันที่เลือกแล้ว กรุณาเพิ่มรายการ LAB / X-RAY ที่ต้องการสั่งเพิ่มอย่างน้อย 1 รายการ', 'warning');
      return;
    }

    // 1) Strictly block duplicate appointment (both Slot and Normal/Legacy) in the SAME clinic on the same date
    const { sameClinicSlots, sameClinicNormal, otherClinicAppts } = getPatientDateConflicts(elDate.value);
    if (state.includeMainSlot && sameClinicSlots.length > 0) {
      const times = sameClinicSlots.map(a => a.futimeText || '-').join(', ');
      renderDateConflictBanner(elDate.value);
      showToast(
        `ไม่สามารถนัด Slot ซ้ำคลินิกเดิมได้! ผู้ป่วยมีนัด Slot ของคลินิกนี้ในวันที่ ${formatThaiDate(elDate.value)} (เวลา ${times}) อยู่แล้ว`,
        'error',
        5500
      );
      openDayExistingAppointmentsModal(elDate.value);
      return;
    }
    if (state.includeMainSlot && sameClinicNormal.length > 0) {
      const times = sameClinicNormal.map(a => a.futimeText || 'ไม่ระบุเวลา').join(', ');
      renderDateConflictBanner(elDate.value);
      showToast(
        `ไม่สามารถลงนัดซ้ำได้! ผู้ป่วยมีนัดแบบปกติของคลินิกนี้ในวันที่ ${formatThaiDate(elDate.value)} (เวลา ${times}) อยู่แล้ว`,
        'error',
        5500
      );
      openDayExistingAppointmentsModal(elDate.value);
      return;
    }

    // 2) Collect warnings (overlapping other-clinic appointments, exact time conflict, or full-slot over-quota)
    const confirmWarnings = [];
    const timeOverlaps = findTimeOverlapsWithSelectedSlot(otherClinicAppts);
    if (timeOverlaps.length > 0) {
      const ovList = timeOverlaps
        .map(a => `${a.clinicName || a.cln} (เวลา ${a.futimeText || '-'})`)
        .join(', ');
      confirmWarnings.push(`เวลาชน/ทับซ้อนกับ Slot ${state.selectedSlot?.slot_label || ''}: ผู้ป่วยมีนัดคลินิกอื่น ${ovList}`);
    } else if (otherClinicAppts.length > 0) {
      const otherList = otherClinicAppts
        .map(a => `${a.clinicName || a.cln}${a.futimeText && a.futimeText !== '-' ? ` (เวลา ${a.futimeText})` : ''}`)
        .join(', ');
      confirmWarnings.push(`ผู้ป่วยมีนัดคลินิกอื่นในวันเดียวกันอยู่แล้ว: ${otherList}`);
    }
    if (state.includeMainSlot && state.selectedSlot?.status === 'full') {
      confirmWarnings.push(`Slot ${state.selectedSlot.slot_label} เต็มโควต้าแล้ว (${state.selectedSlot.booked}/${state.selectedSlot.max_quota}) — เป็นการนัดเกินโควต้า`);
    }

    const ownClinicObj = state.clinics.find(c => c.cln === elCln.value);
    const ownClinicName = ownClinicObj ? `${ownClinicObj.cln} - ${ownClinicObj.clinic_name}` : elCln.value;
    const confirmed = await openConfirmSaveModal({
      patient: state.patient,
      dateYmd: elDate.value,
      clinicName: ownClinicName,
      slotLabel: state.selectedSlot?.slot_label || '-',
      includeMainSlot: state.includeMainSlot,
      mainDesc: elDesc.value.trim(),
      basketItems: state.basketItems,
      printAfter,
      warnings: confirmWarnings,
    });
    if (!confirmed) return;

    const otherClinics = state.basketItems
      .filter(i => i.kind === 'OTHER_CLINIC')
      .map(i => ({ cln: i.cln, futime: i.futime, dscrptn: i.dscrptn }));
    const labItems = state.basketItems
      .filter(i => i.kind === 'LAB')
      .map(i => ({ code: i.code, name: i.name, futime: i.futime, dscrptn: i.dscrptn }));
    const xrayItems = state.basketItems
      .filter(i => i.kind === 'XRAY')
      .map(i => ({ code: i.code, name: i.name, futime: i.futime, dscrptn: i.dscrptn }));
    const prcdItems = state.basketItems
      .filter(i => i.kind === 'PRCD')
      .map(i => ({ code: i.code, name: i.name, futime: i.futime, dscrptn: i.dscrptn }));

    const payload = {
      hn: state.patient.hn,
      vn: state.visit?.vn || Number(elVn.value || 0),
      an: state.visit?.an || 0,
      vstdate: state.visit?.vstdate || todayYmd,
      vsttime: state.visit?.vsttime || '',
      vstdttm: state.visit?.vstdttm || '',
      cln: elCln.value,
      fudate: elDate.value,
      slot_id: state.includeMainSlot ? state.selectedSlot.id : null,
      futime: state.includeMainSlot ? state.selectedSlot.futime_int : 800,
      dscrptn: elDesc.value.trim(),
      skipMainClinic: !state.includeMainSlot,
      dctFormat: state.dctFormat,
      explicitDct: initialDct || state.visit?.dct || currentUser?.dct || '',
      otherClinics,
      labTime: labItems[0]?.futime || state.entryLabTime || '07:00',
      labItems,
      xrayTime: xrayItems[0]?.futime || state.selectedSlot?.xrayRecommendedTime || '08:00',
      xrayItems,
      prcdTime: prcdItems[0]?.futime || state.selectedSlot?.startShort || '09:00',
      prcdItems,
      sourceMode: legacyMode ? 'LEGACY_GET' : 'APP_LOGIN',
    };

    try {
      const res = await api('/api/oapp/book', { method: 'POST', body: payload });
      showToast(`บันทึกนัดเรียบร้อย (${res.insertedCount} แถว)`, 'success');
      state.basketItems = [];
      state.userEditedDesc = false;
      renderBasketTable();
      await lookupPatient(state.patient.hn, elVn.value, lockCln ? initialCln : elCln.value);
      if (printAfter && res.mainId) {
        openA5PrintModal(res.mainId, false, {
          closeWindowAfterPrint: legacyMode,
          closeWindowOnClose: legacyMode,
        });
      } else if (legacyMode) {
        setTimeout(() => window.close(), 600);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  const elChkPrintAfter = root.querySelector('#bw-chk-print-after');
  if (elChkPrintAfter) {
    elChkPrintAfter.onchange = () => savePrintAfterPref(elChkPrintAfter.checked);
  }
  root.querySelector('#bw-btn-save-print').onclick = () => {
    const shouldPrint = Boolean(elChkPrintAfter?.checked);
    saveAppointment(shouldPrint);
  };
  root.querySelector('#bw-btn-reset').onclick = () => {
    if (state.basketItems.length > 0) {
      if (!confirm(`ยืนยันล้างรายการที่เพิ่มไว้ในตารางทั้งหมด (${state.basketItems.length} รายการ) ใช่หรือไม่?`)) {
        return;
      }
    }
    state.basketItems = [];
    state.entryClinic = null;
    state.entrySubItem = null;
    state.userEditedDesc = false;
    syncIncludeMainSlotRule(elDate.value);
    elOtherCln.value = '';
    syncOtherClnClearBtn();
    elOtherSub.value = '';
    elOtherSub.disabled = true;
    elOtherDetail.value = '';
    elEntryLabBar.classList.add('hidden');
    syncOtherTimeReadonly();
    rebuildAutoDesc();
    renderBasketTable();
    if (elDate.value) renderDateConflictBanner(elDate.value);
  };

  // Boot sequence
  await loadClinics();
  const nextWd = await api('/api/master/next-workday?offsetDays=7');
  state.selectedDate = nextWd.date;
  elDate.value = nextWd.date;

  if (initialCln) {
    if (lockCln) {
      setLockedClinicDisplay(initialCln);
    } else {
      const match = state.clinics.find(c => c.cln === initialCln || c.oapp_cln_code === initialCln);
      if (match) {
        selectClinic(match.cln, { reload: false, persist: true });
      }
    }
  }

  // Force first-time clinic selection when clinic is not locked and none has been saved yet
  if (!lockCln && !state.selectedCln && state.clinics.length) {
    const chosenCln = await openRequireClinicModal(state.clinics, { allowAll: false });
    if (chosenCln) {
      selectClinic(chosenCln, { reload: false, persist: true });
    }
  }

  if (initialHn || initialVn) {
    await lookupPatient(initialHn, initialVn, initialCln, {
      focusVnApptDate: Boolean(String(initialVn || '').trim()),
    });
    if (elCln.value || state.selectedCln) {
      focusActiveSlotCard();
    }
  } else {
    syncOrderFormLockState();
    await Promise.all([load12MonthCalendar(), loadAvailability()]);
    if (!lockHn && elHn) {
      elHn.focus();
    } else if (!(elCln.value || state.selectedCln) || !focusActiveSlotCard()) {
      elHn?.focus();
    }
  }

  // Real-time cross-tab sync: immediately refresh calendar & slots when Admin updates slot_setup in another tab
  let lastSlotSyncTs = 0;
  try {
    const rawSync = localStorage.getItem('hislot_slot_setup_updated');
    if (rawSync) lastSlotSyncTs = Number(JSON.parse(rawSync)?.ts || 0);
  } catch { /* ignore */ }

  let syncDebounce = null;
  const triggerSlotSetupRefresh = (payload) => {
    if (!document.body.contains(root)) return;
    const ts = Number(payload?.ts || 0);
    if (ts && ts <= lastSlotSyncTs) return;
    if (ts) lastSlotSyncTs = ts;
    const changedCln = String(payload?.cln || 'ALL').trim();
    const curCln = String(elCln.value || state.selectedCln || '').trim();
    if (changedCln !== 'ALL' && curCln && changedCln !== curCln) return;
    clearTimeout(syncDebounce);
    syncDebounce = setTimeout(() => {
      if (!document.body.contains(root)) return;
      Promise.all([load12MonthCalendar(), loadAvailability()]).catch(() => {});
    }, 120);
  };

  let syncChannel = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      syncChannel = new BroadcastChannel('hislot_sync');
      syncChannel.onmessage = (ev) => {
        if (!document.body.contains(root)) {
          syncChannel?.close();
          return;
        }
        if (ev.data?.type === 'SLOT_SETUP_UPDATED') {
          triggerSlotSetupRefresh(ev.data);
        }
      };
    }
  } catch { /* ignore */ }

  const onStorageSync = (ev) => {
    if (!document.body.contains(root)) {
      window.removeEventListener('storage', onStorageSync);
      return;
    }
    if (ev.key === 'hislot_slot_setup_updated' && ev.newValue) {
      try {
        triggerSlotSetupRefresh(JSON.parse(ev.newValue));
      } catch { /* ignore */ }
    }
  };
  window.addEventListener('storage', onStorageSync);

  const onVisibilitySync = () => {
    if (!document.body.contains(root)) {
      document.removeEventListener('visibilitychange', onVisibilitySync);
      return;
    }
    if (document.visibilityState === 'visible') {
      try {
        const raw = localStorage.getItem('hislot_slot_setup_updated');
        if (raw) triggerSlotSetupRefresh(JSON.parse(raw));
      } catch { /* ignore */ }
    }
  };
  document.addEventListener('visibilitychange', onVisibilitySync);
}
