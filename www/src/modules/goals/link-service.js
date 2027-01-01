/**
 * LifeOS Goal Linking Domain Service
 *
 * Manages reference-only links between goals and existing Tasks, Habits,
 * and Study Sessions, plus single-source progress calculation helpers.
 *
 * Note on habit schedules: LifeOS stores only a habit's current `scheduleType`
 * and `weekdays` (no schedule history is recorded). Historical habit-goal
 * calculations therefore evaluate dates using the habit's current schedule.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import { addDaysToDateKey, formatRelativeDateKey, toLocalDateKey } from '../../shared/utils/date.js';
import { isTaskOverdue } from '../tasks/service.js';
import { calculateHabitStats, groupLogsByHabit, isHabitScheduledOnDate } from '../habits/service.js';
import { formatDurationHuman } from '../study/service.js';

export const GOAL_LINK_TYPES = Object.freeze(['task', 'habit', 'study_session']);
export const GOAL_PROGRESS_SOURCES = Object.freeze(['manual', 'milestones', 'tasks', 'habits', 'study']);

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @typedef {'task' | 'habit' | 'study_session'} GoalLinkItemType
 * @typedef {'manual' | 'milestones' | 'tasks' | 'habits' | 'study'} GoalProgressSource
 *
 * @typedef {Object} GoalLinkRecord
 * @property {string} id
 * @property {string} goalId
 * @property {GoalLinkItemType} itemType
 * @property {string} itemId
 * @property {string} createdAt
 */

/**
 * Builds the deterministic primary key for a `goal_links` record.
 * @param {string} goalId
 * @param {GoalLinkItemType} itemType
 * @param {string} itemId
 * @returns {string}
 */
export function buildGoalLinkId(goalId, itemType, itemId) {
  return `${goalId}__${itemType}__${itemId}`;
}

/**
 * Validates a goal link tuple.
 * @param {any} goalId
 * @param {any} itemType
 * @param {any} itemId
 */
export function isValidGoalLink(goalId, itemType, itemId) {
  return (
    typeof goalId === 'string' &&
    goalId.trim().length > 0 &&
    GOAL_LINK_TYPES.includes(itemType) &&
    typeof itemId === 'string' &&
    itemId.trim().length > 0
  );
}

/**
 * Resolves the effective progress source for a goal while preserving
 * exact legacy behavior when `goal.progressSource` is absent.
 *
 * @param {import('./service.js').GoalRecord} goal
 * @param {import('./service.js').GoalMilestoneRecord[]} [milestones=[]]
 * @returns {GoalProgressSource}
 */
export function resolveEffectiveProgressSource(goal, milestones = []) {
  if (goal?.progressSource && GOAL_PROGRESS_SOURCES.includes(goal.progressSource)) {
    return goal.progressSource;
  }
  return milestones.length > 0 ? 'milestones' : 'manual';
}

/**
 * Computes the inclusive date window used to evaluate linked study sessions.
 * Upper bound is strictly capped at `min(goal.targetDate, todayKey)` (or `todayKey`
 * when no target date exists), so future-dated sessions never count even when
 * `includePreGoalStudySessions` is enabled.
 *
 * @param {Pick<import('./service.js').GoalRecord, 'startDate' | 'targetDate' | 'includePreGoalStudySessions'>} goal
 * @param {string} [todayKey=toLocalDateKey()]
 * @returns {{ lowerBound: string | null, upperBound: string, goalStart: string | null, targetDate: string | null }}
 */
export function resolveGoalStudyWindow(goal, todayKey = toLocalDateKey()) {
  const goalStart = goal?.startDate && DATE_KEY_RE.test(goal.startDate) ? goal.startDate : null;
  const targetDate = goal?.targetDate && DATE_KEY_RE.test(goal.targetDate) ? goal.targetDate : null;
  const upperBound = targetDate && targetDate < todayKey ? targetDate : todayKey;
  const lowerBound = goal?.includePreGoalStudySessions ? null : goalStart;
  return { lowerBound, upperBound, goalStart, targetDate };
}

/**
 * Classifies a study session date against a goal's active study window.
 * @param {string} sessionDate
 * @param {ReturnType<typeof resolveGoalStudyWindow>} window
 * @param {string} todayKey
 * @returns {{ isCounted: boolean, reason: 'before_start' | 'future' | 'after_target' | null, isBeforeStart: boolean, isFuture: boolean }}
 */
