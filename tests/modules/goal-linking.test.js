import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import { createTaskService } from '../../www/src/modules/tasks/service.js';
import { createHabitService } from '../../www/src/modules/habits/service.js';
import { createStudyService } from '../../www/src/modules/study/service.js';
import {
  computeGoalProgress,
  createGoalService,
  groupMilestonesByGoal,
  queryGoals,
} from '../../www/src/modules/goals/service.js';
import {
  buildLinkCandidateList,
  createGoalLinkService,
  groupLinksByGoal,
  resolveGoalLinks,
} from '../../www/src/modules/goals/link-service.js';
import { buildDashboardSnapshot } from '../../www/src/modules/dashboard/service.js';
import {
  buildPlanCandidateList,
  resolveDailyPlanItems,
} from '../../www/src/modules/dashboard/plan-service.js';
import { computeProductivityAnalytics } from '../../www/src/modules/analytics/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

function createEnv(name) {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name });
  const bus = createEventBus();
  return {
    client,
    bus,
    tasks: createTaskService(client, bus),
    habits: createHabitService(client, bus),
    study: createStudyService(client, bus),
    goals: createGoalService(client, bus),
    links: createGoalLinkService(client, bus),
  };
}

test('links, unlinks, prevents duplicates per goal, allows cross-goal links, and cascade-deletes only links', async () => {
  const env = createEnv('test_gl_crud');
  const g1 = await env.goals.createGoal({ title: 'Goal A', startDate: '2026-12-01' });
  const g2 = await env.goals.createGoal({ title: 'Goal B', startDate: '2026-12-01' });
  const task = await env.tasks.createTask({ title: 'Write docs', dueDate: '2026-12-26' });
  const habit = await env.habits.createHabit({ name: 'Read', scheduleType: 'daily', startDate: '2026-12-01' });
  const session = await env.study.createManualSession({
    subject: 'Algorithms',
    date: '2026-12-26',
    durationSeconds: 3600,
  });

  await env.links.linkItem(g1.id, 'task', task.id);
  await env.links.linkItem(g1.id, 'habit', habit.id);
  await env.links.linkItem(g1.id, 'study_session', session.id);

  // Duplicate on same goal rejected
  await assert.rejects(
    () => env.links.linkItem(g1.id, 'task', task.id),
    /already linked/i
  );

  // Same task may link to a second goal
  await env.links.linkItem(g2.id, 'task', task.id);
  assert.equal((await env.links.listLinksForGoal(g2.id)).length, 1);

  const candidatesForG1 = buildLinkCandidateList({
    goal: g1,
    allLinks: await env.links.listAllLinks(),
    tasks: await env.tasks.listTasks(),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: [],
    studySessions: await env.study.listSessions(),
    todayKey: '2026-12-26',
  });
  const taskCand = candidatesForG1.find((c) => c.itemId === task.id);
  assert.equal(taskCand?.isAlreadyLinked, true);
  assert.equal(taskCand?.otherGoalCount, 1);

  // Unlink removes link only, leaves original intact
  await env.links.unlinkItem({ goalId: g1.id, itemType: 'task', itemId: task.id });
  assert.equal((await env.links.listLinksForGoal(g1.id)).length, 2);
  assert.equal((await env.client.getById('tasks', task.id))?.title, 'Write docs');

  // Deleting g1 cascades its links without deleting originals
  await env.goals.deleteGoal(g1.id);
  assert.equal((await env.links.listLinksForGoal(g1.id)).length, 0);
  assert.equal((await env.links.listLinksForGoal(g2.id)).length, 1);
  assert.equal((await env.client.getById('habits', habit.id))?.name, 'Read');
  assert.equal((await env.client.getById('study_sessions', session.id))?.durationSeconds, 3600);
});

