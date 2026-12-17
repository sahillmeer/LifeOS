/**
 * LifeOS Goals & Milestones Domain Service
 *
 * Supports milestone-driven and manual percentage progress tracking,
 * status transitions (active, completed, archived), overdue detection,
 * and atomic cascading deletion in IndexedDB.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import { toLocalDateKey } from '../../shared/utils/date.js';
import { generateId } from '../../shared/utils/id.js';

export const GOAL_CATEGORIES = Object.freeze([
  'Study',
  'Personal',
  'Health',
  'Career',
  'Finance',
  'Other',
]);

export const GOAL_STATUSES = Object.freeze(['active', 'completed', 'archived']);

/**
 * @typedef {Object} GoalRecord
 * @property {string} id
 * @property {string} title
 * @property {string} description
 * @property {string} category
 * @property {string} startDate - Local YYYY-MM-DD
 * @property {string} targetDate - Local YYYY-MM-DD or ''
 * @property {'active' | 'completed' | 'archived'} status
 * @property {'active' | 'completed'} [previousStatus]
 * @property {number} manualProgress - 0..100 when no milestones exist
 * @property {string | null} completedAt
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} GoalMilestoneRecord
 * @property {string} id
 * @property {string} goalId
 * @property {string} title
 * @property {boolean} completed
 * @property {string | null} completedAt
 * @property {number} order
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Validates and normalizes a percentage progress value (`0..100`).
 * @param {unknown} raw
 * @returns {number}
 */
export function normalizeProgressValue(raw) {
  if (raw === '' || raw === null || raw === undefined) {
    throw new Error('Progress must be between 0 and 100.');
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new Error('Progress must be between 0 and 100.');
  }
  return Math.round(num);
}

/**
 * Validates and normalizes goal input fields.
 * @param {Partial<GoalRecord>} input
 */
export function normalizeGoalInput(input) {
  const title = String(input?.title ?? '').trim();
  if (!title) {
    throw new Error('Goal title is required.');
  }

  const description = String(input?.description ?? '').trim();
  const category = GOAL_CATEGORIES.includes(input?.category) ? input.category : 'Personal';

  const rawStart = String(input?.startDate ?? '').trim();
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : toLocalDateKey();

  const rawTarget = String(input?.targetDate ?? '').trim();
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTarget) ? rawTarget : '';

  if (targetDate && targetDate < startDate) {
    throw new Error('Target date cannot be earlier than start date.');
  }

  const status = GOAL_STATUSES.includes(input?.status) ? input.status : 'active';
  const manualProgress = normalizeProgressValue(input?.manualProgress ?? 0);

  return {
    title,
    description,
    category,
    startDate,
    targetDate,
    status,
    manualProgress,
  };
}

/**
 * Checks whether an active goal is past its target date.
 * @param {Pick<GoalRecord, 'status' | 'targetDate'>} goal
 * @param {string} [todayKey=toLocalDateKey()]
 * @returns {boolean}
 */
export function isGoalOverdue(goal, todayKey = toLocalDateKey()) {
  return goal.status === 'active' && Boolean(goal.targetDate) && goal.targetDate < todayKey;
}

/**
 * Computes goal progress automatically from milestones when present,
 * or falls back to validated manual progress (`0..100`) when no milestones exist.
 *
 * @param {Pick<GoalRecord, 'manualProgress' | 'status'>} goal
 * @param {GoalMilestoneRecord[]} [milestones=[]]
 */
export function computeGoalProgress(goal, milestones = []) {
  if (milestones.length > 0) {
    const totalMilestones = milestones.length;
    const completedMilestones = milestones.filter((m) => Boolean(m.completed)).length;
    const remainingMilestones = totalMilestones - completedMilestones;
    const percentage = Math.round((completedMilestones / totalMilestones) * 100);
    return {
      mode: /** @type {const} */ ('milestones'),
      percentage,
      totalMilestones,
      completedMilestones,
      remainingMilestones,
    };
  }

  const manual = Number.isFinite(Number(goal?.manualProgress))
    ? Math.min(100, Math.max(0, Math.round(Number(goal.manualProgress))))
    : 0;

  return {
    mode: /** @type {const} */ ('manual'),
    percentage: manual,
    totalMilestones: 0,
    completedMilestones: 0,
    remainingMilestones: 0,
  };
}

