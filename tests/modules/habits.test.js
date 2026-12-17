import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import {
  buildHeatmapCells,
  calculateHabitStats,
  createHabitService,
  formatScheduleLabel,
  isHabitScheduledOnDate,
  normalizeHabitInput,
} from '../../www/src/modules/habits/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('normalizeHabitInput validates name and weekday schedules', () => {
  assert.throws(() => normalizeHabitInput({ name: '  ' }), /name is required/i);
  assert.throws(
    () => normalizeHabitInput({ name: 'Gym', scheduleType: 'weekdays', weekdays: [] }),
    /at least one weekday/i
  );

  const daily = normalizeHabitInput({ name: '  Read  ', scheduleType: 'daily', startDate: '2026-12-01' });
  assert.equal(daily.name, 'Read');
  assert.equal(daily.weekdays.length, 7);

  const custom = normalizeHabitInput({
    name: 'Run',
    scheduleType: 'weekdays',
    weekdays: [5, 1, 3, 1],
    startDate: '2026-12-01',
  });
  assert.deepEqual(custom.weekdays, [1, 3, 5]);
  assert.equal(formatScheduleLabel(custom), 'Mon, Wed, Fri');
});

test('calculateHabitStats handles daily streaks, pending today, and missed scheduled days', () => {
  const habit = {
    id: 'h_daily',
    name: 'Meditate',
    description: '',
    scheduleType: 'daily',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2026-12-10',
    archived: false,
    createdAt: '2026-12-10T08:00:00Z',
    updatedAt: '2026-12-10T08:00:00Z',
  };

  // Completed Dec 10, 11, 12, missed Dec 13, completed Dec 14, 15, 16; Dec 17 pending
  const logs = new Set(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-14', '2026-12-15', '2026-12-16']);
  const statsPendingToday = calculateHabitStats(habit, logs, '2026-12-17');

  assert.equal(statsPendingToday.currentStreak, 3);
  assert.equal(statsPendingToday.longestStreak, 3);
  assert.equal(statsPendingToday.completedToday, false);
  assert.equal(statsPendingToday.totalScheduled, 8);
  assert.equal(statsPendingToday.totalCompleted, 6);
  assert.equal(statsPendingToday.completionRate, 75);

  // Check in today (Dec 17) -> streak becomes 4 and longest becomes 4
  logs.add('2026-12-17');
  const statsDoneToday = calculateHabitStats(habit, logs, '2026-12-17');
  assert.equal(statsDoneToday.currentStreak, 4);
  assert.equal(statsDoneToday.longestStreak, 4);
  assert.equal(statsDoneToday.completedToday, true);
});

test('calculateHabitStats respects weekday schedules, unscheduled rest days, and month/leap boundaries', () => {
  // Mon (1), Wed (3), Fri (5)
  const habit = {
    id: 'h_mwf',
    name: 'Strength Training',
    description: '',
    scheduleType: 'weekdays',
    weekdays: [1, 3, 5],
    startDate: '2024-02-26', // Monday in leap year 2024
    archived: false,
    createdAt: '2024-02-26T08:00:00Z',
    updatedAt: '2024-02-26T08:00:00Z',
  };

  assert.equal(isHabitScheduledOnDate(habit, '2024-02-28'), true); // Wed
  assert.equal(isHabitScheduledOnDate(habit, '2024-02-29'), false); // Thu (leap day, rest day)
  assert.equal(isHabitScheduledOnDate(habit, '2024-03-01'), true); // Fri

  // Completed Mon Feb 26, Wed Feb 28, Fri Mar 1; inspected on Sat Mar 2 (unscheduled rest day)
  const logs = new Set(['2024-02-26', '2024-02-28', '2024-03-01']);
  const onRestDay = calculateHabitStats(habit, logs, '2024-03-02');
  assert.equal(onRestDay.scheduledToday, false);
  assert.equal(onRestDay.currentStreak, 3);
  assert.equal(onRestDay.longestStreak, 3);
  assert.equal(onRestDay.completionRate, 100);

  // If Fri Mar 1 was missed and checked on Sat Mar 2, current streak breaks to 0 while longest stays 2
  const missedFriLogs = new Set(['2024-02-26', '2024-02-28']);
  const afterMissed = calculateHabitStats(habit, missedFriLogs, '2024-03-02');
  assert.equal(afterMissed.currentStreak, 0);
  assert.equal(afterMissed.longestStreak, 2);
});

test('buildHeatmapCells returns 12-week grid aligned to local weeks', () => {
  const habit = {
    id: 'h1',
    name: 'Journal',
    description: '',
    scheduleType: 'daily',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2026-12-01',
    archived: false,
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  };

  const cells = buildHeatmapCells({
    habits: [habit],
    logsByHabitId: new Map([['h1', new Set(['2026-12-17'])]]),
    todayKey: '2026-12-17', // Thursday
    weeks: 12,
  });

  assert.equal(cells.length, 84);
  const todayCell = cells.find((c) => c.dateKey === '2026-12-17');
  assert.equal(todayCell?.isToday, true);
  assert.equal(todayCell?.level, 4);

  const fridayCell = cells.find((c) => c.dateKey === '2026-12-18');
  assert.equal(fridayCell?.isFuture, true);
});

test('habitService persists habits, check-in/undo, archiving, and cascading deletes', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_habits_crud' });
  const bus = createEventBus();
  const svc = createHabitService(client, bus);

  const habit = await svc.createHabit({
    name: 'Hydrate',
    scheduleType: 'daily',
    startDate: '2026-12-17',
  });

  const checkedIn = await svc.toggleCheckIn(habit.id, '2026-12-17');
  assert.equal(checkedIn, true);
  assert.equal((await svc.listAllLogs()).length, 1);

  const undone = await svc.toggleCheckIn(habit.id, '2026-12-17');
  assert.equal(undone, false);
  assert.equal((await svc.listAllLogs()).length, 0);

  await svc.toggleCheckIn(habit.id, '2026-12-17');
  await svc.setHabitArchived(habit.id, true);
  assert.equal((await svc.listHabits({ includeArchived: false })).length, 0);
  assert.equal((await svc.listHabits({ includeArchived: true })).length, 1);

  await svc.deleteHabit(habit.id);
  assert.equal((await svc.listHabits({ includeArchived: true })).length, 0);
  assert.equal((await svc.listAllLogs()).length, 0);
});
