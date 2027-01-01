import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import { registerAppResumeHandler } from '../../www/src/core/platform.js';
import { createTaskService } from '../../www/src/modules/tasks/service.js';
import { createHabitService } from '../../www/src/modules/habits/service.js';
import { createGoalService } from '../../www/src/modules/goals/service.js';
import {
  MAX_DAILY_PLAN_ITEMS,
  buildPlanCandidateList,
  createDailyPlanService,
  findCarryOverCandidates,
  resolveDailyPlanItems,
} from '../../www/src/modules/dashboard/plan-service.js';
import { buildDashboardSnapshot } from '../../www/src/modules/dashboard/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

function createTestEnv(dbName) {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: dbName });
  const bus = createEventBus();
  return {
    client,
    bus,
    tasks: createTaskService(client, bus),
    habits: createHabitService(client, bus),
    goals: createGoalService(client, bus),
    plans: createDailyPlanService(client, bus),
  };
}

test('enforces maximum of three priorities and prevents duplicate selections', async () => {
  const env = createTestEnv('test_plan_limit_dup');
  const today = '2026-12-26';

  const t1 = await env.tasks.createTask({ title: 'Task 1', dueDate: today });
  const t2 = await env.tasks.createTask({ title: 'Task 2', dueDate: today });
  const h1 = await env.habits.createHabit({ name: 'Read', scheduleType: 'daily', startDate: today });
  const g1 = await env.goals.createGoal({ title: 'Ship v1', startDate: today });

  await env.plans.addItem(today, { type: 'task', itemId: t1.id });
  await assert.rejects(
    () => env.plans.addItem(today, { type: 'task', itemId: t1.id }),
    /already/i
  );

  await env.plans.addItem(today, { type: 'habit', itemId: h1.id });
  await env.plans.addItem(today, { type: 'goal', itemId: g1.id });

  const plan = await env.plans.getPlanByDate(today);
  assert.equal(plan.items.length, MAX_DAILY_PLAN_ITEMS);

  await assert.rejects(
    () => env.plans.addItem(today, { type: 'task', itemId: t2.id }),
    /limited to 3/i
  );

  // Replacing with an item already in another slot is rejected
  await assert.rejects(
    () => env.plans.replaceItem(today, 0, { type: 'habit', itemId: h1.id }),
    /already/i
  );

  // Replacing with a new item succeeds in place without deleting the original task
  const replaced = await env.plans.replaceItem(today, 0, { type: 'task', itemId: t2.id });
  assert.equal(replaced.items[0].itemId, t2.id);
  assert.equal((await env.tasks.listTasks()).length, 2);

  // Candidate list marks items already in other slots as selected
  const candidates = buildPlanCandidateList({
    tasks: await env.tasks.listTasks(),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    goals: await env.goals.listGoals(),
    goalMilestones: await env.goals.listAllMilestones(),
    todayPlan: replaced,
    todayKey: today,
    replaceIndex: 0,
  });
  assert.equal(candidates.find((c) => c.itemId === h1.id)?.isAlreadySelected, true);
  assert.equal(candidates.find((c) => c.itemId === t2.id)?.isCurrentSlot, true);
  assert.equal(candidates.find((c) => c.itemId === t1.id)?.isAlreadySelected, false);
});

