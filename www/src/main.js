/**
 * LifeOS Application Entry Point
 *
 * Registers the offline Service Worker (when running in a browser context)
 * and boots the mobile-first application shell.
 */

import { bootstrapAppShell } from './shell/app-shell.js';
import { isNativePlatform } from './core/platform.js';
import { clearEl, createEl } from './shared/utils/dom.js';

async function init() {
  const appRoot = document.getElementById('app');
  if (!appRoot) return;

  if (!isNativePlatform() && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service Worker registration is optional during local file previews
    });
  }

  try {
    await bootstrapAppShell(appRoot);
  } catch (error) {
    clearEl(appRoot);
    appRoot.append(
      createEl('main', { className: 'app-main' }, [
        createEl('section', { className: 'empty-state' }, [
          createEl('h1', { className: 't-heading', text: 'Unable to start LifeOS' }),
          createEl('p', {
            className: 't-caption',
            text: error instanceof Error ? error.message : 'Unexpected startup error.',
          }),
        ]),
      ])
    );
  }
}

init();
