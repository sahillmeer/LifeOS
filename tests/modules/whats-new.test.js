import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';
import { createDatabaseClient } from '../../www/src/core/db.js';
import { exportBackupPayload, restoreBackupPayload } from '../../www/src/core/backup.js';
import {
  SUPPORT_COPY,
  TELEGRAM_CHANNEL_URL,
  WHATS_NEW_COPY,
  WHATS_NEW_META_KEY,
  WHATS_NEW_RELEASE_ID,
  isSafeExternalUrl,
  markWhatsNewSeen,
  shouldShowWhatsNew,
} from '../../www/src/core/community.js';

const communityJs = readFileSync(new URL('../../www/src/core/community.js', import.meta.url), 'utf8');
const modalJs = readFileSync(new URL('../../www/src/shell/whats-new-modal.js', import.meta.url), 'utf8');
const supportSheetJs = readFileSync(new URL('../../www/src/shell/support-sheet.js', import.meta.url), 'utf8');
const settingsJs = readFileSync(new URL('../../www/src/modules/settings/view.js', import.meta.url), 'utf8');
const appShellJs = readFileSync(new URL('../../www/src/shell/app-shell.js', import.meta.url), 'utf8');
const componentsCss = readFileSync(new URL('../../www/styles/components.css', import.meta.url), 'utf8');
const iconJs = readFileSync(new URL('../../www/src/shared/ui/icon.js', import.meta.url), 'utf8');

test('community config defines single shared Telegram URL and safe URL validation', () => {
  assert.equal(TELEGRAM_CHANNEL_URL, 'https://t.me/sahilmeerapps');
  assert.equal(isSafeExternalUrl(TELEGRAM_CHANNEL_URL), true);
  assert.equal(isSafeExternalUrl('http://example.com'), true);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('data:text/html,hi'), false);
  assert.equal(isSafeExternalUrl(''), false);

  // Neither modal, Support sheet, nor Settings duplicates the literal URL string
  assert.equal(modalJs.includes('t.me/'), false);
  assert.equal(supportSheetJs.includes('t.me/'), false);
  assert.equal(settingsJs.includes('t.me/'), false);
  assert.match(modalJs, /TELEGRAM_CHANNEL_URL/);
  assert.match(supportSheetJs, /TELEGRAM_CHANNEL_URL/);
});

test('What\'s New popup persists once-per-release dismissal in existing meta store without migration', async () => {
  const idb = createFakeIndexedDB();
  const db = createDatabaseClient({ idb, name: 'test_whats_new' });
  await db.open();

  assert.equal(await shouldShowWhatsNew(db), true);

  const saved = await markWhatsNewSeen(db);
  assert.equal(saved.key, WHATS_NEW_META_KEY);
  assert.equal(saved.releaseId, WHATS_NEW_RELEASE_ID);
  assert.ok(saved.seenAt);

  // Does not reappear for the same release
  assert.equal(await shouldShowWhatsNew(db), false);

  // Reappears automatically when a future release bumps the ID
  assert.equal(await shouldShowWhatsNew(db, '0.3.0-next'), true);

  // Preserved across backup export & restore
  const backup = await exportBackupPayload(db);
  const dst = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_whats_new_restore' });
  await dst.open();
  await restoreBackupPayload(dst, backup, { mode: 'replace' });
  assert.equal(await shouldShowWhatsNew(dst), false);
});

test('Support moved to bottom of ⋮ More menu and removed from main Settings page with zero payment content', () => {
  assert.equal(WHATS_NEW_COPY.title, "What's New in LifeOS ✨");
  assert.equal(WHATS_NEW_COPY.communityTitle, 'Stay connected');
  assert.equal(WHATS_NEW_COPY.ctaLabel, 'Join Telegram Community');
  assert.equal(
    WHATS_NEW_COPY.communityHint,
    'You can always find the community link later in the ⋮ menu → Support.'
  );
  assert.equal(SUPPORT_COPY.sectionTitle, 'Support');
  assert.equal(SUPPORT_COPY.telegramLabel, 'Join Telegram Community');
  assert.equal(
    SUPPORT_COPY.telegramDescription,
    'Get app updates, follow development, and share feedback.'
  );

  // Removed from main Settings page
  assert.equal(settingsJs.includes('SUPPORT_COPY'), false);
  assert.equal(settingsJs.includes('support-row'), false);
  assert.equal(settingsJs.includes('card--settings-support'), false);

  // Present as the last option in openMoreSheet after Data & Local Backup
  const backupIdx = appShellJs.indexOf('Data & Local Backup');
  const supportIdx = appShellJs.indexOf('openSupportSheet(', backupIdx);
  const openSheetIdx = appShellJs.indexOf("title: 'Explore LifeOS'", backupIdx);
  assert.ok(backupIdx > -1 && supportIdx > backupIdx && supportIdx < openSheetIdx);

  const combined = `${communityJs}\n${modalJs}\n${supportSheetJs}\n${settingsJs}`;
  for (const forbidden of [/\bdonat(e|ion|ions)\b/i, /\bupi\b/i, /\bqr\s*code\b/i, /\brazorpay\b/i, /\bpaypal\b/i, /\bpatreon\b/i]) {
    assert.doesNotMatch(combined, forbidden);
  }
});

test('popup, Telegram icon, glass fallback, light/dark, reduced-motion and shell trigger are wired cleanly', () => {
  assert.match(iconJs, /telegram:/);
  assert.match(modalJs, /role:\s*'dialog'/);
  assert.match(modalJs, /'aria-modal':\s*'true'/);
  assert.match(modalJs, /whats-new__close/);
  assert.match(modalJs, /target:\s*'_blank'/);
  assert.match(modalJs, /rel:\s*'noopener noreferrer'/);
  assert.match(modalJs, /isUserInteractionActive/);
  assert.match(appShellJs, /maybeShowWhatsNew/);

  assert.match(componentsCss, /\.whats-new-panel\s*\{[\s\S]*background:/);
  assert.match(componentsCss, /@supports\s*\(\(backdrop-filter:\s*blur\(1px\)\)[\s\S]*\.whats-new-panel[\s\S]*backdrop-filter:\s*blur\(/);
  assert.match(componentsCss, /\[data-theme='light'\]\s*\.whats-new-panel/);
  assert.match(componentsCss, /@media\s*\(max-width:\s*360px\)[\s\S]*\.whats-new-backdrop/);
  assert.match(componentsCss, /\[data-reduced-motion='true'\]\s*\.whats-new-panel/);
});