test('stores references only, syncs original edits, and removes priority without deleting original', async () => {
  const env = createTestEnv('test_plan_sync');
  const today = '2026-12-26';

  const t = await env.tasks.createTask({ title: 'Draft outline', dueDate: today });
  const h = await env.habits.createHabit({ name: 'Walk', scheduleType: 'daily', startDate: today });
  const g = await env.goals.createGoal({ title: 'Run 5K', startDate: today, manualProgress: 20 });

  await env.plans.addItem(today, { type: 'task', itemId: t.id });
  await env.plans.addItem(today, { type: 'habit', itemId: h.id });
  await env.plans.addItem(today, { type: 'goal', itemId: g.id });

  const rawStored = await env.client.getById('daily_plans', today);
  assert.equal('title' in rawStored.items[0], false);
  assert.equal('completed' in rawStored.items[0], false);

  // Edit originals elsewhere
  await env.tasks.updateTask(t.id, { title: 'Finalize outline' });
  await env.habits.updateHabit(h.id, { name: 'Evening walk' });
  await env.goals.updateGoal(g.id, { title: 'Run 10K', manualProgress: 50 });

  const resolved = resolveDailyPlanItems({
    plan: await env.plans.getPlanByDate(today),
    tasks: await env.tasks.listTasks(),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    goals: await env.goals.listGoals(),
    goalMilestones: await env.goals.listAllMilestones(),
    todayKey: today,
  });

  assert.equal(resolved.items[0].title, 'Finalize outline');
  assert.equal(resolved.items[1].title, 'Evening walk');
  assert.equal(resolved.items[2].title, 'Run 10K');
  assert.equal(resolved.items[2].progress.percentage, 50);

  // Removing from Plan Today leaves original records intact
  await env.plans.removeItem(today, 0);
  assert.equal((await env.plans.getPlanByDate(today)).items.length, 2);
  assert.equal((await env.tasks.listTasks()).some((item) => item.id === t.id), true);
});

test('syncs completion and undo across tasks, habits (daily check-in), and goals', async () => {
  const env = createTestEnv('test_plan_completion');
  const today = '2026-12-26';

  const t = await env.tasks.createTask({ title: 'Submit form', dueDate: today });
  const h = await env.habits.createHabit({ name: 'Stretch', scheduleType: 'daily', startDate: today });
  const g = await env.goals.createGoal({ title: 'Learn SQL', startDate: today, manualProgress: 40 });

  await env.plans.addItem(today, { type: 'task', itemId: t.id });
  await env.plans.addItem(today, { type: 'habit', itemId: h.id });
  await env.plans.addItem(today, { type: 'goal', itemId: g.id });

  // Complete all three through their original services
  await env.tasks.toggleTaskComplete(t.id);
  await env.habits.toggleCheckIn(h.id, today);
  await env.goals.setGoalStatus(g.id, 'completed');

  const resolveNow = async () =>
    resolveDailyPlanItems({
      plan: await env.plans.getPlanByDate(today),
      tasks: await env.tasks.listTasks(),
      habits: await env.habits.listHabits({ includeArchived: true }),
      habitLogs: await env.habits.listAllLogs(),
      goals: await env.goals.listGoals(),
      goalMilestones: await env.goals.listAllMilestones(),
      todayKey: today,
    });

  let resolved = await resolveNow();
  assert.equal(resolved.completedCount, 3);
  assert.equal((await env.client.getById('tasks', t.id))?.status, 'done');
  assert.equal((await env.client.queryByIndex('habit_logs', 'habit_date', [h.id, today])).length, 1);
  assert.equal((await env.client.getById('goals', g.id))?.status, 'completed');

  // Undo each completion
  await env.tasks.toggleTaskComplete(t.id);
  await env.habits.toggleCheckIn(h.id, today);
  await env.goals.setGoalStatus(g.id, 'active');

  resolved = await resolveNow();
  assert.equal(resolved.completedCount, 0);
  assert.equal((await env.client.getById('tasks', t.id))?.status, 'todo');
  assert.equal((await env.client.queryByIndex('habit_logs', 'habit_date', [h.id, today])).length, 0);
  assert.equal((await env.client.getById('goals', g.id))?.status, 'active');
});

test('handles deleted and archived items gracefully and excludes archived items from picker', async () => {
  const env = createTestEnv('test_plan_missing_archived');
  const today = '2026-12-26';

  const t = await env.tasks.createTask({ title: 'Temp task', dueDate: today });
  const h = await env.habits.createHabit({ name: 'Old habit', scheduleType: 'daily', startDate: today });
  const g = await env.goals.createGoal({ title: 'Parked goal', startDate: today });

  await env.plans.addItem(today, { type: 'task', itemId: t.id });
  await env.plans.addItem(today, { type: 'habit', itemId: h.id });
  await env.plans.addItem(today, { type: 'goal', itemId: g.id });

  await env.tasks.deleteTask(t.id);
  await env.habits.setHabitArchived(h.id, true);
  await env.goals.setGoalStatus(g.id, 'archived');

  const resolved = resolveDailyPlanItems({
    plan: await env.plans.getPlanByDate(today),
    tasks: await env.tasks.listTasks(),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    goals: await env.goals.listGoals(),
    goalMilestones: await env.goals.listAllMilestones(),
    todayKey: today,
  });

  assert.equal(resolved.items[0].state, 'missing');
  assert.equal(resolved.items[1].state, 'archived');
  assert.equal(resolved.items[2].state, 'archived');
  assert.equal(resolved.actionableCount, 0);

  // Picker excludes archived habits & archived goals
  const candidates = buildPlanCandidateList({
    tasks: await env.tasks.listTasks(),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: [],
    goals: await env.goals.listGoals(),
    goalMilestones: [],
    todayPlan: null,
    todayKey: today,
  });
  assert.equal(candidates.length, 0);
});

