import { api, initFontScale, applyFontScale, initTheme, bindThemeSelectors, showToast } from './api.js';
import { renderDashboardView } from './views/dashboard.js';
import { mountBookingWidget } from './components/booking-widget.js';
import { renderSlotSetupView } from './views/slot-setup.js';
import { renderSettingsView } from './views/settings.js';
import { renderServiceReportView } from './views/service-report.js';
import { openExecutiveReportModal } from './components/executive-report-modal.js';
import { openTourLauncher } from './components/guided-tour.js';

let currentUser = null;
let defaultDctFormat = '4';
let currentView = 'dashboard';

const VIEW_TITLES = {
  dashboard: 'Dashboard รายการ Slot ผู้ป่วย (นัดต่อเนื่อง)',
  booking: 'แบบฟอร์มจัดการนัดแบบ Slot Time',
  'slot-setup': 'จัดการตาราง Slot รายคลินิก (hi.slot_setup)',
  'service-report': 'รายงานการรับบริการ & วิเคราะห์ภาระงานหน้างาน (Admin)',
  settings: 'ตั้งค่าระบบ / ธีม / การแสดงผล / เชื่อมต่อ HIS',
};

const VIEW_KICKERS = {
  dashboard: 'APPOINTMENT DASHBOARD',
  booking: 'SLOT BOOKING',
  'slot-setup': 'SLOT SCHEDULE SETUP',
  'service-report': 'ADMIN SERVICE ANALYTICS',
  settings: 'SYSTEM SETTINGS',
};

function isSuperAdminUser(user) {
  return (
    String(user?.dct || '').trim().toLowerCase() === 'admin' &&
    Number(user?.id) === 0 &&
    user?.providertype === 'ADMIN'
  );
}

function updateUserUi() {
  if (!currentUser) return;
  document.getElementById('sb-user-avatar').textContent = (currentUser.dct || 'U').toUpperCase().slice(0, 2);
  document.getElementById('sb-user-name').textContent = currentUser.fullName || currentUser.dct;
  document.getElementById('sb-user-role').innerHTML =
    `dct: ${currentUser.dct}${currentUser.isAdmin ? ' • <span style="color:#38bdf8;font-weight:700;">ADMIN</span>' : ''}`;
  const settingsNavBtn = document.querySelector('.nav-item[data-view="settings"]');
  const serviceReportNavBtn = document.getElementById('nav-service-report');
  if (serviceReportNavBtn) {
    serviceReportNavBtn.classList.toggle('hidden', !currentUser.isAdmin);
  }
  const settingsNavLabel = settingsNavBtn?.querySelector('span');
  const settingsText = isSuperAdminUser(currentUser) ? 'ตั้งค่าระบบ / HIS' : 'ตั้งค่าระบบ';
  if (settingsNavLabel) {
    settingsNavLabel.textContent = settingsText;
  }
  if (settingsNavBtn) {
    settingsNavBtn.title = settingsText;
  }
  const userChip = document.getElementById('sb-user-chip');
  if (userChip) {
    userChip.title = `${currentUser.fullName || currentUser.dct} (dct: ${currentUser.dct})`;
  }
}

async function navigate(viewName) {
  currentView = viewName;
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  const titleText = viewName === 'settings' && !isSuperAdminUser(currentUser)
    ? 'ตั้งค่าระบบ / ธีม / การแสดงผล'
    : (VIEW_TITLES[viewName] || viewName);
  document.getElementById('topbar-title').textContent = titleText;
  const kickerEl = document.getElementById('topbar-kicker');
  if (kickerEl) kickerEl.textContent = VIEW_KICKERS[viewName] || String(viewName).toUpperCase();

  const container = document.getElementById('view-container');
  container.innerHTML = '<div class="text-muted">กำลังโหลดข้อมูล...</div>';

  const appCtx = {
    navigate,
    getUser: () => currentUser,
    setUser: (u) => {
      currentUser = u;
      updateUserUi();
    },
  };

  try {
    if (viewName === 'dashboard') {
      await renderDashboardView(container, appCtx);
    } else if (viewName === 'booking') {
      await mountBookingWidget(container, {
        legacyMode: false,
        currentUser,
        defaultDctFormat,
      });
    } else if (viewName === 'slot-setup') {
      await renderSlotSetupView(container, appCtx);
    } else if (viewName === 'service-report') {
      await renderServiceReportView(container, appCtx);
    } else if (viewName === 'settings') {
      await renderSettingsView(container, appCtx);
    }
  } catch (err) {
    container.innerHTML = `<div class="alert alert-danger">เกิดข้อผิดพลาด: ${err.message}</div>`;
  }
}