export function classifyStudySessionDate(sessionDate, window, todayKey) {
  const isBeforeStart = Boolean(window.goalStart && sessionDate && sessionDate < window.goalStart);
  const isFuture = Boolean(sessionDate && sessionDate > todayKey);

  if (isFuture) {
    return { isCounted: false, reason: 'future', isBeforeStart, isFuture: true };
  }
  if (window.targetDate && sessionDate && sessionDate > window.targetDate) {
    return { isCounted: false, reason: 'after_target', isBeforeStart, isFuture: false };
  }
  if (window.lowerBound && sessionDate && sessionDate < window.lowerBound) {
    return { isCounted: false, reason: 'before_start', isBeforeStart: true, isFuture: false };
  }
  return { isCounted: true, reason: null, isBeforeStart, isFuture: false };
}

/**
 * Evaluates a single habit's scheduled occurrences and completed logs inside a goal's window.
 *
 * Uses the habit's current `scheduleType` and `weekdays` (no schedule history is stored).
 * Strictly ignores pre-goal logs, future logs, and unscheduled rest-day logs.
 *
 * @param {import('../habits/service.js').HabitRecord} habit
 * @param {Set<string>} logSet
 * @param {import('./service.js').GoalRecord} goal
 * @param {string} [todayKey=toLocalDateKey()]
 */
export function computeHabitGoalWindow(habit, logSet, goal, todayKey = toLocalDateKey()) {
  const goalStart = goal?.startDate && DATE_KEY_RE.test(goal.startDate) ? goal.startDate : todayKey;
  const habitBaseStart =
    habit.startDate && DATE_KEY_RE.test(habit.startDate)
      ? habit.startDate
      : habit.createdAt
        ? toLocalDateKey(new Date(habit.createdAt))
        : goalStart;

  const windowStart = habitBaseStart > goalStart ? habitBaseStart : goalStart;
  const isFiniteGoal = Boolean(goal?.targetDate && DATE_KEY_RE.test(goal.targetDate));
  const windowEnd = isFiniteGoal ? goal.targetDate : todayKey;
  const completedUpper = windowEnd < todayKey ? windowEnd : todayKey;

  let scheduled = 0;
  let scheduledSoFar = 0;
  let completed = 0;

  if (windowStart <= windowEnd) {
    let cursor = windowStart;
    while (cursor <= windowEnd) {
      if (isHabitScheduledOnDate(habit, cursor)) {
        scheduled += 1;
        if (cursor <= completedUpper) {
          scheduledSoFar += 1;
          if (logSet.has(cursor)) {
            completed += 1;
          }
        }
      }
      cursor = addDaysToDateKey(cursor, 1);
    }
  }

  return {
    windowStart,
    windowEnd,
    isFiniteGoal,
    scheduled,
    scheduledSoFar,
    completed,
  };
}

/**
 * Computes Linked Tasks progress for a goal.
 *
 * @param {GoalLinkRecord[]} goalLinks
 * @param {import('../tasks/service.js').TaskRecord[]} tasks
 */
export function computeGoalTasksProgress(goalLinks = [], tasks = []) {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set();
  let availableCount = 0;
  let completedCount = 0;
  let excludedCount = 0;

  for (const link of goalLinks) {
    if (link?.itemType !== 'task' || !link.itemId || seen.has(link.itemId)) continue;
    seen.add(link.itemId);

    const task = taskMap.get(link.itemId);
    if (!task) {
      excludedCount += 1;
      continue;
    }
    availableCount += 1;
    if (task.status === 'done') {
      completedCount += 1;
    }
  }

  if (availableCount === 0) {
    return {
      mode: /** @type {const} */ ('tasks'),
      percentage: null,
      barPercentage: 0,
      hasDenominator: false,
      isFiniteGoal: true,
      metricLabel: 'No available linked tasks',
      completedCount: 0,
      availableCount: 0,
      excludedCount,
      totalMilestones: 0,
      completedMilestones: 0,
      remainingMilestones: 0,
    };
  }

  const percentage = Math.round((completedCount / availableCount) * 100);
  return {
    mode: /** @type {const} */ ('tasks'),
    percentage,
    barPercentage: percentage,
    hasDenominator: true,
    isFiniteGoal: true,
    metricLabel: `${completedCount}/${availableCount} tasks`,
    completedCount,
    availableCount,
    excludedCount,
    totalMilestones: 0,
    completedMilestones: 0,
    remainingMilestones: 0,
  };
}

