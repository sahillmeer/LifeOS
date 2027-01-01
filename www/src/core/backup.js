/**
 * LifeOS Local JSON Backup & Restoration
 *
 * Core privacy-first portability module. Exports all IndexedDB object stores
 * into a versioned JSON document and validates payloads before restoring.
 */

import { DB_VERSION, STORE_NAMES } from './migrations.js';
import { eventBus } from './event-bus.js';
import { isNativePlatform, shareCacheFile } from './platform.js';
import { toLocalDateKey } from '../shared/utils/date.js';

export const BACKUP_FORMAT = 'lifeos.backup';
export const BACKUP_SCHEMA_VERSION = 1;
export const APP_VERSION = '0.2.0';

/**
 * @typedef {Object} LifeOSBackupPayload
 * @property {string} format
 * @property {number} schemaVersion
 * @property {number} dbVersion
 * @property {string} appVersion
 * @property {string} exportedAt
 * @property {Record<string, unknown[]>} stores
 */

/**
 * Exports all local IndexedDB stores into a portable backup payload.
 *
 * @param {ReturnType<import('./db.js').createDatabaseClient>} dbClient
 * @returns {Promise<LifeOSBackupPayload>}
 */
export async function exportBackupPayload(dbClient) {
  /** @type {Record<string, unknown[]>} */
  const stores = {};

  for (const storeName of STORE_NAMES) {
    stores[storeName] = await dbClient.getAll(storeName);
  }

  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    dbVersion: DB_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    stores,
  };
}

/**
 * Validates an untrusted JSON backup object before modifying IndexedDB.
 *
 * @param {unknown} raw
 * @returns {{ valid: boolean, errors: string[], summary: { totalRecords: number, storeCounts: Record<string, number> } }}
 */
