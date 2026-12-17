/**
 * LifeOS Settings & Personalisation Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { mountSettingsView } from './view.js';

export const settingsModuleMeta = {
  id: 'settings',
  route: '/settings',
  title: 'Settings',
  navLabel: 'Settings',
  icon: 'sliders',
  navPlacement: 'more',
  status: 'ready',
  description: 'Appearance, personalisation, backup & app info',
};

/**
 * Mounts the Settings module into `container`.
 * @param {HTMLElement} container
 * @param {{ pushBackInterceptor: (h: () => boolean) => () => void }} ctx
 */
export async function mount(container, ctx) {
  return mountSettingsView(container, {
    pushBackInterceptor: ctx.pushBackInterceptor,
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