/**
 * Computes Linked Habits progress for a goal (date-bounded finite adherence
 * when `targetDate` is set, or open-ended consistency to date when unset).
 *
 * @param {import('./service.js').GoalRecord} goal
 * @param {GoalLinkRecord[]} goalLinks
 * @param {import('../habits/service.js').HabitRecord[]} habits
 * @param {import('../habits/service.js').HabitLogRecord[]} habitLogs
 * @param {string} [todayKey=toLocalDateKey()]
 */
export function computeGoalHabitsProgress(goal, goalLinks = [], habits = [], habitLogs = [], todayKey = toLocalDateKey()) {
  const habitMap = new Map(habits.map((h) => [h.id, h]));
  const logsByHabit = groupLogsByHabit(habitLogs);
  const seen = new Set();
  const isFiniteGoal = Boolean(goal?.targetDate && DATE_KEY_RE.test(goal.targetDate));

  let activeHabitCount = 0;
  let excludedCount = 0;
  let totalScheduled = 0;
  let totalScheduledSoFar = 0;
  let totalCompleted = 0;

  for (const link of goalLinks) {
    if (link?.itemType !== 'habit' || !link.itemId || seen.has(link.itemId)) continue;
    seen.add(link.itemId);

    const habit = habitMap.get(link.itemId);
    if (!habit || habit.archived) {
      excludedCount += 1;
      continue;
    }

    activeHabitCount += 1;
    const win = computeHabitGoalWindow(habit, logsByHabit.get(habit.id) ?? new Set(), goal, todayKey);
    totalScheduled += win.scheduled;
    totalScheduledSoFar += win.scheduledSoFar;
    totalCompleted += win.completed;
  }

  if (totalScheduled === 0) {
    return {
      mode: /** @type {const} */ ('habits'),
      percentage: null,
      barPercentage: 0,
      hasDenominator: false,
      isFiniteGoal,
      metricLabel: activeHabitCount === 0 ? 'No active linked habits' : 'No scheduled days yet',
      completedOccurrences: 0,
      scheduledOccurrences: 0,
      scheduledSoFar: 0,
      activeHabitCount,
      excludedCount,
      totalMilestones: 0,
      completedMilestones: 0,
      remainingMilestones: 0,
    };
  }

  const percentage = Math.min(100, Math.round((totalCompleted / totalScheduled) * 100));
  return {
    mode: /** @type {const} */ ('habits'),
    percentage,
    barPercentage: percentage,
    hasDenominator: true,
    isFiniteGoal,
    metricLabel: isFiniteGoal
      ? `${totalCompleted}/${totalScheduled} scheduled days`
      : `${percentage}% consistency (${totalCompleted}/${totalScheduled})`,
    completedOccurrences: totalCompleted,
    scheduledOccurrences: totalScheduled,
    scheduledSoFar: totalScheduledSoFar,
    activeHabitCount,
    excludedCount,
    totalMilestones: 0,
    completedMilestones: 0,
    remainingMilestones: 0,
  };
}

/**
 * Computes Linked Study Time progress for a goal against an explicit `targetStudyMinutes`.
 * Never invents a default target and never counts future-dated sessions.
 *
 * @param {import('./service.js').GoalRecord} goal
 * @param {GoalLinkRecord[]} goalLinks
 * @param {import('../study/service.js').StudySession[]} studySessions
 * @param {string} [todayKey=toLocalDateKey()]
 */
