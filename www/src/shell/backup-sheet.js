/**
 * LifeOS Core Local Backup & Restore Sheet
 *
 * Provides one-tap JSON export and validated restore directly from
 * the application shell so user data remains portable and private.
 */

import {
  exportBackupPayload,
  validateBackupPayload,
  restoreBackupPayload,
  downloadBackupJson,
  readBackupFile,
} from '../core/backup.js';
import { createEl } from '../shared/utils/dom.js';
import { formatCount } from '../shared/utils/format.js';
import { createIcon } from '../shared/ui/icon.js';
import { openBottomSheet } from '../shared/ui/bottom-sheet.js';
import { openConfirmDialog } from '../shared/ui/dialog.js';
import { showToast } from '../shared/ui/toast.js';

/**
 * Maps an export result to an accurate, non-overclaiming status toast.
 *
 * @param {{ method?: string, cancelled?: boolean } | null | undefined} result
 * @returns {{ message: string, variant: 'info' | 'success' }}
 */
export function getExportResultFeedback(result) {
  if (result?.cancelled) {
    return { message: 'Backup export canceled.', variant: 'info' };
  }
  if (result?.method === 'share') {
    return { message: 'Backup ready to share.', variant: 'success' };
  }
  return { message: 'JSON backup exported.', variant: 'success' };
}

/**
 * Creates a protected export button that prevents double-taps / Share re-entrancy
 * and restores its interactive state across success, cancellation, and failure.
 *
 * @param {Object} options
 * @param {ReturnType<import('../core/db.js').createDatabaseClient>} options.db
 * @param {string} [options.label='Export JSON Backup']
 * @param {string} [options.busyLabel='Preparing backup...']
 * @param {typeof exportBackupPayload} [options.exportFn=exportBackupPayload]
 * @param {typeof downloadBackupJson} [options.downloadFn=downloadBackupJson]
 * @param {typeof showToast} [options.notify=showToast]
 */
export function createBackupExportButton({
  db,
  label = 'Export JSON Backup',
  busyLabel = 'Preparing backup...',
  exportFn = exportBackupPayload,
  downloadFn = downloadBackupJson,
  notify = showToast,
}) {
  let inFlight = false;
  const labelEl = createEl('span', { text: label });

  const button = createEl(
    'button',
    {
      type: 'button',
      className: 'btn btn--primary btn--block',
      onClick: async () => {
        if (inFlight || button.disabled) {
          return;
        }
        inFlight = true;
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        labelEl.textContent = busyLabel;

        try {
          const payload = await exportFn(db);
          const result = await downloadFn(payload);
          notify(getExportResultFeedback(result));
        } catch (err) {
          notify({
            message: err instanceof Error ? err.message : 'Failed to export backup.',
            variant: 'error',
          });
        } finally {
          inFlight = false;
          button.disabled = false;
          button.removeAttribute('aria-busy');
          labelEl.textContent = label;
        }
      },
    },
    [createIcon('download', 18), labelEl]
  );

  return button;
}

/**
 * Opens the core Data & Local Backup bottom sheet.
 *
 * @param {Object} ctx
 * @param {ReturnType<import('../core/db.js').createDatabaseClient>} ctx.db
 * @param {(handler: () => boolean) => () => void} ctx.pushBackInterceptor
 */
export async function openBackupSheet({ db, pushBackInterceptor }) {
  const stats = await db.getStats();
  const totalRecords = Object.values(stats).reduce((sum, count) => sum + count, 0);
  const storeCount = Object.keys(stats).length;

  const formatStorageSummary = (stores, records) =>
    `${formatCount(stores, 'local store')} initialized · ${formatCount(records, 'stored record')}`;

  const statsLabel = createEl('p', {
    className: 't-caption',
    text: formatStorageSummary(storeCount, totalRecords),
  });

  const summaryCard = createEl('div', { className: 'card card--elevated stack-xs' }, [
    createEl('div', { className: 'row-between' }, [
      createEl('span', { className: 't-heading', text: 'On-Device Storage' }),
      createEl('span', { className: 'badge badge--success', text: '100% Local' }),
    ]),
    statsLabel,
    createEl('p', {
      className: 't-micro',
      text: 'All LifeOS data resides exclusively in your device IndexedDB. Export regularly to keep an offline JSON snapshot.',
    }),
  ]);

  const fileInput = createEl('input', {
    type: 'file',
    accept: 'application/json,.json',
    className: 'sr-only',
    'aria-label': 'Select LifeOS JSON backup file',
  });

  const exportBtn = createBackupExportButton({
    db,
    label: 'Export JSON Backup',
  });

  const importBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'btn btn--secondary btn--block',
      onClick: () => fileInput.click(),
    },
    [createIcon('upload', 18), 'Restore from JSON File']
  );

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;

    try {
      const parsed = await readBackupFile(file);
      const check = validateBackupPayload(parsed);

      if (!check.valid) {
        showToast({ message: check.errors[0] || 'Invalid backup file.', variant: 'error' });
        return;
      }

      const exportedAt = typeof parsed.exportedAt === 'string'
        ? parsed.exportedAt.slice(0, 10)
        : 'unknown date';

      const confirmed = await openConfirmDialog({
        title: 'Restore Local Backup?',
        message: `This will replace current device data with ${check.summary.totalRecords} records exported on ${exportedAt}.`,
        confirmLabel: 'Restore Data',
        cancelLabel: 'Cancel',
        danger: true,
        pushBackInterceptor,
      });

      if (!confirmed) return;

      const summary = await restoreBackupPayload(db, parsed, { mode: 'replace' });
      statsLabel.textContent = formatStorageSummary(storeCount, summary.totalRecords);
      showToast({
        message: `Restored ${formatCount(summary.totalRecords, 'record')} from backup.`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Could not restore backup.',
        variant: 'error',
      });
    }
  });

  openBottomSheet({
    title: 'Data & Local Backup',
    pushBackInterceptor,
    content: [
      summaryCard,
      createEl('div', { className: 'stack-sm' }, [exportBtn, importBtn, fileInput]),
    ],
  });
}