test('preserves legacy Manual and Milestones behavior and single-source isolation', async () => {
  const env = createEnv('test_gl_legacy');
  const legacyManual = await env.goals.createGoal({
    title: 'Legacy Manual',
    startDate: '2026-12-01',
    manualProgress: 45,
  });
  const task = await env.tasks.createTask({ title: 'Support task', dueDate: '2026-12-26' });
  await env.tasks.toggleTaskComplete(task.id);
  await env.links.linkItem(legacyManual.id, 'task', task.id);

  // Unset progressSource stays manual (45%), does NOT jump to 100%
  const detail = await env.goals.getGoalDetail(legacyManual.id, {
    tasks: await env.tasks.listTasks(),
    todayKey: '2026-12-26',
  });
  assert.equal(detail?.progress.mode, 'manual');
  assert.equal(detail?.progress.percentage, 45);

  // Completing a non-manual goal does not overwrite manualProgress
  const tasksGoal = await env.goals.createGoal({
    title: 'Task Driven',
    startDate: '2026-12-01',
    manualProgress: 12,
    progressSource: 'tasks',
  });
  await env.goals.setGoalStatus(tasksGoal.id, 'completed');
  assert.equal((await env.client.getById('goals', tasksGoal.id))?.manualProgress, 12);

  // Explicit 'milestones' with zero milestones yields null (never 0% or fallback to manual)
  const emptyMsGoal = await env.goals.createGoal({
    title: 'Empty Milestones',
    startDate: '2026-12-01',
    manualProgress: 50,
    progressSource: 'milestones',
  });
  const emptyMsProg = computeGoalProgress(emptyMsGoal, []);
  assert.equal(emptyMsProg.mode, 'milestones');
  assert.equal(emptyMsProg.percentage, null);
  assert.equal(emptyMsProg.barPercentage, 0);
});

test('calculates Linked Tasks progress with undo, deleted items, and zero-denominator null', async () => {
  const env = createEnv('test_gl_tasks');
  const goal = await env.goals.createGoal({
    title: 'Launch Site',
    startDate: '2026-12-01',
    progressSource: 'tasks',
  });

  // Zero linked tasks -> null
  let prog = computeGoalProgress(goal, [], { links: [], tasks: [] });
  assert.equal(prog.percentage, null);
  assert.equal(prog.hasDenominator, false);

  const t1 = await env.tasks.createTask({ title: 'Design' });
  const t2 = await env.tasks.createTask({ title: 'Build' });
  const t3 = await env.tasks.createTask({ title: 'Deploy' });
  const t4 = await env.tasks.createTask({ title: 'QA' });

  for (const t of [t1, t2, t3, t4]) {
    await env.links.linkItem(goal.id, 'task', t.id);
  }
  await env.tasks.toggleTaskComplete(t1.id);
  await env.tasks.toggleTaskComplete(t2.id);
  await env.tasks.toggleTaskComplete(t3.id);

  const evalGoal = async () =>
    computeGoalProgress(goal, [], {
      links: await env.links.listLinksForGoal(goal.id),
      tasks: await env.tasks.listTasks(),
    });

  // 3/4 = 75%
  prog = await evalGoal();
  assert.equal(prog.percentage, 75);
  assert.equal(prog.metricLabel, '3/4 tasks');

  // Undo 1 -> 2/4 = 50%
  await env.tasks.toggleTaskComplete(t3.id);
  assert.equal((await evalGoal()).percentage, 50);

  // Delete remaining todo task t4 -> 2/3 = 67% with 1 excluded
  await env.tasks.deleteTask(t4.id);
  prog = await evalGoal();
  assert.equal(prog.percentage, 67);
  assert.equal(prog.excludedCount, 1);
  assert.equal(prog.metricLabel, '2/3 tasks');

  // Deleted link stays visible until explicitly unlinked
  const resolved = resolveGoalLinks({
    goal,
    links: await env.links.listLinksForGoal(goal.id),
    tasks: await env.tasks.listTasks(),
    activeSource: 'tasks',
    todayKey: '2026-12-26',
  });
  assert.equal(resolved.find((r) => r.itemId === t4.id)?.state, 'missing');
});

