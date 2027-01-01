/**
 * LifeOS Community & What's New Configuration
 *
 * Single source of truth for the official Telegram channel link, current
 * release announcement ID, and local once-per-update persistence using the
 * existing IndexedDB `meta` store (zero schema migrations required).
 */

import { db as defaultDb } from './db.js';

export const TELEGRAM_CHANNEL_URL = 'https://t.me/sahilmeerapps';

export const WHATS_NEW_RELEASE_ID = '0.2.0-visual-redesign';
export const WHATS_NEW_META_KEY = 'whats_new_seen_release';

export const SUPPORT_COPY = Object.freeze({
  sectionTitle: 'Support',
  telegramLabel: 'Join Telegram Community',
  telegramDescription: 'Get app updates, follow development, and share feedback.',
});

export const WHATS_NEW_COPY = Object.freeze({
  badge: 'Update Highlights',
  title: "What's New in LifeOS ✨",
  summary:
    'This update brings a refreshed visual experience, a floating glass dock, Plan Today priorities, improved goal linking, and redesigned insights to help you manage your day more effectively.',
  communityTitle: 'Stay connected',
  communityBody:
    'Join my Telegram channel for updates across my apps, upcoming features, and development news. You can also share feedback and suggestions.',
  communityHint: 'You can always find the community link later in the ⋮ menu → Support.',
  ctaLabel: 'Join Telegram Community',
  highlights: Object.freeze([
    {
      icon: 'sun',
      tone: 'primary',
      title: 'Refreshed Visual Experience',
      detail: 'Layered dark & warm light themes with distinct module colours.',
    },
    {
      icon: 'home',
      tone: 'task',
      title: 'Floating Glass Dock',
      detail: 'Translucent capsule navigation across Home, Tasks, Habits, Goals & More.',
    },
    {
      icon: 'target',
      tone: 'goal',
      title: 'Plan Today & Goal Linking',
      detail: 'Focus on 3 daily priorities and link tasks, habits, or study time to goals.',
    },
    {
      icon: 'barChart',
      tone: 'study',
      title: 'Redesigned Insights',
      detail: 'Interactive 7D/30D activity heatmap, trends, and period comparisons.',
    },
  ]),
});

/**
 * Validates that an external link uses an explicit HTTP(S) scheme.
 * @param {string} url
 * @returns {boolean}
 */
export function isSafeExternalUrl(url) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Checks whether the What's New popup should be shown for `releaseId`.
 * Returns `false` if this release was already dismissed on this device.
 *
 * @param {ReturnType<import('./db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {string} [releaseId=WHATS_NEW_RELEASE_ID]
 * @returns {Promise<boolean>}
 */
export async function shouldShowWhatsNew(dbClient = defaultDb, releaseId = WHATS_NEW_RELEASE_ID) {
  if (!releaseId) return false;
  const record = await dbClient.getById('meta', WHATS_NEW_META_KEY);
  return record?.releaseId !== releaseId;
}

/**
 * Persists dismissal for `releaseId` inside the existing IndexedDB `meta` store.
 *
 * @param {ReturnType<import('./db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {string} [releaseId=WHATS_NEW_RELEASE_ID]
 * @returns {Promise<{ key: string, releaseId: string, seenAt: string }>}
 */
export async function markWhatsNewSeen(dbClient = defaultDb, releaseId = WHATS_NEW_RELEASE_ID) {
  const entry = {
    key: WHATS_NEW_META_KEY,
    releaseId,
    seenAt: new Date().toISOString(),
  };
  await dbClient.put('meta', entry);
  return entry;
}
