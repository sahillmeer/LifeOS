/**
 * LifeOS Plan Today Service
 *
 * Manages per-day priority plans (max 3 items) referencing existing Tasks,
 * Habits, and Goals without duplicating source records.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import { formatRelativeDateKey, toLocalDateKey } from '../../shared/utils/date.js';
import { isTaskOverdue } from '../tasks/service.js';
import { calculateHabitStats, groupLogsByHabit } from '../habits/service.js';
import { computeGoalProgress, groupMilestonesByGoal, isGoalOverdue } from '../goals/service.js';
import { groupLinksByGoal } from '../goals/link-service.js';

export const MAX_DAILY_PLAN_ITEMS = 3;
export const DAILY_PLAN_TYPES = Object.freeze(['task', 'habit', 'goal']);
export const CARRY_OVER_DISMISS_META_KEY = 'daily_plan_carryover_dismissed';

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @typedef {'task' | 'habit' | 'goal'} DailyPlanItemType
 */

/**
 * @typedef {Object} DailyPlanItemRef
 * @property {DailyPlanItemType} type
 * @property {string} itemId
 * @property {string} addedAt
 * @property {string} [carriedOverFrom]
 */

/**
 * @typedef {Object} DailyPlanRecord
 * @property {string} id
 * @property {string} date
 * @property {DailyPlanItemRef[]} items
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Validates and normalizes a local `YYYY-MM-DD` date key.
 * @param {string} [dateKey]
 * @returns {string}
 */
export function normalizePlanDateKey(dateKey = toLocalDateKey()) {
  const clean = String(dateKey ?? '').trim();
  if (!DATE_KEY_RE.test(clean)) {
    throw new Error(`Invalid plan date key "${clean}". Expected YYYY-MM-DD.`);
  }
  return clean;
}

/**
 * Builds a canonical deduplication key for a priority reference.
 * @param {DailyPlanItemType} type
 * @param {string} itemId
 * @returns {string}
 */
export function getPlanRefKey(type, itemId) {
  return `${type}:${itemId}`;
}

/**
 * Validates a single priority reference.
 * @param {any} ref
 * @returns {boolean}
 */
export function isValidPlanRef(ref) {
  return Boolean(
    ref &&
      typeof ref === 'object' &&
      DAILY_PLAN_TYPES.includes(ref.type) &&
      typeof ref.itemId === 'string' &&
      ref.itemId.trim().length > 0
  );
}

/**
 * Returns an empty in-memory plan shape for a date that has no stored record yet.
 * @param {string} dateKey
 * @returns {DailyPlanRecord}
 */
export function createEmptyDailyPlan(dateKey) {
  const clean = normalizePlanDateKey(dateKey);
  return {
    id: clean,
    date: clean,
    items: [],
    createdAt: '',
    updatedAt: '',
  };
}

/**
 * Resolves a plan's reference array against live Tasks, Habits, and Goals data.
 * Gracefully handles deleted, archived, or malformed references without throwing.
 *
 * @param {Object} input
 * @param {DailyPlanRecord | null | undefined} input.plan
 * @param {import('../tasks/service.js').TaskRecord[]} [input.tasks=[]]
 * @param {import('../habits/service.js').HabitRecord[]} [input.habits=[]]
 * @param {import('../habits/service.js').HabitLogRecord[]} [input.habitLogs=[]]
 * @param {import('../goals/service.js').GoalRecord[]} [input.goals=[]]
 * @param {import('../goals/service.js').GoalMilestoneRecord[]} [input.goalMilestones=[]]
 * @param {import('../goals/link-service.js').GoalLinkRecord[]} [input.goalLinks=[]]
 * @param {import('../study/service.js').StudySession[]} [input.studySessions=[]]
 * @param {string} [input.todayKey=toLocalDateKey()]
 */
function formatPlanGoalStatus(progress, overdue) {
  if (progress.percentage === null) {
    return overdue ? `Overdue · ${progress.metricLabel}` : progress.metricLabel;
  }
  if (progress.mode === 'habits' && !progress.isFiniteGoal) {
    return overdue
      ? `Overdue · ${progress.percentage}% consistency`
      : `${progress.percentage}% consistency`;
  }
  return overdue ? `Overdue · ${progress.percentage}%` : `${progress.percentage}% progress`;
}

