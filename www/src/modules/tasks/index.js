/**
 * LifeOS Tasks Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { mountTasksView, openTaskEditorSheet } from './view.js';

export { openTaskEditorSheet };

export const tasksModuleMeta = {
  id: 'tasks',
  route: '/tasks',
  title: 'Tasks',
  navLabel: 'Tasks',
  icon: 'checkSquare',
  navPlacement: 'primary',
  status: 'ready',
  description: 'Priorities, due dates, and focused execution',
};

/**
 * Mounts the Tasks module into `container`.
 * @param {HTMLElement} container
 * @param {{ pushBackInterceptor: (h: () => boolean) => () => void }} ctx
 */
export async function mount(container, ctx) {
  return mountTasksView(container, {
    pushBackInterceptor: ctx.pushBackInterceptor,
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
