// Interactive Guided Tour / Walkthrough Engine for HiSlot (Zero External Dependencies)
// Features: Spotlight highlight, directional pointing arrow, smart auto-positioning,
// keyboard navigation (← / → / Esc), and automatic multi-menu view switching.

const TOUR_OVERLAY_ID = 'hislot-tour-layer';
const TOUR_LAUNCHER_ID = 'hislot-tour-launcher';

function isElementVisible(el) {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findTargetElement(selector) {
  if (!selector) return null;
  const selectors = Array.isArray(selector) ? selector : [selector];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (isElementVisible(el)) return el;
  }
  return null;
}

function waitForElement(selector, timeoutMs = 2600) {
  return new Promise((resolve) => {
    const first = findTargetElement(selector);
    if (first) return resolve(first);
    const start = Date.now();
    const timer = setInterval(() => {
      const el = findTargetElement(selector);
      if (el) {
        clearInterval(timer);
        resolve(el);
      } else if (Date.now() - start >= timeoutMs) {
        clearInterval(timer);
        resolve(null);
      }
    }, 80);
  });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ==================== TOUR STEP DEFINITIONS ====================

export function getPortalIntroSteps() {
  return [
    {
      section: 'ภาพรวมเมนูหลัก',
      selector: '.sidebar-nav',
      placement: 'right',
      title: 'แถบเมนูหลักทั้ง 4 ส่วนของ HiSlot',
      body: 'สลับใช้งานได้ครบทุกหน้าจากด้านซ้าย ได้แก่ <strong>Dashboard นัดต่อเนื่อง</strong>, <strong>จัดการนัดแบบ Slot</strong>, <strong>ตั้งค่าตาราง Slot</strong> และ <strong>ตั้งค่าระบบ / HIS</strong>',
    },
    {
      section: 'แถบเครื่องมือด้านบน',
      selector: '#btn-open-exec-report',
      placement: 'bottom',
      title: 'รายงานนัดทั้งหมด (สำหรับหัวหน้าคลินิก/ผู้บริหาร)',
      body: 'กดเปิดดูสรุปจำนวนนัดภาพรวมข้ามวันและข้ามคลินิกได้จากทุกหน้า พร้อมส่งออกข้อมูลไปใช้งานต่อได้ทันที',
    },
    {
      section: 'แถบเครื่องมือด้านบน',
      selector: '.font-scale-group',
      placement: 'bottom',
      title: 'ปรับขนาดตัวอักษรได้ทันที (100% – 200%)',
      body: 'เลือกขนาดตัวอักษรที่อ่านสบายตาสำหรับหน้าจอปฏิบัติงาน ระบบจะจดจำค่าไว้ให้อัตโนมัติในเบราว์เซอร์เครื่องนี้',
    },
    {
      section: 'แถบเครื่องมือด้านบน',
      selector: '#btn-close-window',
      placement: 'bottom',
      title: 'ปุ่มปิดหน้าต่าง (×) สำหรับงานที่เปิดจาก HIS',
      body: 'กดปุ่มกากบาทสีแดงมุมขวาบนเพื่อปิดหน้าต่างระบบ HiSlot ได้ทันทีเมื่อลงนัดเสร็จสิ้น',
    },
  ];
}

export function getDashboardSteps() {
  return [
    {
      view: 'dashboard',
      section: 'Dashboard นัดต่อเนื่อง',
      selector: '#dash-clinic-pills',
      placement: 'bottom',
      title: 'เลือกดูรายคลินิก หรือดูทุกคลินิกพร้อมกัน',
      body: 'คลิกปุ่มชื่อคลินิกเพื่อสลับดูคิวของแต่ละคลินิก หรือเลือก <strong>ทุกคลินิก</strong> เพื่อดูภาพรวมทั้งโรงพยาบาล',
    },
    {
      view: 'dashboard',
      section: 'Dashboard นัดต่อเนื่อง',
      selector: '#dash-workdays',
      placement: 'bottom',
      title: 'แถบวันทำการถัดไป (ตัดวันหยุดอัตโนมัติ)',
      body: 'ระบบตัดวันเสาร์-อาทิตย์ และวันหยุดราชการจาก <code>hi.holiday</code> ให้อัตโนมัติ คลิกเลือกวันที่ต้องการตรวจสอบได้ทันที',
    },
    {
      view: 'dashboard',
      section: 'Dashboard นัดต่อเนื่อง',
      selector: '#dash-kpis',
      placement: 'bottom',
      title: 'การ์ดสรุปตัวเลข KPI ประจำวัน',
      body: 'แสดงจำนวนนัด Slot ทั้งหมด, จำนวนผู้ป่วยที่มาตามนัดแล้ว, จำนวนที่ยังรอตรวจ และอัตราการใช้โควต้าแบบเรียลไทม์',
    },
    {
      view: 'dashboard',
      section: 'Dashboard นัดต่อเนื่อง',
      selector: '#dash-clinic-grid',
      placement: 'top',
      title: 'สถานะ Slot รายช่วงเวลา (คลิกเพื่อกรองรายชื่อ)',
      body: 'แสดงจำนวนคิวเป็นไอคอนรูปคนให้เห็นความหนาแน่นทันที และสามารถ <strong>คลิกที่การ์ด Slot</strong> เพื่อกรองรายชื่อผู้ป่วยเฉพาะช่วงเวลานั้นด้านล่าง',
    },
    {
      view: 'dashboard',
      section: 'Dashboard นัดต่อเนื่อง',
      selector: '#dash-table',
      placement: 'top',
      title: 'ตารางรายชื่อผู้ป่วยนัดระบบ Slot',
      body: 'ค้นหา HN/ชื่อ-สกุล/แพทย์ได้ทันที พร้อมแยกสีแถวชัดเจน (เขียวอ่อน = นัด Slot, ขาว = มาตามนัด, ชมพู = ไม่มาตามนัด) และกดพิมพ์ใบนัด A5 หรือส่งออก CSV ได้',
    },
  ];
}

export function getBookingSteps() {
  return [
    {
      view: 'booking',
      section: 'จัดการนัดแบบ Slot • ขั้นตอนที่ 1',
      selector: '#bw-clinic-card',
      placement: 'bottom',
      title: 'เลือกคลินิกที่ต้องการลงนัด',
      body: 'คลิกเลือกคลินิก หรือใช้ปุ่มลูกศร <kbd>←</kbd> <kbd>→</kbd> เลื่อนเลือก แล้วกด <kbd>Enter</kbd> เพื่อลงไปเลือกช่วงเวลา Slot ได้ทันที',
    },
    {
      view: 'booking',
      section: 'จัดการนัดแบบ Slot • ขั้นตอนที่ 2',
      selector: '.cockpit-cal',
      placement: 'right',
      title: 'โซนซ้าย: ปฏิทินนัด 3 เดือน & ตัวนับวันนัด (ล็อกวันหยุดอัตโนมัติ)',
      body: 'จิ้มเลือกวันทำการที่ต้องการลงนัด (ระบบจะเปิดแท็บ <strong>สรุปนัดรายคลินิก</strong> และแสดงแจ้งเตือน <strong>แพทย์ลา/งดนัด</strong> ให้อัตโนมัติ) พร้อมแถบ <strong>นับจำนวนวันถึงวันนัด</strong> • <strong>กรอบเขียว</strong> = มีนัด Slot • <strong>กรอบเหลือง</strong> = มีนัดคลินิกอื่น',
    },
    {
      view: 'booking',
      section: 'จัดการนัดแบบ Slot • ขั้นตอนที่ 3',
      selector: '.cockpit-slots-card',
      placement: 'bottom',
      title: 'โซนกลางบน: เลือกช่วงเวลา Slot ที่ว่าง',
      body: 'เลือกช่วงเวลาตรวจด้วยเมาส์หรือลูกศร <kbd>←</kbd> <kbd>→</kbd> ระบบจะแสดงโควต้าเป็นรูปคน พร้อมแจ้งเตือนทันทีหาก <strong>นัดซ้ำคลินิกเดิม</strong>, <strong>เวลาชนข้ามคลินิก</strong> หรือมีปุ่มลัด <strong>ย้ายเป็นนัด Slot</strong> เมื่อพบว่ามีนัดปกติเดิมอยู่แล้ว',
    },
    {
      view: 'booking',
      section: 'จัดการนัดแบบ Slot • ขั้นตอนที่ 4',
      selector: '#bw-upcoming-card',
      placement: 'top',
      title: 'โซนกลางล่าง: สรุปนัดรายคลินิก • คนไข้วันนี้ • นัดทั้งหมดของ HN',
      body: 'สลับดูได้ครบ 3 แท็บ: <strong>สรุปนัดรายคลินิก</strong> (ดูยอดนัด Slot/ปกติ, แถบแจ้งเตือน <strong>แพทย์ลา/งดนัด</strong> และคลิกแถวเพื่อสลับคลินิกได้), <strong>รายชื่อคนไข้วันนี้</strong> และ <strong>รายการนัดของ HN</strong> • กดปุ่มท้ายแถวเพื่อ <strong>พิมพ์ใบนัด A5</strong>, <strong>ย้ายนัด (รองรับทั้ง Slot และย้ายนัดปกติ → Slot)</strong> หรือ <strong>ลบนัด</strong> ได้ทันที',
    },
    {
      view: 'booking',
      section: 'จัดการนัดแบบ Slot • ขั้นตอนที่ 5',
      selector: '.cockpit-order-entry',
      placement: 'left',
      title: 'โซนขวาบน: เพิ่มนัด LAB (7) / X-RAY (8) / Lab Routine',
      body: 'กด <kbd>F9</kbd> พิมพ์ <code>7</code> (LAB) หรือ <code>8</code> (X-RAY) แล้วเลือกเวลาเจาะเลือด/งดอาหาร หรือกดปุ่ม <strong>inst Lab Routine</strong> (<kbd>Ins</kbd>) เพื่อสั่ง LAB เป็นชุดในคลิกเดียว',
    },
    {
      view: 'booking',
      section: 'จัดการนัดแบบ Slot • ขั้นตอนที่ 6',
      selector: '.cockpit-basket-section',
      placement: 'left',
      title: 'โซนขวากลาง: หมายเหตุคลินิก & ตารางรายการนัดรวม',
      body: 'ระบบจะ <strong>เพิ่มนัดคลินิกหลัก (Slot) ให้อัตโนมัติ</strong> เมื่อยังไม่มีนัดวันนั้น และ <strong>นำออกให้อัตโนมัติ</strong> เมื่อมีนัดคลินิกหลักอยู่แล้ว (สั่งเจาะ LAB/X-RAY เพิ่มได้เลย) • แก้ไขหมายเหตุได้สูงสุด 90 ตัวอักษร และใช้ <kbd>↑</kbd> <kbd>↓</kbd> + <kbd>Del</kbd> ลบแถวได้',
    },
    {
      view: 'booking',
      section: 'จัดการนัดแบบ Slot • ขั้นตอนที่ 7',
      selector: '.cockpit-order-footer',
      placement: 'top',
      title: 'บันทึกนัด (F10) & พิมพ์ใบนัด A5 อัตโนมัติ',
      body: 'ติ๊กช่อง <strong>พิมพ์ใบนัด</strong> หากต้องการเปิดหน้าพิมพ์ PDF A5 อัตโนมัติ (แสดงเวลาเริ่มนัดชัดเจน เช่น 09.00 น.) จากนั้นกด <strong>บันทึก (F10)</strong> → ตรวจสอบหน้าสรุปแล้วกด <kbd>Enter</kbd> เพื่อยืนยันทันที',
    },
  ];
}

export function getSlotSetupSteps() {
  return [
    {
      view: 'slot-setup',
      section: 'ตั้งค่าตาราง Slot (Admin)',
      selector: '#ss-root .card:first-child',
      placement: 'bottom',
      title: 'คำนวณตาราง Slot อัตโนมัติ & ซิงก์เรียลไทม์',
      body: 'กำหนดเวลาเริ่ม-สิ้นสุด (เช่น 09:00–14:00), ระยะเวลาต่อ Slot, เวลาพักเที่ยง, โควต้า และวันทำการ จ-ศ แล้วกด <strong>คำนวณ Slot อัตโนมัติ</strong> (คงรหัส Slot เดิมไม่ให้นัดเดิมหลุด และซิงก์หน้าลงนัดทุกแท็บอัตโนมัติ)',
    },
    {
      view: 'slot-setup',
      section: 'ตั้งค่าตาราง Slot (Admin)',
      selector: '#ss-table',
      placement: 'top',
      title: 'ปรับแต่งตาราง Slot แบบ Manual รายช่วงเวลา',
      body: 'แก้ไขโควต้า, เปิด/ปิด LAB, เลือกเวลาเจาะเลือด และหมายเหตุตั้งต้น (ปรับเวลาเริ่มแล้วระบบซิงก์เวลาลงหมายเหตุให้อัตโนมัติ พร้อมกันการตั้งเวลาซ้อนทับกับ Slot อื่น)',
    },
  ];
}

export function getSettingsSteps() {
  return [
    {
      view: 'settings',
      section: 'ตั้งค่าระบบ / HIS',
      selector: '#set-root .tabs',
      placement: 'bottom',
      title: 'แท็บตั้งค่าระบบครบทั้ง 4 ส่วน',
      body: 'ประกอบด้วย <strong>การแสดงผล</strong> (ผู้ใช้ทุกคน), <strong>จัดการคลินิก & นโยบาย/LINE หมอพร้อม</strong> (Admin), <strong>เชื่อมต่อ HIS</strong> (Super Admin) และ <strong>Audit Log</strong> ตรวจสอบย้อนหลัง',
    },
    {
      view: 'settings',
      section: 'ตั้งค่าระบบ / HIS',
      selector: '#set-font-cards',
      placement: 'top',
      title: 'ตั้งค่าการแสดงผล & โหมด Enter เลื่อนช่องอัตโนมัติ',
      body: 'เลือกขนาดตัวอักษร 100%–200% และเปิด/ปิดโหมด <strong>Key Enter Set Focus</strong> เพื่อให้กด Enter เลื่อนไปยังช่องถัดไปได้ทุกฟอร์มในระบบ',
    },
  ];
}

// ==================== TOUR ENGINE ====================

let activeTourCleanup = null;

export function stopGuidedTour() {
  if (typeof activeTourCleanup === 'function') {
    activeTourCleanup();
    activeTourCleanup = null;
  }
  document.getElementById(TOUR_OVERLAY_ID)?.remove();
}

export async function startGuidedTour(rawSteps, options = {}) {
  const {
    navigate = null,
    getCurrentView = () => '',
    onComplete = null,
  } = options;

  stopGuidedTour();
  document.getElementById(TOUR_LAUNCHER_ID)?.remove();

  const steps = Array.isArray(rawSteps) ? rawSteps.filter(Boolean) : [];
  if (!steps.length) return;

  // Build overlay DOM
  const layer = document.createElement('div');
  layer.id = TOUR_OVERLAY_ID;
  layer.className = 'htour-layer';
  layer.innerHTML = `
    <div class="htour-backdrop" id="htour-backdrop"></div>
    <div class="htour-spotlight" id="htour-spotlight"></div>
    <div class="htour-popover" id="htour-popover" role="dialog" aria-modal="true" aria-live="polite">
      <div class="htour-arrow" id="htour-arrow"></div>
      <div class="htour-head">
        <span class="htour-badge" id="htour-badge"></span>
        <button type="button" class="htour-close" id="htour-close" title="ปิดทัวร์ (Esc)" aria-label="ปิดทัวร์">&times;</button>
      </div>
      <div class="htour-progress-track"><div class="htour-progress-bar" id="htour-progress"></div></div>
      <h4 class="htour-title" id="htour-title"></h4>
      <div class="htour-body" id="htour-body"></div>
      <div class="htour-foot">
        <span class="htour-step-count" id="htour-count"></span>
        <div class="htour-actions">
          <button type="button" class="htour-btn htour-btn-ghost" id="htour-skip">ข้าม</button>
          <button type="button" class="htour-btn htour-btn-outline" id="htour-prev">◀ ย้อนกลับ</button>
          <button type="button" class="htour-btn htour-btn-primary" id="htour-next">ถัดไป ▶</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(layer);

  const elSpotlight = layer.querySelector('#htour-spotlight');
  const elPopover = layer.querySelector('#htour-popover');
  const elArrow = layer.querySelector('#htour-arrow');
  const elBadge = layer.querySelector('#htour-badge');
  const elProgress = layer.querySelector('#htour-progress');
  const elTitle = layer.querySelector('#htour-title');
  const elBody = layer.querySelector('#htour-body');
  const elCount = layer.querySelector('#htour-count');
  const btnPrev = layer.querySelector('#htour-prev');
  const btnNext = layer.querySelector('#htour-next');
  const btnSkip = layer.querySelector('#htour-skip');
  const btnClose = layer.querySelector('#htour-close');
  const elBackdrop = layer.querySelector('#htour-backdrop');

  let currentIdx = 0;
  let currentTarget = null;
  let isTransitioning = false;

  function positionElements() {
    if (!currentTarget || !isElementVisible(currentTarget)) {
      // Fallback: center popover if target disappeared
      elSpotlight.style.opacity = '0';
      elArrow.style.display = 'none';
      elPopover.style.top = '50%';
      elPopover.style.left = '50%';
      elPopover.style.transform = 'translate(-50%, -50%)';
      return;
    }

    const rect = currentTarget.getBoundingClientRect();
    const pad = 8;
    const spotTop = Math.max(4, rect.top - pad);
    const spotLeft = Math.max(4, rect.left - pad);
    const spotW = Math.min(window.innerWidth - spotLeft - 4, rect.width + pad * 2);
    const spotH = Math.min(window.innerHeight - spotTop - 4, rect.height + pad * 2);

    elSpotlight.style.opacity = '1';
    elSpotlight.style.top = `${spotTop}px`;
    elSpotlight.style.left = `${spotLeft}px`;
    elSpotlight.style.width = `${spotW}px`;
    elSpotlight.style.height = `${spotH}px`;

    elPopover.style.transform = 'none';
    const popRect = elPopover.getBoundingClientRect();
    const popW = popRect.width || 370;
    const popH = popRect.height || 200;
    const gap = 16;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const step = steps[currentIdx];
    const preferred = step.placement || 'bottom';

    const space = {
      bottom: vh - (spotTop + spotH),
      top: spotTop,
      right: vw - (spotLeft + spotW),
      left: spotLeft,
    };

    let side = preferred;
    const fits = {
      bottom: space.bottom >= popH + gap + 12,
      top: space.top >= popH + gap + 12,
      right: space.right >= popW + gap + 12,
      left: space.left >= popW + gap + 12,
    };

    if (!fits[side]) {
      const order = ['bottom', 'top', 'right', 'left'];
      side = order.find(s => fits[s]) || order.reduce((a, b) => (space[a] > space[b] ? a : b));
    }

    let top = 0;
    let left = 0;
    const targetCenterX = spotLeft + spotW / 2;
    const targetCenterY = spotTop + spotH / 2;

    if (side === 'bottom') {
      top = spotTop + spotH + gap;
      left = targetCenterX - popW / 2;
    } else if (side === 'top') {
      top = spotTop - popH - gap;
      left = targetCenterX - popW / 2;
    } else if (side === 'right') {
      left = spotLeft + spotW + gap;
      top = targetCenterY - popH / 2;
    } else {
      left = spotLeft - popW - gap;
      top = targetCenterY - popH / 2;
    }

    // Clamp within viewport
    const margin = 12;
    left = Math.max(margin, Math.min(vw - popW - margin, left));
    top = Math.max(margin, Math.min(vh - popH - margin, top));

    elPopover.style.top = `${top}px`;
    elPopover.style.left = `${left}px`;

    // Position directional arrow aimed directly at target center
    elArrow.style.display = 'block';
    elArrow.className = `htour-arrow is-${side}`;
    elArrow.style.top = '';
    elArrow.style.left = '';

    if (side === 'bottom' || side === 'top') {
      const arrowLeft = Math.max(22, Math.min(popW - 22, targetCenterX - left));
      elArrow.style.left = `${arrowLeft}px`;
    } else {
      const arrowTop = Math.max(22, Math.min(popH - 22, targetCenterY - top));
      elArrow.style.top = `${arrowTop}px`;
    }
  }

  async function goToStep(targetIdx, direction = 1) {
    if (isTransitioning) return;
    if (targetIdx < 0) return;
    if (targetIdx >= steps.length) {
      cleanup();
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    isTransitioning = true;
    const step = steps[targetIdx];

    // Switch view automatically if needed
    if (step.view && typeof navigate === 'function' && getCurrentView() !== step.view) {
      elPopover.style.opacity = '0.45';
      try {
        await navigate(step.view);
        await sleep(220);
      } catch { /* ignore navigation error */ }
    }

    const el = await waitForElement(step.selector, step.view ? 2400 : 400);
    if (!el) {
      isTransitioning = false;
      // Skip missing/hidden element automatically
      const nextTry = targetIdx + (direction >= 0 ? 1 : -1);
      if (nextTry >= 0 && nextTry < steps.length) {
        return goToStep(nextTry, direction);
      }
      cleanup();
      return;
    }

    currentIdx = targetIdx;
    currentTarget = el;

    // Scroll target cleanly into view
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    } catch { /* ignore */ }
    await sleep(260);

    // Update popover content
    elBadge.textContent = step.section || 'แนะนำการใช้งาน';
    elTitle.textContent = step.title || '';
    elBody.innerHTML = step.body || '';
    elCount.textContent = `ขั้นตอนที่ ${currentIdx + 1} จาก ${steps.length}`;
    elProgress.style.width = `${((currentIdx + 1) / steps.length) * 100}%`;

    btnPrev.style.display = currentIdx === 0 ? 'none' : '';
    const isLast = currentIdx === steps.length - 1;
    btnNext.textContent = isLast ? 'เสร็จสิ้น ✓' : 'ถัดไป ▶';
    btnNext.classList.toggle('is-finish', isLast);

    elPopover.style.opacity = '1';
    positionElements();
    btnNext.focus({ preventScroll: true });
    isTransitioning = false;
  }

  function onKeyDown(e) {
    if (!document.getElementById(TOUR_OVERLAY_ID)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
    } else if (e.key === 'ArrowRight' || (e.key === 'Enter' && document.activeElement !== btnPrev && document.activeElement !== btnSkip && document.activeElement !== btnClose)) {
      e.preventDefault();
      goToStep(currentIdx + 1, 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goToStep(currentIdx - 1, -1);
    }
  }

  function onReposition() {
    positionElements();
  }

  function cleanup() {
    window.removeEventListener('resize', onReposition);
    window.removeEventListener('scroll', onReposition, true);
    document.removeEventListener('keydown', onKeyDown, true);
    layer.remove();
    activeTourCleanup = null;
  }

  activeTourCleanup = cleanup;

  btnNext.onclick = () => goToStep(currentIdx + 1, 1);
  btnPrev.onclick = () => goToStep(currentIdx - 1, -1);
  btnSkip.onclick = cleanup;
  btnClose.onclick = cleanup;
  elBackdrop.onclick = cleanup;

  window.addEventListener('resize', onReposition);
  window.addEventListener('scroll', onReposition, true);
  document.addEventListener('keydown', onKeyDown, true);

  await goToStep(0, 1);
}

// ==================== TOUR LAUNCHER MODAL ====================

export function openTourLauncher({
  currentView = 'booking',
  navigate = null,
  getCurrentView = () => currentView,
  isLegacyMode = false,
} = {}) {
  document.getElementById(TOUR_LAUNCHER_ID)?.remove();
  stopGuidedTour();

  // In /appoint legacy mode (single-page booking cockpit), start booking tour directly!
  if (isLegacyMode || typeof navigate !== 'function') {
    startGuidedTour(getBookingSteps(), {
      navigate: null,
      getCurrentView: () => 'booking',
    });
    return;
  }

  const backdrop = document.createElement('div');
  backdrop.id = TOUR_LAUNCHER_ID;
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-box" style="max-width:560px;">
      <div class="modal-header" style="background:linear-gradient(135deg, #0f2544 0%, #1d4ed8 100%); color:#fff; border-bottom:0;">
        <div class="flex items-center gap-2">
          <span style="display:inline-flex; align-items:center; justify-content:center; width:30px; height:30px; border-radius:999px; background:rgba(255,255,255,0.2); font-size:1rem;">🧭</span>
          <div>
            <h3 class="card-title" style="color:#fff; margin:0;">พาทัวร์การใช้งานระบบ HiSlot</h3>
            <div style="font-size:0.78rem; color:#bae6fd;">ระบบนำทางทีละจุดพร้อมลูกศรชี้และคำอธิบาย (ใช้ปุ่ม ← / → หรือกดถัดไป)</div>
          </div>
        </div>
        <button type="button" class="btn btn-sm" id="htl-close" style="background:rgba(255,255,255,0.16); color:#fff; border:1px solid rgba(255,255,255,0.3);">ปิด</button>
      </div>
      <div class="modal-body" style="padding:1rem 1.2rem; display:flex; flex-direction:column; gap:0.75rem;">
        <button type="button" class="htour-launch-card is-primary" data-tour="full">
          <div class="htour-launch-icon" style="background:#1d4ed8; color:#fff;">★</div>
          <div style="flex:1; text-align:left;">
            <div class="htour-launch-title">ทัวร์ครบทุกเมนูทั้งระบบ (แนะนำสำหรับผู้เริ่มต้น)</div>
            <div class="htour-launch-desc">พาเดินครบทุกหน้าอัตโนมัติ: แถบเมนู → Dashboard → ลงนัด Slot → ตั้งค่า Slot → ตั้งค่าระบบ (20 ขั้นตอน)</div>
          </div>
          <span class="htour-launch-go">เริ่ม ▶</span>
        </button>

        <div style="font-size:0.78rem; font-weight:700; color:var(--text-secondary); margin-top:0.2rem;">หรือเลือกพาทัวร์เฉพาะเมนูที่ต้องการ:</div>

        <div class="htour-launch-grid">
          <button type="button" class="htour-launch-card" data-tour="booking">
            <div class="htour-launch-icon" style="background:#dcfce7; color:#15803d;">📅</div>
            <div style="text-align:left;">
              <div class="htour-launch-title">จัดการนัดแบบ Slot</div>
              <div class="htour-launch-desc">เลือกคลินิก, ปฏิทิน, Slot, LAB/X-RAY, บันทึก F10</div>
            </div>
          </button>

          <button type="button" class="htour-launch-card" data-tour="dashboard">
            <div class="htour-launch-icon" style="background:#dbeafe; color:#1d4ed8;">📊</div>
            <div style="text-align:left;">
              <div class="htour-launch-title">Dashboard นัดต่อเนื่อง</div>
              <div class="htour-launch-desc">ดู KPI, วันทำการ, Slot Matrix, ส่งออก CSV</div>
            </div>
          </button>

          <button type="button" class="htour-launch-card" data-tour="slot-setup">
            <div class="htour-launch-icon" style="background:#fef3c7; color:#b45309;">⏱</div>
            <div style="text-align:left;">
              <div class="htour-launch-title">ตั้งค่าตาราง Slot</div>
              <div class="htour-launch-desc">คำนวณ Slot อัตโนมัติ &amp; ปรับโควต้า/เวลา LAB</div>
            </div>
          </button>

          <button type="button" class="htour-launch-card" data-tour="settings">
            <div class="htour-launch-icon" style="background:#eef2ff; color:#4338ca;">⚙</div>
            <div style="text-align:left;">
              <div class="htour-launch-title">ตั้งค่าระบบ / HIS</div>
              <div class="htour-launch-desc">ขนาดตัวอักษร, นโยบาย Admin, LINE, Audit Log</div>
            </div>
          </button>
        </div>

        <div class="flex justify-between items-center" style="padding-top:0.65rem; border-top:1px solid var(--border); margin-top:0.25rem;">
          <span class="text-sm text-muted">ต้องการอ่านคู่มือแบบสไลด์?</span>
          <div class="flex gap-2">
            <a href="/docs/hislot-user-manual-slides.html" target="_blank" rel="noopener" class="btn btn-sm btn-outline" style="text-decoration:none;">เปิดสไลด์</a>
            <a href="/docs/hislot-user-manual-slides.pdf" download="HiSlot-User-Manual-Slides.pdf" class="btn btn-sm btn-success" style="text-decoration:none;">⬇ PDF</a>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.querySelector('#htl-close').onclick = close;
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

  const tourMap = {
    full: () => [
      ...getPortalIntroSteps(),
      ...getDashboardSteps(),
      ...getBookingSteps(),
      ...getSlotSetupSteps(),
      ...getSettingsSteps(),
    ],
    dashboard: getDashboardSteps,
    booking: getBookingSteps,
    'slot-setup': getSlotSetupSteps,
    settings: getSettingsSteps,
  };

  backdrop.querySelectorAll('[data-tour]').forEach(btn => {
    btn.onclick = () => {
      const key = btn.dataset.tour;
      close();
      const buildSteps = tourMap[key];
      if (buildSteps) {
        startGuidedTour(buildSteps(), { navigate, getCurrentView });
      }
    };
  });
}
