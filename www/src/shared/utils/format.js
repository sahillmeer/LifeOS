/**
 * LifeOS Display Formatting Helpers
 */

/**
 * Formats a numeric count with grammatically correct singular/plural labels.
 *
 * @param {number} count
 * @param {string} singular
 * @param {string} [plural]
 * @returns {string}
 */
export function formatCount(count, singular, plural = `${singular}s`) {
  const label = count === 1 ? singular : plural;
  return `${count} ${label}`;
}
