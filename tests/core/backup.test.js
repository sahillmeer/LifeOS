import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  exportBackupPayload,
  validateBackupPayload,
  restoreBackupPayload,
} from '../../www/src/core/backup.js';
import { eventBus } from '../../www/src/core/event-bus.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('exports and validates a complete JSON backup payload', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_export' });

  await client.put('settings', { key: 'theme', value: 'dark' });
  await client.put('habits', {
    id: 'hab_1',
    name: 'Read 20 pages',
    archived: false,
    updatedAt: '2026-12-17T08:00:00Z',
  });

  const payload = await exportBackupPayload(client);
  assert.equal(payload.format, BACKUP_FORMAT);
  assert.equal(payload.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(payload.stores.settings.length, 1);
  assert.equal(payload.stores.habits.length, 1);

  const validation = validateBackupPayload(payload);
  assert.equal(validation.valid, true);
  assert.equal(validation.summary.totalRecords, 2);
});

test('rejects malformed or incompatible backup payloads', () => {
  assert.equal(validateBackupPayload(null).valid, false);
  assert.equal(validateBackupPayload({ format: 'other', schemaVersion: 1, stores: {} }).valid, false);
  assert.equal(
    validateBackupPayload({ format: BACKUP_FORMAT, schemaVersion: 99, stores: {} }).valid,
    false
  );
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: { unknown_store: [] },
    }).valid,
    false
  );
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: { tasks: [{ title: 'Missing id' }] },
    }).valid,
    false
  );
});

test('restores backup payload in replace mode and emits backup:restored', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_restore' });
  await client.put('tasks', { id: 'old_task', title: 'Stale task', status: 'todo' });

  let emittedEvent = null;
  const unsub = eventBus.once('backup:restored', (data) => {
    emittedEvent = data;
  });

  const backup = {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    dbVersion: 1,
    appVersion: '0.1.0',
    exportedAt: '2026-12-17T08:00:00Z',
    stores: {
      tasks: [{ id: 'new_task', title: 'Restored task', status: 'todo' }],
      settings: [{ key: 'theme', value: 'light' }],
    },
  };

  const summary = await restoreBackupPayload(client, backup, { mode: 'replace' });
  unsub();

  assert.equal(summary.totalRecords, 2);
  assert.equal(await client.getById('tasks', 'old_task'), undefined);
  assert.equal((await client.getById('tasks', 'new_task'))?.title, 'Restored task');
  assert.equal((await client.getById('settings', 'theme'))?.value, 'light');
  assert.equal(emittedEvent?.mode, 'replace');
});

test('restores backup payload in merge mode and handles empty stores map', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_merge' });
  await client.put('tasks', { id: 'existing_task', title: 'Keep me', status: 'todo' });

  const mergeBackup = {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    dbVersion: 1,
    appVersion: '0.1.0',
    exportedAt: '2026-12-17T08:00:00Z',
    stores: {
      tasks: [{ id: 'merged_task', title: 'Added task', status: 'done' }],
    },
  };

  const mergeSummary = await restoreBackupPayload(client, mergeBackup, { mode: 'merge' });
  assert.equal(mergeSummary.totalRecords, 1);
  assert.equal((await client.getById('tasks', 'existing_task'))?.title, 'Keep me');
  assert.equal((await client.getById('tasks', 'merged_task'))?.title, 'Added task');

  const emptySummary = await restoreBackupPayload(
    client,
    {
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      dbVersion: 1,
      appVersion: '0.1.0',
      exportedAt: '2026-12-17T08:00:00Z',
      stores: {},
    },
    { mode: 'merge' }
  );
  assert.equal(emptySummary.totalRecords, 0);
});

test('exports and restores Phase 2 tasks, habits, and habit_logs cleanly', async () => {
  const sourceDb = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p2_src' });
  await sourceDb.put('tasks', {
    id: 'task_p2',
    title: 'Prepare backup test',
    description: '',
    dueDate: '2026-12-17',
    priority: 'high',
    category: 'Work',
    status: 'todo',
    completedAt: null,
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-17T08:00:00Z',
  });
  await sourceDb.put('habits', {
    id: 'hab_p2',
    name: 'Stretch',
    description: '',
    scheduleType: 'weekdays',
    weekdays: [1, 3, 5],
    startDate: '2026-12-01',
    archived: false,
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  });
  await sourceDb.put('habit_logs', {
    id: 'hab_p2__2026-12-16',
    habitId: 'hab_p2',
    date: '2026-12-16',
    completedAt: '2026-12-16T20:00:00Z',
  });

  const payload = await exportBackupPayload(sourceDb);
  const validation = validateBackupPayload(payload);
  assert.equal(validation.valid, true);
  assert.equal(validation.summary.totalRecords, 3);

  const targetDb = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p2_dst' });
  const restored = await restoreBackupPayload(targetDb, payload, { mode: 'replace' });
  assert.equal(restored.totalRecords, 3);

  assert.equal((await targetDb.getById('tasks', 'task_p2'))?.priority, 'high');
  assert.deepEqual((await targetDb.getById('habits', 'hab_p2'))?.weekdays, [1, 3, 5]);
  assert.equal((await targetDb.queryByIndex('habit_logs', 'habit_date', ['hab_p2', '2026-12-16'])).length, 1);
});

