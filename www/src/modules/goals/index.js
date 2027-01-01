/**
 * LifeOS Goals Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { mountGoalsView, openGoalEditorSheet } from './view.js';

export { openGoalEditorSheet };

export const goalsModuleMeta = {
  id: 'goals',
  route: '/goals',
  title: 'Goals',
  navLabel: 'Goals',
  icon: 'target',
  navPlacement: 'primary',
  status: 'ready',
  description: 'Milestones and long-term progress',
};

/**
 * Mounts the Goals module into `container`.
 * @param {HTMLElement} container
 * @param {{ pushBackInterceptor: (h: () => boolean) => () => void }} ctx
 */
export async function mount(container, ctx) {
  return mountGoalsView(container, {
    pushBackInterceptor: ctx.pushBackInterceptor,
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
