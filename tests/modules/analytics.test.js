import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeProductivityAnalytics,
  resolveDateWindow,
  safePercent,
} from '../../www/src/modules/analytics/service.js';

test('safePercent returns null for zero denominators and rounds valid ratios', () => {
  assert.equal(safePercent(0, 0), null);
  assert.equal(safePercent(2, 3), 67);
  assert.equal(safePercent(3, 3), 100);
});

test('computeProductivityAnalytics handles empty datasets without NaNs or fake percentages', () => {
  const res = computeProductivityAnalytics({ range: 'weekly', todayKey: '2026-12-17' });

  assert.equal(res.overview.tasksCompletedInRange, 0);
  assert.equal(res.overview.taskCompletionRate, null);
  assert.equal(res.overview.habitConsistencyRate, null);
  assert.equal(res.overview.averageGoalProgress, null);
  assert.equal(res.overview.studySecondsInRange, 0);
  assert.equal(res.overview.activityTrend.length, 7);
  assert.equal(res.study.subjectDistribution.length, 0);
  assert.equal(res.habits.comparisons.length, 0);
  assert.equal(res.tasks.overallCompletionRate, null);
  assert.equal(res.goals.milestoneCompletionRate, null);
});

test('computeProductivityAnalytics calculates metrics across daily, weekly, and monthly boundaries', () => {
  const todayKey = '2026-12-17';

  const tasks = [
    {
      id: 't_today',
      title: 'Today done',
      priority: 'high',
      dueDate: '2026-12-17',
      status: 'done',
      completedAt: new Date(2026, 11, 17, 10, 0, 0).toISOString(),
    },
    {
      id: 't_10d_ago',
      title: 'Monthly done',
      priority: 'medium',
      dueDate: '2026-12-07',
      status: 'done',
      completedAt: new Date(2026, 11, 7, 15, 0, 0).toISOString(),
    },
    {
      id: 't_overdue',
      title: 'Overdue pending',
      priority: 'high',
      dueDate: '2026-12-15',
      status: 'todo',
      completedAt: null,
    },
  ];

  const habits = [
    {
      id: 'h1',
      name: 'Read',
      scheduleType: 'daily',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      startDate: '2026-12-10',
      archived: false,
      createdAt: '2026-12-10T08:00:00Z',
    },
  ];
  const habitLogs = [
    { id: 'h1__2026-12-15', habitId: 'h1', date: '2026-12-15' },
    { id: 'h1__2026-12-16', habitId: 'h1', date: '2026-12-16' },
    { id: 'h1__2026-12-17', habitId: 'h1', date: '2026-12-17' },
  ];

  const studySubjects = [{ id: 's1', name: 'Math', color: '#38bdf8', archived: false }];
  const studySessions = [
    { id: 'st1', subjectId: 's1', subject: 'Math', date: '2026-12-17', durationSeconds: 3600 },
    { id: 'st2', subjectId: 's1', subject: 'Math', date: '2026-12-05', durationSeconds: 1800 },
  ];

  const goals = [
    { id: 'g1', title: 'Goal 1', category: 'Study', status: 'active', targetDate: '2026-12-20', manualProgress: 0 },
    { id: 'g2', title: 'Goal 2', category: 'Personal', status: 'completed', targetDate: '2026-12-10', manualProgress: 100 },
  ];
  const goalMilestones = [
    { id: 'm1', goalId: 'g1', title: 'M1', completed: true, order: 0 },
    { id: 'm2', goalId: 'g1', title: 'M2', completed: false, order: 1 },
  ];

  const notes = [
    { id: 'n1', kind: 'note', title: 'Note', createdAt: new Date(2026, 11, 17, 9, 0, 0).toISOString() },
    { id: 'journal_2026-12-17', kind: 'journal', date: '2026-12-17', body: 'Log' },
    { id: 'journal_2026-12-05', kind: 'journal', date: '2026-12-05', body: 'Old log' },
  ];

  const weekly = computeProductivityAnalytics({
    tasks,
    habits,
    habitLogs,
    studySessions,
    studySubjects,
    studyTargets: { dailyMinutes: 120, weeklyMinutes: 300 },
    goals,
    goalMilestones,
    notes,
    range: 'weekly',
    todayKey,
  });

  assert.equal(resolveDateWindow('weekly', todayKey).startKey, '2026-12-11');
  assert.equal(weekly.overview.tasksCompletedInRange, 1);
  assert.equal(weekly.overview.studySecondsInRange, 3600);
  assert.equal(weekly.overview.averageGoalProgress, 50);
  assert.equal(weekly.overview.notesCreatedInRange, 1);
  assert.equal(weekly.overview.journalDaysInRange, 1);
  assert.equal(weekly.tasks.overdueCount, 1);
  assert.equal(weekly.tasks.priorityDistribution.high.total, 2);
  assert.equal(weekly.study.dailyTargetPct, 50);
  assert.equal(weekly.study.weeklyTargetPct, 20);
  assert.equal(weekly.goals.milestoneCompletionRate, 50);
  assert.equal(weekly.habits.comparisons[0].currentStreak, 3);

  const monthly = computeProductivityAnalytics({
    tasks,
    habits,
    habitLogs,
    studySessions,
    studySubjects,
    studyTargets: { dailyMinutes: 120, weeklyMinutes: 300 },
    goals,
    goalMilestones,
    notes,
    range: 'monthly',
    todayKey,
  });

  assert.equal(monthly.overview.tasksCompletedInRange, 2);
  assert.equal(monthly.overview.studySecondsInRange, 5400);
  assert.equal(monthly.overview.journalDaysInRange, 2);
  assert.equal(monthly.study.trendMinutes.length, 6);
});

