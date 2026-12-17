/**
 * LifeOS Productivity Analytics Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { mountAnalyticsView } from './view.js';

export const analyticsModuleMeta = {
  id: 'analytics',
  route: '/analytics',
  title: 'Productivity Analytics',
  navLabel: 'Analytics',
  icon: 'barChart',
  navPlacement: 'more',
  status: 'ready',
  description: 'Client-side charts and consistency trends',
};

/**
 * Mounts the Analytics module into `container`.
 * @param {HTMLElement} container
 */
export async function mount(container) {
  return mountAnalyticsView(container, {
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