test('calculates Linked Habits progress for date-bounded challenges and open-ended consistency', async () => {
  const env = createEnv('test_gl_habits');
  const finiteGoal = await env.goals.createGoal({
    title: '30-Day Reading',
    startDate: '2026-12-01',
    targetDate: '2026-12-30',
    progressSource: 'habits',
  });
  const openGoal = await env.goals.createGoal({
    title: 'Weekday Meditation',
    startDate: '2026-12-01',
    progressSource: 'habits',
  });

  const daily = await env.habits.createHabit({
    name: 'Read',
    scheduleType: 'daily',
    startDate: '2026-11-20',
  });
  const weekdays = await env.habits.createHabit({
    name: 'Meditate',
    scheduleType: 'weekdays',
    weekdays: [1, 2, 3, 4, 5],
    startDate: '2026-12-01',
  });

  await env.links.linkItem(finiteGoal.id, 'habit', daily.id);
  await env.links.linkItem(openGoal.id, 'habit', weekdays.id);

  // Pre-goal log (ignored), 12 in-window logs, 1 future log (ignored)
  await env.habits.toggleCheckIn(daily.id, '2026-11-25');
  for (let d = 1; d <= 12; d += 1) {
    await env.habits.toggleCheckIn(daily.id, `2026-12-${String(d).padStart(2, '0')}`);
  }
  await env.habits.toggleCheckIn(daily.id, '2026-12-20'); // future relative to Dec 16

  let finiteProg = computeGoalProgress(finiteGoal, [], {
    links: await env.links.listLinksForGoal(finiteGoal.id),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    todayKey: '2026-12-16',
  });
  assert.equal(finiteProg.isFiniteGoal, true);
  assert.equal(finiteProg.percentage, 40); // 12 / 30
  assert.equal(finiteProg.scheduledSoFar, 16);

  // Undo one log -> 11 / 30 = 37%
  await env.habits.toggleCheckIn(daily.id, '2026-12-12');
  finiteProg = computeGoalProgress(finiteGoal, [], {
    links: await env.links.listLinksForGoal(finiteGoal.id),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    todayKey: '2026-12-16',
  });
  assert.equal(finiteProg.percentage, 37);

  // Archiving the habit excludes it and returns null denominator
  await env.habits.setHabitArchived(daily.id, true);
  finiteProg = computeGoalProgress(finiteGoal, [], {
    links: await env.links.listLinksForGoal(finiteGoal.id),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    todayKey: '2026-12-16',
  });
  assert.equal(finiteProg.percentage, null);
  assert.equal(finiteProg.excludedCount, 1);

  // Open-ended weekday habit Dec 1..Dec 16 = 12 scheduled weekdays
  const weekdayDates = [
    '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04',
    '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11',
    '2026-12-14', '2026-12-15', '2026-12-16',
  ];
  for (const dk of weekdayDates) {
    await env.habits.toggleCheckIn(weekdays.id, dk);
  }
  await env.habits.toggleCheckIn(weekdays.id, '2026-12-05'); // Saturday rest day (ignored)

  const openProg = computeGoalProgress(openGoal, [], {
    links: await env.links.listLinksForGoal(openGoal.id),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    todayKey: '2026-12-16',
  });
  // 100% consistency, MUST have isFiniteGoal = false so completion cue never triggers
  assert.equal(openProg.percentage, 100);
  assert.equal(openProg.isFiniteGoal, false);
  assert.match(openProg.metricLabel, /consistency/i);

  // Rest-day open-ended goal started on Saturday has 0 scheduled days -> null
  const satGoal = await env.goals.createGoal({
    title: 'Weekend Check',
    startDate: '2026-12-05',
    progressSource: 'habits',
  });
  await env.links.linkItem(satGoal.id, 'habit', weekdays.id);
  const satProg = computeGoalProgress(satGoal, [], {
    links: await env.links.listLinksForGoal(satGoal.id),
    habits: await env.habits.listHabits({ includeArchived: true }),
    habitLogs: await env.habits.listAllLogs(),
    todayKey: '2026-12-05',
  });
  assert.equal(satProg.percentage, null);
});

