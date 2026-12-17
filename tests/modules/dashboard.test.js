import test from 'node:test';
import assert from 'node:assert/strict';

import { buildDashboardSnapshot } from '../../www/src/modules/dashboard/service.js';

test('buildDashboardSnapshot aggregates tasks, scheduled habits, streaks, and 7-day overview', () => {
  const now = new Date(2026, 11, 17, 14, 0, 0); // Thu, Dec 17, 2026

  const tasks = [
    {
      id: 't_overdue',
      title: 'Overdue task',
      description: '',
      dueDate: '2026-12-15',
      priority: 'high',
      category: 'Work',
      status: 'todo',
      completedAt: null,
      createdAt: '2026-12-14T08:00:00Z',
      updatedAt: '2026-12-14T08:00:00Z',
    },
    {
      id: 't_done_today',
      title: 'Finished today',
      description: '',
      dueDate: '2026-12-17',
      priority: 'medium',
      category: 'Personal',
      status: 'done',
      completedAt: new Date(2026, 11, 17, 10, 0, 0).toISOString(),
      createdAt: '2026-12-16T08:00:00Z',
      updatedAt: '2026-12-17T10:00:00Z',
    },
    {
      id: 't_future',
      title: 'Next week',
      description: '',
      dueDate: '2026-12-22',
      priority: 'low',
      category: 'Personal',
      status: 'todo',
      completedAt: null,
      createdAt: '2026-12-17T08:00:00Z',
      updatedAt: '2026-12-17T08:00:00Z',
    },
  ];

  const habits = [
    {
      id: 'h_daily',
      name: 'Deep Work',
      description: '',
      scheduleType: 'daily',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      startDate: '2026-12-15',
      archived: false,
      createdAt: '2026-12-15T08:00:00Z',
      updatedAt: '2026-12-15T08:00:00Z',
    },
    {
      id: 'h_mon_only',
      name: 'Weekly Review',
      description: '',
      scheduleType: 'weekdays',
      weekdays: [1], // Monday only — not scheduled on Thu Dec 17
      startDate: '2026-12-14',
      archived: false,
      createdAt: '2026-12-14T08:00:00Z',
      updatedAt: '2026-12-14T08:00:00Z',
    },
    {
      id: 'h_archived',
      name: 'Old Habit',
      description: '',
      scheduleType: 'daily',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      startDate: '2026-12-10',
      archived: true,
      createdAt: '2026-12-10T08:00:00Z',
      updatedAt: '2026-12-10T08:00:00Z',
    },
  ];

  const habitLogs = [
    { id: 'h_daily__2026-12-15', habitId: 'h_daily', date: '2026-12-15', completedAt: '2026-12-15T20:00:00Z' },
    { id: 'h_daily__2026-12-16', habitId: 'h_daily', date: '2026-12-16', completedAt: '2026-12-16T20:00:00Z' },
    { id: 'h_daily__2026-12-17', habitId: 'h_daily', date: '2026-12-17', completedAt: '2026-12-17T11:00:00Z' },
  ];

  const goals = [
    {
      id: 'g_active',
      title: 'Finish Semester',
      category: 'Study',
      startDate: '2026-12-01',
      targetDate: '2026-12-20',
      status: 'active',
      manualProgress: 50,
      updatedAt: '2026-12-17T10:00:00Z',
    },
    {
      id: 'g_done',
      title: 'Completed Goal',
      category: 'Personal',
      startDate: '2026-11-01',
      targetDate: '2026-11-30',
      status: 'completed',
      manualProgress: 100,
      updatedAt: '2026-11-30T10:00:00Z',
    },
  ];

  const goalMilestones = [
    { id: 'gm1', goalId: 'g_active', title: 'Exam 1', completed: true, order: 0 },
    { id: 'gm2', goalId: 'g_active', title: 'Exam 2', completed: false, order: 1 },
  ];

  const snap = buildDashboardSnapshot({ tasks, habits, habitLogs, goals, goalMilestones, now });

  assert.equal(snap.todayKey, '2026-12-17');
  assert.equal(snap.greeting, 'Good afternoon');

  assert.equal(snap.tasks.overdueCount, 1);
  assert.equal(snap.tasks.pendingCount, 2);
  assert.equal(snap.tasks.completedTodayCount, 1);
  assert.deepEqual(snap.tasks.focusTasks.map((t) => t.id), ['t_overdue']);

  assert.equal(snap.habits.activeCount, 2);
  assert.equal(snap.habits.scheduledTodayCount, 1);
  assert.equal(snap.habits.doneTodayCount, 1);
  assert.equal(snap.habits.progressPct, 100);
  assert.equal(snap.habits.streakHighlights[0]?.name, 'Deep Work');
  assert.equal(snap.habits.streakHighlights[0]?.currentStreak, 3);

  assert.equal(snap.weeklyOverview.length, 7);
  const todayBar = snap.weeklyOverview.find((d) => d.isToday);
  assert.equal(todayBar?.tasksCompleted, 1);
  assert.equal(todayBar?.habitsCompleted, 1);
  assert.equal(todayBar?.totalCompletions, 2);
  assert.equal(snap.weeklyTotalCompletions, 4);

  assert.equal(snap.goals.activeCount, 1);
  assert.equal(snap.goals.averageProgressPct, 50);
  assert.equal(snap.goals.topActiveGoals[0]?.title, 'Finish Semester');
  assert.equal(snap.goals.topActiveGoals[0]?.percentage, 50);
});