/**
 * Groups milestones by `goalId` sorted by `order` ascending.
 * @param {GoalMilestoneRecord[]} milestones
 * @returns {Map<string, GoalMilestoneRecord[]>}
 */
export function groupMilestonesByGoal(milestones) {
  /** @type {Map<string, GoalMilestoneRecord[]>} */
  const map = new Map();
  for (const m of milestones) {
    if (!map.has(m.goalId)) {
      map.set(m.goalId, []);
    }
    map.get(m.goalId).push(m);
  }
  for (const list of map.values()) {
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || '').localeCompare(b.createdAt || ''));
  }
  return map;
}

/**
 * Filters and sorts goals by status view, category, and sort order.
 *
 * @param {GoalRecord[]} goals
 * @param {Map<string, GoalMilestoneRecord[]>} milestonesByGoal
 * @param {Object} [options]
 * @param {'active' | 'completed' | 'archived'} [options.view='active']
 * @param {string} [options.category='all']
 * @param {'updatedAt' | 'targetDate' | 'progress'} [options.sortBy='updatedAt']
 * @param {string} [options.todayKey=toLocalDateKey()]
 */
export function queryGoals(goals, milestonesByGoal, options = {}) {
  const {
    view = 'active',
    category = 'all',
    sortBy = 'updatedAt',
    todayKey = toLocalDateKey(),
  } = options;

  const enriched = goals
    .filter((g) => g.status === view && (category === 'all' || g.category === category))
    .map((goal) => {
      const milestones = milestonesByGoal.get(goal.id) ?? [];
      return {
        goal,
        milestones,
        progress: computeGoalProgress(goal, milestones),
        overdue: isGoalOverdue(goal, todayKey),
      };
    });

  return enriched.sort((a, b) => {
    if (sortBy === 'targetDate') {
      if (a.goal.targetDate && b.goal.targetDate && a.goal.targetDate !== b.goal.targetDate) {
        return a.goal.targetDate.localeCompare(b.goal.targetDate);
      }
      if (a.goal.targetDate && !b.goal.targetDate) return -1;
      if (!a.goal.targetDate && b.goal.targetDate) return 1;
    } else if (sortBy === 'progress') {
      const diff = b.progress.percentage - a.progress.percentage;
      if (diff !== 0) return diff;
    }

    return (b.goal.updatedAt || '').localeCompare(a.goal.updatedAt || '');
  });
}

