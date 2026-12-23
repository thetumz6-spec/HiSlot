import { showToast } from '../api.js';

/**
 * Opens the Hospital A5 PDF Appointment Slip streamed directly from /api/oapp/pdf/:id
 * Supports direct iframe print (stream print) and opening in a new tab.
 */
export async function openA5PrintModal(oappId, autoPrint = false) {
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
        <h3 class="card-title">ใบนัดตรวจ A5 (PDF Stream) — เลขที่นัด #${oappId}</h3>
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
  const close = () => backdrop.remove();
  backdrop.querySelector('#btn-pdf-close').onclick = close;
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

  const triggerPrint = () => {
    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch {
      window.open(pdfUrl, '_blank');
    }
  };

  backdrop.querySelector('#btn-pdf-print').onclick = triggerPrint;

  if (autoPrint) {
    iframe.addEventListener('load', () => {
      setTimeout(triggerPrint, 350);
    }, { once: true });
  }
}
