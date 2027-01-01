/**
 * LifeOS Offline-First Service Worker (Web / PWA preview cache)
 */

const CACHE_NAME = 'lifeos-shell-v18';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icons/favicon.svg',
  './styles/tokens.css',
  './styles/base.css',
  './styles/layout.css',
  './styles/components.css',
  './src/main.js',
  './src/core/db.js',
  './src/core/migrations.js',
  './src/core/event-bus.js',
  './src/core/registry.js',
  './src/core/router.js',
  './src/core/platform.js',
  './src/core/backup.js',
  './src/core/community.js',
  './src/shared/utils/dom.js',
  './src/shared/utils/date.js',
  './src/shared/utils/format.js',
  './src/shared/utils/id.js',
  './src/shared/ui/icon.js',
  './src/shared/ui/toast.js',
  './src/shared/ui/bottom-sheet.js',
  './src/shared/ui/dialog.js',
  './src/shared/ui/empty-state.js',
  './src/shell/app-shell.js',
  './src/shell/backup-sheet.js',
  './src/shell/placeholder-view.js',
  './src/shell/support-sheet.js',
  './src/shell/whats-new-modal.js',
  './src/modules/dashboard/index.js',
  './src/modules/dashboard/plan-service.js',
  './src/modules/dashboard/plan-sheet.js',
  './src/modules/dashboard/service.js',
  './src/modules/dashboard/view.js',
  './src/modules/tasks/index.js',
  './src/modules/tasks/service.js',
  './src/modules/tasks/view.js',
  './src/modules/habits/index.js',
  './src/modules/habits/service.js',
  './src/modules/habits/view.js',
  './src/modules/study/index.js',
  './src/modules/study/service.js',
  './src/modules/study/view.js',
  './src/modules/goals/index.js',
  './src/modules/goals/link-service.js',
  './src/modules/goals/link-sheet.js',
  './src/modules/goals/progress-sheet.js',
  './src/modules/goals/service.js',
  './src/modules/goals/view.js',
  './src/modules/notes/index.js',
  './src/modules/notes/service.js',
  './src/modules/notes/formatter.js',
  './src/modules/notes/editor.js',
  './src/modules/notes/view.js',
  './src/modules/analytics/index.js',
  './src/modules/analytics/service.js',
  './src/modules/analytics/charts.js',
  './src/modules/analytics/view.js',
  './src/modules/settings/index.js',
  './src/modules/settings/service.js',
  './src/modules/settings/view.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response.ok && new URL(event.request.url).origin === self.location.origin) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      });
    })
  );
});