test('local date rollover starts with an empty plan and offers optional unfinished task carry-over only', async () => {
  const env = createTestEnv('test_plan_rollover_carryover');
  const yesterday = '2026-12-25';
  const today = '2026-12-26';

  const unfinished1 = await env.tasks.createTask({ title: 'Finish report', dueDate: yesterday });
  const finished = await env.tasks.createTask({ title: 'Sent email', dueDate: yesterday });
  await env.tasks.toggleTaskComplete(finished.id);
  const habit = await env.habits.createHabit({ name: 'Hydrate', scheduleType: 'daily', startDate: yesterday });

  await env.plans.addItem(yesterday, { type: 'task', itemId: unfinished1.id });
  await env.plans.addItem(yesterday, { type: 'task', itemId: finished.id });
  await env.plans.addItem(yesterday, { type: 'habit', itemId: habit.id });

  // New local calendar day starts empty (no auto-carry-over)
  const todayPlan = await env.plans.getPlanByDate(today);
  assert.equal(todayPlan.items.length, 0);

  const snap = buildDashboardSnapshot({
    tasks: await env.tasks.listTasks(),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    goals: [],
    goalMilestones: [],
    dailyPlans: await env.plans.listPlans(),
    now: new Date(2026, 11, 26, 8, 30, 0),
  });

  assert.equal(snap.dailyPlan.count, 0);
  assert.equal(snap.carryOver.sourceDate, yesterday);
  assert.deepEqual(
    snap.carryOver.candidates.map((c) => c.itemId),
    [unfinished1.id]
  );

  // Attempting to carry over completed tasks or habits is safely ignored
  const carryRes = await env.plans.carryOverTasks(today, yesterday, [
    unfinished1.id,
    finished.id,
    habit.id,
  ]);
  assert.equal(carryRes.addedCount, 1);
  assert.equal(carryRes.plan.items.length, 1);
  assert.equal(carryRes.plan.items[0].itemId, unfinished1.id);
  assert.equal(carryRes.plan.items[0].carriedOverFrom, yesterday);

  // Dismissal persists for today and resets on the next day
  await env.plans.dismissCarryOver(today, yesterday);
  const dismissedMeta = await env.plans.getCarryOverDismissal();
  const dismissedToday = findCarryOverCandidates({
    allPlans: await env.plans.listPlans(),
    todayPlan: null,
    tasks: await env.tasks.listTasks(),
    todayKey: today,
    dismissedMeta,
  });
  assert.equal(dismissedToday.dismissed, true);

  const nextDay = findCarryOverCandidates({
    allPlans: await env.plans.listPlans(),
    todayPlan: null,
    tasks: await env.tasks.listTasks(),
    todayKey: '2026-12-27',
    dismissedMeta,
  });
  assert.equal(nextDay.dismissed, false);
});

test('registerAppResumeHandler fires only when native app becomes active', async () => {
  let listener = null;
  let removed = false;
  const mockCap = {
    Plugins: {
      App: {
        addListener(eventName, cb) {
          assert.equal(eventName, 'appStateChange');
          listener = cb;
          return Promise.resolve({
            remove() {
              removed = true;
            },
          });
        },
      },
    },
  };

  let calls = 0;
  const cleanup = registerAppResumeHandler(() => {
    calls += 1;
  }, mockCap);

  listener({ isActive: false });
  assert.equal(calls, 0);
  listener({ isActive: true });
  assert.equal(calls, 1);

  cleanup();
  await Promise.resolve();
  assert.equal(removed, true);
});
