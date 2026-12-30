import { api, escapeHtml, showToast } from '../api.js';

/**
 * Open Historical LAB Results Modal (F1)
 * @param {object} opts
 * @param {object} opts.patient - { hn, fullName, ageText, ... }
 * @param {(labItem: { code: string, oappCln: string, name: string, price: number }) => boolean} [opts.onOrderLab]
 * @param {(labcode: string) => string|null} [opts.checkDuplicateLab]
 * @param {() => void} [opts.onClose]
 */
export async function openLabHistoryModal({
  patient,
  onOrderLab = null,
  checkDuplicateLab = null,
  onClose = null,
} = {}) {
  if (!patient?.hn) {
    showToast('กรุณากรอกและค้นหา HN ผู้ป่วยก่อนดูประวัติแลป (F1)', 'warning');
    return;
  }

  // Toggle / prevent duplicate modal
  const existing = document.querySelector('.lab-history-modal');
  if (existing) {
    existing.remove();
  }

  const hn = Number(patient.hn);
  let activeMonths = 'all';
  let activeView = 'visits'; // 'visits' | 'compare'
  let searchTerm = '';
  let onlyFinished = true;
  let onlyAbnormal = false;
  let activeVisitIdx = 0;
  let loading = true;
  let loadError = '';
  let payload = { hn, months: activeMonths, totalOrders: 0, totalVisits: 0, visits: [] };
  const cacheByMonths = new Map();

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop lab-history-modal';
  backdrop.innerHTML = `
    <div class="modal-box lhm-box" role="dialog" aria-modal="true" aria-labelledby="lhm-title">
      <div class="modal-header lhm-header">
        <div class="lhm-header-left">
          <div class="lhm-title-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
              <path d="M8 13h2l1.5-3 2 6 1.5-3h1"></path>
            </svg>
          </div>
          <div style="min-width:0;">
            <h3 class="card-title" id="lhm-title" style="margin:0;">ประวัติผล LAB ย้อนหลัง</h3>
            <div class="lhm-subtitle">
              <strong>HN ${escapeHtml(String(hn))}</strong>
              ${patient.fullName ? ` • ${escapeHtml(patient.fullName)}` : ''}
              ${patient.ageText ? ` • อายุ ${escapeHtml(patient.ageText)}` : ''}
            </div>
          </div>
        </div>
        <div class="lhm-header-right">
          <div class="lrm-source-tabs" role="tablist" aria-label="รูปแบบการแสดงผลประวัติแลป">
            <button type="button" class="lrm-tab active" data-lhm-view="visits" role="tab" aria-selected="true">
              แยกตามวันตรวจ
            </button>
            <button type="button" class="lrm-tab" data-lhm-view="compare" role="tab" aria-selected="false">
              ตารางเปรียบเทียบ
            </button>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="lhm-close" aria-label="ปิด">ปิด (Esc)</button>
        </div>
      </div>

      <div class="lhm-toolbar">
        <div class="lrm-search-wrap" style="min-width:220px;">
          <svg class="lrm-search-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input id="lhm-search" type="text" class="form-control lrm-search-input" placeholder="ค้นหาชื่อ LAB, รหัส, รายการย่อย หรือผลตรวจ (เช่น HbA1c, Cr, CBC)..." autocomplete="off">
          <button type="button" id="lhm-search-clear" class="lrm-search-clear hidden" title="ล้างคำค้นหา" aria-label="ล้างคำค้นหา">&times;</button>
        </div>
        <div class="lhm-range-bar">
          <span class="lhm-range-lbl">ย้อนหลัง:</span>
          <div class="pill-group" id="lhm-range-pills">
            <button type="button" class="choice-pill" data-lhm-months="6">6 เดือน</button>
            <button type="button" class="choice-pill" data-lhm-months="12">1 ปี</button>
            <button type="button" class="choice-pill" data-lhm-months="24">2 ปี</button>
            <button type="button" class="choice-pill active" data-lhm-months="all">ทั้งหมด</button>
          </div>
        </div>
        <div class="lhm-filter-chks">
          <label class="lhm-chk-opt">
            <input type="checkbox" id="lhm-only-finished" checked>
            <span>เฉพาะออกผลแล้ว</span>
          </label>
          <label class="lhm-chk-opt lhm-chk-abnormal">
            <input type="checkbox" id="lhm-only-abnormal">
            <span>เฉพาะค่าผิดปกติ</span>
          </label>
        </div>
      </div>

      <div class="lhm-body" id="lhm-body">
        <!-- Split view: visits -->
        <div class="lhm-split" id="lhm-visits-view">
          <div class="lhm-pane lhm-pane-left">
            <div class="lrm-pane-head">
              <span>วันที่ตรวจ / Visit</span>
              <span class="lrm-pane-badge" id="lhm-visit-count">0 ครั้ง</span>
            </div>
            <div class="lrm-scroll" id="lhm-left-scroll">
              <div id="lhm-visit-list"></div>
            </div>
          </div>
          <div class="lhm-pane lhm-pane-right">
            <div class="lrm-pane-head" id="lhm-right-head">
              <span id="lhm-active-visit-title">รายละเอียดผลตรวจ LAB</span>
              <span class="lrm-pane-badge lrm-pane-badge-green" id="lhm-panel-count">0 รายการ</span>
            </div>
            <div class="lrm-scroll lhm-right-scroll" id="lhm-right-scroll">
              <div id="lhm-panel-list"></div>
            </div>
          </div>
        </div>

        <!-- Compare matrix view -->
        <div class="lhm-compare-view hidden" id="lhm-compare-view">
          <div class="lhm-compare-scroll" id="lhm-compare-content"></div>
        </div>
      </div>

      <div class="modal-footer lrm-footer">
        <div class="lrm-kbd-hints">
          <span><kbd>↑</kbd><kbd>↓</kbd> เลื่อนดูวันตรวจ</span>
          <span><kbd>F1</kbd> / <kbd>Esc</kbd> ปิดหน้าต่าง</span>
          <span class="lhm-legend">
            <span class="lhm-flag-badge flag-C">! วิกฤต</span>
            <span class="lhm-flag-badge flag-H">▲ สูง</span>
            <span class="lhm-flag-badge flag-L">▼ ต่ำ</span>
            <span class="lhm-flag-badge flag-A">● ผิดปกติ</span>
          </span>
        </div>
        <div class="lrm-footer-actions">
          <span id="lhm-summary-text" class="text-sm text-muted"></span>
          <button type="button" class="btn btn-outline" id="lhm-footer-close">ปิดหน้าต่าง</button>
        </div>
      </div>
    </div>
  `;

  const elSearch = backdrop.querySelector('#lhm-search');
  const elSearchClear = backdrop.querySelector('#lhm-search-clear');
  const elOnlyFinished = backdrop.querySelector('#lhm-only-finished');
  const elOnlyAbnormal = backdrop.querySelector('#lhm-only-abnormal');
  const elVisitsView = backdrop.querySelector('#lhm-visits-view');
  const elCompareView = backdrop.querySelector('#lhm-compare-view');
  const elVisitList = backdrop.querySelector('#lhm-visit-list');
  const elVisitCount = backdrop.querySelector('#lhm-visit-count');
  const elActiveVisitTitle = backdrop.querySelector('#lhm-active-visit-title');
  const elPanelCount = backdrop.querySelector('#lhm-panel-count');
  const elPanelList = backdrop.querySelector('#lhm-panel-list');
  const elCompareContent = backdrop.querySelector('#lhm-compare-content');
  const elSummaryText = backdrop.querySelector('#lhm-summary-text');

  const flagBadgeHtml = (flag) => {
    if (flag === 'CH') return '<span class="lhm-flag-badge flag-C">▲ วิกฤตสูง</span>';
    if (flag === 'CL') return '<span class="lhm-flag-badge flag-C">▼ วิกฤตต่ำ</span>';
    if (flag === 'C') return '<span class="lhm-flag-badge flag-C">! วิกฤต</span>';
    if (flag === 'H') return '<span class="lhm-flag-badge flag-H">▲ สูง</span>';
    if (flag === 'L') return '<span class="lhm-flag-badge flag-L">▼ ต่ำ</span>';
    if (flag === 'A') return '<span class="lhm-flag-badge flag-A">● ผิดปกติ</span>';
    return '';
  };

  const getFilteredVisits = () => {
    const q = searchTerm.trim().toLowerCase();
    const out = [];
    for (const v of payload.visits || []) {
      const matchedPanels = [];
      for (const p of v.panels || []) {
        if (onlyFinished && !p.finish) continue;
        if (onlyAbnormal && p.abnormalCount === 0) continue;

        let filteredResults = p.results || [];
        if (onlyAbnormal) {
          filteredResults = filteredResults.filter(r => r.flag);
        }

        if (q) {
          const panelMatch =
            p.labname.toLowerCase().includes(q) ||
            p.labcode.toLowerCase().includes(q) ||
            p.oappCln.toLowerCase().includes(q) ||
            (p.comment || '').toLowerCase().includes(q);
          if (!panelMatch) {
            const matchedRes = filteredResults.filter(
              r =>
                r.code.toLowerCase().includes(q) ||
                r.label.toLowerCase().includes(q) ||
                r.value.toLowerCase().includes(q)
            );
            if (!matchedRes.length) continue;
            filteredResults = matchedRes;
          }
        }

        matchedPanels.push({ ...p, results: filteredResults });
      }
      if (matchedPanels.length) {
        out.push({
          ...v,
          panels: matchedPanels,
          totalPanels: matchedPanels.length,
          finishedPanels: matchedPanels.filter(p => p.finish).length,
          abnormalCount: matchedPanels.reduce((acc, p) => acc + p.results.filter(r => r.flag).length, 0),
        });
      }
    }
    return out;
  };

  const renderRightPanels = (filteredVisits) => {
    const visit = filteredVisits[activeVisitIdx] || null;
    if (!visit) {
      elActiveVisitTitle.textContent = 'รายละเอียดผลตรวจ LAB';
      elPanelCount.textContent = '0 รายการ';
      elPanelList.innerHTML = `<div class="lhm-empty-state">ไม่พบข้อมูลผลตรวจ LAB ที่ตรงกับเงื่อนไข</div>`;
      return;
    }

    const metaParts = [visit.dateThai];
    if (visit.time) metaParts.push(`${visit.time} น.`);
    if (visit.clinicName) metaParts.push(visit.clinicName);
    if (visit.an > 0) metaParts.push(`AN ${visit.an}`);
    else if (visit.vn > 0) metaParts.push(`VN ${visit.vn}`);

    elActiveVisitTitle.textContent = metaParts.join(' • ');
    elPanelCount.textContent = `${visit.finishedPanels}/${visit.totalPanels} รายการ`;

    elPanelList.innerHTML = visit.panels.map((p) => {
      const dupMsg = checkDuplicateLab ? checkDuplicateLab(p.labcode) : null;
      const orderBtnHtml = onOrderLab
        ? (dupMsg
            ? `<span class="badge badge-warning" title="${escapeHtml(dupMsg)}">สั่งแล้ว</span>`
            : `<button type="button" class="btn btn-xs lhm-btn-order" data-order-code="${escapeHtml(p.labcode)}" data-order-cln="${escapeHtml(p.oappCln)}" data-order-name="${escapeHtml(p.labname)}" data-order-price="${p.price || 0}" title="เพิ่มรายการ LAB นี้ลงในตะกร้านัด">+ สั่ง LAB นี้</button>`)
        : '';

      const statusBadge = p.finish
        ? '<span class="badge badge-success">ออกผลแล้ว</span>'
        : '<span class="badge badge-neutral">รอผล</span>';

      const abnBadge = p.abnormalCount > 0
        ? `<span class="lhm-abn-pill">ผิดปกติ ${p.abnormalCount}</span>`
        : '';

      const rowsHtml = p.results.length
        ? p.results.map((r, idx) => {
            const flagCls = r.flag ? `is-flag-${r.flag}` : '';
            const showCodeSub = r.label.toUpperCase() !== r.code.toUpperCase() && r.code;
            return `
              <tr class="lhm-res-row ${idx % 2 === 1 ? 'is-alt' : ''} ${flagCls}">
                <td class="lhm-col-name">
                  <span class="lhm-res-label">${escapeHtml(r.label)}</span>
                  ${showCodeSub ? `<span class="lhm-res-code">${escapeHtml(r.code)}</span>` : ''}
                </td>
                <td class="lhm-col-val">
                  <span class="lhm-val-text ${flagCls}">${escapeHtml(r.value || '-')}</span>
                </td>
                <td class="lhm-col-unit">${escapeHtml(r.unit || '')}</td>
                <td class="lhm-col-normal">${escapeHtml(r.normal || '-')}</td>
                <td class="lhm-col-flag">
                  ${flagBadgeHtml(r.flag)}
                  ${r.comment ? `<span class="lhm-res-comment">${escapeHtml(r.comment)}</span>` : ''}
                </td>
              </tr>
            `;
          }).join('')
        : `<tr><td colspan="5" class="lhm-pending-row">${p.finish ? 'ไม่มีรายละเอียดผลย่อยในตาราง labresult' : 'กำลังรอผลตรวจจากห้องปฏิบัติการ...'}</td></tr>`;

      const metaFoot = [
        p.srvdate ? `รายงานผล: ${p.srvdate}${p.srvtime ? ` ${p.srvtime} น.` : ''}` : '',
        p.approve ? `ผู้รายงาน/รับรอง: ${p.approve}` : '',
        p.comment ? `หมายเหตุ: ${p.comment}` : '',
      ].filter(Boolean).join(' • ');

      return `
        <div class="lhm-panel-card ${p.abnormalCount > 0 ? 'has-abnormal' : ''}">
          <div class="lhm-panel-head">
            <div class="lhm-panel-head-left">
              <span class="lrm-code-pill">${escapeHtml(p.oappCln)}</span>
              <span class="lhm-panel-name">${escapeHtml(p.labname)}</span>
              ${statusBadge}
              ${abnBadge}
            </div>
            <div class="lhm-panel-head-right">
              <span class="lhm-ln-tag font-mono">LN ${p.ln}</span>
              ${orderBtnHtml}
            </div>
          </div>
          <table class="lhm-res-table">
            <thead>
              <tr>
                <th>รายการตรวจ</th>
                <th style="width:110px; text-align:right;">ผลตรวจ</th>
                <th style="width:82px;">หน่วย</th>
                <th style="width:120px;">ค่าปกติ</th>
                <th style="width:110px;">สถานะ</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          ${metaFoot ? `<div class="lhm-panel-foot">${escapeHtml(metaFoot)}</div>` : ''}
        </div>
      `;
    }).join('');

    if (onOrderLab) {
      elPanelList.querySelectorAll('.lhm-btn-order').forEach((btn) => {
        btn.onclick = () => {
          const ok = onOrderLab({
            code: btn.dataset.orderCode,
            oappCln: btn.dataset.orderCln,
            name: btn.dataset.orderName,
            price: Number(btn.dataset.orderPrice || 0),
          });
          if (ok) {
            renderRightPanels(getFilteredVisits());
          }
        };
      });
    }
  };

  const renderVisitsView = (filteredVisits, scrollActive = false) => {
    elVisitCount.textContent = `${filteredVisits.length} ครั้ง`;
    if (activeVisitIdx >= filteredVisits.length) activeVisitIdx = 0;

    if (!filteredVisits.length) {
      elVisitList.innerHTML = '<div class="lhm-empty-state">ไม่พบประวัติผลตรวจ LAB</div>';
      renderRightPanels(filteredVisits);
      return;
    }

    elVisitList.innerHTML = filteredVisits.map((v, idx) => {
      const isAct = idx === activeVisitIdx;
      const visitTag = v.an > 0 ? `IPD • AN ${v.an}` : (v.clinicName || (v.vn ? `VN ${v.vn}` : 'OPD'));
      return `
        <button type="button" class="lhm-visit-item ${isAct ? 'active' : ''}" data-visit-idx="${idx}">
          <div class="lhm-visit-top">
            <span class="lhm-visit-date">${escapeHtml(v.dateThai)}</span>
            <span class="lhm-visit-time font-mono">${escapeHtml(v.time || '')}</span>
          </div>
          <div class="lhm-visit-mid">${escapeHtml(visitTag)}</div>
          <div class="lhm-visit-bot">
            <span class="lhm-visit-cnt">${v.finishedPanels}/${v.totalPanels} LAB</span>
            ${v.abnormalCount > 0 ? `<span class="lhm-abn-pill">ผิดปกติ ${v.abnormalCount}</span>` : ''}
          </div>
        </button>
      `;
    }).join('');

    elVisitList.querySelectorAll('.lhm-visit-item').forEach((btn) => {
      btn.onclick = () => {
        activeVisitIdx = Number(btn.dataset.visitIdx || 0);
        renderVisitsView(getFilteredVisits(), false);
      };
    });

    if (scrollActive) {
      elVisitList.querySelector('.lhm-visit-item.active')?.scrollIntoView({ block: 'nearest' });
    }

    renderRightPanels(filteredVisits);
  };

  const renderCompareView = (filteredVisits) => {
    // Collect up to 8 most recent visits that have at least one result
    const visitsWithResults = filteredVisits
      .filter(v => v.panels.some(p => p.results.length > 0))
      .slice(0, 8);

    if (!visitsWithResults.length) {
      elCompareContent.innerHTML = '<div class="lhm-empty-state" style="padding:2.5rem;">ไม่พบผลตรวจ LAB ที่มีค่าสำหรับเปรียบเทียบ</div>';
      return;
    }

    // Build rows keyed by labcode|code
    const rowMap = new Map();
    for (const v of visitsWithResults) {
      for (const p of v.panels) {
        for (const r of p.results) {
          const rowKey = `${p.labcode}|${r.code.toUpperCase()}`;
          if (!rowMap.has(rowKey)) {
            rowMap.set(rowKey, {
              labcode: p.labcode,
              labname: p.labname,
              code: r.code,
              label: r.label,
              unit: r.unit,
              normal: r.normal,
              values: new Map(),
            });
          }
          const entry = rowMap.get(rowKey);
          if (!entry.unit && r.unit) entry.unit = r.unit;
          if (!entry.normal && r.normal) entry.normal = r.normal;
          if (!entry.values.has(v.key)) {
            entry.values.set(v.key, r);
          }
        }
      }
    }

    const rows = Array.from(rowMap.values());
    const dateCols = visitsWithResults.map(v => `
      <th class="lhm-cmp-date-th">
        <div>${escapeHtml(v.dateThai)}</div>
        <div class="lhm-cmp-sub">${escapeHtml(v.time || '')}</div>
      </th>
    `).join('');

    const bodyRows = rows.map((row, idx) => {
      const cells = visitsWithResults.map(v => {
        const res = row.values.get(v.key);
        if (!res) return '<td class="lhm-cmp-val is-empty">-</td>';
        const flagCls = res.flag ? `is-flag-${res.flag}` : '';
        const flagIcon = (res.flag === 'CH' || res.flag === 'CL' || res.flag === 'C')
          ? ' !'
          : (res.flag === 'H' ? ' ▲' : (res.flag === 'L' ? ' ▼' : (res.flag === 'A' ? ' ●' : '')));
        return `<td class="lhm-cmp-val ${flagCls}" title="${escapeHtml(`${row.label}: ${res.value} ${res.unit || ''} (ปกติ: ${res.normal || '-'})`)}">${escapeHtml(res.value || '-')}${flagIcon}</td>`;
      }).join('');

      const showPanelSub = row.labname && row.labname.toUpperCase() !== row.label.toUpperCase();
      return `
        <tr class="${idx % 2 === 1 ? 'is-alt' : ''}">
          <td class="lhm-cmp-sticky-name">
            <div class="lhm-cmp-label">${escapeHtml(row.label)}</div>
            ${showPanelSub ? `<div class="lhm-cmp-panel">${escapeHtml(row.labname)}</div>` : ''}
          </td>
          <td class="lhm-cmp-meta">${escapeHtml(row.normal || '-')}</td>
          <td class="lhm-cmp-meta">${escapeHtml(row.unit || '')}</td>
          ${cells}
        </tr>
      `;
    }).join('');

    elCompareContent.innerHTML = `
      <table class="lhm-cmp-table">
        <thead>
          <tr>
            <th class="lhm-cmp-sticky-name">รายการตรวจ (${rows.length})</th>
            <th style="width:96px;">ค่าปกติ</th>
            <th style="width:72px;">หน่วย</th>
            ${dateCols}
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>
    `;
  };

  const renderAll = (scrollActive = false) => {
    if (loading) {
      elVisitList.innerHTML = '<div class="lhm-empty-state">กำลังโหลดประวัติผล LAB...</div>';
      elPanelList.innerHTML = '<div class="lhm-empty-state">กำลังดึงข้อมูลจากฐานข้อมูล HIS...</div>';
      elCompareContent.innerHTML = '<div class="lhm-empty-state" style="padding:2.5rem;">กำลังโหลดประวัติผล LAB...</div>';
      elSummaryText.textContent = 'กำลังโหลด...';
      return;
    }

    if (loadError) {
      const errHtml = `<div class="lhm-empty-state" style="color:#dc2626;">ไม่สามารถโหลดประวัติ LAB ได้: ${escapeHtml(loadError)}</div>`;
      elVisitList.innerHTML = errHtml;
      elPanelList.innerHTML = errHtml;
      elCompareContent.innerHTML = errHtml;
      elSummaryText.textContent = '';
      return;
    }

    const filteredVisits = getFilteredVisits();
    const totalFilteredPanels = filteredVisits.reduce((s, v) => s + v.totalPanels, 0);
    elSummaryText.textContent = `แสดง ${filteredVisits.length} ครั้ง (${totalFilteredPanels} รายการ LAB)`;

    elVisitsView.classList.toggle('hidden', activeView !== 'visits');
    elCompareView.classList.toggle('hidden', activeView !== 'compare');

    if (activeView === 'visits') {
      renderVisitsView(filteredVisits, scrollActive);
    } else {
      renderCompareView(filteredVisits);
    }
  };

  const loadData = async (months) => {
    activeMonths = months;
    backdrop.querySelectorAll('[data-lhm-months]').forEach((b) => {
      b.classList.toggle('active', b.dataset.lhmMonths === months);
    });

    if (cacheByMonths.has(months)) {
      payload = cacheByMonths.get(months);
      loading = false;
      loadError = '';
      activeVisitIdx = 0;
      renderAll(false);
      return;
    }

    loading = true;
    loadError = '';
    renderAll(false);

    try {
      const res = await api(`/api/oapp/lab-history?hn=${encodeURIComponent(hn)}&months=${encodeURIComponent(months)}`);
      cacheByMonths.set(months, res);
      // Guard if user switched range while request was in flight
      if (activeMonths === months) {
        payload = res;
        loading = false;
        activeVisitIdx = 0;
        renderAll(false);
      }
    } catch (err) {
      if (activeMonths === months) {
        loading = false;
        loadError = err.message || 'เกิดข้อผิดพลาด';
        renderAll(false);
      }
    }
  };

  const closeModal = () => {
    document.removeEventListener('keydown', onModalKeydown, true);
    backdrop.remove();
    if (typeof onClose === 'function') onClose();
  };

  const onModalKeydown = (e) => {
    if (!backdrop.isConnected) {
      document.removeEventListener('keydown', onModalKeydown, true);
      return;
    }
    if (e.key === 'Escape' || e.key === 'F1') {
      e.preventDefault();
      e.stopPropagation();
      closeModal();
      return;
    }
    if (activeView === 'visits' && !loading && !loadError) {
      if (e.key === 'ArrowDown') {
        const filtered = getFilteredVisits();
        if (filtered.length > 0 && activeVisitIdx < filtered.length - 1) {
          e.preventDefault();
          activeVisitIdx += 1;
          renderVisitsView(filtered, true);
        }
      } else if (e.key === 'ArrowUp') {
        const filtered = getFilteredVisits();
        if (filtered.length > 0 && activeVisitIdx > 0) {
          e.preventDefault();
          activeVisitIdx -= 1;
          renderVisitsView(filtered, true);
        }
      }
    }
  };

  // Wire events
  backdrop.querySelector('#lhm-close').onclick = closeModal;
  backdrop.querySelector('#lhm-footer-close').onclick = closeModal;
  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeModal();
  };

  backdrop.querySelectorAll('[data-lhm-view]').forEach((tab) => {
    tab.onclick = () => {
      activeView = tab.dataset.lhmView || 'visits';
      backdrop.querySelectorAll('[data-lhm-view]').forEach((b) => {
        const isAct = b.dataset.lhmView === activeView;
        b.classList.toggle('active', isAct);
        b.setAttribute('aria-selected', isAct ? 'true' : 'false');
      });
      renderAll(false);
    };
  });

  backdrop.querySelectorAll('[data-lhm-months]').forEach((btn) => {
    btn.onclick = () => {
      const m = btn.dataset.lhmMonths || '12';
      if (m !== activeMonths) loadData(m);
    };
  });

  elSearch.addEventListener('input', () => {
    searchTerm = elSearch.value || '';
    elSearchClear.classList.toggle('hidden', !searchTerm);
    activeVisitIdx = 0;
    renderAll(false);
  });

  elSearchClear.onclick = () => {
    elSearch.value = '';
    searchTerm = '';
    elSearchClear.classList.add('hidden');
    activeVisitIdx = 0;
    renderAll(false);
    elSearch.focus();
  };

  elOnlyFinished.onchange = () => {
    onlyFinished = elOnlyFinished.checked;
    activeVisitIdx = 0;
    renderAll(false);
  };

  elOnlyAbnormal.onchange = () => {
    onlyAbnormal = elOnlyAbnormal.checked;
    activeVisitIdx = 0;
    renderAll(false);
  };

  document.body.appendChild(backdrop);
  document.addEventListener('keydown', onModalKeydown, true);
  setTimeout(() => elSearch.focus(), 20);

  await loadData('all');
}
