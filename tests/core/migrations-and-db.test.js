import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { STORE_NAMES, applyMigrations } from '../../www/src/core/migrations.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('opens database, runs v2 migrations, and creates all canonical stores', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_lifeos' });
  const db = await client.open();

  for (const storeName of STORE_NAMES) {
    assert.equal(db.objectStoreNames.contains(storeName), true, `Missing store ${storeName}`);
  }
});

test('upgrades v1 database to v2 cleanly while preserving existing user data', async () => {
  const fakeIdb = createFakeIndexedDB();
  const v1Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v1_v2', version: 1 });
  await v1Client.put('study_sessions', {
    id: 'legacy_study_1',
    subject: 'Physics',
    date: '2026-12-16',
    startedAt: '2026-12-16T10:00:00Z',
    durationSeconds: 1800,
  });

  const v2Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v1_v2', version: 2 });
  const v2Db = await v2Client.open();
  assert.equal(v2Db.objectStoreNames.contains('study_subjects'), true);
  assert.equal((await v2Client.getById('study_sessions', 'legacy_study_1'))?.subject, 'Physics');
  assert.deepEqual(await v2Client.queryByIndex('study_sessions', 'subjectId', 'missing'), []);
  assert.equal(typeof applyMigrations, 'function');
});

test('upgrades v2 database to v3 adding goal_milestones while preserving existing goals', async () => {
  const fakeIdb = createFakeIndexedDB();
  const v2Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v2_v3', version: 2 });
  await v2Client.put('goals', {
    id: 'legacy_goal_1',
    title: 'Existing Goal',
    status: 'active',
    targetDate: '2026-12-30',
  });

  const v3Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v2_v3', version: 3 });
  const v3Db = await v3Client.open();
  assert.equal(v3Db.objectStoreNames.contains('goal_milestones'), true);
  assert.equal((await v3Client.getById('goals', 'legacy_goal_1'))?.title, 'Existing Goal');
  assert.deepEqual(await v3Client.queryByIndex('goal_milestones', 'goalId', 'legacy_goal_1'), []);
});

test('upgrades v3 database to v4 adding notes indexes while preserving existing notes', async () => {
  const fakeIdb = createFakeIndexedDB();
  const v3Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v3_v4', version: 3 });
  await v3Client.put('notes', {
    id: 'legacy_note_1',
    kind: 'note',
    title: 'Preserved Note',
    body: 'Still here',
    pinned: true,
    createdAt: '2026-12-16T08:00:00Z',
    updatedAt: '2026-12-16T08:00:00Z',
  });

  const v4Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v3_v4', version: 4 });
  await v4Client.open();
  assert.equal((await v4Client.getById('notes', 'legacy_note_1'))?.title, 'Preserved Note');
  assert.equal((await v4Client.queryByIndex('notes', 'pinned', true)).length, 1);
});

test('upgrades v4 database to v5 adding daily_plans store while preserving existing data', async () => {
  const fakeIdb = createFakeIndexedDB();
  const v4Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v4_v5', version: 4 });
  await v4Client.put('tasks', {
    id: 'existing_task_1',
    title: 'Keep existing task',
    status: 'todo',
    dueDate: '2026-12-26',
  });
  await v4Client.put('habits', {
    id: 'existing_habit_1',
    name: 'Keep existing habit',
    archived: false,
  });
  await v4Client.put('goals', {
    id: 'existing_goal_1',
    title: 'Keep existing goal',
    status: 'active',
    manualProgress: 40,
  });

  const v5Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v4_v5', version: 5 });
  const v5Db = await v5Client.open();
  assert.equal(v5Db.objectStoreNames.contains('daily_plans'), true);
  assert.equal((await v5Client.getById('tasks', 'existing_task_1'))?.title, 'Keep existing task');
  assert.equal((await v5Client.getById('habits', 'existing_habit_1'))?.name, 'Keep existing habit');
  assert.equal((await v5Client.getById('goals', 'existing_goal_1'))?.manualProgress, 40);
  assert.deepEqual(await v5Client.queryByIndex('daily_plans', 'date', '2026-12-26'), []);
});

