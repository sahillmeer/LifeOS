/**
 * LifeOS "What's New" Frosted-Glass Update Popup
 *
 * Appears once per release after initial mount without interrupting active
 * interactions. Closing with × or tapping the Telegram community button
 * persists dismissal locally inside the existing IndexedDB `meta` store.
 */

import {
  TELEGRAM_CHANNEL_URL,
  WHATS_NEW_COPY,
  WHATS_NEW_RELEASE_ID,
  isSafeExternalUrl,
  markWhatsNewSeen,
  shouldShowWhatsNew,
} from '../core/community.js';
import { createEl } from '../shared/utils/dom.js';
import { createIcon } from '../shared/ui/icon.js';

const EXIT_ANIM_MS = 200;

/**
 * Checks whether an active user interaction (open modal, sheet, editor, or text input)
 * should defer the What's New popup.
 * @returns {boolean}
 */
export function isUserInteractionActive() {
  if (typeof document === 'undefined') return false;
  if (document.visibilityState === 'hidden') return true;
  if (document.documentElement?.dataset?.keyboardOpen === 'true') return true;
  if (
    document.querySelector(
      '.sheet-backdrop, .dialog-backdrop, .editor-overlay, .whats-new-backdrop'
    )
  ) {
    return true;
  }
  const active = document.activeElement;
  if (active && typeof active.tagName === 'string') {
    const tag = active.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  }
  return false;
}

/**
 * Opens the frosted-glass "What's New in LifeOS ✨" modal dialog.
 *
 * @param {Object} [options]
 * @param {() => Promise<void> | void} [options.onDismiss]
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 * @param {string} [options.channelUrl=TELEGRAM_CHANNEL_URL]
 * @returns {{ close: (reason?: string) => void }}
 */
export function openWhatsNewPopup({
  onDismiss,
  pushBackInterceptor,
  channelUrl = TELEGRAM_CHANNEL_URL,
} = {}) {
  const previousFocus = /** @type {HTMLElement | null} */ (
    typeof document !== 'undefined' ? document.activeElement : null
  );
  const titleId = `whats_new_title_${Date.now()}`;
  const descId = `whats_new_desc_${Date.now()}`;
  const safeUrl = isSafeExternalUrl(channelUrl) ? channelUrl : TELEGRAM_CHANNEL_URL;

  const closeBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'whats-new__close',
      'aria-label': "Close What's New",
    },
    [createIcon('x', 18)]
  );

  const logoEl = createEl('img', {
    className: 'whats-new__logo',
    src: './assets/icons/favicon.svg',
    alt: '',
    'aria-hidden': 'true',
    width: '32',
    height: '32',
  });

  const highlightRows = WHATS_NEW_COPY.highlights.map((item) =>
    createEl('li', { className: `whats-new__feature whats-new__feature--${item.tone}` }, [
      createEl('span', { className: `whats-new__feature-icon mod-icon-box mod-icon-box--${item.tone}`, 'aria-hidden': 'true' }, [
        createIcon(item.icon, 16),
      ]),
      createEl('div', { className: 'whats-new__feature-text' }, [
        createEl('span', { className: 'whats-new__feature-title', text: item.title }),
        createEl('span', { className: 'whats-new__feature-detail', text: item.detail }),
      ]),
    ])
  );

  const ctaLink = createEl(
    'a',
    {
      className: 'whats-new__cta',
      href: safeUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
    },
    [
      createIcon('telegram', 18),
      createEl('span', { text: WHATS_NEW_COPY.ctaLabel }),
    ]
  );

  const panel = createEl(
    'div',
    {
      className: 'whats-new-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      'aria-describedby': descId,
    },
    [
      createEl('span', { className: 'whats-new__glow', 'aria-hidden': 'true' }),
      closeBtn,
      createEl('div', { className: 'whats-new__scroll' }, [
        createEl('div', { className: 'whats-new__head' }, [
          logoEl,
          createEl('div', { className: 'whats-new__head-text' }, [
            createEl('span', { className: 'whats-new__badge', text: WHATS_NEW_COPY.badge }),
            createEl('h2', { id: titleId, className: 'whats-new__title', text: WHATS_NEW_COPY.title }),
          ]),
        ]),
        createEl('p', { id: descId, className: 'whats-new__summary', text: WHATS_NEW_COPY.summary }),
        createEl('ul', { className: 'whats-new__features', 'aria-label': 'Release highlights' }, highlightRows),
        createEl('div', { className: 'whats-new__community' }, [
          createEl('div', { className: 'whats-new__community-head' }, [
            createEl('span', { className: 'whats-new__tg-dot', 'aria-hidden': 'true' }, [
              createIcon('telegram', 14),
            ]),
            createEl('h3', { className: 'whats-new__community-title', text: WHATS_NEW_COPY.communityTitle }),
          ]),
          createEl('p', { className: 'whats-new__community-body', text: WHATS_NEW_COPY.communityBody }),
        ]),
        ctaLink,
        createEl('p', { className: 'whats-new__hint', text: WHATS_NEW_COPY.communityHint }),
      ]),
    ]
  );

  const backdrop = createEl('div', { className: 'whats-new-backdrop' }, [panel]);

  let closed = false;
  let dismissedNotified = false;
  let releaseBack = () => {};

  const notifyDismissed = () => {
    if (dismissedNotified) return;
    dismissedNotified = true;
    if (typeof onDismiss === 'function') {
      void Promise.resolve(onDismiss()).catch(() => {});
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    releaseBack();
    document.removeEventListener('keydown', onKeydown);
    backdrop.classList.remove('is-open');
    backdrop.classList.add('is-closing');
    notifyDismissed();

    const reduced =
      document.documentElement?.dataset?.reducedMotion === 'true' ||
      (typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);

    const finalize = () => {
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };

    if (reduced) {
      finalize();
    } else {
      setTimeout(finalize, EXIT_ANIM_MS);
    }
  };

  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  closeBtn.addEventListener('click', close);
  ctaLink.addEventListener('click', () => {
    // Persist immediately before Android switches to Telegram/browser, then close cleanly.
    notifyDismissed();
    setTimeout(close, 40);
  });
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKeydown);

  if (typeof pushBackInterceptor === 'function') {
    releaseBack = pushBackInterceptor(() => {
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

/**
 * Displays the What's New popup once per release if no interaction is active.
 *
 * @param {Object} [options]
 * @param {ReturnType<import('../core/db.js').createDatabaseClient>} [options.dbClient]
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 * @param {string} [options.releaseId=WHATS_NEW_RELEASE_ID]
 */
export async function maybeShowWhatsNew({
  dbClient,
  pushBackInterceptor,
  releaseId = WHATS_NEW_RELEASE_ID,
} = {}) {
  try {
    if (isUserInteractionActive()) return false;
    const shouldShow = await shouldShowWhatsNew(dbClient, releaseId);
    if (!shouldShow) return false;
    if (isUserInteractionActive()) return false;

    // Persist immediately on close or CTA tap; mark safely so dismissal sticks.
    openWhatsNewPopup({
      pushBackInterceptor,
      onDismiss: () => markWhatsNewSeen(dbClient, releaseId),
    });
    return true;
  } catch {
    return false;
  }
}