export function computeGoalStudyProgress(goal, goalLinks = [], studySessions = [], todayKey = toLocalDateKey()) {
  const sessionMap = new Map(studySessions.map((s) => [s.id, s]));
  const window = resolveGoalStudyWindow(goal, todayKey);
  const seen = new Set();

  let loggedSeconds = 0;
  let countedSessions = 0;
  let excludedCount = 0;
  let preGoalExcludedCount = 0;
  let futureExcludedCount = 0;
  let afterTargetExcludedCount = 0;

  for (const link of goalLinks) {
    if (link?.itemType !== 'study_session' || !link.itemId || seen.has(link.itemId)) continue;
    seen.add(link.itemId);

    const session = sessionMap.get(link.itemId);
    if (!session) {
      excludedCount += 1;
      continue;
    }

    const cls = classifyStudySessionDate(session.date, window, todayKey);
    if (!cls.isCounted) {
      if (cls.reason === 'before_start') preGoalExcludedCount += 1;
      else if (cls.reason === 'future') futureExcludedCount += 1;
      else if (cls.reason === 'after_target') afterTargetExcludedCount += 1;
      continue;
    }

    loggedSeconds += Math.max(0, Number(session.durationSeconds) || 0);
    countedSessions += 1;
  }

  const rawTarget = goal?.targetStudyMinutes;
  const targetMinutes =
    typeof rawTarget === 'number' && Number.isFinite(rawTarget) && rawTarget > 0
      ? Math.round(rawTarget)
      : null;

  if (targetMinutes === null) {
    return {
      mode: /** @type {const} */ ('study'),
      percentage: null,
      barPercentage: 0,
      hasDenominator: false,
      isFiniteGoal: true,
      metricLabel: `${formatDurationHuman(loggedSeconds)} logged · Set target`,
      loggedSeconds,
      targetSeconds: null,
      targetMinutes: null,
      countedSessions,
      excludedCount,
      preGoalExcludedCount,
      futureExcludedCount,
      afterTargetExcludedCount,
      overTarget: false,
      totalMilestones: 0,
      completedMilestones: 0,
      remainingMilestones: 0,
    };
  }

  const targetSeconds = targetMinutes * 60;
  const percentage = Math.min(100, Math.round((loggedSeconds / targetSeconds) * 100));
  const overTarget = loggedSeconds > targetSeconds;
  const metricLabel = overTarget
    ? `${formatDurationHuman(loggedSeconds)} / ${formatDurationHuman(targetSeconds)} · Target reached`
    : `${formatDurationHuman(loggedSeconds)} / ${formatDurationHuman(targetSeconds)}`;

  return {
    mode: /** @type {const} */ ('study'),
    percentage,
    barPercentage: percentage,
    hasDenominator: true,
    isFiniteGoal: true,
    metricLabel,
    loggedSeconds,
    targetSeconds,
    targetMinutes,
    countedSessions,
    excludedCount,
    preGoalExcludedCount,
    futureExcludedCount,
    afterTargetExcludedCount,
    overTarget,
    totalMilestones: 0,
    completedMilestones: 0,
    remainingMilestones: 0,
  };
}

/**
 * Groups `goal_links` records by `goalId`.
 * @param {GoalLinkRecord[]} links
 * @returns {Map<string, GoalLinkRecord[]>}
 */
export function groupLinksByGoal(links = []) {
  /** @type {Map<string, GoalLinkRecord[]>} */
  const map = new Map();
  for (const link of links) {
    if (!link?.goalId) continue;
    if (!map.has(link.goalId)) {
      map.set(link.goalId, []);
    }
    map.get(link.goalId).push(link);
  }
  return map;
}

/**
 * Resolves a goal's linked records against live Tasks, Habits, and Study Sessions.
 * Gracefully represents deleted, archived, and out-of-window items without hiding them.
 */
