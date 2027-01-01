/**
 * LifeOS Dashboard Aggregation Service
 *
 * Pure computation layer combining Tasks and Habits data into
 * daily summaries, checklists, streak highlights, and weekly overviews.
 */

import {
  formatFullDate,
  getGreeting,
  getRecentDateKeys,
  getWeekdayFromDateKey,
  getWeekdayLabel,
  toLocalDateKey,
} from '../../shared/utils/date.js';
import {
  isTaskCompletedOnDate,
  isTaskOverdue,
  queryTasks,
} from '../tasks/service.js';
import {
  calculateHabitStats,
  groupLogsByHabit,
  isHabitScheduledOnDate,
} from '../habits/service.js';
import {
  groupMilestonesByGoal,
  queryGoals,
} from '../goals/service.js';
import { groupLinksByGoal } from '../goals/link-service.js';
import { DEFAULT_STUDY_TARGETS } from '../study/service.js';
import {
  findCarryOverCandidates,
  resolveDailyPlanItems,
} from './plan-service.js';

/**
 * Builds a complete Dashboard snapshot from raw IndexedDB records.
 *
 * @param {Object} input
 * @param {import('../tasks/service.js').TaskRecord[]} input.tasks
 * @param {import('../habits/service.js').HabitRecord[]} input.habits
 * @param {import('../habits/service.js').HabitLogRecord[]} input.habitLogs
 * @param {import('../goals/service.js').GoalRecord[]} [input.goals=[]]
 * @param {import('../goals/service.js').GoalMilestoneRecord[]} [input.goalMilestones=[]]
 * @param {import('../goals/link-service.js').GoalLinkRecord[]} [input.goalLinks=[]]
 * @param {import('../study/service.js').StudySession[]} [input.studySessions=[]]
 * @param {{ dailyMinutes?: number, weeklyMinutes?: number } | null} [input.studyTargets=null]
 * @param {import('./plan-service.js').DailyPlanRecord[]} [input.dailyPlans=[]]
 * @param {{ todayKey?: string, sourceDate?: string } | null} [input.dismissedCarryOver=null]
 * @param {Date} [input.now=new Date()]
 */
