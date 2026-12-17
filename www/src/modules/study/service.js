/**
 * LifeOS Study Tracker Domain Service
 *
 * Manages subjects, topics, timestamp-accurate focus timers, manual/logged
 * study sessions, daily/weekly study targets, and subject distributions.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import { getRecentDateKeys, toLocalDateKey } from '../../shared/utils/date.js';
import { generateId } from '../../shared/utils/id.js';

export const ACTIVE_TIMER_META_KEY = 'active_study_timer';
export const STUDY_TARGETS_KEY = 'study_targets';

export const SUBJECT_COLORS = Object.freeze([
  '#7c8cff',
  '#34d399',
  '#38bdf8',
  '#fbbf24',
  '#fb7185',
  '#c084fc',
]);

export const DEFAULT_STUDY_TARGETS = Object.freeze({
  dailyMinutes: 120,
  weeklyMinutes: 600,
});

/**
 * @typedef {Object} StudyTopic
 * @property {string} id
 * @property {string} name
 */

/**
 * @typedef {Object} StudySubject
 * @property {string} id
 * @property {string} name
 * @property {string} color
 * @property {StudyTopic[]} topics
 * @property {boolean} archived
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} StudySession
 * @property {string} id
 * @property {string | null} subjectId
 * @property {string} subject - Subject name snapshot
 * @property {string | null} topicId
 * @property {string} topic - Topic name snapshot or ''
 * @property {string} date - Local YYYY-MM-DD
 * @property {string} startedAt - ISO timestamp
 * @property {string} endedAt - ISO timestamp
 * @property {number} durationSeconds
 * @property {string} notes
 * @property {'timer' | 'manual'} source
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} ActiveStudyTimer
 * @property {string} key
 * @property {string | null} subjectId
 * @property {string} subjectName
 * @property {string | null} topicId
 * @property {string} topicName
 * @property {'running' | 'paused'} status
 * @property {number} accumulatedMs
 * @property {number | null} startedAtMs
 * @property {number} initialStartedAtMs
 * @property {string} updatedAt
 */

/**
 * Computes exact elapsed milliseconds from a persisted timer state using timestamps.
 * Accurate across pause/resume cycles, app backgrounding, and page reloads.
 *
 * @param {ActiveStudyTimer | null | undefined} timerState
 * @param {number} [nowMs=Date.now()]
 * @returns {number}
 */
export function computeElapsedMs(timerState, nowMs = Date.now()) {
  if (!timerState) return 0;
  const base = Math.max(0, Number(timerState.accumulatedMs) || 0);
  if (timerState.status === 'running' && typeof timerState.startedAtMs === 'number') {
    return base + Math.max(0, nowMs - timerState.startedAtMs);
  }
  return base;
}

/**
 * Formats seconds into `HH:MM:SS` for the focus timer display.
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatDurationClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

/**
 * Formats seconds into concise human duration (e.g. "1h 25m", "45m", "< 1m").
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatDurationHuman(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe === 0) return '0m';
  if (safe < 60) return `${safe}s`;
  const totalMins = Math.floor(safe / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

/**
 * Validates and normalizes subject input.
 * @param {Partial<StudySubject>} input
 */
export function normalizeSubjectInput(input) {
  const name = String(input?.name ?? '').trim();
  if (!name) {
    throw new Error('Subject name is required.');
  }
  const color = SUBJECT_COLORS.includes(input?.color) ? input.color : SUBJECT_COLORS[0];
  return { name, color };
}

/**
 * Validates and normalizes manual/edited study session input.
 * @param {Object} input
 */
export function normalizeSessionInput(input) {
  const subjectName = String(input?.subject ?? '').trim();
  if (!subjectName) {
    throw new Error('Please choose or enter a subject.');
  }

  const durationSeconds = Math.round(Number(input?.durationSeconds) || 0);
  if (durationSeconds <= 0) {
    throw new Error('Study duration must be greater than zero.');
  }

  const rawDate = String(input?.date ?? '').trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : toLocalDateKey();

  return {
    subjectId: input?.subjectId ?? null,
    subject: subjectName,
    topicId: input?.topicId ?? null,
    topic: String(input?.topic ?? '').trim(),
    date,
    durationSeconds,
    notes: String(input?.notes ?? '').trim(),
  };
}

