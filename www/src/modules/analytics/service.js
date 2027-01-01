/**
 * LifeOS Productivity Analytics Computation Service
 *
 * Pure, deterministic aggregation over real IndexedDB records.
 * Uses local calendar dates exclusively, avoids misleading percentages when
 * denominators are zero (`null`), and handles empty datasets cleanly.
 */

import {
  addDaysToDateKey,
  getRecentDateKeys,
  getWeekdayFromDateKey,
  getWeekdayLabel,
  toLocalDateKey,
} from '../../shared/utils/date.js';
import { isTaskCompletedOnDate, isTaskOverdue } from '../tasks/service.js';
import {
  buildHeatmapCells,
  calculateHabitStats,
  formatScheduleLabel,
  groupLogsByHabit,
  isHabitScheduledOnDate,
} from '../habits/service.js';
import { DEFAULT_STUDY_TARGETS, SUBJECT_COLORS } from '../study/service.js';
import {
  computeGoalProgress,
  groupMilestonesByGoal,
  isGoalOverdue,
} from '../goals/service.js';
import { groupLinksByGoal } from '../goals/link-service.js';

export const ANALYTICS_RANGES = Object.freeze(['daily', 'weekly', 'monthly']);

/**
 * Resolves start/end local `YYYY-MM-DD` bounds for the selected range.
 *
 * @param {'daily' | 'weekly' | 'monthly'} range
 * @param {string} [todayKey=toLocalDateKey()]
 */
export function resolveDateWindow(range, todayKey = toLocalDateKey()) {
  if (range === 'daily') {
    return { range: 'daily', startKey: todayKey, endKey: todayKey, daysCount: 1, label: 'Today' };
  }
  if (range === 'monthly') {
    return {
      range: 'monthly',
      startKey: addDaysToDateKey(todayKey, -29),
      endKey: todayKey,
      daysCount: 30,
      label: 'Last 30 days',
    };
  }
  return {
    range: 'weekly',
    startKey: addDaysToDateKey(todayKey, -6),
    endKey: todayKey,
    daysCount: 7,
    label: 'Last 7 days',
  };
}

/**
 * Checks whether a local `YYYY-MM-DD` key falls within `[startKey, endKey]`.
 * @param {string | undefined | null} dateKey
 * @param {string} startKey
 * @param {string} endKey
 * @returns {boolean}
 */
export function isDateKeyInWindow(dateKey, startKey, endKey) {
  return Boolean(dateKey) && dateKey >= startKey && dateKey <= endKey;
}

/**
 * Computes safe percentage (`0..100`) or `null` when denominator is `0`.
 * @param {number} numerator
 * @param {number} denominator
 * @returns {number | null}
 */
export function safePercent(numerator, denominator) {
  if (!denominator || denominator <= 0) return null;
  return Math.round((numerator / denominator) * 100);
}

/**
 * Builds time buckets for trend visualizations (`7` daily bars for daily/weekly,
 * or `6` 5-day buckets for monthly) so charts stay readable on a 390px screen.
 *
 * @param {'daily' | 'weekly' | 'monthly'} range
 * @param {string} todayKey
 * @param {(dateKey: string) => number} getDayValue
 * @param {(values: number[]) => number} [reducer]
 */
function buildTimeBuckets(range, todayKey, getDayValue, reducer = (vals) => vals.reduce((a, b) => a + b, 0)) {
  if (range === 'monthly') {
    const days = getRecentDateKeys(30, todayKey);
    const buckets = [];
    for (let i = 0; i < 30; i += 5) {
      const slice = days.slice(i, i + 5);
      const start = slice[0];
      const end = slice[slice.length - 1];
      const value = reducer(slice.map(getDayValue));
      buckets.push({
        label: start.slice(5), // MM-DD
        startKey: start,
        endKey: end,
        value,
        isCurrent: slice.includes(todayKey),
      });
    }
    return buckets;
  }

  // Daily & Weekly both render 7 daily columns with Today highlighted for clear context
  const days = getRecentDateKeys(7, todayKey);
  return days.map((dateKey) => ({
    label: getWeekdayLabel(getWeekdayFromDateKey(dateKey), 'narrow'),
    startKey: dateKey,
    endKey: dateKey,
    value: getDayValue(dateKey),
    isCurrent: dateKey === todayKey,
  }));
}

