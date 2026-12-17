/**
 * LifeOS Toast Notifications
 *
 * Accessible status announcements positioned comfortably above the bottom bar.
 */

import { clearEl, createEl } from '../utils/dom.js';

/** @type {HTMLElement | null} */
let toastRegion = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let dismissTimer = null;

function ensureToastRegion() {
  if (toastRegion && document.body.contains(toastRegion)) {
    return toastRegion;
  }
  toastRegion = createEl('div', {
    className: 'toast-region',
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });
  document.body.append(toastRegion);
  return toastRegion;
}

/**
 * Displays a transient toast message, replacing any currently visible toast
 * so rapid check-ins or toggles never stack over screen content.
 *
 * @param {Object} options
 * @param {string} options.message
 * @param {'info' | 'success' | 'error'} [options.variant='info']
 * @param {number} [options.duration=3200]
 */
export function showToast({ message, variant = 'info', duration = 3200 }) {
  const region = ensureToastRegion();
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  clearEl(region);

  const toast = createEl('div', { className: `toast toast--${variant}` }, [
    createEl('span', { text: message }),
  ]);

  region.append(toast);

  dismissTimer = setTimeout(() => {
    toast.remove();
    dismissTimer = null;
  }, duration);
}