export function resolveGoalLinks({
  goal,
  links = [],
  tasks = [],
  habits = [],
  habitLogs = [],
  studySessions = [],
  activeSource,
  todayKey = toLocalDateKey(),
}) {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const habitMap = new Map(habits.map((h) => [h.id, h]));
  const sessionMap = new Map(studySessions.map((s) => [s.id, s]));
  const logsByHabit = groupLogsByHabit(habitLogs);
  const studyWindow = resolveGoalStudyWindow(goal, todayKey);
  const source = activeSource ?? goal?.progressSource ?? null;

  return links.map((link) => {
    const typeMatchesSource =
      (source === 'tasks' && link.itemType === 'task') ||
      (source === 'habits' && link.itemType === 'habit') ||
      (source === 'study' && link.itemType === 'study_session');

    if (link.itemType === 'task') {
      const task = taskMap.get(link.itemId);
      if (!task) {
        return {
          link,
          id: link.id,
          itemType: /** @type {const} */ ('task'),
          typeLabel: 'Task',
          itemId: link.itemId,
          state: /** @type {const} */ ('missing'),
          title: 'Task unavailable',
          subtitle: 'Deleted or unavailable',
          statusLabel: 'Excluded',
          completed: false,
          overdue: false,
          typeMatchesSource,
          isCounted: false,
          exclusionReason: 'missing',
          route: '/tasks',
        };
      }
      const completed = task.status === 'done';
      const overdue = isTaskOverdue(task, todayKey);
      const dueLabel = task.dueDate ? formatRelativeDateKey(task.dueDate, todayKey) : '';
      return {
        link,
        id: link.id,
        itemType: /** @type {const} */ ('task'),
        typeLabel: 'Task',
        itemId: task.id,
        state: /** @type {const} */ ('ready'),
        title: task.title,
        subtitle: task.category || 'Personal',
        statusLabel: completed ? 'Done' : overdue ? `Overdue · ${dueLabel}` : dueLabel || 'Pending',
        completed,
        overdue,
        typeMatchesSource,
        isCounted: typeMatchesSource,
        exclusionReason: null,
        route: '/tasks',
      };
    }

    if (link.itemType === 'habit') {
      const habit = habitMap.get(link.itemId);
      if (!habit) {
        return {
          link,
          id: link.id,
          itemType: /** @type {const} */ ('habit'),
          typeLabel: 'Habit',
          itemId: link.itemId,
          state: /** @type {const} */ ('missing'),
          title: 'Habit unavailable',
          subtitle: 'Deleted or unavailable',
          statusLabel: 'Excluded',
          completed: false,
          overdue: false,
          typeMatchesSource,
          isCounted: false,
          exclusionReason: 'missing',
          route: '/habits',
        };
      }
      const archived = Boolean(habit.archived);
      const logSet = logsByHabit.get(habit.id) ?? new Set();
      const stats = calculateHabitStats(habit, logSet, todayKey);
      const win = computeHabitGoalWindow(habit, logSet, goal, todayKey);
      return {
        link,
        id: link.id,
        itemType: /** @type {const} */ ('habit'),
        typeLabel: 'Habit',
        itemId: habit.id,
        state: /** @type {'archived' | 'ready'} */ (archived ? 'archived' : 'ready'),
        title: habit.name,
        subtitle: archived
          ? 'Archived · excluded'
          : win.scheduled > 0
            ? `${win.completed}/${win.scheduled}d${stats.currentStreak > 0 ? ` · ${stats.currentStreak}d streak` : ''}`
            : 'No scheduled days yet',
        statusLabel: archived ? 'Archived' : stats.completedToday ? 'Done today' : stats.scheduledToday ? 'Due today' : 'Rest day',
        completed: stats.completedToday,
        overdue: false,
        typeMatchesSource,
        isCounted: typeMatchesSource && !archived && win.scheduled > 0,
        exclusionReason: archived ? 'archived' : null,
        habitWindow: win,
        route: '/habits',
      };
    }

    // study_session
    const session = sessionMap.get(link.itemId);
    if (!session) {
      return {
        link,
        id: link.id,
        itemType: /** @type {const} */ ('study_session'),
        typeLabel: 'Study',
        itemId: link.itemId,
        state: /** @type {const} */ ('missing'),
        title: 'Study session unavailable',
        subtitle: 'Deleted or unavailable',
        statusLabel: 'Excluded',
        completed: false,
        overdue: false,
        typeMatchesSource,
        isCounted: false,
        exclusionReason: 'missing',
        route: '/study',
      };
    }

    const cls = classifyStudySessionDate(session.date, studyWindow, todayKey);
    const title = session.topic ? `${session.subject} · ${session.topic}` : session.subject || 'General Study';
    const dateLabel = session.date ? formatRelativeDateKey(session.date, todayKey) : '';
    const statusLabel =
      cls.reason === 'future'
        ? 'Future · excluded'
        : cls.reason === 'after_target'
          ? 'After target'
          : cls.reason === 'before_start'
            ? 'Before start'
            : formatDurationHuman(session.durationSeconds);

    return {
      link,
      id: link.id,
      itemType: /** @type {const} */ ('study_session'),
      typeLabel: 'Study',
      itemId: session.id,
      state: /** @type {const} */ ('ready'),
      title,
      subtitle: [dateLabel, formatDurationHuman(session.durationSeconds), cls.isBeforeStart ? 'Before start' : '']
        .filter(Boolean)
        .join(' · '),
      statusLabel,
      completed: false,
      overdue: false,
      typeMatchesSource,
      isCounted: typeMatchesSource && cls.isCounted,
      exclusionReason: cls.reason,
      isBeforeStart: cls.isBeforeStart,
      isFuture: cls.isFuture,
      durationSeconds: session.durationSeconds,
      date: session.date,
      route: '/study',
    };
  });
}

