/**
 * LifeOS Accessible Confirmation Dialog
 */

import { createEl } from '../utils/dom.js';

/**
 * Opens a modal confirmation dialog and resolves to `true` if confirmed.
 *
 * @param {Object} options
 * @param {string} options.title
 * @param {string} options.message
 * @param {string} [options.confirmLabel='Confirm']
 * @param {string} [options.cancelLabel='Cancel']
 * @param {boolean} [options.danger=false]
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 * @returns {Promise<boolean>}
 */
export function openConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  pushBackInterceptor,
}) {
  return new Promise((resolve) => {
    const previousFocus = /** @type {HTMLElement | null} */ (document.activeElement);
    const titleId = `dialog_title_${Date.now()}`;

    const cancelBtn = createEl('button', {
      type: 'button',
      className: 'btn btn--ghost',
      text: cancelLabel,
    });

    const confirmBtn = createEl('button', {
      type: 'button',
      className: `btn ${danger ? 'btn--danger' : 'btn--primary'}`,
      text: confirmLabel,
    });

    const panel = createEl(
      'div',
      {
        className: 'dialog-panel',
        role: 'alertdialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
      },
      [
        createEl('h2', { id: titleId, className: 't-heading', text: title }),
        createEl('p', { className: 't-caption', text: message }),
        createEl('div', { className: 'dialog-actions' }, [cancelBtn, confirmBtn]),
      ]
    );

    const backdrop = createEl('div', { className: 'dialog-backdrop' }, [panel]);

    let settled = false;
    let releaseBack = () => {};

    function finish(result) {
      if (settled) return;
      settled = true;
      releaseBack();
      document.removeEventListener('keydown', onKeydown);
      backdrop.classList.remove('is-open');

      setTimeout(() => {
        backdrop.remove();
        if (previousFocus && typeof previousFocus.focus === 'function') {
          previousFocus.focus();
        }
        resolve(result);
      }, 150);
    }

    function onKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    }

    cancelBtn.addEventListener('click', () => finish(false));
    confirmBtn.addEventListener('click', () => finish(true));
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) finish(false);
    });
    document.addEventListener('keydown', onKeydown);

    if (typeof pushBackInterceptor === 'function') {
      releaseBack = pushBackInterceptor(() => {
        finish(false);
        return true;
      });
    }

    document.body.append(backdrop);
    requestAnimationFrame(() => {
      backdrop.classList.add('is-open');
      cancelBtn.focus();
    });
  });
}
