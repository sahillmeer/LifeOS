/**
 * LifeOS IndexedDB Schema & Migrations
 *
 * Each version increment adds stores or indexes without destroying existing user data.
 * External contributors adding a new module should increment DB_VERSION and add
 * a corresponding migration step in `MIGRATIONS`.
 */

export const DB_NAME = 'lifeos_db';
export const DB_VERSION = 6;

/**
 * Canonical list of IndexedDB object stores included in local backups.
 * @type {readonly string[]}
 */
export const STORE_NAMES = Object.freeze([
  'meta',
  'settings',
  'tasks',
  'habits',
  'habit_logs',
  'study_subjects',
  'study_sessions',
  'goals',
  'goal_milestones',
  'notes',
  'daily_plans',
  'goal_links',
]);

/**
 * @typedef {Object} MigrationContext
 * @property {IDBDatabase} db
 * @property {IDBTransaction} transaction
 */

/**
 * Ordered schema migration functions keyed by target version.
 * @type {Record<number, (ctx: MigrationContext) => void>}
 */
export const MIGRATIONS = {
  1({ db }) {
    if (!db.objectStoreNames.contains('meta')) {
      db.createObjectStore('meta', { keyPath: 'key' });
    }

    if (!db.objectStoreNames.contains('settings')) {
      db.createObjectStore('settings', { keyPath: 'key' });
    }

    if (!db.objectStoreNames.contains('tasks')) {
      const tasks = db.createObjectStore('tasks', { keyPath: 'id' });
      tasks.createIndex('status', 'status', { unique: false });
      tasks.createIndex('dueDate', 'dueDate', { unique: false });
      tasks.createIndex('updatedAt', 'updatedAt', { unique: false });
    }

    if (!db.objectStoreNames.contains('habits')) {
      const habits = db.createObjectStore('habits', { keyPath: 'id' });
      habits.createIndex('archived', 'archived', { unique: false });
      habits.createIndex('updatedAt', 'updatedAt', { unique: false });
    }

    if (!db.objectStoreNames.contains('habit_logs')) {
      const habitLogs = db.createObjectStore('habit_logs', { keyPath: 'id' });
      habitLogs.createIndex('habitId', 'habitId', { unique: false });
      habitLogs.createIndex('date', 'date', { unique: false });
      habitLogs.createIndex('habit_date', ['habitId', 'date'], { unique: true });
    }

    if (!db.objectStoreNames.contains('study_sessions')) {
      const study = db.createObjectStore('study_sessions', { keyPath: 'id' });
      study.createIndex('date', 'date', { unique: false });
      study.createIndex('subject', 'subject', { unique: false });
      study.createIndex('startedAt', 'startedAt', { unique: false });
    }

    if (!db.objectStoreNames.contains('goals')) {
      const goals = db.createObjectStore('goals', { keyPath: 'id' });
      goals.createIndex('status', 'status', { unique: false });
      goals.createIndex('targetDate', 'targetDate', { unique: false });
    }

    if (!db.objectStoreNames.contains('notes')) {
      const notes = db.createObjectStore('notes', { keyPath: 'id' });
      notes.createIndex('kind', 'kind', { unique: false });
      notes.createIndex('date', 'date', { unique: false });
      notes.createIndex('updatedAt', 'updatedAt', { unique: false });
    }
  },
  2({ db, transaction }) {
    if (!db.objectStoreNames.contains('study_subjects')) {
      const subjects = db.createObjectStore('study_subjects', { keyPath: 'id' });
      subjects.createIndex('archived', 'archived', { unique: false });
      subjects.createIndex('updatedAt', 'updatedAt', { unique: false });
    }

    if (db.objectStoreNames.contains('study_sessions') && transaction) {
      const sessions = transaction.objectStore('study_sessions');
      if (!sessions.indexNames?.contains('subjectId')) {
        sessions.createIndex('subjectId', 'subjectId', { unique: false });
      }
    }
  },
  3({ db, transaction }) {
    if (!db.objectStoreNames.contains('goal_milestones')) {
      const milestones = db.createObjectStore('goal_milestones', { keyPath: 'id' });
      milestones.createIndex('goalId', 'goalId', { unique: false });
      milestones.createIndex('completed', 'completed', { unique: false });
      milestones.createIndex('updatedAt', 'updatedAt', { unique: false });
    }

    if (db.objectStoreNames.contains('goals') && transaction) {
      const goals = transaction.objectStore('goals');
      if (!goals.indexNames?.contains('category')) {
        goals.createIndex('category', 'category', { unique: false });
      }
      if (!goals.indexNames?.contains('updatedAt')) {
        goals.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    }
  },
  4({ db, transaction }) {
    if (db.objectStoreNames.contains('notes') && transaction) {
      const notes = transaction.objectStore('notes');
      if (!notes.indexNames?.contains('createdAt')) {
        notes.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!notes.indexNames?.contains('pinned')) {
        notes.createIndex('pinned', 'pinned', { unique: false });
      }
    }
  },
  5({ db }) {
    if (!db.objectStoreNames.contains('daily_plans')) {
      const plans = db.createObjectStore('daily_plans', { keyPath: 'id' });
      plans.createIndex('date', 'date', { unique: true });
      plans.createIndex('updatedAt', 'updatedAt', { unique: false });
    }
  },
  6({ db }) {
    if (!db.objectStoreNames.contains('goal_links')) {
      const links = db.createObjectStore('goal_links', { keyPath: 'id' });
      links.createIndex('goalId', 'goalId', { unique: false });
      links.createIndex('item_ref', ['itemType', 'itemId'], { unique: false });
      links.createIndex('goal_item', ['goalId', 'itemType', 'itemId'], { unique: true });
    }
  },
};

/**
 * Applies all pending schema migrations between `oldVersion` and `newVersion`.
 *
 * @param {IDBDatabase} db
 * @param {IDBTransaction} transaction
 * @param {number} oldVersion
 * @param {number} newVersion
 */
export function applyMigrations(db, transaction, oldVersion, newVersion) {
  for (let version = oldVersion + 1; version <= newVersion; version += 1) {
    const migrate = MIGRATIONS[version];
    if (typeof migrate === 'function') {
      migrate({ db, transaction });
    }
  }
}
