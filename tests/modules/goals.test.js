import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import {
  computeGoalProgress,
  createGoalService,
  groupMilestonesByGoal,
  isGoalOverdue,
  normalizeGoalInput,
  normalizeProgressValue,
  queryGoals,
} from '../../www/src/modules/goals/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('normalizeGoalInput and normalizeProgressValue enforce valid bounds and dates', () => {
  assert.throws(() => normalizeGoalInput({ title: '  ' }), /title is required/i);
  assert.throws(
    () =>
      normalizeGoalInput({
        title: 'Bad dates',
        startDate: '2026-12-20',
        targetDate: '2026-12-10',
      }),
    /earlier than start date/i
  );

  for (const invalid of [-1, 101, NaN, '']) {
    assert.throws(() => normalizeProgressValue(invalid), /between 0 and 100/i);
  }
  assert.equal(normalizeProgressValue(42.6), 43);

  const valid = normalizeGoalInput({
    title: '  Run 5K  ',
    category: 'Health',
    startDate: '2026-12-01',
    targetDate: '2026-12-31',
    manualProgress: 25,
  });
  assert.equal(valid.title, 'Run 5K');
  assert.equal(valid.category, 'Health');
  assert.equal(valid.manualProgress, 25);
});

test('computeGoalProgress switches between manual and milestone modes and detects overdue', () => {
  const manualGoal = {
    id: 'g1',
    status: 'active',
    targetDate: '2026-12-16',
    manualProgress: 40,
  };

  assert.equal(isGoalOverdue(manualGoal, '2026-12-17'), true);
  assert.equal(isGoalOverdue(manualGoal, '2026-12-16'), false);
  assert.equal(isGoalOverdue({ ...manualGoal, status: 'completed' }, '2026-12-17'), false);
  assert.equal(isGoalOverdue({ ...manualGoal, status: 'archived' }, '2026-12-17'), false);

  const manualProg = computeGoalProgress(manualGoal, []);
  assert.equal(manualProg.mode, 'manual');
  assert.equal(manualProg.percentage, 40);

  const msProg = computeGoalProgress(manualGoal, [
    { id: 'm1', goalId: 'g1', title: 'Step 1', completed: true, order: 0 },
    { id: 'm2', goalId: 'g1', title: 'Step 2', completed: false, order: 1 },
    { id: 'm3', goalId: 'g1', title: 'Step 3', completed: true, order: 2 },
  ]);
  assert.equal(msProg.mode, 'milestones');
  assert.equal(msProg.completedMilestones, 2);
  assert.equal(msProg.remainingMilestones, 1);
  assert.equal(msProg.percentage, 67);
});

test('goalService supports goal lifecycle, milestone CRUD/reordering, and cascading delete', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_goals_crud' });
  const bus = createEventBus();
  const events = [];
  bus.on('goals:changed', (e) => events.push(e.action));

  const svc = createGoalService(client, bus);

  const g1 = await svc.createGoal({
    title: 'Learn Rust',
    category: 'Study',
    startDate: '2026-12-01',
    targetDate: '2026-12-30',
    manualProgress: 10,
  });
  const g2 = await svc.createGoal({
    title: 'Emergency Fund',
    category: 'Finance',
    startDate: '2026-12-01',
    manualProgress: 60,
  });

  const m1 = await svc.addMilestone(g1.id, 'Read Book');
  const m2 = await svc.addMilestone(g1.id, 'Build CLI');
  await svc.addMilestone(g2.id, 'Save $1000');

  await svc.updateMilestone(m1.id, { title: 'Read The Rust Book' });
  await svc.toggleMilestone(m1.id);

  let detail = await svc.getGoalDetail(g1.id);
  assert.equal(detail?.progress.mode, 'milestones');
  assert.equal(detail?.progress.percentage, 50);

  // Reorder m2 above m1
  const reordered = await svc.reorderMilestone(g1.id, m2.id, 'up');
  assert.deepEqual(reordered.map((m) => m.id), [m2.id, m1.id]);

  // Reopen m1 -> progress drops back to 0%
  await svc.toggleMilestone(m1.id);
  detail = await svc.getGoalDetail(g1.id);
  assert.equal(detail?.progress.percentage, 0);

  // Complete -> archive -> restore preserves completed status
  await svc.setGoalStatus(g1.id, 'completed');
  await svc.setGoalStatus(g1.id, 'archived');
  const restored = await svc.restoreGoal(g1.id);
  assert.equal(restored.status, 'completed');

  // Delete g1 -> removes g1 + its 2 milestones, preserves g2 + its milestone
  await svc.deleteGoal(g1.id);
  const remainingGoals = await svc.listGoals();
  const remainingMilestones = await svc.listAllMilestones();
  assert.deepEqual(remainingGoals.map((g) => g.id), [g2.id]);
  assert.equal(remainingMilestones.length, 1);
  assert.equal(remainingMilestones[0].goalId, g2.id);
  assert.ok(events.includes('delete'));
});

test('queryGoals filters by status/category and sorts by targetDate and progress', () => {
  const goals = [
    { id: 'a', title: 'A', category: 'Study', status: 'active', targetDate: '2026-12-25', manualProgress: 20, updatedAt: '2026-12-17T08:00:00Z' },
    { id: 'b', title: 'B', category: 'Health', status: 'active', targetDate: '2026-12-15', manualProgress: 80, updatedAt: '2026-12-17T07:00:00Z' },
    { id: 'c', title: 'C', category: 'Study', status: 'archived', targetDate: '', manualProgress: 50, updatedAt: '2026-12-17T09:00:00Z' },
  ];
  const msMap = groupMilestonesByGoal([]);

  const byDate = queryGoals(goals, msMap, { view: 'active', sortBy: 'targetDate', todayKey: '2026-12-17' });
  assert.deepEqual(byDate.map((x) => x.goal.id), ['b', 'a']);
  assert.equal(byDate[0].overdue, true);

  const byProg = queryGoals(goals, msMap, { view: 'active', sortBy: 'progress', todayKey: '2026-12-17' });
  assert.deepEqual(byProg.map((x) => x.goal.id), ['b', 'a']);

  const studyArchived = queryGoals(goals, msMap, { view: 'archived', category: 'Study' });
  assert.deepEqual(studyArchived.map((x) => x.goal.id), ['c']);
});