test('calculates Linked Study progress with explicit target, date bounds, pre-goal toggle, and strict future exclusion', async () => {
  const env = createEnv('test_gl_study');
  const goal = await env.goals.createGoal({
    title: 'Algorithms Prep',
    startDate: '2026-12-10',
    targetDate: '2026-12-30',
    progressSource: 'study',
  });

  const sPre = await env.study.createManualSession({
    subject: 'Algorithms',
    date: '2026-12-05', // before goal.startDate
    durationSeconds: 3600, // 60m
  });
  const sIn = await env.study.createManualSession({
    subject: 'Algorithms',
    date: '2026-12-15',
    durationSeconds: 7200, // 120m
  });
  const sFuture = await env.study.createManualSession({
    subject: 'Algorithms',
    date: '2026-12-28', // future relative to todayKey 2026-12-20
    durationSeconds: 5400, // 90m
  });

  await env.links.linkItem(goal.id, 'study_session', sPre.id);
  await env.links.linkItem(goal.id, 'study_session', sIn.id);
  await env.links.linkItem(goal.id, 'study_session', sFuture.id);

  const evalStudy = async (targetGoal) =>
    computeGoalProgress(targetGoal, [], {
      links: await env.links.listLinksForGoal(goal.id),
      studySessions: await env.study.listSessions(),
      todayKey: '2026-12-20',
    });

  // No target set -> null percentage, real logged seconds (only sIn = 120m)
  let prog = await evalStudy(goal);
  assert.equal(prog.percentage, null);
  assert.equal(prog.loggedSeconds, 7200);
  assert.equal(prog.preGoalExcludedCount, 1);
  assert.equal(prog.futureExcludedCount, 1);

  // Set explicit target 300m (5h) -> 120/300 = 40%
  const targeted = await env.goals.updateGoal(goal.id, { targetStudyMinutes: 300 });
  prog = await evalStudy(targeted);
  assert.equal(prog.percentage, 40);

  // Enable includePreGoalStudySessions -> counts sPre + sIn (180/300 = 60%), STILL excludes sFuture!
  const withPre = await env.goals.updateGoal(goal.id, { includePreGoalStudySessions: true });
  prog = await evalStudy(withPre);
  assert.equal(prog.percentage, 60);
  assert.equal(prog.loggedSeconds, 10800);
  assert.equal(prog.futureExcludedCount, 1);

  // Edit duration up past target -> capped at 100%, overTarget = true
  await env.study.updateSession(sIn.id, { durationSeconds: 18000 }); // 300m (+60m pre = 360m > 300m)
  prog = await evalStudy(withPre);
  assert.equal(prog.percentage, 100);
  assert.equal(prog.overTarget, true);

  // Delete sIn -> drops back to 60/300 = 20% with 1 excluded
  await env.study.deleteSession(sIn.id);
  prog = await evalStudy(withPre);
  assert.equal(prog.percentage, 20);
  assert.equal(prog.excludedCount, 1);
});

