/**
 * LifeOS Dashboard Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { mountDashboardView } from './view.js';

export const dashboardModuleMeta = {
  id: 'dashboard',
  route: '/dashboard',
  title: 'LifeOS',
  navLabel: 'Home',
  icon: 'home',
  navPlacement: 'primary',
  status: 'ready',
  description: 'Personal overview and quick daily actions',
};

/**
 * Mounts the Dashboard module into `container`.
 * @param {HTMLElement} container
 * @param {{ navigate: (route: string) => void, pushBackInterceptor?: (handler: () => boolean) => () => void }} ctx
 */
export async function mount(container, ctx) {
  return mountDashboardView(container, {
    navigate: ctx.navigate,
    pushBackInterceptor: ctx.pushBackInterceptor,
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
