/**
 * LifeOS Reusable Empty / Placeholder State Card
 */

import { createEl } from '../utils/dom.js';
import { createIcon } from './icon.js';

/**
 * Renders an accessible empty or upcoming-phase card.
 *
 * @param {Object} options
 * @param {string} options.icon
 * @param {string} options.title
 * @param {string} options.description
 * @param {string} [options.badge]
 * @param {HTMLElement} [options.action]
 * @returns {HTMLElement}
 */
export function createEmptyState({ icon, title, description, badge, action }) {
  return createEl('section', { className: 'empty-state animate-in' }, [
    createEl('div', { className: 'icon-badge' }, [createIcon(icon, 22)]),
    badge ? createEl('span', { className: 'badge badge--primary', text: badge }) : null,
    createEl('h2', { className: 't-heading', text: title }),
    createEl('p', { className: 't-caption', text: description }),
    action ?? null,
  ]);
}