test('handles null percentages cleanly across queryGoals, Dashboard, Plan Today, and Analytics averages', async () => {
  const env = createEnv('test_gl_nulls');
  const gManual = await env.goals.createGoal({
    title: 'Numeric Goal',
    startDate: '2026-12-01',
    manualProgress: 60,
  });
  const gNullStudy = await env.goals.createGoal({
    title: 'No Target Study',
    startDate: '2026-12-01',
    progressSource: 'study',
  });
  const gOpenHabit = await env.goals.createGoal({
    title: 'Open Habit',
    startDate: '2026-12-16',
    progressSource: 'habits',
  });
  const h = await env.habits.createHabit({
    name: 'Walk',
    scheduleType: 'daily',
    startDate: '2026-12-16',
  });
  await env.links.linkItem(gOpenHabit.id, 'habit', h.id);
  await env.habits.toggleCheckIn(h.id, '2026-12-16');

  const goals = await env.goals.listGoals();
  const milestones = await env.goals.listAllMilestones();
  const links = await env.links.listAllLinks();
  const habits = await env.habits.listHabits({ includeArchived: true });
  const habitLogs = await env.habits.listAllLogs();

  // queryGoals sorts null last
  const sorted = queryGoals(goals, groupMilestonesByGoal(milestones), {
    sortBy: 'progress',
    todayKey: '2026-12-16',
    linksByGoal: groupLinksByGoal(links),
    habits,
    habitLogs,
  });
  assert.equal(sorted[sorted.length - 1].goal.id, gNullStudy.id);

  // Dashboard excludes gNullStudy from average: (60 + 100) / 2 = 80
  const dashSnap = buildDashboardSnapshot({
    tasks: [],
    habits,
    habitLogs,
    goals,
    goalMilestones: milestones,
    goalLinks: links,
    now: new Date(2026, 11, 16, 12, 0, 0),
  });
  assert.equal(dashSnap.goals.averageProgressPct, 80);

  // Analytics excludes gNullStudy from average: (60 + 100) / 2 = 80
  const analytics = computeProductivityAnalytics({
    goals,
    goalMilestones: milestones,
    goalLinks: links,
    habits,
    habitLogs,
    todayKey: '2026-12-16',
  });
  assert.equal(analytics.overview.averageGoalProgress, 80);
  assert.equal(analytics.goals.averageProgress, 80);

  // Plan Today formats null & open-ended consistency without "null%" or "0%"
  const resolvedPlan = resolveDailyPlanItems({
    plan: {
      id: '2026-12-16',
      date: '2026-12-16',
      items: [
        { type: 'goal', itemId: gNullStudy.id, addedAt: '2026-12-16T08:00:00Z' },
        { type: 'goal', itemId: gOpenHabit.id, addedAt: '2026-12-16T08:01:00Z' },
        { type: 'goal', itemId: gManual.id, addedAt: '2026-12-16T08:02:00Z' },
      ],
      createdAt: '2026-12-16T08:00:00Z',
      updatedAt: '2026-12-16T08:02:00Z',
    },
    goals,
    goalMilestones: milestones,
    goalLinks: links,
    habits,
    habitLogs,
    todayKey: '2026-12-16',
  });
  assert.equal(resolvedPlan.items[0].statusLabel, '0m logged · Set target');
  assert.equal(resolvedPlan.items[1].statusLabel, '100% consistency');
  assert.equal(resolvedPlan.items[2].statusLabel, '60% progress');

  const planCands = buildPlanCandidateList({
    goals,
    goalMilestones: milestones,
    goalLinks: links,
    habits,
    habitLogs,
    todayPlan: null,
    todayKey: '2026-12-16',
  });
  assert.equal(planCands.find((c) => c.itemId === gNullStudy.id)?.statusLabel, '0m logged · Set target');
  assert.equal(planCands.find((c) => c.itemId === gOpenHabit.id)?.statusLabel, '100% consistency');

  // When ALL active goals are null, Dashboard average returns null (not 0)
  const nullOnlyDash = buildDashboardSnapshot({
    tasks: [],
    habits,
    habitLogs,
    goals: [gNullStudy],
    goalMilestones: [],
    goalLinks: [],
    now: new Date(2026, 11, 16, 12, 0, 0),
  });
  assert.equal(nullOnlyDash.goals.averageProgressPct, null);
});

