import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import {
  computeElapsedMs,
  createStudyService,
  formatDurationClock,
  formatDurationHuman,
  summarizeStudyProgress,
} from '../../www/src/modules/study/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('formatDurationClock and formatDurationHuman format seconds cleanly', () => {
  assert.equal(formatDurationClock(0), '00:00:00');
  assert.equal(formatDurationClock(3665), '01:01:05');
  assert.equal(formatDurationHuman(0), '0m');
  assert.equal(formatDurationHuman(45), '45s');
  assert.equal(formatDurationHuman(1500), '25m');
  assert.equal(formatDurationHuman(5400), '1h 30m');
});

test('timer remains accurate across backgrounding, pause/resume, and reload', async () => {
  const idb = createFakeIndexedDB();
  const clientA = createDatabaseClient({ idb, name: 'test_study_timer' });
  const busA = createEventBus();
  const svcA = createStudyService(clientA, busA);

  const t0 = 1_700_000_000_000;
  await svcA.startTimer({ subjectName: 'Algorithms', topicName: 'Graphs' }, t0);

  // Simulate app backgrounded for 15 minutes (900s), then paused
  const tPause = t0 + 900_000;
  const paused = await svcA.pauseTimer(tPause);
  assert.equal(paused.status, 'paused');
  assert.equal(computeElapsedMs(paused, tPause + 600_000), 900_000);

  // Resume 10 minutes later; paused gap must NOT count
  const tResume = tPause + 600_000;
  await svcA.resumeTimer(tResume);

  // Simulate full app reload with a brand-new database client + service instance
  const clientB = createDatabaseClient({ idb, name: 'test_study_timer' });
  const svcB = createStudyService(clientB, createEventBus());
  const reloadedTimer = await svcB.getActiveTimer();
  assert.equal(reloadedTimer?.status, 'running');
  assert.equal(reloadedTimer?.subjectName, 'Algorithms');

  // 5 minutes (300s) after resume -> total should be 1200s (20m)
  const tFinish = tResume + 300_000;
  assert.equal(computeElapsedMs(reloadedTimer, tFinish), 1_200_000);

  const savedSession = await svcB.finishTimer(tFinish, 'BFS & DFS');
  assert.equal(savedSession.durationSeconds, 1200);
  assert.equal(savedSession.subject, 'Algorithms');
  assert.equal(savedSession.topic, 'Graphs');
  assert.equal(savedSession.source, 'timer');
  assert.equal(await svcB.getActiveTimer(), null);
});

test('subjects, topics, manual sessions, targets, and distribution work end-to-end', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_study_full' });
  const svc = createStudyService(client, createEventBus());

  const math = await svc.createSubject({ name: 'Mathematics', color: '#38bdf8' });
  const withTopic = await svc.addTopic(math.id, 'Linear Algebra');
  assert.equal(withTopic.topics.length, 1);

  await assert.rejects(() => svc.addTopic(math.id, 'linear algebra'), /already exists/i);

  const bio = await svc.createSubject({ name: 'Biology', color: '#34d399' });

  const s1 = await svc.createManualSession({
    subjectId: math.id,
    subject: 'Mathematics',
    topicId: withTopic.topics[0].id,
    topic: 'Linear Algebra',
    date: '2026-12-17',
    durationSeconds: 3600,
    notes: 'Eigenvalues',
  });
  await svc.createManualSession({
    subjectId: bio.id,
    subject: 'Biology',
    date: '2026-12-16',
    durationSeconds: 1800,
  });

  const updatedTargets = await svc.updateTargets({ dailyMinutes: 90, weeklyMinutes: 450 });
  assert.equal(updatedTargets.dailyMinutes, 90);

  const summary = summarizeStudyProgress({
    sessions: await svc.listSessions(),
    subjects: await svc.listSubjects(),
    targets: updatedTargets,
    todayKey: '2026-12-17',
  });

  assert.equal(summary.totalSeconds, 5400);
  assert.equal(summary.todaySeconds, 3600);
  assert.equal(summary.weekSeconds, 5400);
  assert.equal(summary.dailyProgressPct, 67);
  assert.equal(summary.weeklyProgressPct, 20);
  assert.equal(summary.subjectDistribution[0].subjectName, 'Mathematics');
  assert.equal(summary.subjectDistribution[0].percentage, 67);
  assert.equal(summary.subjectDistribution[1].percentage, 33);

  // Deleting subject preserves historical session while clearing subjectId link
  await svc.deleteSubject(math.id);
  const afterSubjDelete = await svc.getTargets();
  assert.equal(afterSubjDelete.dailyMinutes, 90);
  const remainingSessions = await svc.listSessions();
  assert.equal(remainingSessions.length, 2);
  const unlinked = remainingSessions.find((s) => s.id === s1.id);
  assert.equal(unlinked?.subjectId, null);
  assert.equal(unlinked?.subject, 'Mathematics');

  await svc.deleteSession(s1.id);
  assert.equal((await svc.listSessions()).length, 1);
});