export function resolveDailyPlanItems({
  plan,
  tasks = [],
  habits = [],
  habitLogs = [],
  goals = [],
  goalMilestones = [],
  goalLinks = [],
  studySessions = [],
  todayKey = toLocalDateKey(),
}) {
  const date = plan?.date && DATE_KEY_RE.test(plan.date) ? plan.date : todayKey;
  const rawItems = Array.isArray(plan?.items) ? plan.items.slice(0, MAX_DAILY_PLAN_ITEMS) : [];

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const habitMap = new Map(habits.map((h) => [h.id, h]));
  const goalMap = new Map(goals.map((g) => [g.id, g]));
  const logsByHabit = groupLogsByHabit(habitLogs);
  const milestonesByGoal = groupMilestonesByGoal(goalMilestones);
  const linksByGoal = groupLinksByGoal(goalLinks);

  const items = rawItems.map((ref, index) => {
    if (!isValidPlanRef(ref)) {
      return {
        index,
        type: /** @type {DailyPlanItemType} */ ('task'),
        typeLabel: 'Item',
        itemId: '',
        state: /** @type {'missing' | 'archived' | 'ready' | 'invalid'} */ ('invalid'),
        title: 'Unavailable priority',
        statusLabel: 'Invalid reference',
        completed: false,
        overdue: false,
        route: '/dashboard',
        addedAt: '',
        carriedOverFrom: undefined,
      };
    }

    const base = {
      index,
      type: ref.type,
      itemId: ref.itemId,
      addedAt: ref.addedAt || '',
      carriedOverFrom: ref.carriedOverFrom,
    };

    if (ref.type === 'task') {
      const task = taskMap.get(ref.itemId);
      if (!task) {
        return {
          ...base,
          typeLabel: 'Task',
          state: /** @type {const} */ ('missing'),
          title: 'Task unavailable',
          statusLabel: 'Deleted or unavailable',
          completed: false,
          overdue: false,
          route: '/tasks',
        };
      }
      const completed = task.status === 'done';
      const overdue = isTaskOverdue(task, todayKey);
      const dueLabel = task.dueDate ? formatRelativeDateKey(task.dueDate, todayKey) : '';
      return {
        ...base,
        typeLabel: 'Task',
        state: /** @type {const} */ ('ready'),
        title: task.title,
        statusLabel: completed
          ? 'Done'
          : overdue
            ? `Overdue · ${dueLabel}`
            : dueLabel || 'Pending',
        metaText: task.category || 'Personal',
        priority: task.priority,
        dueDate: task.dueDate,
        completed,
        overdue,
        route: '/tasks',
      };
    }

    if (ref.type === 'habit') {
      const habit = habitMap.get(ref.itemId);
      if (!habit) {
        return {
          ...base,
          typeLabel: 'Habit',
          state: /** @type {const} */ ('missing'),
          title: 'Habit unavailable',
          statusLabel: 'Deleted or unavailable',
          completed: false,
          overdue: false,
          route: '/habits',
        };
      }
      const archived = Boolean(habit.archived);
      const logSet = logsByHabit.get(habit.id) ?? new Set();
      const stats = calculateHabitStats(habit, logSet, todayKey);
      return {
        ...base,
        typeLabel: 'Habit',
        state: /** @type {'archived' | 'ready'} */ (archived ? 'archived' : 'ready'),
        title: habit.name,
        statusLabel: archived
          ? 'Archived'
          : stats.completedToday
            ? 'Done today'
            : stats.scheduledToday
              ? 'Due today'
              : 'Rest day',
        metaText: stats.currentStreak > 0 ? `${stats.currentStreak}d streak` : '',
        currentStreak: stats.currentStreak,
        scheduledToday: stats.scheduledToday,
        completed: stats.completedToday,
        overdue: false,
        route: '/habits',
      };
    }

    // goal
    const goal = goalMap.get(ref.itemId);
    if (!goal) {
      return {
        ...base,
        typeLabel: 'Goal',
        state: /** @type {const} */ ('missing'),
        title: 'Goal unavailable',
        statusLabel: 'Deleted or unavailable',
        completed: false,
        overdue: false,
        route: '/goals',
      };
    }
    const archived = goal.status === 'archived';
    const completed = goal.status === 'completed';
    const milestones = milestonesByGoal.get(goal.id) ?? [];
    const progress = computeGoalProgress(goal, milestones, {
      links: linksByGoal.get(goal.id) ?? [],
      tasks,
      habits,
      habitLogs,
      studySessions,
      todayKey,
    });
    const overdue = isGoalOverdue(goal, todayKey);
    return {
      ...base,
      typeLabel: 'Goal',
      state: /** @type {'archived' | 'ready'} */ (archived ? 'archived' : 'ready'),
      title: goal.title,
      statusLabel: archived
        ? 'Archived'
        : completed
          ? 'Completed'
          : formatPlanGoalStatus(progress, overdue),
      metaText: goal.category || 'Personal',
      goalStatus: goal.status,
      progress,
      completed,
      overdue,
      route: '/goals',
    };
  });

  const actionableCount = items.filter((item) => item.state === 'ready').length;
  const completedCount = items.filter((item) => item.state === 'ready' && item.completed).length;

  return {
    date,
    items,
    count: items.length,
    maxItems: MAX_DAILY_PLAN_ITEMS,
    remainingSlots: Math.max(0, MAX_DAILY_PLAN_ITEMS - items.length),
    actionableCount,
    completedCount,
  };
}

