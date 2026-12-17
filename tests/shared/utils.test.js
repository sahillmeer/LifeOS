import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addDaysToDateKey,
  getGreeting,
  getRecentDateKeys,
  getWeekdayFromDateKey,
  parseLocalDateKey,
  toLocalDateKey,
} from '../../www/src/shared/utils/date.js';
import { formatCount } from '../../www/src/shared/utils/format.js';
import { generateId } from '../../www/src/shared/utils/id.js';

test('toLocalDateKey formats local YYYY-MM-DD consistently', () => {
  const sample = new Date(2026, 11, 5, 23, 55, 0); // Dec 5, 2026 23:55 local
  assert.equal(toLocalDateKey(sample), '2026-12-05');
});

test('getGreeting returns time-appropriate greeting', () => {
  assert.equal(getGreeting(new Date(2026, 0, 1, 9, 0)), 'Good morning');
  assert.equal(getGreeting(new Date(2026, 0, 1, 14, 0)), 'Good afternoon');
  assert.equal(getGreeting(new Date(2026, 0, 1, 20, 0)), 'Good evening');
});

test('generateId uses supplied prefix and generates unique values', () => {
  const a = generateId('task');
  const b = generateId('task');
  assert.ok(a.startsWith('task_'));
  assert.notEqual(a, b);
});

test('formatCount handles zero, singular, plural, and custom plural forms', () => {
  assert.equal(formatCount(0, 'local record'), '0 local records');
  assert.equal(formatCount(1, 'local record'), '1 local record');
  assert.equal(formatCount(2, 'local record'), '2 local records');
  assert.equal(formatCount(1, 'entry', 'entries'), '1 entry');
  assert.equal(formatCount(3, 'entry', 'entries'), '3 entries');
});

test('local date arithmetic handles month, year, and leap-day boundaries', () => {
  assert.equal(addDaysToDateKey('2024-02-28', 1), '2024-02-29');
  assert.equal(addDaysToDateKey('2024-02-29', 1), '2024-03-01');
  assert.equal(addDaysToDateKey('2025-12-31', 1), '2026-01-01');
  assert.equal(addDaysToDateKey('2026-01-01', -1), '2025-12-31');
  assert.equal(getWeekdayFromDateKey('2026-12-17'), 4); // Thursday
  assert.equal(parseLocalDateKey('2026-12-17').getHours(), 0);
  assert.deepEqual(getRecentDateKeys(3, '2026-01-02'), ['2025-12-31', '2026-01-01', '2026-01-02']);
});
