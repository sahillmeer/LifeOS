/**
 * LifeOS Notes & Daily Journal Domain Service
 *
 * Manages offline notes, single-entry-per-date local-timezone daily journals,
 * pinning, tag filtering, full-text search, sorting, and IndexedDB persistence.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import { parseLocalDateKey, toLocalDateKey } from '../../shared/utils/date.js';
import { generateId } from '../../shared/utils/id.js';

export const NOTE_DEFAULT_TAGS = Object.freeze([
  'Personal',
  'Work',
  'Study',
  'Ideas',
  'Reference',
]);

/**
 * @typedef {Object} NoteRecord
 * @property {string} id
 * @property {'note' | 'journal'} kind
 * @property {string} title
 * @property {string} body
 * @property {string[]} tags
 * @property {boolean} pinned
 * @property {string} date - Local YYYY-MM-DD (required for journal entries)
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Normalizes a comma-separated string or array into unique trimmed tags.
 * @param {string | string[] | undefined} raw
 * @returns {string[]}
 */
export function normalizeTags(raw) {
  const parts = Array.isArray(raw)
    ? raw
    : String(raw ?? '')
        .split(',')
        .map((s) => s.trim());

  /** @type {string[]} */
  const result = [];
  const seen = new Set();
  for (const item of parts) {
    const clean = String(item ?? '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    result.push(clean);
  }
  return result;
}

/**
 * Validates and normalizes regular note input.
 * @param {Partial<NoteRecord> & { tags?: string | string[] }} input
 */
export function normalizeNoteInput(input) {
  const title = String(input?.title ?? '').trim();
  const body = String(input?.body ?? '').trimEnd();

  if (!title && !body.trim()) {
    throw new Error('Note title or content is required.');
  }

  return {
    title: title || 'Untitled Note',
    body,
    tags: normalizeTags(input?.tags),
    pinned: Boolean(input?.pinned),
  };
}

/**
 * Validates and normalizes a daily journal entry bound to a local `YYYY-MM-DD` date.
 * @param {Partial<NoteRecord> & { tags?: string | string[] }} input
 */
export function normalizeJournalInput(input) {
  const date = String(input?.date ?? toLocalDateKey()).trim();
  // Validates YYYY-MM-DD format strictly via parseLocalDateKey
  parseLocalDateKey(date);

  const title = String(input?.title ?? '').trim();
  const body = String(input?.body ?? '').trimEnd();

  if (!title && !body.trim()) {
    throw new Error('Write something in your journal entry before saving.');
  }

  return {
    date,
    title,
    body,
    tags: normalizeTags(input?.tags),
    pinned: Boolean(input?.pinned),
  };
}

/**
 * Generates the canonical deterministic ID for a local journal date.
 * @param {string} dateKey
 * @returns {string}
 */
export function getJournalEntryId(dateKey) {
  return `journal_${dateKey}`;
}

/**
 * Filters, searches, and sorts regular notes with pinned notes always first.
 *
 * @param {NoteRecord[]} records
 * @param {Object} [options]
 * @param {string} [options.search='']
 * @param {string} [options.tag='all']
 * @param {'updatedAt' | 'createdAt' | 'title'} [options.sortBy='updatedAt']
 * @returns {NoteRecord[]}
 */
export function queryNotes(records, options = {}) {
  const { search = '', tag = 'all', sortBy = 'updatedAt' } = options;
  const q = search.trim().toLowerCase();

  const filtered = records.filter((rec) => {
    if ((rec.kind ?? 'note') !== 'note') return false;

    if (tag !== 'all') {
      const hasTag = (rec.tags ?? []).some((t) => t.toLowerCase() === tag.toLowerCase());
      if (!hasTag) return false;
    }

    if (q) {
      const tagText = (rec.tags ?? []).join(' ');
      const haystack = `${rec.title ?? ''} ${rec.body ?? ''} ${tagText}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }

    if (sortBy === 'createdAt') {
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    }
    if (sortBy === 'title') {
      const cmp = (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
      if (cmp !== 0) return cmp;
    }

    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

/**
 * Collects all distinct tags across regular notes plus defaults.
 * @param {NoteRecord[]} records
 * @returns {string[]}
 */
export function collectNoteTags(records) {
  const seen = new Map();
  for (const tag of NOTE_DEFAULT_TAGS) {
    seen.set(tag.toLowerCase(), tag);
  }
  for (const rec of records) {
    if ((rec.kind ?? 'note') !== 'note') continue;
    for (const tag of rec.tags ?? []) {
      const lower = tag.toLowerCase();
      if (!seen.has(lower)) seen.set(lower, tag);
    }
  }
  return Array.from(seen.values());
}

/**
 * Returns deduplicated journal entries sorted newest date first.
 * @param {NoteRecord[]} records
 * @returns {NoteRecord[]}
 */
export function queryJournalEntries(records) {
  /** @type {Map<string, NoteRecord>} */
  const byDate = new Map();
  for (const rec of records) {
    if (rec.kind !== 'journal' || !rec.date) continue;
    const prev = byDate.get(rec.date);
    if (!prev || (rec.updatedAt || '') > (prev.updatedAt || '')) {
      byDate.set(rec.date, rec);
    }
  }
  return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Builds a calendar month grid (Sunday–Saturday) for the Journal view.
 *
 * @param {number} year
 * @param {number} monthIndex - 0..11
 * @param {Set<string>} journalDatesSet
 * @param {string} selectedDateKey
 * @param {string} [todayKey=toLocalDateKey()]
 * @param {number} [weekStartDay=0] - 0=Sun, 1=Mon
 */
export function buildJournalMonthGrid(
  year,
  monthIndex,
  journalDatesSet,
  selectedDateKey,
  todayKey = toLocalDateKey(),
  weekStartDay = 0
) {
  const firstDay = new Date(year, monthIndex, 1);
  const leadingBlanks = (firstDay.getDay() - weekStartDay + 7) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  const monthLabel = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
  }).format(firstDay);

  /** @type {Array<{ blank: boolean, dateKey?: string, dayNumber?: number, hasEntry?: boolean, isToday?: boolean, isSelected?: boolean }>} */
  const cells = [];

  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({ blank: true });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = toLocalDateKey(new Date(year, monthIndex, day));
    cells.push({
      blank: false,
      dateKey,
      dayNumber: day,
      hasEntry: journalDatesSet.has(dateKey),
      isToday: dateKey === todayKey,
      isSelected: dateKey === selectedDateKey,
    });
  }

  return {
    year,
    monthIndex,
    monthLabel,
    cells,
  };
}

/**
 * Creates a Notes & Journal service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createNotesService(dbClient = defaultDb, bus = defaultBus) {
  /** @returns {Promise<NoteRecord[]>} */
  async function listAll() {
    return dbClient.getAll('notes');
  }

  /** @returns {Promise<NoteRecord | undefined>} */
  async function getById(id) {
    return dbClient.getById('notes', id);
  }

  /**
   * Retrieves the single journal entry for a local `YYYY-MM-DD` date, if any.
   * @param {string} dateKey
   * @returns {Promise<NoteRecord | null>}
   */
  async function getJournalByDate(dateKey) {
    parseLocalDateKey(dateKey);
    const byDate = await dbClient.queryByIndex('notes', 'date', dateKey);
    const match = byDate.find((r) => r.kind === 'journal');
    if (match) return match;
    const direct = await dbClient.getById('notes', getJournalEntryId(dateKey));
    return direct && direct.kind === 'journal' ? direct : null;
  }

  /**
   * Creates a new standalone note (`kind: 'note'`).
   * @param {Partial<NoteRecord> & { tags?: string | string[] }} input
   * @returns {Promise<NoteRecord>}
   */
  async function createNote(input) {
    const normalized = normalizeNoteInput(input);
    const now = new Date().toISOString();
    /** @type {NoteRecord} */
    const record = {
      id: generateId('note'),
      kind: 'note',
      ...normalized,
      date: toLocalDateKey(),
      createdAt: now,
      updatedAt: now,
    };
    await dbClient.put('notes', record);
    bus.emit('notes:changed', { action: 'note:create', note: record });
    return record;
  }

  /**
   * Updates an existing note (`kind: 'note'`).
   * @param {string} id
   * @param {Partial<NoteRecord> & { tags?: string | string[] }} patch
   * @returns {Promise<NoteRecord>}
   */
  async function updateNote(id, patch) {
    const existing = await dbClient.getById('notes', id);
    if (!existing) throw new Error('Note not found.');

    const normalized = normalizeNoteInput({ ...existing, ...patch });
    /** @type {NoteRecord} */
    const updated = {
      ...existing,
      ...normalized,
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('notes', updated);
    bus.emit('notes:changed', { action: 'note:update', note: updated });
    return updated;
  }

  /**
   * Toggles pinned status on a note.
   * @param {string} id
   * @returns {Promise<NoteRecord>}
   */
  async function togglePin(id) {
    const existing = await dbClient.getById('notes', id);
    if (!existing) throw new Error('Note not found.');
    const updated = {
      ...existing,
      pinned: !existing.pinned,
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('notes', updated);
    bus.emit('notes:changed', { action: 'note:pin', note: updated });
    return updated;
  }

  /**
   * Creates or updates the single daily journal entry for `input.date`.
   * Guarantees no duplicate entries are created for the same local date.
   *
   * @param {Partial<NoteRecord> & { tags?: string | string[] }} input
   * @returns {Promise<NoteRecord>}
   */
  async function saveJournalEntry(input) {
    const normalized = normalizeJournalInput(input);
    const existingMatches = (await dbClient.queryByIndex('notes', 'date', normalized.date)).filter(
      (r) => r.kind === 'journal'
    );
    const canonicalId = getJournalEntryId(normalized.date);
    const existing = existingMatches[0] ?? (await dbClient.getById('notes', canonicalId));
    const now = new Date().toISOString();

    /** @type {NoteRecord} */
    const record = {
      id: existing?.id ?? canonicalId,
      kind: 'journal',
      title: normalized.title,
      body: normalized.body,
      tags: normalized.tags,
      pinned: false,
      date: normalized.date,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    // Deduplicate if any extra legacy records existed for the same journal date
    await dbClient.withTransaction('notes', 'readwrite', (tx) => {
      const store = tx.objectStore('notes');
      for (const extra of existingMatches) {
        if (extra.id !== record.id) {
          store.delete(extra.id);
        }
      }
      store.put(record);
    });

    bus.emit('notes:changed', { action: 'journal:save', note: record });
    return record;
  }

  /**
   * Deletes a note or journal entry by ID.
   * @param {string} id
   */
  async function deleteRecord(id) {
    await dbClient.deleteById('notes', id);
    bus.emit('notes:changed', { action: 'delete', id });
  }

  return {
    listAll,
    getById,
    getJournalByDate,
    createNote,
    updateNote,
    togglePin,
    saveJournalEntry,
    deleteRecord,
  };
}

export const notesService = createNotesService();