/**
 * Finds optional unfinished task carry-over candidates from the most recent
 * previous daily plan strictly before `todayKey`.
 *
 * Rules:
 * - Only unfinished tasks (`type === 'task'` and `task.status !== 'done'`) qualify.
 * - Completed items, habits, and goals are never offered for carry-over.
 * - Deleted tasks and tasks already in today's plan are excluded.
 * - Never auto-adds items; caller presents an optional choice to the user.
 *
 * @param {Object} input
 * @param {DailyPlanRecord[]} [input.allPlans=[]]
 * @param {DailyPlanRecord | null | undefined} input.todayPlan
 * @param {import('../tasks/service.js').TaskRecord[]} [input.tasks=[]]
 * @param {string} [input.todayKey=toLocalDateKey()]
 * @param {{ todayKey?: string, sourceDate?: string } | null} [input.dismissedMeta=null]
 */
export function findCarryOverCandidates({
  allPlans = [],
  todayPlan = null,
  tasks = [],
  todayKey = toLocalDateKey(),
  dismissedMeta = null,
}) {
  const previousPlans = allPlans
    .filter((p) => p && DATE_KEY_RE.test(p.date) && p.date < todayKey && Array.isArray(p.items) && p.items.length > 0)
    .sort((a, b) => b.date.localeCompare(a.date));

  const previousPlan = previousPlans[0] ?? null;
  const todayItems = Array.isArray(todayPlan?.items) ? todayPlan.items : [];
  const remainingSlots = Math.max(0, MAX_DAILY_PLAN_ITEMS - todayItems.length);

  if (!previousPlan || remainingSlots === 0) {
    return {
      sourceDate: previousPlan?.date ?? null,
      remainingSlots,
      dismissed: false,
      candidates: [],
    };
  }

  const dismissed =
    Boolean(dismissedMeta) &&
    dismissedMeta.todayKey === todayKey &&
    dismissedMeta.sourceDate === previousPlan.date;

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const existingKeys = new Set(
    todayItems.filter(isValidPlanRef).map((ref) => getPlanRefKey(ref.type, ref.itemId))
  );
  const seenCandidateIds = new Set();
  const candidates = [];

  for (const ref of previousPlan.items) {
    if (!isValidPlanRef(ref) || ref.type !== 'task') continue;
    if (seenCandidateIds.has(ref.itemId)) continue;
    if (existingKeys.has(getPlanRefKey('task', ref.itemId))) continue;

    const task = taskMap.get(ref.itemId);
    if (!task || task.status === 'done') continue;

    seenCandidateIds.add(task.id);
    candidates.push({
      type: /** @type {const} */ ('task'),
      itemId: task.id,
      title: task.title,
      dueDate: task.dueDate,
      priority: task.priority,
      category: task.category || 'Personal',
      overdue: isTaskOverdue(task, todayKey),
      statusLabel: isTaskOverdue(task, todayKey)
        ? `Overdue · ${formatRelativeDateKey(task.dueDate, todayKey)}`
        : task.dueDate
          ? formatRelativeDateKey(task.dueDate, todayKey)
          : 'Unfinished',
    });
  }

  return {
    sourceDate: previousPlan.date,
    remainingSlots,
    dismissed,
    candidates,
  };
}