test('exports and restores Phase 3 study_subjects and study_sessions and remains compatible with v1 backups', async () => {
  const src = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p3_study_src' });
  await src.put('study_subjects', {
    id: 'subj_1',
    name: 'Chemistry',
    color: '#34d399',
    topics: [{ id: 'top_1', name: 'Thermodynamics' }],
    archived: false,
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-17T08:00:00Z',
  });
  await src.put('study_sessions', {
    id: 'study_1',
    subjectId: 'subj_1',
    subject: 'Chemistry',
    topicId: 'top_1',
    topic: 'Thermodynamics',
    date: '2026-12-17',
    startedAt: '2026-12-17T08:00:00Z',
    endedAt: '2026-12-17T09:00:00Z',
    durationSeconds: 3600,
    notes: '',
    source: 'timer',
    createdAt: '2026-12-17T09:00:00Z',
    updatedAt: '2026-12-17T09:00:00Z',
  });

  const payload = await exportBackupPayload(src);
  assert.equal(validateBackupPayload(payload).valid, true);

  const dst = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p3_study_dst' });
  await restoreBackupPayload(dst, payload, { mode: 'replace' });
  assert.equal((await dst.getById('study_subjects', 'subj_1'))?.name, 'Chemistry');
  assert.equal((await dst.getById('study_sessions', 'study_1'))?.durationSeconds, 3600);

  // Legacy v1 backup without study_subjects key restores cleanly
  const legacyPayload = {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    dbVersion: 1,
    appVersion: '0.1.0',
    exportedAt: '2026-12-17T08:00:00Z',
    stores: {
      tasks: [{ id: 'legacy_t1', title: 'Legacy task', status: 'todo' }],
    },
  };
  assert.equal(validateBackupPayload(legacyPayload).valid, true);
  await restoreBackupPayload(dst, legacyPayload, { mode: 'replace' });
  assert.equal((await dst.getAll('study_subjects')).length, 0);
  assert.equal((await dst.getById('tasks', 'legacy_t1'))?.title, 'Legacy task');
});

test('exports and restores goals and goal_milestones together', async () => {
  const src = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p3_goals_src' });
  await src.put('goals', {
    id: 'goal_1',
    title: 'Master TypeScript',
    category: 'Career',
    startDate: '2026-12-01',
    targetDate: '2026-12-31',
    status: 'active',
    manualProgress: 0,
    updatedAt: '2026-12-17T08:00:00Z',
  });
  await src.put('goal_milestones', {
    id: 'ms_1',
    goalId: 'goal_1',
    title: 'Generics & Utility Types',
    completed: true,
    order: 0,
  });

  const payload = await exportBackupPayload(src);
  assert.equal(validateBackupPayload(payload).valid, true);

  const dst = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p3_goals_dst' });
  await restoreBackupPayload(dst, payload, { mode: 'replace' });
  assert.equal((await dst.getById('goals', 'goal_1'))?.title, 'Master TypeScript');
  assert.equal((await dst.queryByIndex('goal_milestones', 'goalId', 'goal_1')).length, 1);
});

test('validates, exports, and restores notes and daily journal entries cleanly', async () => {
  const invalidKind = validateBackupPayload({
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    stores: {
      notes: [{ id: 'n1', kind: 'unknown' }],
    },
  });
  assert.equal(invalidKind.valid, false);

  const dupJournal = validateBackupPayload({
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    stores: {
      notes: [
        { id: 'j1', kind: 'journal', date: '2026-12-17', body: 'A' },
        { id: 'j2', kind: 'journal', date: '2026-12-17', body: 'B' },
      ],
    },
  });
  assert.equal(dupJournal.valid, false);

  const src = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p3_notes_src' });
  await src.put('notes', {
    id: 'note_1',
    kind: 'note',
    title: 'Design Notes',
    body: '**Offline** first',
    tags: ['Study'],
    pinned: true,
    date: '2026-12-17',
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-17T08:00:00Z',
  });
  await src.put('notes', {
    id: 'journal_2026-12-17',
    kind: 'journal',
    title: 'Daily Log',
    body: 'Good progress today.',
    tags: ['Personal'],
    pinned: false,
    date: '2026-12-17',
    createdAt: '2026-12-17T09:00:00Z',
    updatedAt: '2026-12-17T09:00:00Z',
  });

  const payload = await exportBackupPayload(src);
  assert.equal(validateBackupPayload(payload).valid, true);

  const dst = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_p3_notes_dst' });
  const restored = await restoreBackupPayload(dst, payload, { mode: 'replace' });
  assert.equal(restored.totalRecords, 2);
  assert.equal((await dst.getById('notes', 'note_1'))?.pinned, true);
  assert.equal((await dst.getById('notes', 'journal_2026-12-17'))?.date, '2026-12-17');
});