/**
 * Computes complete productivity analytics from real IndexedDB data.
 *
 * @param {Object} data
 * @param {any[]} [data.tasks=[]]
 * @param {any[]} [data.habits=[]]
 * @param {any[]} [data.habitLogs=[]]
 * @param {any[]} [data.studySessions=[]]
 * @param {any[]} [data.studySubjects=[]]
 * @param {{ dailyMinutes?: number, weeklyMinutes?: number }} [data.studyTargets]
 * @param {any[]} [data.goals=[]]
 * @param {any[]} [data.goalMilestones=[]]
 * @param {any[]} [data.goalLinks=[]]
 * @param {any[]} [data.notes=[]]
 * @param {'daily' | 'weekly' | 'monthly'} [data.range='weekly']
 * @param {string} [data.todayKey=toLocalDateKey()]
 */
export function computeProductivityAnalytics({
  tasks = [],
  habits = [],
  habitLogs = [],
  studySessions = [],
  studySubjects = [],
  studyTargets = DEFAULT_STUDY_TARGETS,
  goals = [],
  goalMilestones = [],
  goalLinks = [],
  notes = [],
  range = 'weekly',
  todayKey = toLocalDateKey(),
}) {
  const window = resolveDateWindow(range, todayKey);
  const weekWindow = resolveDateWindow('weekly', todayKey);
  const monthWindow = resolveDateWindow('monthly', todayKey);

  // =========================================================================
  // 1. TASK ANALYTICS
  // =========================================================================
  const completedTasks = tasks.filter((t) => t.status === 'done');
  const pendingTasks = tasks.filter((t) => t.status !== 'done');
  const overdueTasks = pendingTasks.filter((t) => isTaskOverdue(t, todayKey));

  const tasksCompletedInRange = tasks.filter((t) => {
    if (t.status !== 'done' || !t.completedAt) return false;
    return isDateKeyInWindow(toLocalDateKey(new Date(t.completedAt)), window.startKey, window.endKey);
  });

  const tasksDueInRange = tasks.filter((t) =>
    isDateKeyInWindow(t.dueDate, window.startKey, window.endKey)
  );
  const tasksDueInRangeDone = tasksDueInRange.filter((t) => t.status === 'done').length;

  const priorityCounts = {
    high: { total: 0, pending: 0, done: 0 },
    medium: { total: 0, pending: 0, done: 0 },
    low: { total: 0, pending: 0, done: 0 },
  };
  for (const t of tasks) {
    const p = priorityCounts[t.priority] ? t.priority : 'medium';
    priorityCounts[p].total += 1;
    if (t.status === 'done') priorityCounts[p].done += 1;
    else priorityCounts[p].pending += 1;
  }

  const taskCompletedByDay = new Map();
  for (const t of completedTasks) {
    if (!t.completedAt) continue;
    const key = toLocalDateKey(new Date(t.completedAt));
    taskCompletedByDay.set(key, (taskCompletedByDay.get(key) ?? 0) + 1);
  }

  const taskTrend = buildTimeBuckets(
    window.range,
    todayKey,
    (dateKey) => taskCompletedByDay.get(dateKey) ?? 0
  );

  // =========================================================================
  // 2. HABIT ANALYTICS
  // =========================================================================
  const activeHabits = habits.filter((h) => !h.archived);
  const logsByHabit = groupLogsByHabit(habitLogs);
  const rangeDates = getRecentDateKeys(window.daysCount, todayKey);

  let rangeHabitScheduled = 0;
  let rangeHabitCompleted = 0;
  let weekHabitScheduled = 0;
  let weekHabitCompleted = 0;
  let monthHabitScheduled = 0;
  let monthHabitCompleted = 0;

  const habitComparisons = activeHabits.map((habit) => {
    const logSet = logsByHabit.get(habit.id) ?? new Set();
    const stats = calculateHabitStats(habit, logSet, todayKey);

    let rSched = 0;
    let rDone = 0;
    for (const d of rangeDates) {
      if (d >= stats.effectiveStart && isHabitScheduledOnDate(habit, d)) {
        rSched += 1;
        if (logSet.has(d)) rDone += 1;
      }
    }

    rangeHabitScheduled += rSched;
    rangeHabitCompleted += rDone;
    weekHabitScheduled += stats.weeklyScheduled;
    weekHabitCompleted += stats.weeklyCompleted;
    monthHabitScheduled += stats.monthlyScheduled;
    monthHabitCompleted += stats.monthlyCompleted;

    return {
      id: habit.id,
      name: habit.name,
      scheduleLabel: formatScheduleLabel(habit),
      currentStreak: stats.currentStreak,
      longestStreak: stats.longestStreak,
      rangeCompleted: rDone,
      rangeScheduled: rSched,
      rangeRate: safePercent(rDone, rSched),
      weeklyRate: stats.weeklyScheduled > 0 ? stats.weeklyRate : null,
      monthlyRate: stats.monthlyScheduled > 0 ? stats.monthlyRate : null,
      allTimeRate: stats.totalScheduled > 0 ? stats.completionRate : null,
    };
  });

  habitComparisons.sort((a, b) => (b.rangeRate ?? -1) - (a.rangeRate ?? -1));

  const habitConsistencyInRange = safePercent(rangeHabitCompleted, rangeHabitScheduled);
  const habitWeeklyConsistency = safePercent(weekHabitCompleted, weekHabitScheduled);
  const habitMonthlyConsistency = safePercent(monthHabitCompleted, monthHabitScheduled);

  const heatmapCells = buildHeatmapCells({
    habits: activeHabits,
    logsByHabitId: logsByHabit,
    todayKey,
    weeks: 12,
  });

  // =========================================================================
  // 3. STUDY ANALYTICS
  // =========================================================================
  const subjectColorById = new Map(studySubjects.map((s) => [s.id, s.color]));
  const subjectColorByName = new Map(studySubjects.map((s) => [s.name.toLowerCase(), s.color]));

  let studyTodaySeconds = 0;
  let studyWeekSeconds = 0;
  let studyMonthSeconds = 0;
  let studyAllTimeSeconds = 0;
  let studyRangeSeconds = 0;

  const studySecondsByDay = new Map();
  const studySessionsCountByDay = new Map();
  /** @type {Map<string, { subjectName: string, color: string, totalSeconds: number, sessionCount: number }>} */
  const studyBySubjectInRange = new Map();
  const rangeSessions = [];

  for (const session of studySessions) {
    const secs = Math.max(0, Number(session.durationSeconds) || 0);
    const d = session.date;
    studyAllTimeSeconds += secs;

    if (d === todayKey) studyTodaySeconds += secs;
    if (isDateKeyInWindow(d, weekWindow.startKey, weekWindow.endKey)) studyWeekSeconds += secs;
    if (isDateKeyInWindow(d, monthWindow.startKey, monthWindow.endKey)) studyMonthSeconds += secs;

    if (d) {
      studySecondsByDay.set(d, (studySecondsByDay.get(d) ?? 0) + secs);
      studySessionsCountByDay.set(d, (studySessionsCountByDay.get(d) ?? 0) + 1);
    }

    if (isDateKeyInWindow(d, window.startKey, window.endKey)) {
      studyRangeSeconds += secs;
      rangeSessions.push(session);

      const name = session.subject || 'General';
      const key = session.subjectId || `name:${name.toLowerCase()}`;
      const color =
        (session.subjectId && subjectColorById.get(session.subjectId)) ||
        subjectColorByName.get(name.toLowerCase()) ||
        SUBJECT_COLORS[0];

      if (!studyBySubjectInRange.has(key)) {
        studyBySubjectInRange.set(key, {
          subjectName: name,
          color,
          totalSeconds: 0,
          sessionCount: 0,
        });
      }
      const item = studyBySubjectInRange.get(key);
      item.totalSeconds += secs;
      item.sessionCount += 1;
    }
  }

  rangeSessions.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));

  const studySubjectDistribution = Array.from(studyBySubjectInRange.values())
    .sort((a, b) => b.totalSeconds - a.totalSeconds)
    .map((item) => ({
      ...item,
      percentage: studyRangeSeconds > 0 ? Math.round((item.totalSeconds / studyRangeSeconds) * 100) : 0,
    }));

  const studyTrend = buildTimeBuckets(
    window.range,
    todayKey,
    (dateKey) => Math.round((studySecondsByDay.get(dateKey) ?? 0) / 60) // minutes
  );

  const dailyTargetMinutes = Math.max(5, Number(studyTargets?.dailyMinutes) || DEFAULT_STUDY_TARGETS.dailyMinutes);
  const weeklyTargetMinutes = Math.max(5, Number(studyTargets?.weeklyMinutes) || DEFAULT_STUDY_TARGETS.weeklyMinutes);

  const mostProductiveStudyDays = Array.from(studySecondsByDay.entries())
    .filter(([dateKey]) => isDateKeyInWindow(dateKey, window.startKey, window.endKey))
    .map(([dateKey, totalSeconds]) => ({
      dateKey,
      totalSeconds,
      sessionCount: studySessionsCountByDay.get(dateKey) ?? 0,
    }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds)
    .slice(0, 3);

  // =========================================================================
  // 4. GOAL ANALYTICS
  // =========================================================================
  const milestonesByGoal = groupMilestonesByGoal(goalMilestones);
  const linksByGoal = groupLinksByGoal(goalLinks);
  const activeGoals = goals.filter((g) => g.status === 'active');
  const completedGoals = goals.filter((g) => g.status === 'completed');
  const archivedGoals = goals.filter((g) => g.status === 'archived');

  const activeGoalDetails = activeGoals.map((goal) => {
    const ms = milestonesByGoal.get(goal.id) ?? [];
    const links = linksByGoal.get(goal.id) ?? [];
    const prog = computeGoalProgress(goal, ms, {
      links,
      tasks,
      habits,
      habitLogs,
      studySessions,
      todayKey,
    });
    return {
      id: goal.id,
      title: goal.title,
      category: goal.category,
      targetDate: goal.targetDate,
      overdue: isGoalOverdue(goal, todayKey),
      percentage: prog.percentage,
      barPercentage: prog.barPercentage ?? (prog.percentage ?? 0),
      hasDenominator: prog.hasDenominator ?? prog.percentage !== null,
      isFiniteGoal: prog.isFiniteGoal ?? true,
      metricLabel: prog.metricLabel,
      mode: prog.mode,
      completedMilestones: prog.completedMilestones,
      totalMilestones: prog.totalMilestones,
    };
  });

  const overdueGoalsCount = activeGoalDetails.filter((g) => g.overdue).length;
  const numericGoals = activeGoalDetails.filter((g) => g.percentage !== null);
  const averageGoalProgress =
    numericGoals.length > 0
      ? Math.round(
          numericGoals.reduce((sum, g) => sum + g.percentage, 0) / numericGoals.length
        )
      : null;

  const totalMilestonesCount = goalMilestones.length;
  const completedMilestonesCount = goalMilestones.filter((m) => Boolean(m.completed)).length;

  // =========================================================================
  // 5. NOTES & JOURNAL ACTIVITY
  // =========================================================================
  const regularNotes = notes.filter((n) => (n.kind ?? 'note') === 'note');
  const journalEntries = notes.filter((n) => n.kind === 'journal');

  const notesCreatedInRange = regularNotes.filter((n) => {
    if (!n.createdAt) return false;
    return isDateKeyInWindow(toLocalDateKey(new Date(n.createdAt)), window.startKey, window.endKey);
  }).length;

  const journalDatesInRange = new Set(
    journalEntries
      .filter((j) => isDateKeyInWindow(j.date, window.startKey, window.endKey))
      .map((j) => j.date)
  );

  // Combined daily productivity activity (tasks + habits + study sessions + journal)
  const habitLogsByDay = new Map();
  for (const log of habitLogs) {
    if (log.date) {
      habitLogsByDay.set(log.date, (habitLogsByDay.get(log.date) ?? 0) + 1);
    }
  }
  const journalByDay = new Map();
  for (const j of journalEntries) {
    if (j.date) journalByDay.set(j.date, 1);
  }

  const getDailyActivityBreakdown = (dateKey) => {
    const tasksDone = taskCompletedByDay.get(dateKey) ?? 0;
    const habitsDone = habitLogsByDay.get(dateKey) ?? 0;
    const studySecs = studySecondsByDay.get(dateKey) ?? 0;
    const studySess = studySessionsCountByDay.get(dateKey) ?? 0;
    const journal = journalByDay.get(dateKey) ?? 0;
    const score = tasksDone + habitsDone + studySess + journal;
    return {
      dateKey,
      dayLabel: getWeekdayLabel(getWeekdayFromDateKey(dateKey), 'short'),
      narrowLabel: getWeekdayLabel(getWeekdayFromDateKey(dateKey), 'narrow'),
      tasksDone,
      habitsDone,
      studySeconds: studySecs,
      studySessions: studySess,
      journalCount: journal,
      score,
      isToday: dateKey === todayKey,
    };
  };

  const buildActivityHeatmap = (daysCount) => {
    const keys = getRecentDateKeys(daysCount, todayKey);
    const entries = keys.map(getDailyActivityBreakdown);
    const maxScore = Math.max(1, ...entries.map((e) => e.score));
    return entries.map((e) => {
      let level = 0;
      if (e.score > 0) {
        const ratio = e.score / maxScore;
        if (ratio >= 0.75) level = 4;
        else if (ratio >= 0.5) level = 3;
        else if (ratio >= 0.25) level = 2;
        else level = 1;
      }
      return { ...e, level };
    });
  };

  const activityHeatmapWeekly = buildActivityHeatmap(7);
  const activityHeatmapMonthly = buildActivityHeatmap(30);
  const activeDaysInRange = rangeDates.filter((dk) => getDailyActivityBreakdown(dk).score > 0).length;

  const overviewActivityTrend = buildTimeBuckets(
    window.range,
    todayKey,
    (dateKey) => (taskCompletedByDay.get(dateKey) ?? 0) + (habitLogsByDay.get(dateKey) ?? 0)
  );

  // Previous-period comparison (equal length window strictly before window.startKey)
  const prevEndKey = addDaysToDateKey(window.startKey, -1);
  const prevStartKey = addDaysToDateKey(prevEndKey, -(window.daysCount - 1));
  const prevDates = getRecentDateKeys(window.daysCount, prevEndKey);

  let prevTasksDone = 0;
  for (const dk of prevDates) prevTasksDone += taskCompletedByDay.get(dk) ?? 0;

  let prevStudySeconds = 0;
  for (const dk of prevDates) prevStudySeconds += studySecondsByDay.get(dk) ?? 0;

  let prevHabitSched = 0;
  let prevHabitDone = 0;
  for (const habit of activeHabits) {
    const logSet = logsByHabit.get(habit.id) ?? new Set();
    const stats = calculateHabitStats(habit, logSet, todayKey);
    for (const dk of prevDates) {
      if (dk >= stats.effectiveStart && isHabitScheduledOnDate(habit, dk)) {
        prevHabitSched += 1;
        if (logSet.has(dk)) prevHabitDone += 1;
      }
    }
  }
  const prevHabitRate = safePercent(prevHabitDone, prevHabitSched);

  let prevJournalDays = 0;
  for (const dk of prevDates) prevJournalDays += journalByDay.get(dk) ?? 0;

  const hasPreviousHistory =
    prevTasksDone > 0 || prevStudySeconds > 0 || prevHabitDone > 0 || prevJournalDays > 0;

  const deltas = {
    hasPreviousHistory,
    tasksCompleted: hasPreviousHistory ? tasksCompletedInRange.length - prevTasksDone : null,
    studySeconds: hasPreviousHistory ? studyRangeSeconds - prevStudySeconds : null,
    habitRate:
      habitConsistencyInRange !== null && prevHabitRate !== null
        ? habitConsistencyInRange - prevHabitRate
        : null,
    journalDays: hasPreviousHistory ? journalDatesInRange.size - prevJournalDays : null,
  };

  // Extra summary highlights
  const bestStreakHabit = [...habitComparisons].sort(
    (a, b) => b.currentStreak - a.currentStreak
  )[0] ?? null;
  const linkedGoalsCount = activeGoalDetails.filter(
    (g) => g.mode === 'tasks' || g.mode === 'habits' || g.mode === 'study'
  ).length;
  const hasAnyData =
    tasks.length > 0 ||
    activeHabits.length > 0 ||
    studySessions.length > 0 ||
    goals.length > 0 ||
    notes.length > 0;
  const hasRangeActivity =
    tasksCompletedInRange.length > 0 ||
    rangeHabitCompleted > 0 ||
    studyRangeSeconds > 0 ||
    journalDatesInRange.size > 0 ||
    notesCreatedInRange > 0;

  return {
    window,
    hasAnyData,
    hasRangeActivity,
    overview: {
      tasksCompletedInRange: tasksCompletedInRange.length,
      taskCompletionRate: safePercent(tasksDueInRangeDone, tasksDueInRange.length),
      habitConsistencyRate: habitConsistencyInRange,
      studySecondsInRange: studyRangeSeconds,
      averageGoalProgress,
      notesCreatedInRange,
      journalDaysInRange: journalDatesInRange.size,
      totalNotesCount: regularNotes.length,
      totalJournalEntriesCount: new Set(journalEntries.map((j) => j.date).filter(Boolean)).size,
      activeDaysInRange,
      daysInRange: window.daysCount,
      deltas,
      activityHeatmapWeekly,
      activityHeatmapMonthly,
      activityTrend: overviewActivityTrend,
    },
    study: {
      todaySeconds: studyTodaySeconds,
      weekSeconds: studyWeekSeconds,
      monthSeconds: studyMonthSeconds,
      allTimeSeconds: studyAllTimeSeconds,
      rangeSeconds: studyRangeSeconds,
      sessionCountInRange: rangeSessions.length,
      dailyTargetMinutes,
      weeklyTargetMinutes,
      dailyTargetPct: Math.min(100, Math.round((studyTodaySeconds / (dailyTargetMinutes * 60)) * 100)),
      weeklyTargetPct: Math.min(100, Math.round((studyWeekSeconds / (weeklyTargetMinutes * 60)) * 100)),
      subjectDistribution: studySubjectDistribution,
      trendMinutes: studyTrend,
      mostProductiveDays: mostProductiveStudyDays,
      recentSessions: rangeSessions.slice(0, 10),
    },
    habits: {
      activeCount: activeHabits.length,
      rangeConsistency: habitConsistencyInRange,
      weeklyConsistency: habitWeeklyConsistency,
      monthlyConsistency: habitMonthlyConsistency,
      completedInRange: rangeHabitCompleted,
      scheduledInRange: rangeHabitScheduled,
      bestCurrentStreak: bestStreakHabit?.currentStreak ?? 0,
      bestHabitName: bestStreakHabit?.currentStreak ? bestStreakHabit.name : '',
      comparisons: habitComparisons,
      heatmapCells,
    },
    tasks: {
      totalCount: tasks.length,
      completedTotal: completedTasks.length,
      pendingCount: pendingTasks.length,
      overdueCount: overdueTasks.length,
      highPendingCount: priorityCounts.high.pending,
      completedInRange: tasksCompletedInRange.length,
      dueInRangeCount: tasksDueInRange.length,
      dueInRangeDone: tasksDueInRangeDone,
      overallCompletionRate: safePercent(completedTasks.length, tasks.length),
      rangeCompletionRate: safePercent(tasksDueInRangeDone, tasksDueInRange.length),
      priorityDistribution: priorityCounts,
      trend: taskTrend,
    },
    goals: {
      totalCount: goals.length,
      activeCount: activeGoals.length,
      completedCount: completedGoals.length,
      archivedCount: archivedGoals.length,
      overdueCount: overdueGoalsCount,
      linkedGoalsCount,
      numericActiveCount: numericGoals.length,
      averageProgress: averageGoalProgress,
      milestonesTotal: totalMilestonesCount,
      milestonesCompleted: completedMilestonesCount,
      milestoneCompletionRate: safePercent(completedMilestonesCount, totalMilestonesCount),
      activeBreakdown: activeGoalDetails,
    },
  };
}
