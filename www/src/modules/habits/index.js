/**
 * LifeOS Habits Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { mountHabitsView, openHabitEditorSheet } from './view.js';

export { openHabitEditorSheet };

export const habitsModuleMeta = {
  id: 'habits',
  route: '/habits',
  title: 'Habits',
  navLabel: 'Habits',
  icon: 'repeat',
  navPlacement: 'primary',
  status: 'ready',
  description: 'Daily check-ins and consistency streaks',
};

/**
 * Mounts the Habits module into `container`.
 * @param {HTMLElement} container
 * @param {{ pushBackInterceptor: (h: () => boolean) => () => void }} ctx
 */
export async function mount(container, ctx) {
  return mountHabitsView(container, {
    pushBackInterceptor: ctx.pushBackInterceptor,
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
