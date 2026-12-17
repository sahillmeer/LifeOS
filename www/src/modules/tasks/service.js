/**
 * LifeOS Tasks Domain Service
 *
 * Manages task persistence in IndexedDB, pure filtering/sorting logic,
 * and cross-module change notifications.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import { toLocalDateKey } from '../../shared/utils/date.js';
import { generateId } from '../../shared/utils/id.js';

export const TASK_PRIORITIES = Object.freeze(['low', 'medium', 'high']);
export const DEFAULT_CATEGORIES = Object.freeze(['Personal', 'Work', 'Study', 'Health']);

const PRIORITY_RANK = Object.freeze({ high: 0, medium: 1, low: 2 });

/**
 * @typedef {Object} TaskRecord
 * @property {string} id
 * @property {string} title
 * @property {string} description
 * @property {string} dueDate - Local YYYY-MM-DD or ''
 * @property {'low' | 'medium' | 'high'} priority
 * @property {string} category
 * @property {'todo' | 'done'} status
 * @property {string | null} completedAt - ISO timestamp when completed
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Validates and normalizes task input fields.
 * @param {Partial<TaskRecord>} input
 * @returns {{ title: string, description: string, dueDate: string, priority: 'low' | 'medium' | 'high', category: string }}
 */
export function normalizeTaskInput(input) {
  const title = String(input?.title ?? '').trim();
  if (!title) {
    throw new Error('Task title is required.');
  }

  const description = String(input?.description ?? '').trim();
  const rawDate = String(input?.dueDate ?? '').trim();
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
  const priority = TASK_PRIORITIES.includes(input?.priority) ? input.priority : 'medium';
  const category = String(input?.category ?? '').trim() || 'Personal';

  return { title, description, dueDate, priority, category };
}

/**
 * Checks whether a pending task is overdue relative to `todayKey`.
 * @param {TaskRecord} task
 * @param {string} [todayKey=toLocalDateKey()]
 * @returns {boolean}
 */
export function isTaskOverdue(task, todayKey = toLocalDateKey()) {
  return task.status !== 'done' && Boolean(task.dueDate) && task.dueDate < todayKey;
}

/**
 * Checks whether a task was completed on a specific local date key.
 * @param {TaskRecord} task
 * @param {string} dateKey
 * @returns {boolean}
 */
export function isTaskCompletedOnDate(task, dateKey) {
  if (task.status !== 'done' || !task.completedAt) return false;
  return toLocalDateKey(new Date(task.completedAt)) === dateKey;
}

/**
 * Filters and sorts tasks for the requested view and criteria.
 *
 * @param {TaskRecord[]} tasks
 * @param {Object} [options]
 * @param {'today' | 'upcoming' | 'completed' | 'all'} [options.view='today']
 * @param {'all' | 'low' | 'medium' | 'high'} [options.priority='all']
 * @param {string} [options.category='all']
 * @param {string} [options.search='']
 * @param {'dueDate' | 'priority' | 'newest'} [options.sortBy='dueDate']
 * @param {string} [options.todayKey=toLocalDateKey()]
 * @returns {TaskRecord[]}
 */
export function queryTasks(tasks, options = {}) {
  const {
    view = 'today',
    priority = 'all',
    category = 'all',
    search = '',
    sortBy = 'dueDate',
    todayKey = toLocalDateKey(),
  } = options;

  const q = search.trim().toLowerCase();

  const filtered = tasks.filter((task) => {
    if (view === 'today') {
      const dueTodayOrOverdue = task.status !== 'done' && Boolean(task.dueDate) && task.dueDate <= todayKey;
      const doneToday = isTaskCompletedOnDate(task, todayKey);
      if (!dueTodayOrOverdue && !doneToday) return false;
    } else if (view === 'upcoming') {
      if (task.status === 'done' || !task.dueDate || task.dueDate <= todayKey) return false;
    } else if (view === 'completed') {
      if (task.status !== 'done') return false;
    }

    if (priority !== 'all' && task.priority !== priority) {
      return false;
    }

    if (category !== 'all' && (task.category || 'Personal') !== category) {
      return false;
    }

    if (q) {
      const haystack = `${task.title} ${task.description ?? ''} ${task.category ?? ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    // Keep active tasks before completed tasks in mixed views
    if (a.status !== b.status) {
      return a.status === 'todo' ? -1 : 1;
    }

    if (sortBy === 'priority') {
      const pDiff = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
      if (pDiff !== 0) return pDiff;
    } else if (sortBy === 'newest') {
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    }

    // Default / secondary sort: earliest due date first, undated last
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    if (a.dueDate && !b.dueDate) return -1;
    if (!a.dueDate && b.dueDate) return 1;

    const pDiff = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
    if (pDiff !== 0) return pDiff;

    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

/**
 * Extracts distinct sorted category names from tasks + defaults.
 * @param {TaskRecord[]} tasks
 * @returns {string[]}
 */
export function collectCategories(tasks) {
  const set = new Set(DEFAULT_CATEGORIES);
  for (const t of tasks) {
    if (t.category) set.add(t.category);
  }
  return Array.from(set);
}

/**
 * Creates a task service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createTaskService(dbClient = defaultDb, bus = defaultBus) {
  /** @returns {Promise<TaskRecord[]>} */
  async function listTasks() {
    return dbClient.getAll('tasks');
  }

  /**
   * Creates and persists a new task.
   * @param {Partial<TaskRecord>} input
   * @returns {Promise<TaskRecord>}
   */
  async function createTask(input) {
    const normalized = normalizeTaskInput(input);
    const now = new Date().toISOString();
    /** @type {TaskRecord} */
    const record = {
      id: generateId('task'),
      ...normalized,
      status: 'todo',
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await dbClient.put('tasks', record);
    bus.emit('tasks:changed', { action: 'create', task: record });
    return record;
  }

  /**
   * Updates an existing task by ID.
   * @param {string} id
   * @param {Partial<TaskRecord>} patch
   * @returns {Promise<TaskRecord>}
   */
  async function updateTask(id, patch) {
    const existing = await dbClient.getById('tasks', id);
    if (!existing) {
      throw new Error('Task not found.');
    }

    const normalized = normalizeTaskInput({ ...existing, ...patch });
    /** @type {TaskRecord} */
    const updated = {
      ...existing,
      ...normalized,
      updatedAt: new Date().toISOString(),
    };

    await dbClient.put('tasks', updated);
    bus.emit('tasks:changed', { action: 'update', task: updated });
    return updated;
  }

  /**
   * Toggles completion state (`todo` <-> `done`).
   * @param {string} id
   * @returns {Promise<TaskRecord>}
   */
  async function toggleTaskComplete(id) {
    const existing = await dbClient.getById('tasks', id);
    if (!existing) {
      throw new Error('Task not found.');
    }

    const nextDone = existing.status !== 'done';
    const now = new Date().toISOString();
    /** @type {TaskRecord} */
    const updated = {
      ...existing,
      status: nextDone ? 'done' : 'todo',
      completedAt: nextDone ? now : null,
      updatedAt: now,
    };

    await dbClient.put('tasks', updated);
    bus.emit('tasks:changed', { action: 'toggle', task: updated });
    return updated;
  }

  /**
   * Deletes a task permanently by ID.
   * @param {string} id
   * @returns {Promise<void>}
   */
  async function deleteTask(id) {
    await dbClient.deleteById('tasks', id);
    bus.emit('tasks:changed', { action: 'delete', id });
  }

  return {
    listTasks,
    createTask,
    updateTask,
    toggleTaskComplete,
    deleteTask,
  };
}

export const taskService = createTaskService();