test('exports and restores complete backup across every Phase 1-4 store', async () => {
  const src = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_full_backup_src' });
  await src.put('meta', { key: 'active_study_timer', status: 'paused', accumulatedMs: 60000 });
  await src.put('settings', { key: 'app_preferences', theme: 'light', accent: 'sky', weekStartDay: 1 });
  await src.put('tasks', { id: 't1', title: 'Task', status: 'todo' });
  await src.put('habits', { id: 'h1', name: 'Habit', scheduleType: 'daily', weekdays: [0,1,2,3,4,5,6] });
  await src.put('habit_logs', { id: 'h1__2026-12-17', habitId: 'h1', date: '2026-12-17' });
  await src.put('study_subjects', { id: 's1', name: 'Math', color: '#7c8cff', topics: [] });
  await src.put('study_sessions', { id: 'ss1', subjectId: 's1', subject: 'Math', date: '2026-12-17', durationSeconds: 900 });
  await src.put('goals', { id: 'g1', title: 'Goal', status: 'active' });
  await src.put('goal_milestones', { id: 'gm1', goalId: 'g1', title: 'Step', completed: true });
  await src.put('notes', { id: 'n1', kind: 'note', title: 'Note', body: 'Hello' });

  const payload = await exportBackupPayload(src);
  const check = validateBackupPayload(payload);
  assert.equal(check.valid, true);
  assert.equal(check.summary.totalRecords, 10);

  const dst = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_full_backup_dst' });
  const restored = await restoreBackupPayload(dst, payload, { mode: 'replace' });
  assert.equal(restored.totalRecords, 10);
  assert.equal((await dst.getById('settings', 'app_preferences'))?.accent, 'sky');
  assert.equal((await dst.getById('goal_milestones', 'gm1'))?.completed, true);
});

test('validates, exports, and restores daily_plans in replace and merge modes while keeping old backups restorable', async () => {
  // Invalid date
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: { daily_plans: [{ id: 'bad', date: '26-12-2026', items: [] }] },
    }).valid,
    false
  );
  // Duplicate date
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: {
        daily_plans: [
          { id: '2026-12-26', date: '2026-12-26', items: [] },
          { id: 'plan_dup', date: '2026-12-26', items: [] },
        ],
      },
    }).valid,
    false
  );
  // More than 3 items
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: {
        daily_plans: [
          {
            id: '2026-12-26',
            date: '2026-12-26',
            items: [
              { type: 'task', itemId: 't1' },
              { type: 'task', itemId: 't2' },
              { type: 'habit', itemId: 'h1' },
              { type: 'goal', itemId: 'g1' },
            ],
          },
        ],
      },
    }).valid,
    false
  );
  // Duplicate reference within one plan
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: {
        daily_plans: [
          {
            id: '2026-12-26',
            date: '2026-12-26',
            items: [
              { type: 'task', itemId: 't1' },
              { type: 'task', itemId: 't1' },
            ],
          },
        ],
      },
    }).valid,
    false
  );

  // Export & replace restore
  const src = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_dp_src' });
  await src.put('tasks', { id: 't1', title: 'Focus task', status: 'todo' });
  await src.put('daily_plans', {
    id: '2026-12-25',
    date: '2026-12-25',
    items: [{ type: 'task', itemId: 't1', addedAt: '2026-12-25T08:00:00Z' }],
    createdAt: '2026-12-25T08:00:00Z',
    updatedAt: '2026-12-25T08:00:00Z',
  });

  const payload = await exportBackupPayload(src);
  assert.equal(validateBackupPayload(payload).valid, true);
  assert.equal(payload.stores.daily_plans.length, 1);

  const dst = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_dp_dst' });
  await dst.put('daily_plans', {
    id: '2026-12-26',
    date: '2026-12-26',
    items: [{ type: 'goal', itemId: 'g_keep', addedAt: '2026-12-26T08:00:00Z' }],
    createdAt: '2026-12-26T08:00:00Z',
    updatedAt: '2026-12-26T08:00:00Z',
  });

  // Merge preserves 2026-12-26 while adding 2026-12-25
  await restoreBackupPayload(dst, payload, { mode: 'merge' });
  assert.equal((await dst.getAll('daily_plans')).length, 2);
  assert.equal((await dst.getById('daily_plans', '2026-12-26'))?.items[0].itemId, 'g_keep');
  assert.equal((await dst.getById('daily_plans', '2026-12-25'))?.items[0].itemId, 't1');

  // Merge handles same date with different id cleanly without unique index failure
  const altIdPayload = {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    dbVersion: 5,
    appVersion: '0.1.0',
    exportedAt: '2026-12-26T10:00:00Z',
    stores: {
      daily_plans: [
        {
          id: 'plan_alt_2026-12-26',
          date: '2026-12-26',
          items: [{ type: 'habit', itemId: 'h_new', addedAt: '2026-12-26T10:00:00Z' }],
          createdAt: '2026-12-26T10:00:00Z',
          updatedAt: '2026-12-26T10:00:00Z',
        },
      ],
    },
  };
  await restoreBackupPayload(dst, altIdPayload, { mode: 'merge' });
  const dec26Plans = await dst.queryByIndex('daily_plans', 'date', '2026-12-26');
  assert.equal(dec26Plans.length, 1);
  assert.equal(dec26Plans[0].items[0].itemId, 'h_new');

  // Old backup without daily_plans remains restorable in replace mode
  const oldBackup = {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    dbVersion: 4,
    appVersion: '0.1.0',
    exportedAt: '2026-12-20T08:00:00Z',
    stores: {
      tasks: [{ id: 'old_t', title: 'Legacy v4 task', status: 'todo' }],
    },
  };
  assert.equal(validateBackupPayload(oldBackup).valid, true);
  await restoreBackupPayload(dst, oldBackup, { mode: 'replace' });
  assert.equal((await dst.getAll('daily_plans')).length, 0);
  assert.equal((await dst.getById('tasks', 'old_t'))?.title, 'Legacy v4 task');
});

