/**
 * LifeOS Accessible Bottom Sheet
 *
 * One-handed mobile drawer with focus restoration, Escape key handling,
 * backdrop dismissal, and hardware back-button interception.
 */

import { createEl } from '../utils/dom.js';
import { createIcon } from './icon.js';

/**
 * Opens an accessible modal bottom sheet.
 *
 * @param {Object} options
 * @param {string} options.title
 * @param {Node | Node[]} options.content
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 * @param {() => void} [options.onClose]
 * @returns {{ close: () => void }}
 */
export function openBottomSheet({ title, content, pushBackInterceptor, onClose }) {
  const previousFocus = /** @type {HTMLElement | null} */ (document.activeElement);
  const titleId = `sheet_title_${Date.now()}`;

  const closeBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': `Close ${title}`,
    },
    [createIcon('x', 20)]
  );

  const bodyNodes = Array.isArray(content) ? content : [content];

  const sheet = createEl(
    'section',
    {
      className: 'bottom-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      tabindex: '-1',
    },
    [
      createEl('div', { className: 'bottom-sheet__handle', 'aria-hidden': 'true' }),
      createEl('div', { className: 'bottom-sheet__header' }, [
        createEl('h2', { id: titleId, className: 't-heading', text: title }),
        closeBtn,
      ]),
      createEl('div', { className: 'stack-md' }, bodyNodes),
    ]
  );

  const backdrop = createEl('div', { className: 'sheet-backdrop' }, [sheet]);

  let closed = false;
  let scrollTimer = null;
  let releaseBackInterceptor = () => {};

  function isEditableElement(el) {
    if (!el || !sheet.contains(el)) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function keepActiveFieldVisible() {
    if (closed) return;
    const active = document.activeElement;
    if (!isEditableElement(active)) return;
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = null;
      if (!closed && isEditableElement(document.activeElement)) {
        document.activeElement.scrollIntoView({ block: 'nearest' });
      }
    }, 120);
  }

  function handleKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    if (scrollTimer) {
      clearTimeout(scrollTimer);
      scrollTimer = null;
    }
    releaseBackInterceptor();
    document.removeEventListener('keydown', handleKeydown);
    sheet.removeEventListener('focusin', keepActiveFieldVisible);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', keepActiveFieldVisible);
    }
    backdrop.classList.remove('is-open');
    onClose?.();

    setTimeout(() => {
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    }, 200);
  }

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      close();
    }
  });
  sheet.addEventListener('focusin', keepActiveFieldVisible);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', keepActiveFieldVisible);
  }
  document.addEventListener('keydown', handleKeydown);

  if (typeof pushBackInterceptor === 'function') {
    releaseBackInterceptor = pushBackInterceptor(() => {
      close();
      return true;
    });
  }

  document.body.append(backdrop);
  requestAnimationFrame(() => {
    backdrop.classList.add('is-open');
    closeBtn.focus();
  });

  return { close };
}