async function boot() {
  initTheme();
  initFontScale();
  bindThemeSelectors(document, { toastOnChange: true });

  // Collapsible Sidebar (default: collapsed)
  const appShell = document.getElementById('app-shell');
  const toggleSidebarBtn = document.getElementById('btn-toggle-sidebar');
  const applySidebarCollapsed = (collapsed, persist = false) => {
    if (!appShell) return;
    appShell.classList.toggle('sidebar-collapsed', collapsed);
    if (toggleSidebarBtn) {
      toggleSidebarBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      toggleSidebarBtn.title = collapsed ? 'ขยายเมนูด้านข้าง' : 'พับเมนูด้านข้าง';
    }
    if (persist) {
      localStorage.setItem('hislot_sidebar_collapsed', collapsed ? '1' : '0');
    }
  };
  const savedSidebarState = localStorage.getItem('hislot_sidebar_collapsed');
  const initialCollapsed = savedSidebarState === null ? true : savedSidebarState === '1';
  applySidebarCollapsed(initialCollapsed, false);
  if (toggleSidebarBtn) {
    toggleSidebarBtn.onclick = () => {
      const nextCollapsed = !appShell.classList.contains('sidebar-collapsed');
      applySidebarCollapsed(nextCollapsed, true);
      setTimeout(() => window.dispatchEvent(new Event('resize')), 220);
    };
  }

  document.querySelectorAll('.font-scale-btn').forEach(btn => {
    btn.onclick = () => {
      applyFontScale(btn.dataset.scale);
      showToast(`ปรับขนาดตัวอักษร ${btn.dataset.scale}%`, 'info', 1800);
    };
  });

  const execReportBtn = document.getElementById('btn-open-exec-report');
  if (execReportBtn) {
    execReportBtn.onclick = () => openExecutiveReportModal({
      cln: localStorage.getItem('hislot_dash_cln') || 'ALL',
      isAdmin: Boolean(currentUser?.isAdmin),
    });
  }

  const startTourBtn = document.getElementById('btn-start-tour');
  if (startTourBtn) {
    startTourBtn.onclick = () => openTourLauncher({
      currentView,
      navigate,
      getCurrentView: () => currentView,
      isLegacyMode: false,
    });
  }

  const tryCloseWindow = (fallbackToLogin = false) => {
    window.close();
    try {
      window.open('', '_self');
      window.close();
    } catch {}
    setTimeout(() => {
      if (!window.closed) {
        if (fallbackToLogin) {
          window.location.href = '/login';
        } else {
          showToast('เบราว์เซอร์ไม่อนุญาตให้ปิดแท็บนี้โดยอัตโนมัติ กรุณากด Ctrl+W หรือปุ่มปิดแท็บ', 'info', 3000);
        }
      }
    }, 250);
  };

  const closeWinBtn = document.getElementById('btn-close-window');
  if (closeWinBtn) {
    closeWinBtn.onclick = () => tryCloseWindow(false);
  }

  // Check authentication
  try {
    const me = await api('/api/auth/me');
    currentUser = me.user;
    defaultDctFormat = me.defaultDctFormat || '4';
    updateUserUi();
  } catch {
    window.location.href = '/login';
    return;
  }

  // Load hospital info
  api('/api/auth/public-info').then(info => {
    if (info.hospital?.hi_hsp_nm) {
      document.getElementById('sb-hosp-name').textContent =
        `รพ.${info.hospital.hi_hsp_nm.replace(/^โรงพยาบาล/, '')}`;
    }
  }).catch(() => {});

  // Navigation clicks
  document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
    btn.onclick = () => navigate(btn.dataset.view);
  });

  // Logout
  document.getElementById('btn-logout').onclick = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {}
    tryCloseWindow(true);
  };

  // Start at Dashboard (or hash route)
  const hashView = window.location.hash.replace('#', '');
  await navigate(VIEW_TITLES[hashView] ? hashView : 'dashboard');
}

boot();