/**
 * Builds the filterable, searchable candidate list for the Plan Today selection sheet.
 * Excludes archived habits and archived goals while keeping active & completed items visible
 * with clear status labels.
 *
 * @param {Object} input
 * @param {import('../tasks/service.js').TaskRecord[]} [input.tasks=[]]
 * @param {import('../habits/service.js').HabitRecord[]} [input.habits=[]]
 * @param {import('../habits/service.js').HabitLogRecord[]} [input.habitLogs=[]]
 * @param {import('../goals/service.js').GoalRecord[]} [input.goals=[]]
 * @param {import('../goals/service.js').GoalMilestoneRecord[]} [input.goalMilestones=[]]
 * @param {import('../goals/link-service.js').GoalLinkRecord[]} [input.goalLinks=[]]
 * @param {import('../study/service.js').StudySession[]} [input.studySessions=[]]
 * @param {DailyPlanRecord | null | undefined} input.todayPlan
 * @param {string} [input.todayKey=toLocalDateKey()]
 * @param {number | null} [input.replaceIndex=null]
 * @param {'all' | DailyPlanItemType} [input.typeFilter='all']
 * @param {string} [input.search='']
 */
export function buildPlanCandidateList({
  tasks = [],
  habits = [],
  habitLogs = [],
  goals = [],
  goalMilestones = [],
  goalLinks = [],
  studySessions = [],
  todayPlan = null,
  todayKey = toLocalDateKey(),
  replaceIndex = null,
  typeFilter = 'all',
  search = '',
}) {
  const existingItems = Array.isArray(todayPlan?.items) ? todayPlan.items : [];
  const otherKeys = new Set();
  let currentSlotKey = null;

  existingItems.forEach((ref, idx) => {
    if (!isValidPlanRef(ref)) return;
    const key = getPlanRefKey(ref.type, ref.itemId);
    if (replaceIndex !== null && idx === replaceIndex) {
      currentSlotKey = key;
    } else {
      otherKeys.add(key);
    }
  });

  const logsByHabit = groupLogsByHabit(habitLogs);
  const milestonesByGoal = groupMilestonesByGoal(goalMilestones);
  const linksByGoal = groupLinksByGoal(goalLinks);
  const candidates = [];

  if (typeFilter === 'all' || typeFilter === 'task') {
    for (const task of tasks) {
      const key = getPlanRefKey('task', task.id);
      const completed = task.status === 'done';
      const overdue = isTaskOverdue(task, todayKey);
      const dueLabel = task.dueDate ? formatRelativeDateKey(task.dueDate, todayKey) : '';
      candidates.push({
        type: /** @type {const} */ ('task'),
        typeLabel: 'Task',
        itemId: task.id,
        title: task.title,
        subtitle: task.category || 'Personal',
        statusLabel: completed
          ? 'Done'
          : overdue
            ? `Overdue · ${dueLabel}`
            : dueLabel || 'Pending',
        completed,
        overdue,
        sortGroup: completed ? 2 : overdue ? 0 : task.dueDate === todayKey ? 0 : 1,
        sortTie: task.dueDate || '9999-99-99',
        isAlreadySelected: otherKeys.has(key),
        isCurrentSlot: currentSlotKey === key,
      });
    }
  }

  if (typeFilter === 'all' || typeFilter === 'habit') {
    for (const habit of habits) {
      if (habit.archived) continue;
      const key = getPlanRefKey('habit', habit.id);
      const logSet = logsByHabit.get(habit.id) ?? new Set();
      const stats = calculateHabitStats(habit, logSet, todayKey);
      candidates.push({
        type: /** @type {const} */ ('habit'),
        typeLabel: 'Habit',
        itemId: habit.id,
        title: habit.name,
        subtitle: stats.currentStreak > 0 ? `${stats.currentStreak}d streak` : stats.scheduledToday ? 'Scheduled today' : 'Not scheduled today',
        statusLabel: stats.completedToday
          ? 'Done today'
          : stats.scheduledToday
            ? 'Pending today'
            : 'Rest day',
        completed: stats.completedToday,
        overdue: false,
        sortGroup: stats.completedToday ? 2 : stats.scheduledToday ? 0 : 1,
        sortTie: habit.name.toLowerCase(),
        isAlreadySelected: otherKeys.has(key),
        isCurrentSlot: currentSlotKey === key,
      });
    }
  }

  if (typeFilter === 'all' || typeFilter === 'goal') {
    for (const goal of goals) {
      if (goal.status === 'archived') continue;
      const key = getPlanRefKey('goal', goal.id);
      const milestones = milestonesByGoal.get(goal.id) ?? [];
      const progress = computeGoalProgress(goal, milestones, {
        links: linksByGoal.get(goal.id) ?? [],
        tasks,
        habits,
        habitLogs,
        studySessions,
        todayKey,
      });
      const completed = goal.status === 'completed';
      const overdue = isGoalOverdue(goal, todayKey);
      candidates.push({
        type: /** @type {const} */ ('goal'),
        typeLabel: 'Goal',
        itemId: goal.id,
        title: goal.title,
        subtitle: goal.category || 'Personal',
        statusLabel: completed
          ? 'Completed'
          : formatPlanGoalStatus(progress, overdue),
        completed,
        overdue,
        sortGroup: completed ? 2 : overdue ? 0 : 1,
        sortTie: goal.targetDate || '9999-99-99',
        isAlreadySelected: otherKeys.has(key),
        isCurrentSlot: currentSlotKey === key,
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
 * Creates a Daily Plan service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createDailyPlanService(dbClient = defaultDb, bus = defaultBus) {
  /** @returns {Promise<DailyPlanRecord[]>} */
  async function listPlans() {
    const all = await dbClient.getAll('daily_plans');
    return all.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  /**
   * Reads the persisted record for a date, or `null` if none exists.
   * @param {string} [dateKey]
   * @returns {Promise<DailyPlanRecord | null>}
   */
  async function getPlanRecord(dateKey = toLocalDateKey()) {
    const clean = normalizePlanDateKey(dateKey);
    const byId = await dbClient.getById('daily_plans', clean);
    if (byId) return byId;
    const byIndex = await dbClient.queryByIndex('daily_plans', 'date', clean);
    return byIndex[0] ?? null;
  }

  /**
   * Returns a normalized plan for `dateKey` (empty plan when none is stored yet).
   * @param {string} [dateKey]
   * @returns {Promise<DailyPlanRecord>}
   */
  async function getPlanByDate(dateKey = toLocalDateKey()) {
    const clean = normalizePlanDateKey(dateKey);
    const record = await getPlanRecord(clean);
    if (!record) return createEmptyDailyPlan(clean);
    return {
      ...record,
      date: clean,
      items: Array.isArray(record.items) ? record.items.slice(0, MAX_DAILY_PLAN_ITEMS) : [],
    };
  }

  /**
   * Adds a reference to a day's plan (enforcing max 3 items and preventing duplicates).
   * @param {string} dateKey
   * @param {{ type: DailyPlanItemType, itemId: string, carriedOverFrom?: string }} refInput
   * @returns {Promise<DailyPlanRecord>}
   */
  async function addItem(dateKey, refInput) {
    const cleanDate = normalizePlanDateKey(dateKey);
    if (!isValidPlanRef(refInput)) {
      throw new Error('Invalid priority item reference.');
    }

    const existing = await getPlanRecord(cleanDate);
    const currentItems = Array.isArray(existing?.items) ? [...existing.items] : [];
    const targetKey = getPlanRefKey(refInput.type, refInput.itemId);

    if (currentItems.some((item) => isValidPlanRef(item) && getPlanRefKey(item.type, item.itemId) === targetKey)) {
      throw new Error('This item is already in Plan Today.');
    }
    if (currentItems.length >= MAX_DAILY_PLAN_ITEMS) {
      throw new Error(`Plan Today is limited to ${MAX_DAILY_PLAN_ITEMS} priorities.`);
    }

    const now = new Date().toISOString();
    /** @type {DailyPlanItemRef} */
    const nextRef = {
      type: refInput.type,
      itemId: refInput.itemId,
      addedAt: now,
    };
    if (refInput.carriedOverFrom && DATE_KEY_RE.test(refInput.carriedOverFrom)) {
      nextRef.carriedOverFrom = refInput.carriedOverFrom;
    }

    /** @type {DailyPlanRecord} */
    const updated = {
      id: existing?.id || cleanDate,
      date: cleanDate,
      items: [...currentItems, nextRef],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    await dbClient.put('daily_plans', updated);
    bus.emit('dailyPlan:changed', { action: 'add', dateKey: cleanDate, plan: updated });
    return updated;
  }

  /**
   * Replaces an existing priority slot in place without deleting the original item.
   * @param {string} dateKey
   * @param {number} slotIndex
   * @param {{ type: DailyPlanItemType, itemId: string }} refInput
   * @returns {Promise<DailyPlanRecord>}
   */
  async function replaceItem(dateKey, slotIndex, refInput) {
    const cleanDate = normalizePlanDateKey(dateKey);
    if (!isValidPlanRef(refInput)) {
      throw new Error('Invalid priority item reference.');
    }

    const existing = await getPlanRecord(cleanDate);
    if (!existing || !Array.isArray(existing.items) || slotIndex < 0 || slotIndex >= existing.items.length) {
      throw new Error('Priority slot not found.');
    }

    const targetKey = getPlanRefKey(refInput.type, refInput.itemId);
    const duplicate = existing.items.some(
      (item, idx) => idx !== slotIndex && isValidPlanRef(item) && getPlanRefKey(item.type, item.itemId) === targetKey
    );
    if (duplicate) {
      throw new Error('This item is already in Plan Today.');
    }

    const now = new Date().toISOString();
    const nextItems = [...existing.items];
    nextItems[slotIndex] = {
      type: refInput.type,
      itemId: refInput.itemId,
      addedAt: now,
    };

    /** @type {DailyPlanRecord} */
    const updated = {
      ...existing,
      date: cleanDate,
      items: nextItems,
      updatedAt: now,
    };

    await dbClient.put('daily_plans', updated);
    bus.emit('dailyPlan:changed', { action: 'replace', dateKey: cleanDate, plan: updated });
    return updated;
  }

  /**
   * Removes a priority slot from the plan without deleting the original item.
   * @param {string} dateKey
   * @param {number | { type: DailyPlanItemType, itemId: string }} target
   * @returns {Promise<DailyPlanRecord>}
   */
  async function removeItem(dateKey, target) {
    const cleanDate = normalizePlanDateKey(dateKey);
    const existing = await getPlanRecord(cleanDate);
    if (!existing || !Array.isArray(existing.items)) {
      return createEmptyDailyPlan(cleanDate);
    }

    let nextItems = [...existing.items];
    if (typeof target === 'number') {
      if (target < 0 || target >= nextItems.length) {
        return existing;
      }
      nextItems.splice(target, 1);
    } else if (isValidPlanRef(target)) {
      const targetKey = getPlanRefKey(target.type, target.itemId);
      nextItems = nextItems.filter(
        (item) => !(isValidPlanRef(item) && getPlanRefKey(item.type, item.itemId) === targetKey)
      );
    }

    const now = new Date().toISOString();
    /** @type {DailyPlanRecord} */
    const updated = {
      ...existing,
      date: cleanDate,
      items: nextItems,
      updatedAt: now,
    };

    await dbClient.put('daily_plans', updated);
    bus.emit('dailyPlan:changed', { action: 'remove', dateKey: cleanDate, plan: updated });
    return updated;
  }

  /**
   * Carries over selected unfinished tasks from a previous plan into `dateKey`.
   * Strictly ignores completed tasks, habits, goals, deleted items, and duplicates,
   * and never exceeds 3 items in the target day's plan.
   *
   * @param {string} dateKey
   * @param {string} sourceDate
   * @param {string[]} taskIds
   * @returns {Promise<{ plan: DailyPlanRecord, addedCount: number }>}
   */
  async function carryOverTasks(dateKey, sourceDate, taskIds) {
    const cleanDate = normalizePlanDateKey(dateKey);
    const cleanSource = normalizePlanDateKey(sourceDate);
    if (cleanSource >= cleanDate) {
      throw new Error('Carry-over source date must be before the target date.');
    }

    const [existingToday, sourcePlan, tasks] = await Promise.all([
      getPlanRecord(cleanDate),
      getPlanRecord(cleanSource),
      dbClient.getAll('tasks'),
    ]);

    const currentItems = Array.isArray(existingToday?.items) ? [...existingToday.items] : [];
    const remainingSlots = Math.max(0, MAX_DAILY_PLAN_ITEMS - currentItems.length);
    if (remainingSlots === 0 || !sourcePlan || !Array.isArray(sourcePlan.items)) {
      return { plan: existingToday ?? createEmptyDailyPlan(cleanDate), addedCount: 0 };
    }

    const allowedIds = new Set(
      sourcePlan.items
        .filter((ref) => isValidPlanRef(ref) && ref.type === 'task')
        .map((ref) => ref.itemId)
    );
    const requestedIds = new Set(Array.isArray(taskIds) ? taskIds : []);
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const existingKeys = new Set(
      currentItems.filter(isValidPlanRef).map((ref) => getPlanRefKey(ref.type, ref.itemId))
    );

    const now = new Date().toISOString();
    let addedCount = 0;

    for (const taskId of requestedIds) {
      if (addedCount >= remainingSlots) break;
      if (!allowedIds.has(taskId)) continue;
      const key = getPlanRefKey('task', taskId);
      if (existingKeys.has(key)) continue;

      const task = taskMap.get(taskId);
      if (!task || task.status === 'done') continue;

      currentItems.push({
        type: 'task',
        itemId: taskId,
        addedAt: now,
        carriedOverFrom: cleanSource,
      });
      existingKeys.add(key);
      addedCount += 1;
    }

    if (addedCount === 0) {
      return { plan: existingToday ?? createEmptyDailyPlan(cleanDate), addedCount: 0 };
    }

    /** @type {DailyPlanRecord} */
    const updated = {
      id: existingToday?.id || cleanDate,
      date: cleanDate,
      items: currentItems,
      createdAt: existingToday?.createdAt || now,
      updatedAt: now,
    };

    await dbClient.put('daily_plans', updated);
    bus.emit('dailyPlan:changed', { action: 'carryOver', dateKey: cleanDate, plan: updated, addedCount });
    return { plan: updated, addedCount };
  }

  /**
   * Returns stored carry-over dismissal metadata (if any).
   * @returns {Promise<{ key: string, todayKey: string, sourceDate: string, updatedAt: string } | null>}
   */
  async function getCarryOverDismissal() {
    const rec = await dbClient.getById('meta', CARRY_OVER_DISMISS_META_KEY);
    return rec ?? null;
  }

  /**
   * Dismisses the optional carry-over prompt for `todayKey` + `sourceDate`.
   * @param {string} todayKey
   * @param {string} sourceDate
   */
  async function dismissCarryOver(todayKey, sourceDate) {
    const cleanToday = normalizePlanDateKey(todayKey);
    const cleanSource = normalizePlanDateKey(sourceDate);
    const record = {
      key: CARRY_OVER_DISMISS_META_KEY,
      todayKey: cleanToday,
      sourceDate: cleanSource,
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('meta', record);
    bus.emit('dailyPlan:changed', { action: 'dismissCarryOver', dateKey: cleanToday, sourceDate: cleanSource });
    return record;
  }

  return {
    listPlans,
    getPlanRecord,
    getPlanByDate,
    addItem,
    replaceItem,
    removeItem,
    carryOverTasks,
    getCarryOverDismissal,
    dismissCarryOver,
  };
}

export const dailyPlanService = createDailyPlanService();