export function validateBackupPayload(raw) {
  /** @type {string[]} */
  const errors = [];
  /** @type {Record<string, number>} */
  const storeCounts = {};
  let totalRecords = 0;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      valid: false,
      errors: ['Backup file must contain a JSON object.'],
      summary: { totalRecords: 0, storeCounts },
    };
  }

  const payload = /** @type {Record<string, any>} */ (raw);

  if (payload.format !== BACKUP_FORMAT) {
    errors.push(`Unsupported backup format "${String(payload.format ?? 'missing')}".`);
  }

  if (
    typeof payload.schemaVersion !== 'number' ||
    !Number.isInteger(payload.schemaVersion) ||
    payload.schemaVersion < 1 ||
    payload.schemaVersion > BACKUP_SCHEMA_VERSION
  ) {
    errors.push(
      `Unsupported backup schema version "${String(payload.schemaVersion ?? 'missing')}".`
    );
  }

  if (!payload.stores || typeof payload.stores !== 'object' || Array.isArray(payload.stores)) {
    errors.push('Backup payload is missing a valid "stores" map.');
  } else {
    for (const storeName of Object.keys(payload.stores)) {
      if (!STORE_NAMES.includes(storeName)) {
        errors.push(`Unknown object store "${storeName}" in backup.`);
        continue;
      }
      const records = payload.stores[storeName];
      if (!Array.isArray(records)) {
        errors.push(`Store "${storeName}" must be an array of records.`);
        continue;
      }
      const keyField = storeName === 'meta' || storeName === 'settings' ? 'key' : 'id';
      const invalidIndex = records.findIndex(
        (item) => !item || typeof item !== 'object' || !item[keyField]
      );
      if (invalidIndex !== -1) {
        errors.push(
          `Store "${storeName}" contains a record at index ${invalidIndex} missing "${keyField}".`
        );
        continue;
      }

      if (storeName === 'notes') {
        const seenJournalDates = new Set();
        let noteValidationFailed = false;
        for (let i = 0; i < records.length; i += 1) {
          const item = /** @type {Record<string, any>} */ (records[i]);
          if (item.kind !== undefined && item.kind !== 'note' && item.kind !== 'journal') {
            errors.push(`Store "notes" record at index ${i} has invalid kind "${String(item.kind)}".`);
            noteValidationFailed = true;
            break;
          }
          if (item.kind === 'journal') {
            if (typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) {
              errors.push(`Journal entry at index ${i} is missing a valid YYYY-MM-DD date.`);
              noteValidationFailed = true;
              break;
            }
            if (seenJournalDates.has(item.date)) {
              errors.push(`Backup contains duplicate journal entries for date "${item.date}".`);
              noteValidationFailed = true;
              break;
            }
            seenJournalDates.add(item.date);
          }
        }
        if (noteValidationFailed) continue;
      }

      if (storeName === 'daily_plans') {
        const seenPlanDates = new Set();
        const validTypes = new Set(['task', 'habit', 'goal']);
        let planValidationFailed = false;
        for (let i = 0; i < records.length; i += 1) {
          const item = /** @type {Record<string, any>} */ (records[i]);
          if (typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) {
            errors.push(`Daily plan at index ${i} is missing a valid YYYY-MM-DD date.`);
            planValidationFailed = true;
            break;
          }
          if (seenPlanDates.has(item.date)) {
            errors.push(`Backup contains duplicate daily plans for date "${item.date}".`);
            planValidationFailed = true;
            break;
          }
          seenPlanDates.add(item.date);

          if (!Array.isArray(item.items)) {
            errors.push(`Daily plan for "${item.date}" must include an "items" array.`);
            planValidationFailed = true;
            break;
          }
          if (item.items.length > 3) {
            errors.push(`Daily plan for "${item.date}" exceeds the maximum of 3 priorities.`);
            planValidationFailed = true;
            break;
          }

          const seenRefs = new Set();
          for (let j = 0; j < item.items.length; j += 1) {
            const ref = item.items[j];
            if (
              !ref ||
              typeof ref !== 'object' ||
              !validTypes.has(ref.type) ||
              typeof ref.itemId !== 'string' ||
              !ref.itemId.trim()
            ) {
              errors.push(`Daily plan for "${item.date}" has an invalid priority reference at index ${j}.`);
              planValidationFailed = true;
              break;
            }
            const refKey = `${ref.type}:${ref.itemId}`;
            if (seenRefs.has(refKey)) {
              errors.push(`Daily plan for "${item.date}" contains duplicate reference "${refKey}".`);
              planValidationFailed = true;
              break;
            }
            seenRefs.add(refKey);
          }
          if (planValidationFailed) break;
        }
        if (planValidationFailed) continue;
      }

      if (storeName === 'goals') {
        const validSources = new Set(['manual', 'milestones', 'tasks', 'habits', 'study']);
        let goalValidationFailed = false;
        for (let i = 0; i < records.length; i += 1) {
          const item = /** @type {Record<string, any>} */ (records[i]);
          if (item.progressSource !== undefined && !validSources.has(item.progressSource)) {
            errors.push(`Store "goals" record at index ${i} has invalid progressSource "${String(item.progressSource)}".`);
            goalValidationFailed = true;
            break;
          }
          if (
            item.targetStudyMinutes !== undefined &&
            item.targetStudyMinutes !== null &&
            (typeof item.targetStudyMinutes !== 'number' ||
              !Number.isFinite(item.targetStudyMinutes) ||
              item.targetStudyMinutes <= 0)
          ) {
            errors.push(`Store "goals" record at index ${i} has invalid targetStudyMinutes.`);
            goalValidationFailed = true;
            break;
          }
          if (
            item.includePreGoalStudySessions !== undefined &&
            typeof item.includePreGoalStudySessions !== 'boolean'
          ) {
            errors.push(`Store "goals" record at index ${i} has invalid includePreGoalStudySessions flag.`);
            goalValidationFailed = true;
            break;
          }
        }
        if (goalValidationFailed) continue;
      }

      if (storeName === 'goal_links') {
        const validItemTypes = new Set(['task', 'habit', 'study_session']);
        const seenTuples = new Set();
        let linkValidationFailed = false;
        for (let i = 0; i < records.length; i += 1) {
          const item = /** @type {Record<string, any>} */ (records[i]);
          if (typeof item.goalId !== 'string' || !item.goalId.trim()) {
            errors.push(`Goal link at index ${i} is missing a valid goalId.`);
            linkValidationFailed = true;
            break;
          }
          if (!validItemTypes.has(item.itemType)) {
            errors.push(`Goal link at index ${i} has invalid itemType "${String(item.itemType)}".`);
            linkValidationFailed = true;
            break;
          }
          if (typeof item.itemId !== 'string' || !item.itemId.trim()) {
            errors.push(`Goal link at index ${i} is missing a valid itemId.`);
            linkValidationFailed = true;
            break;
          }
          const tupleKey = `${item.goalId}::${item.itemType}::${item.itemId}`;
          if (seenTuples.has(tupleKey)) {
            errors.push(`Backup contains duplicate goal link for "${tupleKey}".`);
            linkValidationFailed = true;
            break;
          }
          seenTuples.add(tupleKey);
        }
        if (linkValidationFailed) continue;
      }

      storeCounts[storeName] = records.length;
      totalRecords += records.length;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    summary: { totalRecords, storeCounts },
  };
}

