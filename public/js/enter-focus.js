/**
 * Enterprise Keyboard Navigation: Press Enter to advance focus cleanly across form controls.
 * Usage: add `data-enter-scope` to any form/section, and optional `data-enter-next="#id"` or `data-enter-submit` on the final action.
 */

export function isEnterFocusEnabled() {
  return localStorage.getItem('hislot_enter_focus') !== '0';
}

export function setEnterFocusEnabled(enabled) {
  localStorage.setItem('hislot_enter_focus', enabled ? '1' : '0');
}

export function attachEnterFocus(rootEl = document) {
  if (!rootEl || rootEl.__enterFocusBound) return;
  rootEl.__enterFocusBound = true;

  rootEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (!isEnterFocusEnabled()) return;

    const target = e.target;
    if (!target) return;

    // Allow Shift+Enter in textarea for newline, or skip if opted out
    if (target.dataset.enterIgnore === '1') return;
    if (target.tagName === 'TEXTAREA' && e.shiftKey) return;
    if (target.tagName === 'BUTTON' || target.type === 'submit') return;

    const scope = target.closest('[data-enter-scope]');
    if (!scope) return;

    // If element has explicit data-enter-trigger (e.g. HN lookup), let its handler fire first
    if (target.dataset.enterTrigger) {
      e.preventDefault();
      const triggerBtn = scope.querySelector(target.dataset.enterTrigger) || document.querySelector(target.dataset.enterTrigger);
      if (triggerBtn) triggerBtn.click();
      return;
    }

    e.preventDefault();

    // Explicit target selector
    if (target.dataset.enterNext) {
      const explicit = scope.querySelector(target.dataset.enterNext) || document.querySelector(target.dataset.enterNext);
      if (explicit && !explicit.disabled) {
        explicit.focus();
        if (typeof explicit.select === 'function') explicit.select();
        return;
      }
    }

    // Find next visible, enabled focusable element in scope
    const focusables = [...scope.querySelectorAll(
      'input:not([type="hidden"]):not([disabled]):not([data-enter-skip="1"]), select:not([disabled]):not([data-enter-skip="1"]), textarea:not([disabled]):not([data-enter-skip="1"]), button[data-enter-stop="1"]:not([disabled])'
    )].filter(el => el.offsetParent !== null);

    const idx = focusables.indexOf(target);
    if (idx >= 0 && idx + 1 < focusables.length) {
      const next = focusables[idx + 1];
      next.focus();
      if (typeof next.select === 'function') next.select();
    } else {
      const submitBtn = scope.querySelector('[data-enter-submit]:not([disabled])');
      if (submitBtn) submitBtn.focus();
    }
  });
}
