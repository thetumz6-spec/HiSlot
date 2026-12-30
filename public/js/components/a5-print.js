import { showToast } from '../api.js';

/**
 * Opens the Hospital A5 PDF Appointment Slip streamed directly from /api/oapp/pdf/:id
 * Supports direct iframe print (stream print) and opening in a new tab.
 */
export async function openA5PrintModal(oappId, autoPrint = false, options = {}) {
  const {
    closeWindowAfterPrint = false,
    closeWindowOnClose = false,
  } = options || {};

  if (!oappId) {
    showToast('ไม่พบรหัสรายการนัดสำหรับพิมพ์', 'warning');
    return;
  }

  const pdfUrl = `/api/oapp/pdf/${encodeURIComponent(oappId)}?t=${Date.now()}`;

  // Remove any existing modal
  document.querySelectorAll('.pdf-preview-modal').forEach(el => el.remove());

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop pdf-preview-modal';
  backdrop.style.backdropFilter = 'none';
  backdrop.innerHTML = `
    <div class="modal-box wide" style="max-width:960px; height:88vh;">
      <div class="modal-header">
        <h3 class="card-title">ใบนัดตรวจ A4 แนวตั้ง (PDF Stream) — เลขที่นัด #${oappId}</h3>
        <div class="flex gap-2">
          <button type="button" class="btn btn-primary" id="btn-pdf-print">พิมพ์ใบนัด</button>
          <a href="${pdfUrl}" target="_blank" rel="noopener" class="btn btn-outline">เปิดแท็บใหม่</a>
          <button type="button" class="btn btn-outline" id="btn-pdf-close">ปิด</button>
        </div>
      </div>
      <div class="modal-body" style="padding:0; flex:1; overflow:hidden; background:#525659;">
        <iframe id="pdf-stream-frame" src="${pdfUrl}" style="width:100%; height:100%; border:0; display:block;" title="ใบนัดตรวจ PDF"></iframe>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const iframe = backdrop.querySelector('#pdf-stream-frame');
  let didCloseWindow = false;
  let printTriggered = false;
  let focusFallbackTimer = null;

  const closeHostWindow = () => {
    if (didCloseWindow) return;
    didCloseWindow = true;
    try {
      window.close();
    } catch { /* ignore */ }
  };

  const onAfterPrint = () => {
    if (!closeWindowAfterPrint) return;
    setTimeout(() => {
      cleanupListeners();
      backdrop.remove();
      closeHostWindow();
    }, 300);
  };

  const onWindowFocusAfterPrint = () => {
    if (!closeWindowAfterPrint || !printTriggered) return;
    onAfterPrint();
  };

  const onEscKey = (e) => {
    if (e.key === 'Escape') close();
  };

  const cleanupListeners = () => {
    if (focusFallbackTimer) {
      clearTimeout(focusFallbackTimer);
      focusFallbackTimer = null;
    }
    window.removeEventListener('afterprint', onAfterPrint);
    window.removeEventListener('focus', onWindowFocusAfterPrint);
    document.removeEventListener('keydown', onEscKey);
    try {
      iframe.contentWindow?.removeEventListener('afterprint', onAfterPrint);
    } catch { /* ignore */ }
  };

  const close = () => {
    cleanupListeners();
    backdrop.remove();
    if (closeWindowOnClose || (closeWindowAfterPrint && printTriggered)) {
      closeHostWindow();
    }
  };

  backdrop.querySelector('#btn-pdf-close').onclick = close;
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onEscKey);

  const triggerPrint = () => {
    printTriggered = true;
    if (closeWindowAfterPrint) {
      window.addEventListener('afterprint', onAfterPrint, { once: true });
      try {
        iframe.contentWindow?.addEventListener('afterprint', onAfterPrint, { once: true });
      } catch { /* ignore */ }
      if (focusFallbackTimer) clearTimeout(focusFallbackTimer);
      focusFallbackTimer = setTimeout(() => {
        window.addEventListener('focus', onWindowFocusAfterPrint, { once: true });
      }, 800);
    }

    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch {
      window.open(pdfUrl, '_blank');
      if (closeWindowAfterPrint) {
        setTimeout(() => {
          cleanupListeners();
          backdrop.remove();
          closeHostWindow();
        }, 500);
      }
    }
  };

  backdrop.querySelector('#btn-pdf-print').onclick = triggerPrint;

  if (autoPrint) {
    iframe.addEventListener('load', () => {
      setTimeout(triggerPrint, 350);
    }, { once: true });
  }
}