/**
 * Summarizes total, daily, weekly, and subject-wise study statistics.
 *
 * @param {Object} input
 * @param {StudySession[]} input.sessions
 * @param {StudySubject[]} input.subjects
 * @param {{ dailyMinutes: number, weeklyMinutes: number }} input.targets
 * @param {string} [input.todayKey=toLocalDateKey()]
 */
export function summarizeStudyProgress({
  sessions,
  subjects,
  targets,
  todayKey = toLocalDateKey(),
}) {
  const weekDates = new Set(getRecentDateKeys(7, todayKey));
  const subjectColorById = new Map(subjects.map((s) => [s.id, s.color]));
  const subjectColorByName = new Map(subjects.map((s) => [s.name.toLowerCase(), s.color]));

  let totalSeconds = 0;
  let todaySeconds = 0;
  let weekSeconds = 0;

  /** @type {Map<string, { key: string, subjectId: string | null, subjectName: string, color: string, totalSeconds: number, sessionCount: number }>} */
  const bySubject = new Map();

  for (const session of sessions) {
    const secs = Math.max(0, Number(session.durationSeconds) || 0);
    totalSeconds += secs;
    if (session.date === todayKey) todaySeconds += secs;
    if (weekDates.has(session.date)) weekSeconds += secs;

    const name = session.subject || 'General';
    const key = session.subjectId || `name:${name.toLowerCase()}`;
    const color =
      (session.subjectId && subjectColorById.get(session.subjectId)) ||
      subjectColorByName.get(name.toLowerCase()) ||
      SUBJECT_COLORS[0];

    if (!bySubject.has(key)) {
      bySubject.set(key, {
        key,
        subjectId: session.subjectId ?? null,
        subjectName: name,
        color,
        totalSeconds: 0,
        sessionCount: 0,
      });
    }
    const entry = bySubject.get(key);
    entry.totalSeconds += secs;
    entry.sessionCount += 1;
  }

  const dailyTargetSeconds = Math.max(60, (targets?.dailyMinutes || 120) * 60);
  const weeklyTargetSeconds = Math.max(60, (targets?.weeklyMinutes || 600) * 60);

  const subjectDistribution = Array.from(bySubject.values())
    .sort((a, b) => b.totalSeconds - a.totalSeconds)
    .map((item) => ({
      ...item,
      percentage: totalSeconds > 0 ? Math.round((item.totalSeconds / totalSeconds) * 100) : 0,
    }));

  return {
    totalSeconds,
    todaySeconds,
    weekSeconds,
    sessionCount: sessions.length,
    dailyTargetSeconds,
    weeklyTargetSeconds,
    dailyProgressPct: Math.min(100, Math.round((todaySeconds / dailyTargetSeconds) * 100)),
    weeklyProgressPct: Math.min(100, Math.round((weekSeconds / weeklyTargetSeconds) * 100)),
    subjectDistribution,
  };
}

