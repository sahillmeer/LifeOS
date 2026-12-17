/**
 * LifeOS Habits Domain Service
 *
 * Schedule-aware habit tracking, streak calculation, completion metrics,
 * and GitHub-style activity heatmap builder using local calendar dates.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import {
  addDaysToDateKey,
  getWeekdayFromDateKey,
  getWeekdayLabel,
  toLocalDateKey,
} from '../../shared/utils/date.js';
import { generateId } from '../../shared/utils/id.js';

/**
 * @typedef {Object} HabitRecord
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {'daily' | 'weekdays'} scheduleType
 * @property {number[]} weekdays - Array of 0..6 (0=Sun..6=Sat)
 * @property {string} startDate - Local YYYY-MM-DD when habit began
 * @property {boolean} archived
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} HabitLogRecord
 * @property {string} id
 * @property {string} habitId
 * @property {string} date - Local YYYY-MM-DD
 * @property {string} completedAt - ISO timestamp
 */

/**
 * Validates and normalizes habit input.
 * @param {Partial<HabitRecord>} input
 */
export function normalizeHabitInput(input) {
  const name = String(input?.name ?? '').trim();
  if (!name) {
    throw new Error('Habit name is required.');
  }

  const description = String(input?.description ?? '').trim();
  const scheduleType = input?.scheduleType === 'weekdays' ? 'weekdays' : 'daily';
  let weekdays = [0, 1, 2, 3, 4, 5, 6];

  if (scheduleType === 'weekdays') {
    const rawDays = Array.isArray(input?.weekdays) ? input.weekdays : [];
    weekdays = [...new Set(rawDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(
      (a, b) => a - b
    );
    if (weekdays.length === 0) {
      throw new Error('Select at least one weekday for this schedule.');
    }
  }

  const rawStart = String(input?.startDate ?? '').trim();
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : toLocalDateKey();

  return {
    name,
    description,
    scheduleType,
    weekdays,
    startDate,
  };
}

/**
 * Returns true if the habit is scheduled on the given local `YYYY-MM-DD` date.
 *
 * @param {Pick<HabitRecord, 'scheduleType' | 'weekdays'>} habit
 * @param {string} dateKey
 * @returns {boolean}
 */
export function isHabitScheduledOnDate(habit, dateKey) {
  if (habit.scheduleType !== 'weekdays') return true;
  const day = getWeekdayFromDateKey(dateKey);
  return Array.isArray(habit.weekdays) && habit.weekdays.includes(day);
}

/**
 * Formats a human-readable schedule summary.
 * @param {Pick<HabitRecord, 'scheduleType' | 'weekdays'>} habit
 * @returns {string}
 */
export function formatScheduleLabel(habit) {
  if (habit.scheduleType !== 'weekdays') return 'Every day';
  const days = [...(habit.weekdays ?? [])].sort((a, b) => a - b);
  if (days.length === 7) return 'Every day';
  if (days.join(',') === '1,2,3,4,5') return 'Weekdays';
  if (days.join(',') === '0,6') return 'Weekends';
  return days.map((d) => getWeekdayLabel(d, 'short')).join(', ');
}

/**
 * Computes the effective local start date for a habit, factoring in its
 * configured `startDate`, `createdAt`, and any earlier backfilled logs.
 *
 * @param {Pick<HabitRecord, 'startDate' | 'createdAt'>} habit
 * @param {Set<string>} logDatesSet
 * @param {string} todayKey
 * @returns {string}
 */
function resolveStartDate(habit, logDatesSet, todayKey) {
  let start = habit.startDate && /^\d{4}-\d{2}-\d{2}$/.test(habit.startDate)
    ? habit.startDate
    : habit.createdAt
      ? toLocalDateKey(new Date(habit.createdAt))
      : todayKey;

  for (const dateKey of logDatesSet) {
    if (dateKey < start) start = dateKey;
  }

  return start > todayKey ? todayKey : start;
}

/**
 * Computes schedule-aware streak and completion statistics for a habit.
 *
 * Rules:
 * - Unscheduled days never break or inflate a streak.
 * - If today is scheduled and not yet completed, the ongoing streak up to the
 *   previous scheduled day remains intact until today ends.
 * - Any missed scheduled day before `todayKey` resets the streak to 0.
 *
 * @param {HabitRecord} habit
 * @param {Set<string>} logDatesSet
 * @param {string} [todayKey=toLocalDateKey()]
 */
export function calculateHabitStats(habit, logDatesSet, todayKey = toLocalDateKey()) {
  const effectiveStart = resolveStartDate(habit, logDatesSet, todayKey);
  const weekStart = addDaysToDateKey(todayKey, -6);
  const monthStart = addDaysToDateKey(todayKey, -29);

  // 1. Current streak (walk backwards from todayKey to effectiveStart)
  let currentStreak = 0;
  let cursor = todayKey;
  while (cursor >= effectiveStart) {
    if (isHabitScheduledOnDate(habit, cursor)) {
      if (logDatesSet.has(cursor)) {
        currentStreak += 1;
      } else if (cursor !== todayKey) {
        // Missed a scheduled day prior to today -> streak broken
        break;
      }
    }
    cursor = addDaysToDateKey(cursor, -1);
  }

  // 2. Longest streak & period completion rates (walk forward chronologically)
  let longestStreak = 0;
  let runningStreak = 0;
  let totalScheduled = 0;
  let totalCompleted = 0;
  let weeklyScheduled = 0;
  let weeklyCompleted = 0;
  let monthlyScheduled = 0;
  let monthlyCompleted = 0;

  let day = effectiveStart;
  while (day <= todayKey) {
    if (isHabitScheduledOnDate(habit, day)) {
      const done = logDatesSet.has(day);
      totalScheduled += 1;
      if (done) {
        totalCompleted += 1;
        runningStreak += 1;
        if (runningStreak > longestStreak) {
          longestStreak = runningStreak;
        }
      } else {
        runningStreak = 0;
      }

      if (day >= weekStart) {
        weeklyScheduled += 1;
        if (done) weeklyCompleted += 1;
      }
      if (day >= monthStart) {
        monthlyScheduled += 1;
        if (done) monthlyCompleted += 1;
      }
    }
    day = addDaysToDateKey(day, 1);
  }

  const toPct = (done, sched) => (sched > 0 ? Math.round((done / sched) * 100) : 0);

  return {
    effectiveStart,
    currentStreak,
    longestStreak,
    totalScheduled,
    totalCompleted,
    completionRate: toPct(totalCompleted, totalScheduled),
    weeklyCompleted,
    weeklyScheduled,
    weeklyRate: toPct(weeklyCompleted, weeklyScheduled),
    monthlyCompleted,
    monthlyScheduled,
    monthlyRate: toPct(monthlyCompleted, monthlyScheduled),
    scheduledToday: isHabitScheduledOnDate(habit, todayKey),
    completedToday: logDatesSet.has(todayKey),
  };
}

/**
 * Builds a GitHub-style calendar heatmap matrix spanning `weeks` week columns
 * aligned Sun..Sat ending on the week containing `todayKey`.
 *
 * @param {Object} options
 * @param {HabitRecord[]} options.habits
 * @param {Map<string, Set<string>>} options.logsByHabitId
 * @param {string} [options.todayKey=toLocalDateKey()]
 * @param {number} [options.weeks=12]
 * @param {number} [options.weekStartDay=0] - 0=Sun, 1=Mon
 */
export function buildHeatmapCells({
  habits,
  logsByHabitId,
  todayKey = toLocalDateKey(),
  weeks = 12,
  weekStartDay = 0,
}) {
  const todayWeekday = getWeekdayFromDateKey(todayKey); // 0=Sun..6=Sat
  const offsetFromWeekStart = (todayWeekday - weekStartDay + 7) % 7;
  const weekEndDate = addDaysToDateKey(todayKey, 6 - offsetFromWeekStart);
  const totalDays = weeks * 7;
  const gridStartDate = addDaysToDateKey(weekEndDate, -(totalDays - 1));

  const cells = [];
  for (let i = 0; i < totalDays; i += 1) {
    const dateKey = addDaysToDateKey(gridStartDate, i);
    const isFuture = dateKey > todayKey;
    const isToday = dateKey === todayKey;

    if (isFuture) {
      cells.push({
        dateKey,
        scheduled: 0,
        completed: 0,
        level: 0,
        isFuture: true,
        isToday: false,
      });
      continue;
    }

    let scheduled = 0;
    let completed = 0;

    for (const habit of habits) {
      const start = resolveStartDate(habit, logsByHabitId.get(habit.id) ?? new Set(), todayKey);
      if (dateKey < start) continue;
      if (isHabitScheduledOnDate(habit, dateKey)) {
        scheduled += 1;
        if (logsByHabitId.get(habit.id)?.has(dateKey)) {
          completed += 1;
        }
      }
    }

    let level = 0;
    if (completed > 0 && scheduled > 0) {
      const ratio = completed / scheduled;
      if (ratio >= 1) level = 4;
      else if (ratio >= 0.67) level = 3;
      else if (ratio >= 0.34) level = 2;
      else level = 1;
    }

    cells.push({
      dateKey,
      scheduled,
      completed,
      level,
      isFuture: false,
      isToday,
    });
  }

  return cells;
}

/**
 * Groups habit log records by `habitId` into `Map<string, Set<string>>`.
 * @param {HabitLogRecord[]} logs
 * @returns {Map<string, Set<string>>}
 */
export function groupLogsByHabit(logs) {
  /** @type {Map<string, Set<string>>} */
  const map = new Map();
  for (const log of logs) {
    if (!map.has(log.habitId)) {
      map.set(log.habitId, new Set());
    }
    map.get(log.habitId).add(log.date);
  }
  return map;
}

/**
 * Creates a habit service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createHabitService(dbClient = defaultDb, bus = defaultBus) {
  /**
   * Lists habits, optionally filtering out archived habits.
   * @param {Object} [options]
   * @param {boolean} [options.includeArchived=false]
   * @returns {Promise<HabitRecord[]>}
   */
  async function listHabits({ includeArchived = false } = {}) {
    const all = await dbClient.getAll('habits');
    const filtered = includeArchived ? all : all.filter((h) => !h.archived);
    return filtered.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }

  /** @returns {Promise<HabitLogRecord[]>} */
  async function listAllLogs() {
    return dbClient.getAll('habit_logs');
  }

  /**
   * Creates a new habit.
   * @param {Partial<HabitRecord>} input
   * @returns {Promise<HabitRecord>}
   */
  async function createHabit(input) {
    const normalized = normalizeHabitInput(input);
    const now = new Date().toISOString();
    /** @type {HabitRecord} */
    const record = {
      id: generateId('hab'),
      ...normalized,
      archived: false,
      createdAt: now,
      updatedAt: now,
    };
    await dbClient.put('habits', record);
    bus.emit('habits:changed', { action: 'create', habit: record });
    return record;
  }

  /**
   * Updates an existing habit's name, description, or schedule.
   * @param {string} id
   * @param {Partial<HabitRecord>} patch
   * @returns {Promise<HabitRecord>}
   */
  async function updateHabit(id, patch) {
    const existing = await dbClient.getById('habits', id);
    if (!existing) {
      throw new Error('Habit not found.');
    }
    const normalized = normalizeHabitInput({ ...existing, ...patch });
    /** @type {HabitRecord} */
    const updated = {
      ...existing,
      ...normalized,
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('habits', updated);
    bus.emit('habits:changed', { action: 'update', habit: updated });
    return updated;
  }

  /**
   * Archives or restores a habit without deleting its log history.
   * @param {string} id
   * @param {boolean} [archived=true]
   * @returns {Promise<HabitRecord>}
   */
  async function setHabitArchived(id, archived = true) {
    const existing = await dbClient.getById('habits', id);
    if (!existing) {
      throw new Error('Habit not found.');
    }
    const updated = {
      ...existing,
      archived: Boolean(archived),
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('habits', updated);
    bus.emit('habits:changed', { action: 'archive', habit: updated });
    return updated;
  }

  /**
   * Permanently deletes a habit and all associated check-in logs.
   * @param {string} id
   * @returns {Promise<void>}
   */
  async function deleteHabit(id) {
    const relatedLogs = await dbClient.queryByIndex('habit_logs', 'habitId', id);
    await dbClient.withTransaction(['habits', 'habit_logs'], 'readwrite', (tx) => {
      tx.objectStore('habits').delete(id);
      const logStore = tx.objectStore('habit_logs');
      for (const log of relatedLogs) {
        logStore.delete(log.id);
      }
    });
    bus.emit('habits:changed', { action: 'delete', id });
  }

  /**
   * Toggles a habit check-in for a specific local `YYYY-MM-DD` date.
   * Returns `true` if checked in, `false` if undone.
   *
   * @param {string} habitId
   * @param {string} [dateKey=toLocalDateKey()]
   * @returns {Promise<boolean>}
   */
  async function toggleCheckIn(habitId, dateKey = toLocalDateKey()) {
    const existingMatches = await dbClient.queryByIndex('habit_logs', 'habit_date', [
      habitId,
      dateKey,
    ]);

    if (existingMatches.length > 0) {
      await dbClient.withTransaction('habit_logs', 'readwrite', (tx) => {
        const store = tx.objectStore('habit_logs');
        for (const match of existingMatches) {
          store.delete(match.id);
        }
      });
      bus.emit('habits:changed', { action: 'unlog', habitId, dateKey });
      return false;
    }

    /** @type {HabitLogRecord} */
    const logRecord = {
      id: `${habitId}__${dateKey}`,
      habitId,
      date: dateKey,
      completedAt: new Date().toISOString(),
    };
    await dbClient.put('habit_logs', logRecord);
    bus.emit('habits:changed', { action: 'log', habitId, dateKey });
    return true;
  }

  return {
    listHabits,
    listAllLogs,
    createHabit,
    updateHabit,
    setHabitArchived,
    deleteHabit,
    toggleCheckIn,
  };
}

export const habitService = createHabitService();
