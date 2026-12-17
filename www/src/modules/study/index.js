/**
 * LifeOS Study Tracker Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { mountStudyView, openSessionEditorSheet } from './view.js';

export { openSessionEditorSheet };

export const studyModuleMeta = {
  id: 'study',
  route: '/study',
  title: 'Study',
  navLabel: 'Study',
  icon: 'bookOpen',
  navPlacement: 'primary',
  status: 'ready',
  description: 'Focus timer, subjects, and session logs',
};

/**
 * Mounts the Study Tracker module into `container`.
 * @param {HTMLElement} container
 * @param {{ pushBackInterceptor: (h: () => boolean) => () => void }} ctx
 */
export async function mount(container, ctx) {
  return mountStudyView(container, {
    pushBackInterceptor: ctx.pushBackInterceptor,
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