/**
 * Builds the filterable, searchable candidate list for the Link Activity sheet.
 * Excludes archived habits from selection.
 */
export function buildLinkCandidateList({
  goal,
  allLinks = [],
  tasks = [],
  habits = [],
  habitLogs = [],
  studySessions = [],
  typeFilter = 'all',
  subjectFilter = 'all',
  search = '',
  todayKey = toLocalDateKey(),
}) {
  const thisGoalLinked = new Set();
  /** @type {Map<string, Set<string>>} */
  const otherGoalsByItem = new Map();

  for (const link of allLinks) {
    if (!link?.goalId || !link?.itemType || !link?.itemId) continue;
    const key = `${link.itemType}:${link.itemId}`;
    if (link.goalId === goal.id) {
      thisGoalLinked.add(key);
    } else {
      if (!otherGoalsByItem.has(key)) otherGoalsByItem.set(key, new Set());
      otherGoalsByItem.get(key).add(link.goalId);
    }
  }

  const logsByHabit = groupLogsByHabit(habitLogs);
  const studyWindow = resolveGoalStudyWindow(goal, todayKey);
  const candidates = [];

  if (typeFilter === 'all' || typeFilter === 'task') {
    for (const task of tasks) {
      const key = `task:${task.id}`;
      const completed = task.status === 'done';
      const overdue = isTaskOverdue(task, todayKey);
      const dueLabel = task.dueDate ? formatRelativeDateKey(task.dueDate, todayKey) : '';
      candidates.push({
        itemType: /** @type {const} */ ('task'),
        typeLabel: 'Task',
        itemId: task.id,
        title: task.title,
        subtitle: task.category || 'Personal',
        statusLabel: completed ? 'Done' : overdue ? `Overdue · ${dueLabel}` : dueLabel || 'Pending',
        completed,
        overdue,
        isBeforeStart: false,
        isFuture: false,
        isAlreadyLinked: thisGoalLinked.has(key),
        otherGoalCount: otherGoalsByItem.get(key)?.size ?? 0,
        sortGroup: completed ? 2 : overdue ? 0 : 1,
        sortTie: task.dueDate || '9999-99-99',
      });
    }
  }

  if (typeFilter === 'all' || typeFilter === 'habit') {
    for (const habit of habits) {
      if (habit.archived) continue;
      const key = `habit:${habit.id}`;
      const stats = calculateHabitStats(habit, logsByHabit.get(habit.id) ?? new Set(), todayKey);
      candidates.push({
        itemType: /** @type {const} */ ('habit'),
        typeLabel: 'Habit',
        itemId: habit.id,
        title: habit.name,
        subtitle: stats.currentStreak > 0 ? `${stats.currentStreak}d streak` : stats.scheduledToday ? 'Scheduled today' : 'Rest day',
        statusLabel: stats.completedToday ? 'Done today' : stats.scheduledToday ? 'Pending today' : 'Rest day',
        completed: stats.completedToday,
        overdue: false,
        isBeforeStart: false,
        isFuture: false,
        isAlreadyLinked: thisGoalLinked.has(key),
        otherGoalCount: otherGoalsByItem.get(key)?.size ?? 0,
        sortGroup: stats.completedToday ? 2 : stats.scheduledToday ? 0 : 1,
        sortTie: habit.name.toLowerCase(),
      });
    }
  }

  if (typeFilter === 'all' || typeFilter === 'study_session') {
    for (const session of studySessions) {
      const subj = session.subject || 'General Study';
      if (subjectFilter !== 'all' && subj !== subjectFilter) continue;
      const key = `study_session:${session.id}`;
      const cls = classifyStudySessionDate(session.date, studyWindow, todayKey);
      const dateLabel = session.date ? formatRelativeDateKey(session.date, todayKey) : '';
      const durLabel = formatDurationHuman(session.durationSeconds);
      const tags = [dateLabel, durLabel];
      if (cls.isFuture) tags.push('Future');
      else if (cls.isBeforeStart) tags.push('Before start');
      candidates.push({
        itemType: /** @type {const} */ ('study_session'),
        typeLabel: 'Study',
        itemId: session.id,
        subject: subj,
        title: session.topic ? `${subj} · ${session.topic}` : subj,
        subtitle: tags.filter(Boolean).join(' · '),
        statusLabel: cls.isFuture ? 'Future' : cls.isBeforeStart ? 'Before start' : durLabel,
        completed: false,
        overdue: false,
        isBeforeStart: cls.isBeforeStart,
        isFuture: cls.isFuture,
        isAlreadyLinked: thisGoalLinked.has(key),
        otherGoalCount: otherGoalsByItem.get(key)?.size ?? 0,
        sortGroup: cls.isFuture ? 3 : cls.isBeforeStart ? 2 : 1,
        sortTie: session.date ? `${99999999 - Number(session.date.replace(/-/g, ''))}` : '99999999',
      });
    }
  }

  const q = search.trim().toLowerCase();
  const filtered = q
    ? candidates.filter((item) =>
        `${item.title} ${item.subtitle} ${item.typeLabel} ${item.statusLabel}`
          .toLowerCase()
          .includes(q)
      )
    : candidates;

  return filtered.sort((a, b) => {
    if (a.sortGroup !== b.sortGroup) return a.sortGroup - b.sortGroup;
    if (a.sortTie !== b.sortTie) return a.sortTie.localeCompare(b.sortTie);
    return a.title.localeCompare(b.title);
  });
}

