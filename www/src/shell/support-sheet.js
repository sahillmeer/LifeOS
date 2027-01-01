/**
 * LifeOS Support Bottom Sheet
 *
 * Displays the single Telegram community option opened from the ⋮ menu → Support.
 * Reuses the shared `TELEGRAM_CHANNEL_URL` and copy from `core/community.js`.
 */

import {
  SUPPORT_COPY,
  TELEGRAM_CHANNEL_URL,
  isSafeExternalUrl,
} from '../core/community.js';
import { createEl } from '../shared/utils/dom.js';
import { createIcon } from '../shared/ui/icon.js';
import { openBottomSheet } from '../shared/ui/bottom-sheet.js';

/**
 * Opens the Support bottom sheet containing only the Telegram community link.
 *
 * @param {Object} [options]
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 */
export function openSupportSheet({ pushBackInterceptor } = {}) {
  const content = createEl('div', { className: 'stack-sm' });

  if (isSafeExternalUrl(TELEGRAM_CHANNEL_URL)) {
    content.append(
      createEl('section', { className: 'card card--settings-support stack-sm' }, [
        createEl(
          'a',
          {
            className: 'list-row support-row',
            href: TELEGRAM_CHANNEL_URL,
            target: '_blank',
            rel: 'noopener noreferrer',
            'aria-label': `${SUPPORT_COPY.telegramLabel} on Telegram`,
          },
          [
            createEl('div', { className: 'row-center', style: 'min-width:0;' }, [
              createEl('span', { className: 'support-row__icon', 'aria-hidden': 'true' }, [
                createIcon('telegram', 20),
              ]),
              createEl('div', { className: 'stack-xs', style: 'min-width:0;gap:2px;' }, [
                createEl('span', {
                  className: 't-body',
                  style: 'font-weight:650;',
                  text: SUPPORT_COPY.telegramLabel,
                }),
                createEl('span', {
                  className: 't-micro',
                  text: SUPPORT_COPY.telegramDescription,
                }),
              ]),
            ]),
            createIcon('chevronRight', 18),
          ]
        ),
      ])
    );
  }

  return openBottomSheet({
    title: SUPPORT_COPY.sectionTitle,
    content,
    pushBackInterceptor,
  });
}