test('regression: two linked tasks progress 0% -> 50% -> 100% -> 50% on toggle/undo with live event sync', async () => {
  const env = createEnv('test_gl_two_tasks_regression');
  let taskEvents = 0;
  env.bus.on('tasks:changed', () => {
    taskEvents += 1;
  });

  // Newly created goal defaults to Manual; linking tasks keeps them as context until switched
  const goal = await env.goals.createGoal({ title: 'Ship Release', startDate: '2026-12-01' });
  const t1 = await env.tasks.createTask({ title: 'Write changelog', dueDate: '2026-12-26' });
  const t2 = await env.tasks.createTask({ title: 'Run smoke tests', dueDate: '2026-12-26' });

  await env.links.linkItem(goal.id, 'task', t1.id);
  await env.links.linkItem(goal.id, 'task', t2.id);

  // Confirm links reference the exact task IDs
  const links = await env.links.listLinksForGoal(goal.id);
  assert.deepEqual(
    links.map((l) => l.itemId).sort(),
    [t1.id, t2.id].sort()
  );

  // While source is still default Manual, completing a task does not silently change progress
  await env.tasks.toggleTaskComplete(t1.id);
  const manualProg = computeGoalProgress(goal, [], {
    links,
    tasks: await env.tasks.listTasks(),
    todayKey: '2026-12-26',
  });
  assert.equal(manualProg.mode, 'manual');
  assert.equal(manualProg.percentage, 0);

  // Undo so we start cleanly from 0/2 with Linked Tasks active
  await env.tasks.toggleTaskComplete(t1.id);
  const activeGoal = await env.goals.updateGoal(goal.id, { progressSource: 'tasks' });
  taskEvents = 0;

  const evalGoal = async () => {
    const [freshLinks, freshTasks] = await Promise.all([
      env.links.listLinksForGoal(activeGoal.id),
      env.tasks.listTasks(),
    ]);
    const prog = computeGoalProgress(activeGoal, [], {
      links: freshLinks,
      tasks: freshTasks,
      todayKey: '2026-12-26',
    });
    const dash = buildDashboardSnapshot({
      tasks: freshTasks,
      habits: [],
      habitLogs: [],
      goals: [activeGoal],
      goalMilestones: [],
      goalLinks: freshLinks,
      now: new Date(2026, 11, 26, 12, 0, 0),
    });
    return { prog, dash };
  };

  // 0 of 2 completed -> 0%
  let state = await evalGoal();
  assert.equal(state.prog.percentage, 0);
  assert.equal(state.prog.completedCount, 0);
  assert.equal(state.prog.availableCount, 2);

  // Complete 1st task -> 50% (1/2), completed task stays in denominator
  await env.tasks.toggleTaskComplete(t1.id);
  assert.equal(taskEvents, 1);
  state = await evalGoal();
  assert.equal(state.prog.percentage, 50);
  assert.equal(state.prog.completedCount, 1);
  assert.equal(state.prog.availableCount, 2);
  assert.equal(state.dash.goals.averageProgressPct, 50);

  // Complete 2nd task -> 100% (2/2)
  await env.tasks.toggleTaskComplete(t2.id);
  assert.equal(taskEvents, 2);
  state = await evalGoal();
  assert.equal(state.prog.percentage, 100);
  assert.equal(state.prog.completedCount, 2);
  assert.equal(state.prog.availableCount, 2);
  assert.equal(state.dash.goals.averageProgressPct, 100);

  // Undo 1st task -> 50% (1/2)
  await env.tasks.toggleTaskComplete(t1.id);
  assert.equal(taskEvents, 3);
  state = await evalGoal();
  assert.equal(state.prog.percentage, 50);
  assert.equal(state.prog.completedCount, 1);
  assert.equal(state.prog.availableCount, 2);
  assert.equal(state.dash.goals.averageProgressPct, 50);
});

test('navigation placement puts Goals in primary bottom nav and Study in More', async () => {
  const { readFileSync } = await import('node:fs');
  const goalsIndex = readFileSync(new URL('../../www/src/modules/goals/index.js', import.meta.url), 'utf8');
  const studyIndex = readFileSync(new URL('../../www/src/modules/study/index.js', import.meta.url), 'utf8');
  assert.match(goalsIndex, /navPlacement:\s*'primary'/);
  assert.match(studyIndex, /navPlacement:\s*'more'/);
});