test('upgrades v5 database to v6 adding goal_links store while preserving existing data', async () => {
  const fakeIdb = createFakeIndexedDB();
  const v5Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v5_v6', version: 5 });
  await v5Client.put('goals', {
    id: 'g_keep',
    title: 'Keep goal',
    status: 'active',
    manualProgress: 55,
  });
  await v5Client.put('daily_plans', {
    id: '2026-12-26',
    date: '2026-12-26',
    items: [{ type: 'goal', itemId: 'g_keep', addedAt: '2026-12-26T08:00:00Z' }],
  });

  const v6Client = createDatabaseClient({ idb: fakeIdb, name: 'test_upgrade_v5_v6', version: 6 });
  const v6Db = await v6Client.open();
  assert.equal(v6Db.objectStoreNames.contains('goal_links'), true);
  assert.equal((await v6Client.getById('goals', 'g_keep'))?.manualProgress, 55);
  assert.equal((await v6Client.getById('daily_plans', '2026-12-26'))?.items[0].itemId, 'g_keep');
  assert.deepEqual(await v6Client.queryByIndex('goal_links', 'goalId', 'g_keep'), []);
  assert.deepEqual(await v6Client.queryByIndex('goal_links', 'item_ref', ['task', 't1']), []);
});

test('supports CRUD, batch putMany, index queries, and store stats', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_crud' });

  await client.put('tasks', {
    id: 'task_1',
    title: 'Design offline shell',
    status: 'todo',
    dueDate: '2026-12-17',
    updatedAt: '2026-12-17T08:00:00Z',
  });

  await client.putMany('tasks', [
    {
      id: 'task_2',
      title: 'Write tests',
      status: 'done',
      dueDate: '2026-12-17',
      updatedAt: '2026-12-17T08:10:00Z',
    },
    {
      id: 'task_3',
      title: 'Configure Capacitor',
      status: 'todo',
      dueDate: '2026-12-18',
      updatedAt: '2026-12-17T08:20:00Z',
    },
  ]);

  const single = await client.getById('tasks', 'task_1');
  assert.equal(single?.title, 'Design offline shell');

  const todoTasks = await client.queryByIndex('tasks', 'status', 'todo');
  assert.equal(todoTasks.length, 2);

  await client.deleteById('tasks', 'task_2');
  const allTasks = await client.getAll('tasks');
  assert.equal(allTasks.length, 2);

  const stats = await client.getStats();
  assert.equal(stats.tasks, 2);
  assert.equal(stats.habits, 0);

  await client.clearStore('tasks');
  assert.deepEqual(await client.getAll('tasks'), []);
});

test('regression: withTransaction does not hang when work yields microtasks before oncomplete', async () => {
  // Simulates a transaction whose oncomplete fires on the very next microtask
  // while `work(tx)` is awaiting an async microtask boundary.
  const immediateCommitIdb = {
    open(name, version = 1) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        req.result = {
          name,
          version,
          onversionchange: null,
          close() {},
          objectStoreNames: { contains: () => true },
          transaction() {
            const tx = { oncomplete: null, onerror: null, onabort: null, abort() {} };
            queueMicrotask(() => {
              tx.oncomplete?.({ target: tx });
            });
            return tx;
          },
        };
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };

  const client = createDatabaseClient({ idb: immediateCommitIdb, name: 'test_immediate_commit' });
  const result = await client.withTransaction('tasks', 'readonly', async () => {
    await Promise.resolve();
    return 'ok';
  });

  assert.equal(result, 'ok');
});

test('rejects cleanly on transaction error and explicit abort instead of hanging', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_tx_errors' });

  await assert.rejects(
    () => client.put('tasks', { title: 'Missing primary key' }),
    /missing keyPath/i
  );

  await assert.rejects(
    () =>
      client.withTransaction('tasks', 'readwrite', (tx) => {
        tx.abort();
      }),
    /aborted/i
  );

  await assert.rejects(
    () =>
      client.withTransaction('tasks', 'readwrite', () => {
        throw new Error('Work callback failed');
      }),
    /Work callback failed/
  );
});
