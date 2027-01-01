import { api, applyFontScale, applyTheme, getTheme, UI_THEMES, escapeHtml, showToast, formatThaiDate } from '../api.js';
import { attachEnterFocus, isEnterFocusEnabled, setEnterFocusEnabled } from '../enter-focus.js';
import { attachThaiDatePickers } from '../components/thai-datepicker.js';

export async function renderSettingsView(container, appCtx) {
  let activeTab = 'display';
  let hisClinicTable = null;
  let hisOappTable = null;
  let auditLogTable = null;
  let adminCodesSet = new Set();
  const curUser = appCtx.getUser();
  const isSuperAdmin =
    String(curUser?.dct || '').trim().toLowerCase() === 'admin' &&
    Number(curUser?.id) === 0 &&
    curUser?.providertype === 'ADMIN';

  container.innerHTML = `
    <div id="set-root">
      <div class="tabs">
        <button class="tab-btn active" data-tab="display">ธีม, การแสดงผล &amp; ขนาดตัวอักษร (%)</button>
        <button class="tab-btn" data-tab="clinics">จัดการคลินิก &amp; นโยบาย (Admin เท่านั้น)</button>
        ${isSuperAdmin ? '<button class="tab-btn" data-tab="his">ตั้งค่าเชื่อมต่อ HIS / ทดสอบ / ดึงข้อมูล</button>' : ''}
        <button class="tab-btn" data-tab="logs">ประวัติการทำงาน (Audit Log)</button>
      </div>

      <!-- Tab 1: Theme, Display & Font Scale -->
      <div id="tab-display">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">ธีมการแสดงผลหน้าจอ (UI Theme)</h3>
            <span class="tag-pill tag-sky">บันทึกอัตโนมัติ</span>
          </div>
          <div class="card-body">
            <p class="text-muted text-sm mb-3">เลือกรูปแบบธีมที่เหมาะกับสภาพแสงและลักษณะการทำงานของคุณ (สามารถสลับได้ทันทีจากแถบด้านบนเช่นกัน):</p>
            <div class="grid grid-3" id="set-theme-cards">
              ${UI_THEMES.map(theme => `
                <button type="button" class="theme-option-card" data-set-theme="${escapeHtml(theme.id)}">
                  <div class="theme-preview theme-preview--${escapeHtml(theme.id)}" aria-hidden="true">
                    <div class="tp-sidebar">
                      <span class="tp-logo"></span>
                      <span class="tp-nav active"></span>
                      <span class="tp-nav"></span>
                      <span class="tp-nav"></span>
                    </div>
                    <div class="tp-main">
                      <div class="tp-topbar">
                        <span class="tp-title"></span>
                        <span class="tp-pill"></span>
                      </div>
                      <div class="tp-hero"></div>
                      <div class="tp-body">
                        <div class="tp-col-left">
                          <span class="tp-card"></span>
                          <span class="tp-card"></span>
                        </div>
                        <div class="tp-col-right">
                          <span class="tp-row head"></span>
                          <span class="tp-row"></span>
                          <span class="tp-row"></span>
                          <span class="tp-row"></span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div class="theme-option-meta">
                    <div class="theme-option-head">
                      <strong class="theme-option-name">${escapeHtml(theme.name)}</strong>
                      <span class="tag-pill ${theme.id === 'default' ? 'tag-sky' : theme.id === 'modern' ? 'tag-emerald' : 'tag-slate'}">${escapeHtml(theme.badge)}</span>
                    </div>
                    <p class="theme-option-desc">${escapeHtml(theme.description)}</p>
                  </div>
                </button>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">การแสดงผลขนาดตัวอักษร (Font Scale)</h3>
            <span class="tag-pill tag-sky">บันทึกอัตโนมัติ</span>
          </div>
          <div class="card-body">
            <p class="text-muted text-sm mb-3">เลือกขนาดตัวอักษรที่อ่านสบายตาที่สุดสำหรับหน้าจอปฏิบัติงานของคุณ:</p>
            <div class="grid grid-4" id="set-font-cards">
              ${[
                { sc: '100', sub: 'มาตรฐานองค์กร', samplePx: '15px' },
                { sc: '125', sub: 'ใหญ่ขึ้นชัดเจน', samplePx: '18px' },
                { sc: '150', sub: 'ขนาดใหญ่ อ่านง่าย', samplePx: '21px' },
                { sc: '200', sub: 'ขนาดใหญ่พิเศษ', samplePx: '25px' },
              ].map(item => `
                <div class="slot-card" data-set-scale="${item.sc}" style="text-align:center; padding:1.1rem 0.9rem;">
                  <div style="font-size:1.55rem; font-weight:800; color:var(--primary);">${item.sc}%</div>
                  <div style="font-size:${item.samplePx}; font-weight:700; margin-top:0.3rem; color:var(--text-primary);">ตัวอย่าง กขค</div>
                  <div class="text-sm text-muted mt-2">${item.sub}</div>
                </div>
              `).join('')}
            </div>

            <div class="mt-3" style="border-top:1px solid var(--border); padding-top:1rem;">
              <label class="toggle-switch success">
                <input id="set-enter-focus" type="checkbox" ${isEnterFocusEnabled() ? 'checked' : ''}>
                <span class="toggle-track"></span>
                <span>เปิดใช้งานปุ่ม Enter เลื่อน Focus อัตโนมัติ (Key Enter Set Focus) ทุกฟอร์มในระบบ</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 2: Admin-Only Policy & Clinic Management -->
      <div id="tab-clinics" class="hidden">
        <div id="admin-lock-banner" class="card hidden">
          <div class="card-body">
            <div class="alert alert-warning mb-3">
              <div><strong>สิทธิ์เฉพาะผู้ดูแลระบบ (Admin เท่านั้น):</strong> กรุณายืนยันรหัสผ่าน Admin เพื่อปรับนโยบายและจัดการคลินิกที่จะใช้ระบบ Slot</div>
            </div>
            <div class="flex gap-2 items-center" data-enter-scope>
              <input id="set-admin-pwd" type="password" class="form-control" style="max-width:280px;" placeholder="กรอกรหัสผ่าน Admin เพื่อปลดล็อก...">
              <button id="set-btn-unlock" class="btn btn-primary" data-enter-submit>ปลดล็อกสิทธิ์ Admin</button>
            </div>
          </div>
        </div>

        <div id="admin-clinics-panel">
          <!-- Admin Policy Card -->
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">นโยบายการนัดหมาย &amp; สิทธิ์ผู้ดูแลระบบ</h3>
              <span id="set-policy-badge" class="tag-pill tag-sky">กำลังโหลด...</span>
            </div>
            <div class="card-body">
              <div class="grid grid-2" style="align-items:start;">
                <div>
                  <label class="toggle-switch success">
                    <input id="set-allow-other-clinic" type="checkbox">
                    <span class="toggle-track"></span>
                    <span>เปิดใช้งานการนัดคลินิกอื่น (ค่าเริ่มต้น: ปิด)</span>
                  </label>
                  <div id="set-policy-desc" class="form-hint mt-2"></div>
                </div>

                <!-- Admin DCT Codes as Interactive Tag Input (No Comma Typing!) -->
                <div class="form-group">
                  <label class="form-label">รหัสผู้ใช้ที่มีสิทธิ์ Admin อัตโนมัติ (พิมพ์รหัส <code>dct</code> + Enter)</label>
                  <div class="tag-input-box" id="set-admin-tags-box">
                    <div class="tag-list" id="set-admin-tags-list"></div>
                    <input id="set-admin-tag-input" placeholder="เพิ่มรหัส dct เช่น fi + Enter..." data-enter-ignore="1">
                  </div>
                </div>
              </div>

              <div class="mt-3" style="border-top:1px solid var(--border); padding-top:0.9rem;">
                <div class="form-group" style="margin-bottom:0;">
                  <label class="form-label" for="set-register-before-mins">เวลาลงทะเบียนก่อนนัด (แสดงขั้นตอน "มาลงทะเบียน" ในใบนัด A5)</label>
                  <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                    <input id="set-register-before-mins" type="number" min="0" max="180" step="5" value="30" class="form-control font-mono" style="width:110px;">
                    <span class="text-sm text-muted">นาที ก่อนขั้นตอนแรก</span>
                    <button type="button" id="set-btn-save-reg-mins" class="btn btn-primary btn-sm">บันทึก</button>
                  </div>
                  <div class="form-hint mt-1">ค่าเริ่มต้น 30 นาที (เช่น นัดแรก 07:00 น. → มาลงทะเบียน 06:30 น. • ใส่ 0 หากไม่ต้องการแสดงขั้นตอนนี้)</div>
                </div>
              </div>
            </div>
          </div>

          <!-- Admin-Only hi_setup (HISLOT) Card -->
          <div class="card">
            <div class="card-header">
              <div class="flex items-center gap-2">
                <h3 class="card-title">ตั้งค่า <code>hi_setup</code> (HISLOT)</h3>
                <span id="set-hisetup-badge" class="tag-pill tag-emerald">เปิดใช้งาน (Y)</span>
              </div>
              <span class="tag-pill tag-indigo">Admin Only</span>
            </div>
            <div class="card-body">
              <div class="mb-3">
                <label class="toggle-switch success">
                  <input id="set-hisetup-enabled" type="checkbox" checked>
                  <span class="toggle-track"></span>
                  <span>เปิดใช้งานรายการตั้งค่าในตาราง <code>hi.hi_setup</code> (<code>enable_flg = Y</code>)</span>
                </label>
              </div>

              <div class="grid grid-3" style="gap:0.75rem;">
                <div class="form-group">
                  <label class="form-label"><code>common_code</code></label>
                  <input id="set-hisetup-code" class="form-control font-mono" value="HISLOT" maxlength="50" readonly>
                </div>
                <div class="form-group">
                  <label class="form-label"><code>value1</code> (URL เรียกหน้าใบนัด)</label>
                  <input id="set-hisetup-v1" class="form-control font-mono" maxlength="100" placeholder="http://localhost:3080/appoint">
                </div>
                <div class="form-group">
                  <label class="form-label"><code>value2</code> (รหัสสถานพยาบาล)</label>
                  <input id="set-hisetup-v2" class="form-control font-mono" maxlength="100" placeholder="10954">
                </div>
                <div class="form-group" style="grid-column: span 3;">
                  <label class="form-label"><code>remark</code> (หมายเหตุ ไม่เกิน 50 ตัวอักษร)</label>
                  <input id="set-hisetup-remark" class="form-control" maxlength="50" placeholder="ตั้งค่าลิงก์ระบบนัด HiSlot">
                </div>
              </div>

              <div class="flex justify-between items-center mt-3" style="flex-wrap:wrap; gap:0.75rem; padding-top:0.8rem; border-top:1px solid var(--border);">
                <button type="button" id="set-hisetup-btn-default" class="btn btn-outline btn-sm">คืนค่าเริ่มต้น</button>
                <button type="button" id="set-hisetup-btn-save" class="btn btn-primary">บันทึกการตั้งค่า hi_setup</button>
              </div>
            </div>
          </div>

          <!-- Admin-Only LINE MorProm Appointment Notification Card -->
          <div class="card">
            <div class="card-header">
              <div class="flex items-center gap-2">
                <h3 class="card-title">แจ้งเตือนนัดหมายผ่าน LINE หมอพร้อม (MOPH API)</h3>
                <span id="set-mp-status-badge" class="tag-pill tag-slate">ปิดใช้งาน</span>
              </div>
              <span class="tag-pill tag-indigo">Admin Only</span>
            </div>
            <div class="card-body">
              <div class="mb-3">
                <label class="toggle-switch success">
                  <input id="set-mp-enabled" type="checkbox">
                  <span class="toggle-track"></span>
                  <span>เปิดใช้งานการยิงแจ้งเตือนใบนัดไปยัง LINE หมอพร้อมอัตโนมัติหลังบันทึกนัด (ไม่มีปุ่มลิงก์ท้ายข้อความ)</span>
                </label>
              </div>

              <div class="grid grid-2" style="gap:0.75rem;">
                <div class="form-group">
                  <label class="form-label">Token API URL (ภายใน)</label>
                  <input id="set-mp-token-url" class="form-control font-mono" placeholder="http://192.168.8.107:3329/v1/covid_vaccine/getToken">
                </div>
                <div class="form-group">
                  <label class="form-label">Send Message URL (LINE หมอพร้อม)</label>
                  <input id="set-mp-send-url" class="form-control font-mono" placeholder="https://morpromt2c.moph.go.th/api/v2/send-message/send-now/">
                </div>
                <div class="form-group">
                  <label class="form-label">MOPH User (เลขบัตร 13 หลักผู้ขอ Token)</label>
                  <input id="set-mp-user" class="form-control font-mono" placeholder="เลขบัตร 13 หลัก">
                </div>
                <div class="form-group">
                  <label class="form-label">MOPH Password Hash <span id="set-mp-hash-hint" class="text-muted text-sm"></span></label>
                  <input id="set-mp-pass-hash" type="password" class="form-control font-mono" placeholder="เว้นว่างหากไม่เปลี่ยน Password Hash เดิม">
                </div>
                <div class="form-group">
                  <label class="form-label">รหัสสถานพยาบาล (hospital_code)</label>
                  <input id="set-mp-hcode" class="form-control font-mono" placeholder="10954">
                </div>
                <div class="form-group">
                  <label class="form-label">ชื่อโรงพยาบาล (แสดงบนข้อความแจ้งเตือน)</label>
                  <input id="set-mp-hosp-name" class="form-control" placeholder="โรงพยาบาลวารินชำราบ">
                </div>
                <div class="form-group" style="grid-column: span 2;">
                  <label class="form-label">URL รูปโลโก้หัวใบนัด (Hero Image)</label>
                  <input id="set-mp-logo-url" class="form-control font-mono" placeholder="https://www.warin.go.th/hospital_warin/assets/img/logo_warin.png">
                </div>
              </div>

              <div class="flex justify-between items-center mt-3" style="flex-wrap:wrap; gap:0.75rem; padding-top:0.8rem; border-top:1px solid var(--border);">
                <div class="flex items-center gap-2" style="flex-wrap:wrap;">
                  <input id="set-mp-test-cid" class="form-control font-mono" maxlength="13" style="width:210px;" placeholder="เลขบัตร 13 หลัก (ทดสอบส่ง)">
                  <button type="button" id="set-mp-btn-test" class="btn btn-outline">ทดสอบยิง LINE หมอพร้อม</button>
                </div>
                <button type="button" id="set-mp-btn-save" class="btn btn-primary">บันทึกการตั้งค่า LINE หมอพร้อม</button>
              </div>
            </div>
          </div>

          <!-- Slot Clinics Management Card -->
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">คลินิกที่เปิดใช้งานระบบ Slot (<code>hi.slot_clinic</code>)</h3>
              <span class="tag-pill tag-indigo">Admin Only</span>
            </div>
            <div class="card-body">
              <div class="alert alert-info text-sm">
                <div>
                  <strong>กฎการบันทึก <code>oapp.cln</code>:</strong>
                  รหัสคลินิกขึ้นต้นด้วย <strong>0-9</strong> บันทึก <strong>1 หลัก</strong> (<code>10100 → 1</code>, <code>90100 → 9</code>) •
                  รหัสคลินิกอื่นๆ บันทึก <strong>ครบ 5 หลัก</strong> (<code>A0100 → A0100</code>)
                </div>
              </div>

              <div class="grid grid-4 mb-3" style="align-items:end;" data-enter-scope>
                <div class="form-group" style="grid-column: span 2;">
                  <label class="form-label">เพิ่มคลินิกจากฐานข้อมูล HIS (<code>hi.cln</code>)</label>
                  <select id="set-add-cln-select" class="form-select"></select>
                </div>
                <div class="form-group">
                  <label class="form-label">ลำดับแสดงผล</label>
                  <input id="set-add-cln-order" type="number" class="form-control" value="20">
                </div>
                <div class="form-group">
                  <button id="set-btn-add-clinic" class="btn btn-success" data-enter-submit>+ เพิ่มคลินิกเข้า Slot</button>
                </div>
              </div>

              <div id="set-slot-clinics-list"></div>
            </div>
          </div>
        </div>
      </div>

      ${isSuperAdmin ? `
      <!-- Tab 3: HIS Connection, Test, Sync Clinic & Sync Oapp (username = admin only) -->
      <div id="tab-his" class="hidden">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">ตั้งค่าการเชื่อมต่อฐานข้อมูล HIS (MariaDB)</h3>
            <span class="tag-pill tag-slate">.env Configuration</span>
          </div>
          <div class="card-body" data-enter-scope>
            <div class="grid grid-3">
              <div class="form-group">
                <label class="form-label">HIS Host / IP</label>
                <input id="his-host" class="form-control font-mono">
              </div>
              <div class="form-group">
                <label class="form-label">Port</label>
                <input id="his-port" type="number" class="form-control font-mono">
              </div>
              <div class="form-group">
                <label class="form-label">Database Name</label>
                <input id="his-db" class="form-control font-mono">
              </div>
              <div class="form-group">
                <label class="form-label">Username</label>
                <input id="his-user" class="form-control font-mono">
              </div>
              <div class="form-group">
                <label class="form-label">Password (เว้นว่างหากไม่เปลี่ยน)</label>
                <input id="his-pass" type="password" class="form-control" placeholder="••••••••">
              </div>
              <div class="form-group">
                <label class="form-label">ค่าเริ่มต้นรูปแบบ oapp.dct</label>
                <select id="his-dct-fmt" class="form-select">
                  <option value="4">4 หลัก (พยาบาล+แพทย์ เช่น fi48)</option>
                  <option value="5">5 หลัก (lcno แพทย์ เช่น 28743)</option>
                </select>
              </div>
            </div>

            <div class="flex gap-2 mt-3" style="flex-wrap:wrap;">
              <button id="btn-his-test" class="btn btn-primary">ทดสอบเชื่อมต่อ HIS</button>
              <button id="btn-his-save" class="btn btn-success">บันทึกการตั้งค่าลง .env (Admin)</button>
              <button id="btn-his-sync-cln" class="btn btn-outline">ดึงข้อมูลคลินิก (hi.cln)</button>
              <button id="btn-his-sync-oapp" class="btn btn-outline">ดึงข้อมูลนัด (hi.oapp)</button>
            </div>

            <div id="his-test-result" class="mt-3 hidden"></div>
          </div>
        </div>

        <div class="card hidden" id="his-sync-cln-card">
          <div class="card-header">
            <h3 class="card-title">ข้อมูลคลินิกจาก HIS (<code>hi.cln</code>)</h3>
            <span id="his-cln-count" class="tag-pill tag-sky">0</span>
          </div>
          <div class="card-body"><div id="his-cln-table"></div></div>
        </div>

        <div class="card hidden" id="his-sync-oapp-card">
          <div class="card-header">
            <h3 class="card-title">ข้อมูลนัดจาก HIS (<code>hi.oapp</code>)</h3>
            <div class="flex items-center gap-2">
              <input id="his-oapp-date" type="text" data-thai-date class="form-control" style="width:155px;" value="${new Date().toISOString().slice(0, 10)}">
              <button id="btn-his-oapp-go" class="btn btn-sm btn-primary">โหลด</button>
            </div>
          </div>
          <div class="card-body"><div id="his-oapp-table"></div></div>
        </div>
      </div>
      ` : ''}

      <!-- Tab 4: Audit Log (hi.slot_oapp_log) -->
      <div id="tab-logs" class="hidden">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">ประวัติเพิ่ม / แก้ไข / ลบนัดระบบ Slot (<code>hi.slot_oapp_log</code>)</h3>
            <span id="log-count-badge" class="tag-pill tag-sky">0 รายการ</span>
          </div>
          <div class="card-body">
            <div class="flex items-center gap-2 mb-3" style="flex-wrap:wrap;">
              <select id="log-action" class="form-select" style="width:170px;">
                <option value="">ทุกการกระทำ</option>
                <option value="CREATE">เพิ่มนัด (CREATE)</option>
                <option value="UPDATE">แก้ไข/ย้ายนัด (UPDATE)</option>
                <option value="DELETE">ลบนัด (DELETE)</option>
              </select>
              <input id="log-hn" class="form-control font-mono" style="width:140px;" placeholder="ค้นหา HN...">
              <input id="log-from" type="text" data-thai-date class="form-control" style="width:145px;" placeholder="ตั้งแต่ (พ.ศ.)">
              <input id="log-to" type="text" data-thai-date class="form-control" style="width:145px;" placeholder="ถึงวันที่ (พ.ศ.)">
              <button id="btn-log-load" type="button" class="btn btn-primary">ค้นหา Log</button>
            </div>
            <div id="set-audit-log-table"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  attachEnterFocus(container.querySelector('#set-root'));
  attachThaiDatePickers(container.querySelector('#set-root'));

  // Tab switcher
  container.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      activeTab = btn.dataset.tab;
      container.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      container.querySelector('#tab-display').classList.toggle('hidden', activeTab !== 'display');
      container.querySelector('#tab-clinics').classList.toggle('hidden', activeTab !== 'clinics');
      container.querySelector('#tab-his')?.classList.toggle('hidden', activeTab !== 'his');
      container.querySelector('#tab-logs').classList.toggle('hidden', activeTab !== 'logs');
      if (activeTab === 'clinics') loadAdminClinicsTab();
      if (activeTab === 'his' && isSuperAdmin) loadHisConfig();
      if (activeTab === 'logs') loadAuditLogs();
    };
  });

  // Theme cards
  function refreshThemeCards() {
    const curTheme = getTheme();
    container.querySelectorAll('[data-set-theme]').forEach(card => {
      const isSelected = card.dataset.setTheme === curTheme;
      card.classList.toggle('selected', isSelected);
      card.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    });
  }
  container.querySelectorAll('[data-set-theme]').forEach(card => {
    card.onclick = () => {
      const next = applyTheme(card.dataset.setTheme);
      refreshThemeCards();
      const meta = UI_THEMES.find(t => t.id === next);
      showToast(`เปลี่ยนธีมเป็น ${meta ? meta.name : next} แล้ว`, 'success');
    };
  });
  refreshThemeCards();

  // Font Scale cards
  function refreshFontCards() {
    const cur = localStorage.getItem('hislot_font_scale') || '100';
    container.querySelectorAll('[data-set-scale]').forEach(card => {
      card.classList.toggle('selected', card.dataset.setScale === cur);
    });
  }
  container.querySelectorAll('[data-set-scale]').forEach(card => {
    card.onclick = () => {
      applyFontScale(card.dataset.setScale);
      refreshFontCards();
      showToast(`ปรับขนาดตัวอักษรเป็น ${card.dataset.setScale}% แล้ว`, 'success');
    };
  });
  refreshFontCards();

  container.querySelector('#set-enter-focus').onchange = (e) => {
    setEnterFocusEnabled(e.target.checked);
    showToast(e.target.checked ? 'เปิดใช้ Enter เลื่อน Focus แล้ว' : 'ปิดใช้ Enter เลื่อน Focus แล้ว');
  };

  // Admin unlock
  container.querySelector('#set-btn-unlock').onclick = async () => {
    const pwd = container.querySelector('#set-admin-pwd').value;
    try {
      const res = await api('/api/auth/unlock-admin', { method: 'POST', body: { adminPassword: pwd } });
      appCtx.setUser(res.user);
      showToast('ปลดล็อกสิทธิ์ผู้ดูแลระบบ (Admin) เรียบร้อย', 'success');
      loadAdminClinicsTab();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // Admin DCT codes tag list helper
  const elAdminTagsList = container.querySelector('#set-admin-tags-list');
  const elAdminTagInput = container.querySelector('#set-admin-tag-input');

  async function saveAdminCodesTags() {
    try {
      await api('/api/settings/his/save', {
        method: 'POST',
        body: { adminDctCodes: [...adminCodesSet].join(',') },
      });
      showToast('อัปเดตรายชื่อ Admin เรียบร้อย', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderAdminTags() {
    elAdminTagsList.innerHTML = [...adminCodesSet].map(code => `
      <span class="tag-pill tag-indigo font-mono">
        ${escapeHtml(code)}
        <button type="button" class="tag-rm" data-rm-admin="${escapeHtml(code)}">&times;</button>
      </span>
    `).join('');
    elAdminTagsList.querySelectorAll('[data-rm-admin]').forEach(btn => {
      btn.onclick = () => {
        adminCodesSet.delete(btn.dataset.rmAdmin);
        renderAdminTags();
        saveAdminCodesTags();
      };
    });
  }

  elAdminTagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const val = elAdminTagInput.value.trim();
      if (val) {
        adminCodesSet.add(val);
        elAdminTagInput.value = '';
        renderAdminTags();
        saveAdminCodesTags();
      }
    }
  });

  async function loadAdminClinicsTab() {
    const isAdmin = Boolean(appCtx.getUser()?.isAdmin);
    container.querySelector('#admin-lock-banner').classList.toggle('hidden', isAdmin);
    container.querySelector('#admin-clinics-panel').style.opacity = isAdmin ? '1' : '0.45';
    container.querySelector('#admin-clinics-panel').style.pointerEvents = isAdmin ? 'auto' : 'none';

    const [slotRes, hisRes, cfgRes, mpRes, hiSetupRes] = await Promise.all([
      api('/api/master/slot-clinics?all=1'),
      api('/api/master/all-his-clinics'),
      api('/api/settings/his'),
      isAdmin ? api('/api/settings/morprom').catch(() => ({ morprom: null })) : Promise.resolve({ morprom: null }),
      isAdmin ? api('/api/settings/hi-setup').catch(() => ({ hiSetup: null })) : Promise.resolve({ hiSetup: null }),
    ]);

    // Populate hi_setup (HISLOT) Settings (Admin Only)
    const hs = hiSetupRes?.hiSetup || {
      common_code: 'HISLOT',
      value1: 'http://localhost:3080/appoint',
      value2: '10954',
      remark: 'ตั้งค่าลิงก์ระบบนัด HiSlot',
      enable_flg: 'Y',
    };
    const elHsEnabled = container.querySelector('#set-hisetup-enabled');
    const elHsBadge = container.querySelector('#set-hisetup-badge');
    const elHsCode = container.querySelector('#set-hisetup-code');
    const elHsV1 = container.querySelector('#set-hisetup-v1');
    const elHsV2 = container.querySelector('#set-hisetup-v2');
    const elHsRemark = container.querySelector('#set-hisetup-remark');

    const updateHsBadge = (on) => {
      if (!elHsBadge) return;
      elHsBadge.className = on ? 'tag-pill tag-emerald' : 'tag-pill tag-slate';
      elHsBadge.textContent = on ? 'เปิดใช้งาน (Y)' : 'ปิดใช้งาน (N)';
    };
    if (elHsEnabled) {
      elHsEnabled.checked = hs.enable_flg !== 'N';
      updateHsBadge(elHsEnabled.checked);
      elHsEnabled.onchange = () => updateHsBadge(elHsEnabled.checked);
    }
    if (elHsCode) elHsCode.value = hs.common_code || 'HISLOT';
    if (elHsV1) elHsV1.value = hs.value1 || 'http://localhost:3080/appoint';
    if (elHsV2) elHsV2.value = hs.value2 || '10954';
    if (elHsRemark) elHsRemark.value = hs.remark || 'ตั้งค่าลิงก์ระบบนัด HiSlot';

    const btnHsDefault = container.querySelector('#set-hisetup-btn-default');
    if (btnHsDefault) {
      btnHsDefault.onclick = () => {
        if (elHsCode) elHsCode.value = 'HISLOT';
        if (elHsV1) elHsV1.value = 'http://localhost:3080/appoint';
        if (elHsV2) elHsV2.value = '10954';
        if (elHsRemark) elHsRemark.value = 'ตั้งค่าลิงก์ระบบนัด HiSlot';
        if (elHsEnabled) {
          elHsEnabled.checked = true;
          updateHsBadge(true);
        }
      };
    }

    const btnHsSave = container.querySelector('#set-hisetup-btn-save');
    if (btnHsSave) {
      btnHsSave.onclick = async () => {
        btnHsSave.disabled = true;
        try {
          const res = await api('/api/settings/hi-setup/save', {
            method: 'POST',
            body: {
              common_code: elHsCode?.value.trim() || 'HISLOT',
              value1: elHsV1?.value.trim() || '',
              value2: elHsV2?.value.trim() || '',
              remark: elHsRemark?.value.trim() || '',
              enable_flg: elHsEnabled?.checked ? 'Y' : 'N',
            },
          });
          updateHsBadge((res.hiSetup?.enable_flg || 'Y') !== 'N');
          showToast(res.message || 'บันทึกการตั้งค่า hi_setup เรียบร้อย', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btnHsSave.disabled = false;
        }
      };
    }

    // Populate LINE MorProm Settings (Admin Only)
    const mp = mpRes?.morprom || {};
    const elMpEnabled = container.querySelector('#set-mp-enabled');
    const elMpBadge = container.querySelector('#set-mp-status-badge');
    const elMpTokenUrl = container.querySelector('#set-mp-token-url');
    const elMpSendUrl = container.querySelector('#set-mp-send-url');
    const elMpUser = container.querySelector('#set-mp-user');
    const elMpPassHash = container.querySelector('#set-mp-pass-hash');
    const elMpHashHint = container.querySelector('#set-mp-hash-hint');
    const elMpHcode = container.querySelector('#set-mp-hcode');
    const elMpHospName = container.querySelector('#set-mp-hosp-name');
    const elMpLogoUrl = container.querySelector('#set-mp-logo-url');

    const updateMpBadge = (on) => {
      if (!elMpBadge) return;
      elMpBadge.className = on ? 'tag-pill tag-emerald' : 'tag-pill tag-slate';
      elMpBadge.textContent = on ? 'เปิดใช้งาน' : 'ปิดใช้งาน';
    };
    if (elMpEnabled) {
      elMpEnabled.checked = Boolean(mp.enabled);
      updateMpBadge(elMpEnabled.checked);
      elMpEnabled.onchange = () => updateMpBadge(elMpEnabled.checked);
    }
    if (elMpTokenUrl) elMpTokenUrl.value = mp.tokenApiUrl || '';
    if (elMpSendUrl) elMpSendUrl.value = mp.sendUrl || '';
    if (elMpUser) elMpUser.value = mp.user || '';
    if (elMpPassHash) elMpPassHash.value = '';
    if (elMpHashHint) elMpHashHint.textContent = mp.hasPasswordHash ? '(บันทึกไว้แล้ว)' : '(ยังไม่ตั้งค่า)';
    if (elMpHcode) elMpHcode.value = mp.hospitalCode || '10954';
    if (elMpHospName) elMpHospName.value = mp.hospName || '';
    if (elMpLogoUrl) elMpLogoUrl.value = mp.logoUrl || '';

    const collectMpPayload = () => ({
      enabled: Boolean(elMpEnabled?.checked),
      tokenApiUrl: elMpTokenUrl?.value.trim() || '',
      sendUrl: elMpSendUrl?.value.trim() || '',
      user: elMpUser?.value.trim() || '',
      passwordHash: elMpPassHash?.value.trim() || '',
      hospitalCode: elMpHcode?.value.trim() || '',
      hospName: elMpHospName?.value.trim() || '',
      logoUrl: elMpLogoUrl?.value.trim() || '',
    });

    const btnMpSave = container.querySelector('#set-mp-btn-save');
    if (btnMpSave) {
      btnMpSave.onclick = async () => {
        btnMpSave.disabled = true;
        try {
          const res = await api('/api/settings/morprom/save', {
            method: 'POST',
            body: collectMpPayload(),
          });
          if (elMpPassHash) elMpPassHash.value = '';
          if (elMpHashHint) elMpHashHint.textContent = res.morprom?.hasPasswordHash ? '(บันทึกไว้แล้ว)' : '(ยังไม่ตั้งค่า)';
          updateMpBadge(Boolean(res.morprom?.enabled));
          showToast(res.message || 'บันทึกการตั้งค่า LINE หมอพร้อมเรียบร้อย', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btnMpSave.disabled = false;
        }
      };
    }

    const btnMpTest = container.querySelector('#set-mp-btn-test');
    if (btnMpTest) {
      btnMpTest.onclick = async () => {
        const cid = String(container.querySelector('#set-mp-test-cid')?.value || '').replace(/\D/g, '');
        if (cid.length !== 13) {
          showToast('กรุณากรอกเลขบัตรประชาชน 13 หลักสำหรับทดสอบส่ง', 'warning');
          return;
        }
        btnMpTest.disabled = true;
        try {
          const res = await api('/api/settings/morprom/test', {
            method: 'POST',
            body: { ...collectMpPayload(), cid },
          });
          showToast(res.message || 'ส่งทดสอบ LINE หมอพร้อมสำเร็จ', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btnMpTest.disabled = false;
        }
      };
    }

    adminCodesSet = new Set(String(cfgRes.adminDctCodes || '').split(',').map(s => s.trim()).filter(Boolean));
    renderAdminTags();

    const chkPolicy = container.querySelector('#set-allow-other-clinic');
    const policyBadge = container.querySelector('#set-policy-badge');
    const policyDesc = container.querySelector('#set-policy-desc');
    const renderPolicyUi = (allowed) => {
      chkPolicy.checked = Boolean(allowed);
      if (allowed) {
        policyBadge.className = 'tag-pill tag-emerald';
        policyBadge.textContent = 'เปิด: นัดคลินิกอื่นได้';
        policyDesc.textContent = 'เจ้าหน้าที่สามารถนัด Slot คลินิกตัวเอง + นัดคลินิกอื่น (ระบบเดิม) + LAB (7) / X-RAY (8) / หัตถการ (2) ได้ครบทั้งหมด';
      } else {
        policyBadge.className = 'tag-pill tag-amber';
        policyBadge.textContent = 'ปิดนัดคลินิกอื่น (Slot + LAB/X-RAY เท่านั้น)';
        policyDesc.textContent = 'จำกัดให้ลงนัดได้เฉพาะ Slot คลินิกตัวเอง และรายการ LAB (7) / X-RAY (8) เท่านั้น ไม่สามารถนัดข้ามไปคลินิกอื่นได้';
      }
    };
    renderPolicyUi(cfgRes.allowOtherClinicBooking === true);
    chkPolicy.onchange = async () => {
      const nextVal = chkPolicy.checked;
      try {
        const res = await api('/api/settings/booking-policy', {
          method: 'POST',
          body: { allowOtherClinicBooking: nextVal },
        });
        renderPolicyUi(res.allowOtherClinicBooking);
        showToast(res.message, 'success');
      } catch (err) {
        renderPolicyUi(!nextVal);
        showToast(err.message, 'error');
      }
    };

    const elRegMins = container.querySelector('#set-register-before-mins');
    const btnSaveRegMins = container.querySelector('#set-btn-save-reg-mins');
    if (elRegMins) {
      elRegMins.value = cfgRes.registerBeforeMins !== undefined ? cfgRes.registerBeforeMins : 30;
    }
    const saveRegisterBeforeMins = async () => {
      if (!elRegMins || !btnSaveRegMins) return;
      const mins = Number(elRegMins.value);
      if (!Number.isFinite(mins) || mins < 0 || mins > 180) {
        showToast('กรุณาระบุเวลาลงทะเบียนก่อนนัดระหว่าง 0 - 180 นาที', 'warning');
        return;
      }
      btnSaveRegMins.disabled = true;
      try {
        const res = await api('/api/settings/booking-policy', {
          method: 'POST',
          body: { registerBeforeMins: Math.round(mins) },
        });
        elRegMins.value = res.registerBeforeMins;
        showToast(res.message || 'บันทึกเวลาลงทะเบียนก่อนนัดเรียบร้อย', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btnSaveRegMins.disabled = false;
      }
    };
    if (btnSaveRegMins) btnSaveRegMins.onclick = saveRegisterBeforeMins;
    if (elRegMins) {
      elRegMins.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveRegisterBeforeMins();
        }
      };
    }

    const sel = container.querySelector('#set-add-cln-select');
    sel.innerHTML = (hisRes.clinics || []).map(c =>
      `<option value="${escapeHtml(c.cln)}">${escapeHtml(c.cln)} - ${escapeHtml(c.dspname || c.namecln)}</option>`
    ).join('');

    const listEl = container.querySelector('#set-slot-clinics-list');
    const clinics = slotRes.clinics || [];
    const DEFAULT_TEL = '045-424250 ต่อ 3';
    listEl.innerHTML = `
      <div style="overflow-x:auto; border:1px solid var(--border); border-radius:8px;">
        <table class="day-patients-table" style="font-size:0.88rem;">
          <thead>
            <tr>
              <th class="col-fit">ลำดับ</th>
              <th class="col-fit">รหัสคลินิก</th>
              <th class="col-fit" style="text-align:center;">รหัสบันทึก</th>
              <th>ชื่อคลินิก</th>
              <th style="min-width:250px;">เบอร์ติดต่อคลินิก</th>
              <th class="col-fit">สถานะ</th>
              <th class="col-fit" style="text-align:right;">เปิด / ปิด</th>
            </tr>
          </thead>
          <tbody>
            ${clinics.map(c => `
              <tr>
                <td class="col-fit">${c.sort_order}</td>
                <td class="col-fit font-mono"><strong>${escapeHtml(c.cln)}</strong></td>
                <td class="col-fit" style="text-align:center;"><span class="tag-pill tag-sky font-mono">${escapeHtml(c.oapp_cln_code)}</span></td>
                <td>${escapeHtml(c.clinic_name)}</td>
                <td>
                  <div class="flex items-center gap-1">
                    <input type="text" maxlength="100" class="form-control form-control-sm" style="min-width:165px; padding:0.25rem 0.5rem; font-size:0.84rem;" data-tel-input="${escapeHtml(c.cln)}" value="${escapeHtml((c.contact_tel || '').trim() || DEFAULT_TEL)}" placeholder="${DEFAULT_TEL}" data-enter-ignore="1">
                    <button type="button" class="btn btn-outline btn-sm" style="white-space:nowrap;" data-save-tel-cln="${escapeHtml(c.cln)}">บันทึก</button>
                  </div>
                </td>
                <td class="col-fit">${c.is_active ? '<span class="tag-pill tag-emerald">เปิดใช้ Slot</span>' : '<span class="tag-pill tag-rose">ปิด</span>'}</td>
                <td class="col-fit" style="text-align:right;">
                  <label class="toggle-switch success" style="justify-content:flex-end;">
                    <input type="checkbox" data-toggle-cln="${escapeHtml(c.cln)}" ${c.is_active ? 'checked' : ''}>
                    <span class="toggle-track"></span>
                  </label>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    const saveClinicTelRow = async (clnCode, btnEl) => {
      const inp = listEl.querySelector(`[data-tel-input="${CSS.escape(clnCode)}"]`);
      if (!inp) return;
      if (btnEl) btnEl.disabled = true;
      try {
        const res = await api(`/api/settings/clinics/${encodeURIComponent(clnCode)}`, {
          method: 'PUT',
          body: { contact_tel: inp.value.trim() },
        });
        inp.value = (res.clinic?.contact_tel || '').trim() || DEFAULT_TEL;
        showToast(`บันทึกเบอร์ติดต่อคลินิก ${clnCode} เรียบร้อย`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btnEl) btnEl.disabled = false;
      }
    };

    listEl.querySelectorAll('[data-save-tel-cln]').forEach(btn => {
      btn.onclick = () => saveClinicTelRow(btn.dataset.saveTelCln, btn);
    });
    listEl.querySelectorAll('[data-tel-input]').forEach(inp => {
      inp.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const clnCode = inp.dataset.telInput;
          const btn = listEl.querySelector(`[data-save-tel-cln="${CSS.escape(clnCode)}"]`);
          saveClinicTelRow(clnCode, btn);
        }
      };
    });

    listEl.querySelectorAll('[data-toggle-cln]').forEach(chk => {
      chk.onchange = async () => {
        try {
          await api(`/api/settings/clinics/${encodeURIComponent(chk.dataset.toggleCln)}`, {
            method: 'PUT',
            body: { is_active: chk.checked },
          });
          showToast('อัปเดตสถานะคลินิกเรียบร้อย', 'success');
          loadAdminClinicsTab();
        } catch (err) {
          chk.checked = !chk.checked;
          showToast(err.message, 'error');
        }
      };
    });
  }

  container.querySelector('#set-btn-add-clinic').onclick = async () => {
    const cln = container.querySelector('#set-add-cln-select').value;
    const sort_order = Number(container.querySelector('#set-add-cln-order').value || 50);
    try {
      await api('/api/settings/clinics', { method: 'POST', body: { cln, sort_order } });
      showToast(`เพิ่มคลินิก ${cln} และสร้างตาราง Slot ตั้งต้นเรียบร้อย`, 'success');
      loadAdminClinicsTab();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // HIS Config Tab (username = admin only)
  async function loadHisConfig() {
    if (!isSuperAdmin) return;
    try {
      const data = await api('/api/settings/his');
      if (!data.his) return;
      container.querySelector('#his-host').value = data.his.host || '';
      container.querySelector('#his-port').value = data.his.port || 3306;
      container.querySelector('#his-db').value = data.his.database || 'hi';
      container.querySelector('#his-user').value = data.his.user || '';
      container.querySelector('#his-dct-fmt').value = data.defaultDctFormat || '4';
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  if (isSuperAdmin) {
    container.querySelector('#btn-his-test').onclick = async () => {
    const resBox = container.querySelector('#his-test-result');
    resBox.classList.remove('hidden');
    resBox.innerHTML = '<div class="alert alert-info">กำลังทดสอบเชื่อมต่อฐานข้อมูล HIS...</div>';

    try {
      const res = await api('/api/settings/his/test', {
        method: 'POST',
        body: {
          host: container.querySelector('#his-host').value,
          port: Number(container.querySelector('#his-port').value),
          database: container.querySelector('#his-db').value,
          user: container.querySelector('#his-user').value,
          password: container.querySelector('#his-pass').value || undefined,
        },
      });
      const tBadges = Object.entries(res.tables || {}).map(([k, ok]) =>
        `<span class="tag-pill ${ok ? 'tag-emerald' : 'tag-rose'}">${k}: ${ok ? 'OK' : 'MISSING'}</span>`
      ).join('');
      resBox.innerHTML = `
        <div class="alert alert-success" style="flex-direction:column; align-items:flex-start;">
          <div><strong>เชื่อมต่อ HIS สำเร็จ!</strong> Latency: <strong>${res.latencyMs} ms</strong> • MariaDB: <code>${escapeHtml(res.server.version)}</code> • รพ.: <strong>${escapeHtml(res.hospital?.hi_hsp_nm || '-')}</strong></div>
          <div class="tag-list mt-2">${tBadges}</div>
        </div>
      `;
    } catch (err) {
      resBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
    }
  };

  container.querySelector('#btn-his-save').onclick = async () => {
    try {
      const res = await api('/api/settings/his/save', {
        method: 'POST',
        body: {
          host: container.querySelector('#his-host').value,
          port: Number(container.querySelector('#his-port').value),
          database: container.querySelector('#his-db').value,
          user: container.querySelector('#his-user').value,
          password: container.querySelector('#his-pass').value || undefined,
          defaultDctFormat: container.querySelector('#his-dct-fmt').value,
        },
      });
      showToast(res.message || 'บันทึกการตั้งค่าเรียบร้อย', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  container.querySelector('#btn-his-sync-cln').onclick = async () => {
    try {
      const res = await api('/api/settings/his/sync-clinics');
      container.querySelector('#his-sync-cln-card').classList.remove('hidden');
      container.querySelector('#his-cln-count').textContent = `${res.count} คลินิก`;
      const target = container.querySelector('#his-cln-table');
      if (hisClinicTable) hisClinicTable.setData(res.clinics).then(() => hisClinicTable.redraw(true));
      else {
        hisClinicTable = new Tabulator(target, {
          data: res.clinics,
          layout: 'fitDataFill',
          pagination: 'local',
          paginationSize: 25,
          paginationSizeSelector: [10, 25, 50, 100],
          paginationCounter: 'rows',
          columnDefaults: { vertAlign: 'middle', resizable: true },
          columns: [
            { title: 'cln', field: 'cln', headerFilter: 'input' },
            { title: 'รหัสคลินิก', field: 'oapp_cln_code' },
            { title: 'ชื่อแสดงผล (dspname)', field: 'dspname', headerFilter: 'input' },
            { title: 'ชื่อเต็ม (namecln)', field: 'namecln', headerFilter: 'input' },
            {
              title: 'ในระบบ Slot', field: 'slotActive', hozAlign: 'center',
              formatter: c => c.getValue() ? '<span class="tag-pill tag-emerald">เปิดใช้งาน</span>' : '<span class="tag-pill tag-slate">ยังไม่เปิด</span>',
            },
          ],
        });
      }
      showToast(`ดึงข้อมูลคลินิกจาก HIS สำเร็จ (${res.count} คลินิก)`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  async function loadHisOapp() {
    const date = container.querySelector('#his-oapp-date').value;
    try {
      const res = await api(`/api/settings/his/sync-oapp?date=${encodeURIComponent(date)}&limit=200`);
      container.querySelector('#his-sync-oapp-card').classList.remove('hidden');
      const target = container.querySelector('#his-oapp-table');
      if (hisOappTable) hisOappTable.setData(res.appointments).then(() => hisOappTable.redraw(true));
      else {
        hisOappTable = new Tabulator(target, {
          data: res.appointments,
          layout: 'fitDataFill',
          pagination: 'local',
          paginationSize: 25,
          paginationSizeSelector: [10, 25, 50, 100],
          paginationCounter: 'rows',
          columnDefaults: { vertAlign: 'middle', resizable: true },
          columns: [
            { title: 'ID', field: 'id' },
            { title: 'HN', field: 'hn', headerFilter: 'input' },
            { title: 'ชื่อ-สกุล', field: 'patient_name', headerFilter: 'input' },
            { title: 'cln', field: 'cln', headerFilter: 'input' },
            { title: 'dct', field: 'dct' },
            { title: 'วันที่นัด', field: 'fudate', formatter: c => formatThaiDate(c.getValue()) },
            { title: 'เวลา', field: 'futimeText' },
            { title: 'หมายเหตุ', field: 'dscrptn' },
            { title: 'slot_id', field: 'slot_id' },
          ],
        });
      }
      showToast(`ดึงข้อมูลนัดวันที่ ${formatThaiDate(date)} สำเร็จ (${res.count} รายการ)`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

    container.querySelector('#btn-his-sync-oapp').onclick = loadHisOapp;
    container.querySelector('#btn-his-oapp-go').onclick = loadHisOapp;
  }

  // ================= TAB 4: AUDIT LOGS =================
  async function loadAuditLogs() {
    const qs = new URLSearchParams();
    const act = container.querySelector('#log-action').value;
    const hn = container.querySelector('#log-hn').value.trim();
    const from = container.querySelector('#log-from').value;
    const to = container.querySelector('#log-to').value;
    if (act) qs.set('action', act);
    if (hn) qs.set('hn', hn);
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);

    try {
      const res = await api(`/api/oapp/logs?${qs.toString()}`);
      container.querySelector('#log-count-badge').textContent = `${res.count} รายการ`;
      const target = container.querySelector('#set-audit-log-table');
      if (auditLogTable) {
        auditLogTable.setData(res.logs).then(() => auditLogTable.redraw(true));
        return;
      }
      auditLogTable = new Tabulator(target, {
        data: res.logs,
        layout: 'fitDataFill',
        pagination: 'local',
        paginationSize: 25,
        paginationSizeSelector: [10, 25, 50, 100],
        paginationCounter: 'rows',
        placeholder: 'ยังไม่มีประวัติการทำรายการ',
        columnDefaults: { vertAlign: 'middle', resizable: true },
        columns: [
          {
            title: 'วันเวลาทำรายการ', field: 'created_at',
            formatter: c => {
              const s = String(c.getValue() || '');
              const d = s.slice(0, 10);
              const t = s.slice(11, 19);
              return d ? `${formatThaiDate(d)} ${t}` : '-';
            },
          },
          {
            title: 'การกระทำ', field: 'action', hozAlign: 'center',
            formatter: c => {
              const v = c.getValue();
              if (v === 'CREATE') return '<span class="badge badge-success">เพิ่มนัด</span>';
              if (v === 'UPDATE') return '<span class="badge badge-warning">แก้ไข</span>';
              if (v === 'DELETE') return '<span class="badge badge-danger">ลบนัด</span>';
              return escapeHtml(v);
            },
          },
          { title: 'ประเภท', field: 'item_type', hozAlign: 'center' },
          { title: 'HN', field: 'hn', formatter: c => `<strong class="font-mono">${escapeHtml(c.getValue())}</strong>` },
          { title: 'ชื่อ-สกุล', field: 'patient_name' },
          { title: 'คลินิก', field: 'clinic_name' },
          { title: 'รหัสคลินิก', field: 'oapp_cln', hozAlign: 'center', formatter: c => `<span class="font-mono">${escapeHtml(c.getValue())}</span>` },
          { title: 'วันที่นัด', field: 'fudate', hozAlign: 'center', formatter: c => formatThaiDate(c.getValue()) },
          { title: 'ช่วงเวลา Slot', field: 'slot_label' },
          { title: 'หมายเหตุ', field: 'dscrptn' },
          { title: 'ผู้นัด', field: 'dct_name' },
          { title: 'ผู้ดำเนินการ', field: 'actor_name', formatter: c => escapeHtml(c.getValue() || c.getRow().getData().actor_dct || '-') },
          { title: 'ช่องทาง', field: 'source_mode', hozAlign: 'center' },
          { title: 'IP', field: 'client_ip', formatter: c => `<span class="font-mono">${escapeHtml(c.getValue() || '-')}</span>` },
        ],
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }
  container.querySelector('#btn-log-load').onclick = loadAuditLogs;
}
