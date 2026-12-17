/**
 * LifeOS Notes & Journal Module Entry Point
 */

import { eventBus } from '../../core/event-bus.js';
import { openWritingEditor } from './editor.js';
import { mountNotesView } from './view.js';

export { openWritingEditor };

export const notesModuleMeta = {
  id: 'notes',
  route: '/notes',
  title: 'Notes & Journal',
  navLabel: 'Notes',
  icon: 'fileText',
  navPlacement: 'more',
  status: 'ready',
  description: 'Private offline notes and daily reflections',
};

/**
 * Mounts the Notes & Journal module into `container`.
 * @param {HTMLElement} container
 * @param {{ pushBackInterceptor: (h: () => boolean) => () => void }} ctx
 */
export async function mount(container, ctx) {
  return mountNotesView(container, {
    pushBackInterceptor: ctx.pushBackInterceptor,
    onEvent: (event, handler) => eventBus.on(event, handler),
  });
}