test('validates, exports, and restores goal_links in replace/merge modes while keeping older backups restorable', async () => {
  // Invalid optional GoalRecord fields
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: { goals: [{ id: 'g1', title: 'Bad source', progressSource: 'bogus' }] },
    }).valid,
    false
  );
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: { goals: [{ id: 'g1', title: 'Bad target', targetStudyMinutes: -10 }] },
    }).valid,
    false
  );
  // Invalid goal_links records
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: { goal_links: [{ id: 'l1', goalId: 'g1', itemType: 'invalid', itemId: 'x1' }] },
    }).valid,
    false
  );
  assert.equal(
    validateBackupPayload({
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      stores: {
        goal_links: [
          { id: 'l1', goalId: 'g1', itemType: 'task', itemId: 't1' },
          { id: 'l2', goalId: 'g1', itemType: 'task', itemId: 't1' },
        ],
      },
    }).valid,
    false
  );

  // Export & restore
  const src = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_gl_src' });
  await src.put('goals', {
    id: 'g1',
    title: 'Algorithms',
    status: 'active',
    progressSource: 'study',
    targetStudyMinutes: 300,
    includePreGoalStudySessions: false,
  });
  await src.put('goal_links', {
    id: 'g1__study_session__s1',
    goalId: 'g1',
    itemType: 'study_session',
    itemId: 's1',
    createdAt: '2026-12-26T08:00:00Z',
  });

  const payload = await exportBackupPayload(src);
  assert.equal(validateBackupPayload(payload).valid, true);
  assert.equal(payload.stores.goal_links.length, 1);

  const dst = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_gl_dst' });
  await dst.put('goal_links', {
    id: 'alt_link_id',
    goalId: 'g1',
    itemType: 'study_session',
    itemId: 's1',
    createdAt: '2026-12-25T08:00:00Z',
  });

  // Merge replaces conflicting alt ID for same (goalId, itemType, itemId) tuple cleanly
  await restoreBackupPayload(dst, payload, { mode: 'merge' });
  const mergedLinks = await dst.queryByIndex('goal_links', 'goal_item', ['g1', 'study_session', 's1']);
  assert.equal(mergedLinks.length, 1);
  assert.equal(mergedLinks[0].id, 'g1__study_session__s1');

  // Legacy v5 backup without goal_links or optional goal fields remains restorable
  const v5Backup = {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    dbVersion: 5,
    appVersion: '0.1.0',
    exportedAt: '2026-12-26T06:00:00Z',
    stores: {
      goals: [{ id: 'legacy_g', title: 'Legacy Goal', status: 'active', manualProgress: 30 }],
    },
  };
  assert.equal(validateBackupPayload(v5Backup).valid, true);
  await restoreBackupPayload(dst, v5Backup, { mode: 'replace' });
  assert.equal((await dst.getAll('goal_links')).length, 0);
  assert.equal((await dst.getById('goals', 'legacy_g'))?.manualProgress, 30);
});
