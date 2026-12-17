/**
 * LifeOS Date & Time Helpers
 *
 * Uses local calendar dates (`YYYY-MM-DD`) rather than UTC slices
 * so daily habits, journals, and streaks align with the user's timezone.
 */

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NARROW_WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/**
 * Formats a Date into a local `YYYY-MM-DD` key.
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function toLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses a local `YYYY-MM-DD` string into a local Date at midnight.
 * Avoids `new Date('YYYY-MM-DD')` which JavaScript parses as UTC midnight.
 *
 * @param {string} dateKey
 * @returns {Date}
 */
export function parseLocalDateKey(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey ?? '').trim());
  if (!match) {
    throw new Error(`Invalid local date key "${dateKey}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return new Date(year, month, day, 0, 0, 0, 0);
}

/**
 * Shifts a local `YYYY-MM-DD` date key by `deltaDays`.
 *
 * @param {string} dateKey
 * @param {number} deltaDays
 * @returns {string}
 */
export function addDaysToDateKey(dateKey, deltaDays) {
  const d = parseLocalDateKey(dateKey);
  d.setDate(d.getDate() + deltaDays);
  return toLocalDateKey(d);
}

/**
 * Returns the local day-of-week index (`0` = Sunday .. `6` = Saturday).
 *
 * @param {string} dateKey
 * @returns {number}
 */
export function getWeekdayFromDateKey(dateKey) {
  return parseLocalDateKey(dateKey).getDay();
}

/**
 * Returns `count` consecutive local `YYYY-MM-DD` keys ending at `endDateKey`
 * ordered chronologically from oldest to newest.
 *
 * @param {number} count
 * @param {string} [endDateKey=toLocalDateKey()]
 * @returns {string[]}
 */
export function getRecentDateKeys(count, endDateKey = toLocalDateKey()) {
  if (count <= 0) return [];
  const keys = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    keys.push(addDaysToDateKey(endDateKey, -offset));
  }
  return keys;
}

/**
 * Returns a contextual greeting based on the local hour.
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function getGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Formats a readable date label for mobile headers (e.g., "Thu, Dec 17").
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function formatReadableDate(date = new Date()) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

/**
 * Formats a full human-readable date for the Dashboard header.
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function formatFullDate(date = new Date()) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/**
 * Formats a `YYYY-MM-DD` key as a concise label ("Today", "Tomorrow", or "Dec 19").
 *
 * @param {string} dateKey
 * @param {string} [todayKey=toLocalDateKey()]
 * @returns {string}
 */
export function formatRelativeDateKey(dateKey, todayKey = toLocalDateKey()) {
  if (!dateKey) return '';
  if (dateKey === todayKey) return 'Today';
  if (dateKey === addDaysToDateKey(todayKey, 1)) return 'Tomorrow';
  if (dateKey === addDaysToDateKey(todayKey, -1)) return 'Yesterday';
  const date = parseLocalDateKey(dateKey);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

/**
 * Returns short or narrow weekday label for `0..6`.
 * @param {number} dayIndex
 * @param {'short' | 'narrow'} [style='short']
 * @returns {string}
 */
export function getWeekdayLabel(dayIndex, style = 'short') {
  const list = style === 'narrow' ? NARROW_WEEKDAYS : SHORT_WEEKDAYS;
  return list[dayIndex] ?? '';
}