/**
 * Creates a Goals service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createGoalService(dbClient = defaultDb, bus = defaultBus) {
  /** @returns {Promise<GoalRecord[]>} */
  async function listGoals() {
    return dbClient.getAll('goals');
  }

  /** @returns {Promise<GoalMilestoneRecord[]>} */
  async function listAllMilestones() {
    return dbClient.getAll('goal_milestones');
  }

  /**
   * Retrieves a goal and its sorted milestones.
   * @param {string} goalId
   */
  async function getGoalDetail(goalId) {
    const goal = await dbClient.getById('goals', goalId);
    if (!goal) return null;
    const rawMilestones = await dbClient.queryByIndex('goal_milestones', 'goalId', goalId);
    const milestones = rawMilestones.sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || '').localeCompare(b.createdAt || '')
    );
    return {
      goal,
      milestones,
      progress: computeGoalProgress(goal, milestones),
    };
  }

  /**
   * Creates a new goal.
   * @param {Partial<GoalRecord>} input
   * @returns {Promise<GoalRecord>}
   */
  async function createGoal(input) {
    const normalized = normalizeGoalInput(input);
    const now = new Date().toISOString();
    /** @type {GoalRecord} */
    const record = {
      id: generateId('goal'),
      ...normalized,
      previousStatus: 'active',
      completedAt: normalized.status === 'completed' ? now : null,
      createdAt: now,
      updatedAt: now,
    };
    await dbClient.put('goals', record);
    bus.emit('goals:changed', { action: 'create', goal: record });
    return record;
  }

  /**
   * Updates an existing goal's fields or manual progress.
   * @param {string} id
   * @param {Partial<GoalRecord>} patch
   * @returns {Promise<GoalRecord>}
   */
  async function updateGoal(id, patch) {
    const existing = await dbClient.getById('goals', id);
    if (!existing) throw new Error('Goal not found.');

    const normalized = normalizeGoalInput({ ...existing, ...patch });
    const now = new Date().toISOString();
    const completedAt =
      normalized.status === 'completed'
        ? existing.completedAt ?? now
        : null;

    /** @type {GoalRecord} */
    const updated = {
      ...existing,
      ...normalized,
      completedAt,
      updatedAt: now,
    };
    await dbClient.put('goals', updated);
    bus.emit('goals:changed', { action: 'update', goal: updated });
    return updated;
  }

  /**
   * Transitions a goal between active, completed, and archived states.
   * @param {string} id
   * @param {'active' | 'completed' | 'archived'} nextStatus
   * @returns {Promise<GoalRecord>}
   */
  async function setGoalStatus(id, nextStatus) {
    if (!GOAL_STATUSES.includes(nextStatus)) {
      throw new Error(`Invalid goal status "${nextStatus}".`);
    }
    const existing = await dbClient.getById('goals', id);
    if (!existing) throw new Error('Goal not found.');

    const now = new Date().toISOString();
    const milestones = await dbClient.queryByIndex('goal_milestones', 'goalId', id);
    const previousStatus =
      nextStatus === 'archived'
        ? existing.status === 'archived'
          ? existing.previousStatus ?? 'active'
          : existing.status
        : nextStatus;

    let manualProgress = existing.manualProgress ?? 0;
    if (nextStatus === 'completed' && milestones.length === 0) {
      manualProgress = 100;
    }

    /** @type {GoalRecord} */
    const updated = {
      ...existing,
      status: nextStatus,
      previousStatus,
      manualProgress,
      completedAt: nextStatus === 'completed' ? existing.completedAt ?? now : null,
      updatedAt: now,
    };
    await dbClient.put('goals', updated);
    bus.emit('goals:changed', { action: 'status', goal: updated });
    return updated;
  }

  /**
   * Restores an archived goal to its prior status (defaults to `'active'`).
   * @param {string} id
   * @returns {Promise<GoalRecord>}
   */
  async function restoreGoal(id) {
    const existing = await dbClient.getById('goals', id);
    if (!existing) throw new Error('Goal not found.');
    const target = existing.previousStatus === 'completed' ? 'completed' : 'active';
    return setGoalStatus(id, target);
  }

  /**
   * Permanently deletes a goal and all associated milestones in one transaction.
   * @param {string} id
   * @returns {Promise<void>}
   */
  async function deleteGoal(id) {
    const milestones = await dbClient.queryByIndex('goal_milestones', 'goalId', id);
    await dbClient.withTransaction(['goals', 'goal_milestones'], 'readwrite', (tx) => {
      tx.objectStore('goals').delete(id);
      const msStore = tx.objectStore('goal_milestones');
      for (const m of milestones) {
        msStore.delete(m.id);
      }
    });
    bus.emit('goals:changed', { action: 'delete', id });
  }

  /**
   * Adds a new milestone under a goal and bumps `goal.updatedAt`.
   * @param {string} goalId
   * @param {string} title
   * @returns {Promise<GoalMilestoneRecord>}
   */
  async function addMilestone(goalId, title) {
    const cleanTitle = String(title ?? '').trim();
    if (!cleanTitle) throw new Error('Milestone title is required.');

    const goal = await dbClient.getById('goals', goalId);
    if (!goal) throw new Error('Goal not found.');

    const existing = await dbClient.queryByIndex('goal_milestones', 'goalId', goalId);
    const maxOrder = existing.reduce((max, m) => Math.max(max, m.order ?? 0), -1);
    const now = new Date().toISOString();

    /** @type {GoalMilestoneRecord} */
    const milestone = {
      id: generateId('ms'),
      goalId,
      title: cleanTitle,
      completed: false,
      completedAt: null,
      order: maxOrder + 1,
      createdAt: now,
      updatedAt: now,
    };

    await dbClient.withTransaction(['goal_milestones', 'goals'], 'readwrite', (tx) => {
      tx.objectStore('goal_milestones').put(milestone);
      tx.objectStore('goals').put({ ...goal, updatedAt: now });
    });

    bus.emit('goals:changed', { action: 'milestone:add', goalId, milestone });
    return milestone;
  }

  /**
   * Updates a milestone's title.
   * @param {string} milestoneId
   * @param {{ title: string }} patch
   * @returns {Promise<GoalMilestoneRecord>}
   */
  async function updateMilestone(milestoneId, patch) {
    const existing = await dbClient.getById('goal_milestones', milestoneId);
    if (!existing) throw new Error('Milestone not found.');

    const cleanTitle = String(patch?.title ?? '').trim();
    if (!cleanTitle) throw new Error('Milestone title is required.');

    const goal = await dbClient.getById('goals', existing.goalId);
    const now = new Date().toISOString();
    const updated = { ...existing, title: cleanTitle, updatedAt: now };

    await dbClient.withTransaction(['goal_milestones', 'goals'], 'readwrite', (tx) => {
      tx.objectStore('goal_milestones').put(updated);
      if (goal) tx.objectStore('goals').put({ ...goal, updatedAt: now });
    });

    bus.emit('goals:changed', { action: 'milestone:update', goalId: existing.goalId, milestone: updated });
    return updated;
  }

  /**
   * Toggles a milestone between completed and pending.
   * @param {string} milestoneId
   * @returns {Promise<GoalMilestoneRecord>}
   */
  async function toggleMilestone(milestoneId) {
    const existing = await dbClient.getById('goal_milestones', milestoneId);
    if (!existing) throw new Error('Milestone not found.');

    const nextDone = !existing.completed;
    const goal = await dbClient.getById('goals', existing.goalId);
    const now = new Date().toISOString();
    const updated = {
      ...existing,
      completed: nextDone,
      completedAt: nextDone ? now : null,
      updatedAt: now,
    };

    await dbClient.withTransaction(['goal_milestones', 'goals'], 'readwrite', (tx) => {
      tx.objectStore('goal_milestones').put(updated);
      if (goal) tx.objectStore('goals').put({ ...goal, updatedAt: now });
    });

    bus.emit('goals:changed', { action: 'milestone:toggle', goalId: existing.goalId, milestone: updated });
    return updated;
  }

  /**
   * Moves a milestone one step `'up'` or `'down'` within its goal.
   * @param {string} goalId
   * @param {string} milestoneId
   * @param {'up' | 'down'} direction
   */
  async function reorderMilestone(goalId, milestoneId, direction) {
    const raw = await dbClient.queryByIndex('goal_milestones', 'goalId', goalId);
    const sorted = raw.sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || '').localeCompare(b.createdAt || '')
    );

    const idx = sorted.findIndex((m) => m.id === milestoneId);
    if (idx === -1) return sorted;

    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= sorted.length) return sorted;

    const reordered = [...sorted];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    const goal = await dbClient.getById('goals', goalId);
    const now = new Date().toISOString();

    await dbClient.withTransaction(['goal_milestones', 'goals'], 'readwrite', (tx) => {
      const msStore = tx.objectStore('goal_milestones');
      reordered.forEach((item, index) => {
        msStore.put({ ...item, order: index, updatedAt: now });
      });
      if (goal) tx.objectStore('goals').put({ ...goal, updatedAt: now });
    });

    bus.emit('goals:changed', { action: 'milestone:reorder', goalId });
    return reordered.map((item, index) => ({ ...item, order: index }));
  }

  /**
   * Deletes a single milestone and updates `goal.updatedAt`.
   * @param {string} milestoneId
   */
  async function deleteMilestone(milestoneId) {
    const existing = await dbClient.getById('goal_milestones', milestoneId);
    if (!existing) return;

    const goal = await dbClient.getById('goals', existing.goalId);
    const now = new Date().toISOString();

    await dbClient.withTransaction(['goal_milestones', 'goals'], 'readwrite', (tx) => {
      tx.objectStore('goal_milestones').delete(milestoneId);
      if (goal) tx.objectStore('goals').put({ ...goal, updatedAt: now });
    });

    bus.emit('goals:changed', { action: 'milestone:delete', goalId: existing.goalId, milestoneId });
  }

  return {
    listGoals,
    listAllMilestones,
    getGoalDetail,
    createGoal,
    updateGoal,
    setGoalStatus,
    restoreGoal,
    deleteGoal,
    addMilestone,
    updateMilestone,
    toggleMilestone,
    reorderMilestone,
    deleteMilestone,
  };
}

export const goalService = createGoalService();