/**
 * Creates a Goal Link service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createGoalLinkService(dbClient = defaultDb, bus = defaultBus) {
  /** @returns {Promise<GoalLinkRecord[]>} */
  async function listAllLinks() {
    return dbClient.getAll('goal_links');
  }

  /**
   * Lists all links belonging to a specific goal.
   * @param {string} goalId
   * @returns {Promise<GoalLinkRecord[]>}
   */
  async function listLinksForGoal(goalId) {
    return dbClient.queryByIndex('goal_links', 'goalId', goalId);
  }

  /**
   * Creates a reference link from a goal to an existing task, habit, or study session.
   * Prevents duplicate `(goalId, itemType, itemId)` links.
   *
   * @param {string} goalId
   * @param {GoalLinkItemType} itemType
   * @param {string} itemId
   * @returns {Promise<GoalLinkRecord>}
   */
  async function linkItem(goalId, itemType, itemId) {
    if (!isValidGoalLink(goalId, itemType, itemId)) {
      throw new Error('Invalid goal link reference.');
    }

    const existing = await dbClient.queryByIndex('goal_links', 'goal_item', [
      goalId,
      itemType,
      itemId,
    ]);
    if (existing.length > 0) {
      throw new Error('This activity is already linked to the goal.');
    }

    /** @type {GoalLinkRecord} */
    const record = {
      id: buildGoalLinkId(goalId, itemType, itemId),
      goalId,
      itemType,
      itemId,
      createdAt: new Date().toISOString(),
    };
    await dbClient.put('goal_links', record);
    bus.emit('goalLinks:changed', { action: 'link', goalId, link: record });
    return record;
  }

  /**
   * Removes a link without modifying or deleting the original activity.
   * Accepts either a link `id` string or `{ goalId, itemType, itemId }`.
   *
   * @param {string | { goalId: string, itemType: GoalLinkItemType, itemId: string }} target
   * @returns {Promise<void>}
   */
  async function unlinkItem(target) {
    let linkId = '';
    let goalId = '';

    if (typeof target === 'string') {
      const existing = await dbClient.getById('goal_links', target);
      if (!existing) return;
      linkId = existing.id;
      goalId = existing.goalId;
    } else if (target && isValidGoalLink(target.goalId, target.itemType, target.itemId)) {
      const matches = await dbClient.queryByIndex('goal_links', 'goal_item', [
        target.goalId,
        target.itemType,
        target.itemId,
      ]);
      if (matches.length === 0) return;
      linkId = matches[0].id;
      goalId = matches[0].goalId;
    } else {
      return;
    }

    await dbClient.deleteById('goal_links', linkId);
    bus.emit('goalLinks:changed', { action: 'unlink', goalId, id: linkId });
  }

  return {
    listAllLinks,
    listLinksForGoal,
    linkItem,
    unlinkItem,
  };
}

export const goalLinkService = createGoalLinkService();