/**
 * Restores a validated backup payload into IndexedDB inside a single transaction.
 *
 * @param {ReturnType<import('./db.js').createDatabaseClient>} dbClient
 * @param {unknown} rawPayload
 * @param {Object} [options]
 * @param {'replace' | 'merge'} [options.mode='replace']
 * @returns {Promise<{ totalRecords: number, storeCounts: Record<string, number> }>}
 */
export async function restoreBackupPayload(dbClient, rawPayload, options = {}) {
  const mode = options.mode ?? 'replace';
  const validation = validateBackupPayload(rawPayload);

  if (!validation.valid) {
    throw new Error(validation.errors.join(' '));
  }

  const payload = /** @type {LifeOSBackupPayload} */ (rawPayload);
  const storesToTouch = mode === 'replace'
    ? [...STORE_NAMES]
    : Object.keys(payload.stores).filter((name) => STORE_NAMES.includes(name));

  const existingPlanIdsByDate = new Map();
  if (mode === 'merge' && storesToTouch.includes('daily_plans')) {
    const existingPlans = await dbClient.getAll('daily_plans');
    for (const plan of existingPlans) {
      if (plan?.date && plan?.id) {
        existingPlanIdsByDate.set(plan.date, plan.id);
      }
    }
  }

  const existingLinkIdsByTuple = new Map();
  if (mode === 'merge' && storesToTouch.includes('goal_links')) {
    const existingLinks = await dbClient.getAll('goal_links');
    for (const link of existingLinks) {
      if (link?.goalId && link?.itemType && link?.itemId && link?.id) {
        existingLinkIdsByTuple.set(`${link.goalId}::${link.itemType}::${link.itemId}`, link.id);
      }
    }
  }

  if (storesToTouch.length > 0) {
    await dbClient.withTransaction(storesToTouch, 'readwrite', (tx) => {
      for (const storeName of storesToTouch) {
        const store = tx.objectStore(storeName);
        if (mode === 'replace') {
          store.clear();
        }
        const records = payload.stores[storeName] ?? [];
        for (const record of records) {
          if (mode === 'merge' && storeName === 'daily_plans') {
            const plan = /** @type {Record<string, any>} */ (record);
            const existingId = existingPlanIdsByDate.get(plan.date);
            if (existingId && existingId !== plan.id) {
              store.delete(existingId);
            }
          } else if (mode === 'merge' && storeName === 'goal_links') {
            const link = /** @type {Record<string, any>} */ (record);
            const tupleKey = `${link.goalId}::${link.itemType}::${link.itemId}`;
            const existingId = existingLinkIdsByTuple.get(tupleKey);
            if (existingId && existingId !== link.id) {
              store.delete(existingId);
            }
          }
          store.put(record);
        }
      }
    });
  }

  eventBus.emit('backup:restored', {
    mode,
    summary: validation.summary,
  });

  return validation.summary;
}

/**
 * Generates a sensible, local-date backup filename.
 * Includes `-HHMMSS` when `includeTime` is true (used on native Android to avoid cache collisions).
 *
 * @param {Date} [date=new Date()]
 * @param {Object} [options]
 * @param {boolean} [options.includeTime=false]
 * @returns {string}
 */
export function createBackupFilename(date = new Date(), { includeTime = false } = {}) {
  const base = `lifeos-backup-${toLocalDateKey(date)}`;
  if (!includeTime) {
    return `${base}.json`;
  }
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${base}-${hours}${minutes}${seconds}.json`;
}

/**
 * Exports a backup payload either via native Capacitor Filesystem + Share
 * on Android/iOS, or via Blob download in Browser/PWA environments.
 *
 * @param {LifeOSBackupPayload} payload
 * @param {string} [filename]
 * @param {Object} [options]
 * @param {any} [options.cap=globalThis.Capacitor]
 * @returns {Promise<{ method: 'share' | 'download', filename: string, cancelled: boolean, uri?: string, activityType?: string }>}
 */
export async function downloadBackupJson(payload, filename, options = {}) {
  const cap = options.cap ?? globalThis.Capacitor;
  const native = isNativePlatform(cap);
  const name = filename ?? createBackupFilename(new Date(), { includeTime: native });
  const json = JSON.stringify(payload, null, 2);

  if (native) {
    return shareCacheFile(
      {
        filename: name,
        data: json,
        title: 'LifeOS Backup',
        dialogTitle: 'Export LifeOS Backup',
      },
      cap
    );
  }

  if (typeof document === 'undefined' || typeof Blob === 'undefined') {
    throw new Error('Browser file download APIs are unavailable.');
  }

  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { method: 'download', filename: name, cancelled: false };
}

/**
 * Reads and parses a user-selected JSON backup file.
 * @param {File} file
 * @returns {Promise<unknown>}
 */
export async function readBackupFile(file) {
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
}
