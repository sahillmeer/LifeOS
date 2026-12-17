import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import {
  createTaskService,
  isTaskOverdue,
  normalizeTaskInput,
  queryTasks,
} from '../../www/src/modules/tasks/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('normalizeTaskInput validates title and normalizes defaults', () => {
  assert.throws(() => normalizeTaskInput({ title: '   ' }), /title is required/i);

  const normalized = normalizeTaskInput({
    title: '  Ship Phase 2  ',
    description: '  Tasks & Habits  ',
    dueDate: '2026-12-17',
    priority: 'high',
    category: '',
  });

  assert.deepEqual(normalized, {
    title: 'Ship Phase 2',
    description: 'Tasks & Habits',
    dueDate: '2026-12-17',
    priority: 'high',
    category: 'Personal',
  });
});

test('taskService persists CRUD and completion toggles in IndexedDB and emits events', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_tasks_crud' });
  const bus = createEventBus();
  const events = [];
  bus.on('tasks:changed', (e) => events.push(e.action));

  const svc = createTaskService(client, bus);

  const created = await svc.createTask({
    title: 'Write unit tests',
    dueDate: '2026-12-17',
    priority: 'high',
    category: 'Work',
  });
  assert.ok(created.id.startsWith('task_'));
  assert.equal(created.status, 'todo');

  const updated = await svc.updateTask(created.id, { title: 'Write thorough unit tests', priority: 'medium' });
  assert.equal(updated.title, 'Write thorough unit tests');
  assert.equal(updated.priority, 'medium');

  const completed = await svc.toggleTaskComplete(created.id);
  assert.equal(completed.status, 'done');
  assert.ok(completed.completedAt);

  const reopened = await svc.toggleTaskComplete(created.id);
  assert.equal(reopened.status, 'todo');
  assert.equal(reopened.completedAt, null);

  await svc.deleteTask(created.id);
  assert.deepEqual(await svc.listTasks(), []);
  assert.deepEqual(events, ['create', 'update', 'toggle', 'toggle', 'delete']);
});

test('queryTasks supports views, filters, overdue detection, and sorting', () => {
  const todayKey = '2026-12-17';
  const tasks = [
    {
      id: 't1',
      title: 'Overdue bill',
      description: '',
      dueDate: '2026-12-15',
      priority: 'low',
      category: 'Personal',
      status: 'todo',
      completedAt: null,
      createdAt: '2026-12-10T08:00:00Z',
      updatedAt: '2026-12-10T08:00:00Z',
    },
    {
      id: 't2',
      title: 'Submit PR',
      description: 'Review tests first',
      dueDate: '2026-12-17',
      priority: 'high',
      category: 'Work',
      status: 'todo',
      completedAt: null,
      createdAt: '2026-12-16T08:00:00Z',
      updatedAt: '2026-12-16T08:00:00Z',
    },
    {
      id: 't3',
      title: 'Plan weekend',
      description: '',
      dueDate: '2026-12-19',
      priority: 'medium',
      category: 'Personal',
      status: 'todo',
      completedAt: null,
      createdAt: '2026-12-17T08:00:00Z',
      updatedAt: '2026-12-17T08:00:00Z',
    },
    {
      id: 't4',
      title: 'Morning review',
      description: '',
      dueDate: '2026-12-17',
      priority: 'medium',
      category: 'Work',
      status: 'done',
      completedAt: new Date(2026, 11, 17, 9, 0, 0).toISOString(),
      createdAt: '2026-12-17T07:00:00Z',
      updatedAt: '2026-12-17T09:00:00Z',
    },
  ];

  assert.equal(isTaskOverdue(tasks[0], todayKey), true);
  assert.equal(isTaskOverdue(tasks[1], todayKey), false);
  assert.equal(isTaskOverdue(tasks[3], todayKey), false);

  const todayView = queryTasks(tasks, { view: 'today', todayKey });
  assert.deepEqual(todayView.map((t) => t.id), ['t1', 't2', 't4']);

  const upcomingView = queryTasks(tasks, { view: 'upcoming', todayKey });
  assert.deepEqual(upcomingView.map((t) => t.id), ['t3']);

  const completedView = queryTasks(tasks, { view: 'completed', todayKey });
  assert.deepEqual(completedView.map((t) => t.id), ['t4']);

  const workHigh = queryTasks(tasks, {
    view: 'all',
    category: 'Work',
    priority: 'high',
    todayKey,
  });
  assert.deepEqual(workHigh.map((t) => t.id), ['t2']);

  const sortedByPriority = queryTasks(tasks, {
    view: 'today',
    sortBy: 'priority',
    todayKey,
  });
  assert.deepEqual(sortedByPriority.map((t) => t.id), ['t2', 't1', 't4']);

  const searched = queryTasks(tasks, { view: 'all', search: 'review', todayKey });
  assert.deepEqual(searched.map((t) => t.id), ['t2', 't4']);
});