export function buildDashboardSnapshot({
  tasks,
  habits,
  habitLogs,
  goals = [],
  goalMilestones = [],
  goalLinks = [],
  studySessions = [],
  studyTargets = null,
  dailyPlans = [],
  dismissedCarryOver = null,
  now = new Date(),
}) {
  const todayKey = toLocalDateKey(now);
  const logsByHabit = groupLogsByHabit(habitLogs);
  const activeHabits = habits.filter((h) => !h.archived);

  // --- Plan Today ---
  const todayPlanRecord = dailyPlans.find((p) => p?.date === todayKey) ?? null;
  const dailyPlan = resolveDailyPlanItems({
    plan: todayPlanRecord,
    tasks,
    habits,
    habitLogs,
    goals,
    goalMilestones,
    goalLinks,
    studySessions,
    todayKey,
  });
  const carryOver = findCarryOverCandidates({
    allPlans: dailyPlans,
    todayPlan: todayPlanRecord,
    tasks,
    todayKey,
    dismissedMeta: dismissedCarryOver,
  });

  // --- Tasks summary ---
  const pendingTasks = queryTasks(tasks, { view: 'all', sortBy: 'dueDate', todayKey }).filter(
    (t) => t.status !== 'done'
  );
  const overdueTasks = pendingTasks.filter((t) => isTaskOverdue(t, todayKey));
  const dueTodayTasks = tasks.filter((t) => t.dueDate === todayKey);
  const dueTodayDone = dueTodayTasks.filter((t) => t.status === 'done').length;
  const completedTodayCount = tasks.filter((t) => isTaskCompletedOnDate(t, todayKey)).length;

  // Show overdue + due today pending tasks first; fall back to top pending tasks
  const urgentPending = pendingTasks.filter((t) => Boolean(t.dueDate) && t.dueDate <= todayKey);
  const focusTasks = urgentPending.length > 0 ? urgentPending : pendingTasks.slice(0, 4);

  // --- Habits summary ---
  const habitStatsList = activeHabits.map((habit) => {
    const logSet = logsByHabit.get(habit.id) ?? new Set();
    return {
      habit,
      stats: calculateHabitStats(habit, logSet, todayKey),
    };
  });

  const todayHabits = habitStatsList.filter((item) => item.stats.scheduledToday);
  const habitsScheduledToday = todayHabits.length;
  const habitsDoneToday = todayHabits.filter((item) => item.stats.completedToday).length;
  const habitProgressPct =
    habitsScheduledToday > 0 ? Math.round((habitsDoneToday / habitsScheduledToday) * 100) : 0;

  const streakHighlights = habitStatsList
    .filter((item) => item.stats.currentStreak > 0)
    .sort((a, b) => b.stats.currentStreak - a.stats.currentStreak)
    .slice(0, 3)
    .map((item) => ({
      id: item.habit.id,
      name: item.habit.name,
      currentStreak: item.stats.currentStreak,
      longestStreak: item.stats.longestStreak,
    }));

  // --- Weekly productivity overview (last 7 local days) ---
  const recent7 = getRecentDateKeys(7, todayKey);
  const rawDays = recent7.map((dateKey) => {
    const tasksCompleted = tasks.filter((t) => isTaskCompletedOnDate(t, dateKey)).length;
    let habitsCompleted = 0;
    let habitsScheduled = 0;

    for (const { habit, stats } of habitStatsList) {
      if (dateKey >= stats.effectiveStart && isHabitScheduledOnDate(habit, dateKey)) {
        habitsScheduled += 1;
        if (logsByHabit.get(habit.id)?.has(dateKey)) {
          habitsCompleted += 1;
        }
      }
    }

    const totalCompletions = tasksCompleted + habitsCompleted;
    return {
      dateKey,
      dayLabel: getWeekdayLabel(getWeekdayFromDateKey(dateKey), 'short'),
      narrowLabel: getWeekdayLabel(getWeekdayFromDateKey(dateKey), 'narrow'),
      tasksCompleted,
      habitsCompleted,
      habitsScheduled,
      totalCompletions,
      isToday: dateKey === todayKey,
    };
  });

  const maxWeeklyCompletions = Math.max(
    1,
    ...rawDays.map((d) => d.totalCompletions)
  );

  const weeklyOverview = rawDays.map((d) => ({
    ...d,
    barPct: d.totalCompletions === 0
      ? 6
      : Math.max(16, Math.round((d.totalCompletions / maxWeeklyCompletions) * 100)),
  }));

  const weeklyTotalCompletions = weeklyOverview.reduce((sum, d) => sum + d.totalCompletions, 0);

  // --- Goals summary ---
  const milestonesByGoal = groupMilestonesByGoal(goalMilestones);
  const linksByGoal = groupLinksByGoal(goalLinks);
  const activeGoals = queryGoals(goals, milestonesByGoal, {
    view: 'active',
    sortBy: 'targetDate',
    todayKey,
    linksByGoal,
    tasks,
    habits,
    habitLogs,
    studySessions,
  });
  const goalsOverdueCount = activeGoals.filter((g) => g.overdue).length;
  const numericGoals = activeGoals.filter((g) => g.progress.percentage !== null);
  const averageGoalProgressPct =
    numericGoals.length > 0
      ? Math.round(
          numericGoals.reduce((sum, g) => sum + g.progress.percentage, 0) / numericGoals.length
        )
      : null;

  const topActiveGoals = activeGoals.slice(0, 3).map((item) => ({
    id: item.goal.id,
    title: item.goal.title,
    category: item.goal.category,
    targetDate: item.goal.targetDate,
    overdue: item.overdue,
    percentage: item.progress.percentage,
    barPercentage: item.progress.barPercentage ?? (item.progress.percentage ?? 0),
    hasDenominator: item.progress.hasDenominator ?? item.progress.percentage !== null,
    isFiniteGoal: item.progress.isFiniteGoal ?? true,
    metricLabel: item.progress.metricLabel,
    mode: item.progress.mode,
    completedMilestones: item.progress.completedMilestones,
    totalMilestones: item.progress.totalMilestones,
  }));

  // --- Study summary (read-only for Daily Pulse hero) ---
  const studyTodaySeconds = studySessions
    .filter((s) => s && s.date === todayKey)
    .reduce((sum, s) => sum + Math.max(0, Number(s.durationSeconds) || 0), 0);
  const dailyTargetMinutes = Math.max(
    1,
    Number(studyTargets?.dailyMinutes) || DEFAULT_STUDY_TARGETS.dailyMinutes
  );
  const studyDailyTargetSeconds = dailyTargetMinutes * 60;
  const studyDailyPct = Math.min(
    100,
    Math.round((studyTodaySeconds / studyDailyTargetSeconds) * 100)
  );

  return {
    todayKey,
    formattedDate: formatFullDate(now),
    greeting: getGreeting(now),
    dailyPlan,
    carryOver,
    tasks: {
      total: tasks.length,
      pendingCount: pendingTasks.length,
      overdueCount: overdueTasks.length,
      dueTodayTotal: dueTodayTasks.length,
      dueTodayDone,
      completedTodayCount,
      overdueTasks,
      focusTasks,
    },
    habits: {
      activeCount: activeHabits.length,
      scheduledTodayCount: habitsScheduledToday,
      doneTodayCount: habitsDoneToday,
      progressPct: habitProgressPct,
      todayHabits,
      streakHighlights,
    },
    weeklyOverview,
    weeklyTotalCompletions,
    goals: {
      activeCount: activeGoals.length,
      overdueCount: goalsOverdueCount,
      averageProgressPct: averageGoalProgressPct,
      topActiveGoals,
    },
    study: {
      todaySeconds: studyTodaySeconds,
      dailyTargetSeconds: studyDailyTargetSeconds,
      dailyPct: studyDailyPct,
    },
  };
}