/**
 * Creates a Study Tracker service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createStudyService(dbClient = defaultDb, bus = defaultBus) {
  /** @returns {Promise<StudySubject[]>} */
  async function listSubjects({ includeArchived = false } = {}) {
    const all = await dbClient.getAll('study_subjects');
    const filtered = includeArchived ? all : all.filter((s) => !s.archived);
    return filtered.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }

  /** @returns {Promise<StudySubject>} */
  async function createSubject(input) {
    const normalized = normalizeSubjectInput(input);
    const now = new Date().toISOString();
    /** @type {StudySubject} */
    const record = {
      id: generateId('subj'),
      ...normalized,
      topics: [],
      archived: false,
      createdAt: now,
      updatedAt: now,
    };
    await dbClient.put('study_subjects', record);
    bus.emit('study:changed', { action: 'subject:create', subject: record });
    return record;
  }

  /** @returns {Promise<StudySubject>} */
  async function updateSubject(id, patch) {
    const existing = await dbClient.getById('study_subjects', id);
    if (!existing) throw new Error('Subject not found.');
    const normalized = normalizeSubjectInput({ ...existing, ...patch });
    /** @type {StudySubject} */
    const updated = {
      ...existing,
      ...normalized,
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('study_subjects', updated);
    bus.emit('study:changed', { action: 'subject:update', subject: updated });
    return updated;
  }

  /** @returns {Promise<StudySubject>} */
  async function addTopic(subjectId, topicName) {
    const name = String(topicName ?? '').trim();
    if (!name) throw new Error('Topic name is required.');
    const subject = await dbClient.getById('study_subjects', subjectId);
    if (!subject) throw new Error('Subject not found.');

    const duplicate = (subject.topics ?? []).some(
      (t) => t.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) throw new Error('Topic already exists under this subject.');

    const updated = {
      ...subject,
      topics: [...(subject.topics ?? []), { id: generateId('top'), name }],
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('study_subjects', updated);
    bus.emit('study:changed', { action: 'topic:add', subject: updated });
    return updated;
  }

  /** @returns {Promise<StudySubject>} */
  async function removeTopic(subjectId, topicId) {
    const subject = await dbClient.getById('study_subjects', subjectId);
    if (!subject) throw new Error('Subject not found.');

    const updated = {
      ...subject,
      topics: (subject.topics ?? []).filter((t) => t.id !== topicId),
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('study_subjects', updated);
    bus.emit('study:changed', { action: 'topic:remove', subject: updated });
    return updated;
  }

  /**
   * Deletes a subject while keeping historical sessions intact as unlinked snapshots.
   * @param {string} subjectId
   */
  async function deleteSubject(subjectId) {
    const sessions = await dbClient.queryByIndex('study_sessions', 'subjectId', subjectId);
    await dbClient.withTransaction(['study_subjects', 'study_sessions'], 'readwrite', (tx) => {
      tx.objectStore('study_subjects').delete(subjectId);
      const sessionStore = tx.objectStore('study_sessions');
      for (const s of sessions) {
        sessionStore.put({ ...s, subjectId: null });
      }
    });
    bus.emit('study:changed', { action: 'subject:delete', id: subjectId });
  }

  /** @returns {Promise<{ dailyMinutes: number, weeklyMinutes: number }>} */
  async function getTargets() {
    const saved = await dbClient.getById('settings', STUDY_TARGETS_KEY);
    return {
      dailyMinutes: Number(saved?.dailyMinutes) || DEFAULT_STUDY_TARGETS.dailyMinutes,
      weeklyMinutes: Number(saved?.weeklyMinutes) || DEFAULT_STUDY_TARGETS.weeklyMinutes,
    };
  }

  async function updateTargets({ dailyMinutes, weeklyMinutes }) {
    const daily = Math.round(Number(dailyMinutes));
    const weekly = Math.round(Number(weeklyMinutes));
    if (!Number.isFinite(daily) || daily < 5) {
      throw new Error('Daily target must be at least 5 minutes.');
    }
    if (!Number.isFinite(weekly) || weekly < daily) {
      throw new Error('Weekly target must be at least equal to your daily target.');
    }

    const record = {
      key: STUDY_TARGETS_KEY,
      dailyMinutes: daily,
      weeklyMinutes: weekly,
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('settings', record);
    bus.emit('study:changed', { action: 'targets:update', targets: record });
    return { dailyMinutes: daily, weeklyMinutes: weekly };
  }

  /** @returns {Promise<ActiveStudyTimer | null>} */
  async function getActiveTimer() {
    const timer = await dbClient.getById('meta', ACTIVE_TIMER_META_KEY);
    return timer ?? null;
  }

  /**
   * Starts a fresh timestamped study timer in IndexedDB.
   */
  async function startTimer(
    { subjectId = null, subjectName = 'General Study', topicId = null, topicName = '' } = {},
    nowMs = Date.now()
  ) {
    /** @type {ActiveStudyTimer} */
    const timer = {
      key: ACTIVE_TIMER_META_KEY,
      subjectId,
      subjectName: String(subjectName || 'General Study').trim(),
      topicId,
      topicName: String(topicName || '').trim(),
      status: 'running',
      accumulatedMs: 0,
      startedAtMs: nowMs,
      initialStartedAtMs: nowMs,
      updatedAt: new Date(nowMs).toISOString(),
    };
    await dbClient.put('meta', timer);
    bus.emit('study:timer', { action: 'start', timer });
    return timer;
  }

  /**
   * Pauses the active timer, committing elapsed time up to `nowMs`.
   */
  async function pauseTimer(nowMs = Date.now()) {
    const current = await getActiveTimer();
    if (!current || current.status !== 'running') return current;

    const updated = {
      ...current,
      status: /** @type {const} */ ('paused'),
      accumulatedMs: computeElapsedMs(current, nowMs),
      startedAtMs: null,
      updatedAt: new Date(nowMs).toISOString(),
    };
    await dbClient.put('meta', updated);
    bus.emit('study:timer', { action: 'pause', timer: updated });
    return updated;
  }

  /**
   * Resumes a paused timer from `nowMs`.
   */
  async function resumeTimer(nowMs = Date.now()) {
    const current = await getActiveTimer();
    if (!current || current.status !== 'paused') return current;

    const updated = {
      ...current,
      status: /** @type {const} */ ('running'),
      startedAtMs: nowMs,
      updatedAt: new Date(nowMs).toISOString(),
    };
    await dbClient.put('meta', updated);
    bus.emit('study:timer', { action: 'resume', timer: updated });
    return updated;
  }

  /**
   * Discards the active timer without saving a session.
   */
  async function discardTimer() {
    await dbClient.deleteById('meta', ACTIVE_TIMER_META_KEY);
    bus.emit('study:timer', { action: 'discard', timer: null });
  }

  /**
   * Finishes the active timer, persists the resulting StudySession, and clears timer state.
   */
  async function finishTimer(nowMs = Date.now(), notes = '') {
    const current = await getActiveTimer();
    if (!current) {
      throw new Error('No active study timer to finish.');
    }

    const elapsedMs = computeElapsedMs(current, nowMs);
    const durationSeconds = Math.max(1, Math.round(elapsedMs / 1000));
    const endDate = new Date(nowMs);
    const startMs = current.initialStartedAtMs || nowMs - elapsedMs;
    const nowIso = endDate.toISOString();

    /** @type {StudySession} */
    const session = {
      id: generateId('study'),
      subjectId: current.subjectId ?? null,
      subject: current.subjectName || 'General Study',
      topicId: current.topicId ?? null,
      topic: current.topicName || '',
      date: toLocalDateKey(endDate),
      startedAt: new Date(startMs).toISOString(),
      endedAt: nowIso,
      durationSeconds,
      notes: String(notes ?? '').trim(),
      source: 'timer',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await dbClient.withTransaction(['study_sessions', 'meta'], 'readwrite', (tx) => {
      tx.objectStore('study_sessions').put(session);
      tx.objectStore('meta').delete(ACTIVE_TIMER_META_KEY);
    });

    bus.emit('study:timer', { action: 'finish', timer: null });
    bus.emit('study:changed', { action: 'session:create', session });
    return session;
  }

  /** @returns {Promise<StudySession[]>} */
  async function listSessions() {
    const all = await dbClient.getAll('study_sessions');
    return all.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  }

  /** @returns {Promise<StudySession>} */
  async function createManualSession(input) {
    const normalized = normalizeSessionInput(input);
    const now = new Date().toISOString();
    // Anchor startedAt to the chosen local date so chronological sorting stays intuitive
    const startedIso = `${normalized.date}T12:00:00.000Z`;
    /** @type {StudySession} */
    const record = {
      id: generateId('study'),
      ...normalized,
      startedAt: startedIso,
      endedAt: now,
      source: 'manual',
      createdAt: now,
      updatedAt: now,
    };
    await dbClient.put('study_sessions', record);
    bus.emit('study:changed', { action: 'session:create', session: record });
    return record;
  }

  /** @returns {Promise<StudySession>} */
  async function updateSession(id, patch) {
    const existing = await dbClient.getById('study_sessions', id);
    if (!existing) throw new Error('Study session not found.');
    const normalized = normalizeSessionInput({ ...existing, ...patch });
    /** @type {StudySession} */
    const updated = {
      ...existing,
      ...normalized,
      updatedAt: new Date().toISOString(),
    };
    await dbClient.put('study_sessions', updated);
    bus.emit('study:changed', { action: 'session:update', session: updated });
    return updated;
  }

  /** @param {string} id */
  async function deleteSession(id) {
    await dbClient.deleteById('study_sessions', id);
    bus.emit('study:changed', { action: 'session:delete', id });
  }

  return {
    listSubjects,
    createSubject,
    updateSubject,
    addTopic,
    removeTopic,
    deleteSubject,
    getTargets,
    updateTargets,
    getActiveTimer,
    startTimer,
    pauseTimer,
    resumeTimer,
    discardTimer,
    finishTimer,
    listSessions,
    createManualSession,
    updateSession,
    deleteSession,
  };
}

export const studyService = createStudyService();