test('computeProductivityAnalytics builds weekly/monthly activity heatmaps and honest deltas', () => {
  const todayKey = '2026-12-26';

  const empty = computeProductivityAnalytics({ range: 'weekly', todayKey });
  assert.equal(empty.hasAnyData, false);
  assert.equal(empty.hasRangeActivity, false);
  assert.equal(empty.overview.deltas.hasPreviousHistory, false);
  assert.equal(empty.overview.deltas.tasksCompleted, null);
  assert.equal(empty.overview.deltas.habitRate, null);
  assert.equal(empty.overview.activityHeatmapWeekly.length, 7);
  assert.equal(empty.overview.activityHeatmapMonthly.length, 30);

  const tasks = [
    // Current weekly window: Dec 20..26 (2 done)
    { id: 't1', status: 'done', priority: 'high', completedAt: new Date(2026, 11, 26, 9, 0, 0).toISOString() },
    { id: 't2', status: 'done', priority: 'low', completedAt: new Date(2026, 11, 24, 9, 0, 0).toISOString() },
    // Previous weekly window: Dec 13..19 (1 done)
    { id: 't3', status: 'done', priority: 'medium', completedAt: new Date(2026, 11, 15, 9, 0, 0).toISOString() },
  ];

  const habits = [
    { id: 'h1', name: 'Walk', scheduleType: 'daily', weekdays: [0, 1, 2, 3, 4, 5, 6], startDate: '2026-12-13', archived: false },
  ];
  const habitLogs = [
    // Current week: 4/7 = 57%
    { id: 'l1', habitId: 'h1', date: '2026-12-26' },
    { id: 'l2', habitId: 'h1', date: '2026-12-25' },
    { id: 'l3', habitId: 'h1', date: '2026-12-24' },
    { id: 'l4', habitId: 'h1', date: '2026-12-23' },
    // Previous week: 2/7 = 29%
    { id: 'l5', habitId: 'h1', date: '2026-12-14' },
    { id: 'l6', habitId: 'h1', date: '2026-12-15' },
  ];

  const studySessions = [
    { id: 's1', subject: 'Math', date: '2026-12-26', durationSeconds: 3600 },
    { id: 's2', subject: 'Math', date: '2026-12-16', durationSeconds: 1800 },
  ];

  const goals = [
    { id: 'g1', title: 'Ship', status: 'active', startDate: '2026-12-01', progressSource: 'tasks' },
    { id: 'g2', title: 'Study Target Missing', status: 'active', startDate: '2026-12-01', progressSource: 'study' },
  ];
  const goalLinks = [
    { id: 'gl1', goalId: 'g1', itemType: 'task', itemId: 't1' },
    { id: 'gl2', goalId: 'g1', itemType: 'task', itemId: 't2' },
  ];

  const notes = [
    { id: 'j1', kind: 'journal', date: '2026-12-26', body: 'Good day' },
  ];

  const res = computeProductivityAnalytics({
    tasks,
    habits,
    habitLogs,
    studySessions,
    goals,
    goalLinks,
    notes,
    range: 'weekly',
    todayKey,
  });

  assert.equal(res.hasAnyData, true);
  assert.equal(res.hasRangeActivity, true);
  assert.equal(res.overview.activeDaysInRange, 4); // Dec 23, 24, 25, 26
  assert.equal(res.overview.deltas.hasPreviousHistory, true);
  assert.equal(res.overview.deltas.tasksCompleted, 1); // 2 - 1
  assert.equal(res.overview.deltas.studySeconds, 1800); // 3600 - 1800
  assert.equal(res.overview.deltas.habitRate, 28); // 57 - 29
  assert.equal(res.overview.deltas.journalDays, 1); // 1 - 0

  // Peak day is Dec 26: 1 task + 1 habit + 1 study session + 1 journal = score 4 -> level 4
  const todayCell = res.overview.activityHeatmapWeekly[6];
  assert.equal(todayCell.dateKey, '2026-12-26');
  assert.equal(todayCell.isToday, true);
  assert.equal(todayCell.score, 4);
  assert.equal(todayCell.level, 4);
  assert.equal(todayCell.studySeconds, 3600);

  // Habits & goals extra counts
  assert.equal(res.habits.bestCurrentStreak, 4);
  assert.equal(res.habits.bestHabitName, 'Walk');
  assert.equal(res.goals.linkedGoalsCount, 2);
  assert.equal(res.goals.numericActiveCount, 1); // g2 has null percentage (no study target)
  assert.equal(res.goals.averageProgress, 100);
});
