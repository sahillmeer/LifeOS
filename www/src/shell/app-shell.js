/**
 * LifeOS Application Shell
 *
 * Coordinates module registration, theme persistence, accessible navigation,
 * thumb-zone bottom bar, More drawer, and core Data Backup sheet.
 */

import { db } from '../core/db.js';
import { eventBus } from '../core/event-bus.js';
import { moduleRegistry } from '../core/registry.js';
import { createRouter } from '../core/router.js';
import { registerBackButtonHandler } from '../core/platform.js';
import { clearEl, createEl } from '../shared/utils/dom.js';
import { createIcon } from '../shared/ui/icon.js';
import { openBottomSheet } from '../shared/ui/bottom-sheet.js';
import { showToast } from '../shared/ui/toast.js';
import { openBackupSheet } from './backup-sheet.js';
import { renderModulePlaceholder } from './placeholder-view.js';
import { dashboardModuleMeta } from '../modules/dashboard/index.js';
import { tasksModuleMeta, openTaskEditorSheet } from '../modules/tasks/index.js';
import { habitsModuleMeta, openHabitEditorSheet } from '../modules/habits/index.js';
import { studyModuleMeta, openSessionEditorSheet } from '../modules/study/index.js';
import { goalsModuleMeta, openGoalEditorSheet } from '../modules/goals/index.js';
import { notesModuleMeta, openWritingEditor } from '../modules/notes/index.js';
import { analyticsModuleMeta } from '../modules/analytics/index.js';
import { settingsModuleMeta } from '../modules/settings/index.js';
import {
  applyPreferencesToDocument,
  resolveEffectiveTheme,
  settingsService,
} from '../modules/settings/service.js';
import { toLocalDateKey } from '../shared/utils/date.js';
import { notesService } from '../modules/notes/service.js';
import { collectCategories, taskService } from '../modules/tasks/service.js';
import { studyService } from '../modules/study/service.js';

/**
 * Registers LifeOS module descriptors in navigation order.
 * @param {ReturnType<typeof createRouter>} router
 * @param {() => void} openBackup
 */
function registerCoreModules(router) {
  const readyModules = [
    {
      meta: dashboardModuleMeta,
      loader: () => import('../modules/dashboard/index.js'),
    },
    {
      meta: tasksModuleMeta,
      loader: () => import('../modules/tasks/index.js'),
    },
    {
      meta: habitsModuleMeta,
      loader: () => import('../modules/habits/index.js'),
    },
    {
      meta: studyModuleMeta,
      loader: () => import('../modules/study/index.js'),
    },
    {
      meta: goalsModuleMeta,
      loader: () => import('../modules/goals/index.js'),
    },
    {
      meta: notesModuleMeta,
      loader: () => import('../modules/notes/index.js'),
    },
    {
      meta: analyticsModuleMeta,
      loader: () => import('../modules/analytics/index.js'),
    },
    {
      meta: settingsModuleMeta,
      loader: () => import('../modules/settings/index.js'),
    },
  ];

  for (const { meta, loader } of readyModules) {
    moduleRegistry.register({
      ...meta,
      loader,
    });
  }

  /** @type {Array<Omit<import('../core/registry.js').ModuleDescriptor, 'loader'>>} */
  const plannedSpecs = [];

  for (const spec of plannedSpecs) {
    moduleRegistry.register({
      ...spec,
      loader: async () => ({
        async mount(container) {
          container.append(
            renderModulePlaceholder(spec, (route) => router.navigate(route))
          );
        },
      }),
    });
  }
}

/**
 * Initializes and mounts the LifeOS shell into `#app`.
 * @param {HTMLElement} root
 */
export async function bootstrapAppShell(root) {
  await db.open();

  let currentPrefs = await settingsService.getPreferences();
  let effectiveTheme = await applyPreferencesToDocument(currentPrefs);

  /** @type {{ unmount?: () => void } | null} */
  let activeModule = null;

  const titleEl = createEl('span', { className: 'top-bar__title', text: 'LifeOS' });
  const subtitleEl = createEl('span', {
    className: 'top-bar__subtitle',
    text: 'Offline Private Workspace',
  });

  const themeIconSlot = createEl('span', {}, [
    createIcon(effectiveTheme === 'dark' ? 'sun' : 'moon', 20),
  ]);

  const syncThemeIcon = (theme) => {
    clearEl(themeIconSlot);
    themeIconSlot.append(createIcon(theme === 'dark' ? 'sun' : 'moon', 20));
  };

  const resyncSystemTheme = async () => {
    if (currentPrefs.theme === 'system') {
      effectiveTheme = await applyPreferencesToDocument(currentPrefs);
      syncThemeIcon(effectiveTheme);
    }
  };

  if (typeof globalThis.matchMedia === 'function') {
    const mq = globalThis.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener?.('change', resyncSystemTheme);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener?.('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void resyncSystemTheme();
      }
    });
  }

  const themeBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': 'Toggle color theme',
      onClick: async () => {
        const nextTheme = effectiveTheme === 'dark' ? 'light' : 'dark';
        currentPrefs = await settingsService.updatePreferences({ theme: nextTheme });
        effectiveTheme = resolveEffectiveTheme(currentPrefs.theme);
        syncThemeIcon(effectiveTheme);
        showToast({
          message: `${effectiveTheme === 'dark' ? 'Dark' : 'Light'} theme active.`,
          variant: 'info',
          duration: 1800,
        });
      },
    },
    [themeIconSlot]
  );

  eventBus.on('settings:changed', (updatedPrefs) => {
    currentPrefs = updatedPrefs;
    effectiveTheme = resolveEffectiveTheme(updatedPrefs.theme);
    syncThemeIcon(effectiveTheme);
  });

  eventBus.on('backup:restored', async () => {
    currentPrefs = await settingsService.getPreferences();
    effectiveTheme = await applyPreferencesToDocument(currentPrefs);
    syncThemeIcon(effectiveTheme);
  });

  const backupBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': 'Open local data backup and restore',
    },
    [createIcon('shield', 20)]
  );

  const topBar = createEl('header', { className: 'top-bar' }, [
    createEl('div', { className: 'top-bar__brand' }, [titleEl, subtitleEl]),
    createEl('div', { className: 'top-bar__actions' }, [themeBtn, backupBtn]),
  ]);

  const mainEl = createEl('main', {
    id: 'app-main',
    className: 'app-main',
    tabindex: '-1',
  });

  const bottomNav = createEl('nav', {
    className: 'bottom-nav',
    'aria-label': 'Primary navigation',
  });

  const fabBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'fab',
      'aria-label': 'Quick actions',
    },
    [createIcon('plus', 20), createEl('span', { text: 'Quick' })]
  );

  const shell = createEl('div', { className: 'app-shell' }, [
    topBar,
    mainEl,
    fabBtn,
    bottomNav,
  ]);

  let navButtons = /** @type {Map<string, HTMLButtonElement>} */ (new Map());
  let moreBtn = /** @type {HTMLButtonElement | null} */ (null);

  const mountRoute = async (route) => {
    const descriptor = moduleRegistry.getByRoute(route) ?? moduleRegistry.getByRoute('/dashboard');
    if (!descriptor) return;

    if (activeModule && typeof activeModule.unmount === 'function') {
      activeModule.unmount();
    }

    clearEl(mainEl);
    titleEl.textContent = descriptor.title;
    subtitleEl.textContent = descriptor.status === 'planned'
      ? 'Module Shell'
      : 'Offline Private Workspace';

    for (const [modRoute, btn] of navButtons.entries()) {
      if (modRoute === descriptor.route) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    }

    if (moreBtn) {
      if (descriptor.navPlacement === 'more') {
        moreBtn.setAttribute('aria-current', 'page');
      } else {
        moreBtn.removeAttribute('aria-current');
      }
    }

    const mod = await descriptor.loader();
    const mounted = await mod.mount(mainEl, {
      pushBackInterceptor: router.pushBackInterceptor,
      navigate: (nextRoute) => router.navigate(nextRoute),
    });
    activeModule = mounted ?? mod;
    mainEl.scrollTop = 0;
  };

  const router = createRouter({
    defaultRoute: currentPrefs.defaultRoute || '/dashboard',
    onRouteChange: mountRoute,
  });

  const openBackup = () =>
    openBackupSheet({
      db,
      pushBackInterceptor: router.pushBackInterceptor,
    });

  backupBtn.addEventListener('click', openBackup);

  registerCoreModules(router);

  // Build 4 primary bottom nav tabs + "More" hub button
  for (const mod of moduleRegistry.getPrimaryNav()) {
    const btn = createEl(
      'button',
      {
        type: 'button',
        className: 'bottom-nav__item',
        onClick: () => router.navigate(mod.route),
      },
      [
        createEl('span', { className: 'bottom-nav__pill' }, [createIcon(mod.icon, 20)]),
        createEl('span', { className: 'bottom-nav__label', text: mod.navLabel }),
      ]
    );
    navButtons.set(mod.route, btn);
    bottomNav.append(btn);
  }

  moreBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'bottom-nav__item',
      onClick: () => openMoreSheet(router, openBackup),
    },
    [
      createEl('span', { className: 'bottom-nav__pill' }, [createIcon('moreHorizontal', 20)]),
      createEl('span', { className: 'bottom-nav__label', text: 'More' }),
    ]
  );
  bottomNav.append(moreBtn);

  fabBtn.addEventListener('click', () => {
    const current = router.getCurrentRoute();
    if (current === '/tasks') {
      eventBus.emit('ui:quick-add-task');
      return;
    }
    if (current === '/habits') {
      eventBus.emit('ui:quick-add-habit');
      return;
    }
    if (current === '/study') {
      eventBus.emit('ui:quick-add-study');
      return;
    }
    if (current === '/goals') {
      eventBus.emit('ui:quick-add-goal');
      return;
    }
    if (current === '/notes') {
      eventBus.emit('ui:quick-add-note');
      return;
    }
    openQuickActionSheet(router, openBackup);
  });

  // Remount non-reactive views after local backup restoration
  eventBus.on('backup:restored', () => {
    const current = router.getCurrentRoute();
    const descriptor = moduleRegistry.getByRoute(current);
    if (descriptor && descriptor.status === 'planned') {
      mountRoute(current);
    }
  });

  registerBackButtonHandler(() => router.handleBack());

  clearEl(root);
  root.append(shell);
  await router.start();
}

/**
 * Opens the "More" sheet listing secondary modules and local Data Backup.
 * @param {ReturnType<typeof createRouter>} router
 * @param {() => void} openBackup
 */
function openMoreSheet(router, openBackup) {
  const list = createEl('div', { className: 'stack-xs' });
  let sheetControl = { close: () => {} };

  for (const mod of moduleRegistry.getMoreModules()) {
    list.append(
      createEl(
        'button',
        {
          type: 'button',
          className: 'list-row',
          onClick: () => {
            sheetControl.close();
            router.navigate(mod.route);
          },
        },
        [
          createEl('div', { className: 'row-center' }, [
            createEl('div', { className: 'icon-badge' }, [createIcon(mod.icon, 20)]),
            createEl('div', { className: 'stack-xs' }, [
              createEl('span', { className: 't-body', text: mod.title }),
              createEl('span', { className: 't-micro', text: mod.description }),
            ]),
          ]),
          createIcon('chevronRight', 18),
        ]
      )
    );
  }

  list.append(
    createEl('hr', { className: 'divider' }),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: () => {
          sheetControl.close();
          openBackup();
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge icon-badge--success' }, [
            createIcon('shield', 20),
          ]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'Data & Local Backup' }),
            createEl('span', {
              className: 't-micro',
              text: 'Export or restore private JSON snapshots',
            }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    )
  );

  sheetControl = openBottomSheet({
    title: 'Explore LifeOS',
    content: list,
    pushBackInterceptor: router.pushBackInterceptor,
  });
}

/**
 * Opens the thumb-zone Quick Action bottom sheet.
 * @param {ReturnType<typeof createRouter>} router
 * @param {() => void} openBackup
 */
function openQuickActionSheet(router, openBackup) {
  let sheetControl = { close: () => {} };

  const content = createEl('div', { className: 'stack-xs' }, [
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: async () => {
          sheetControl.close();
          const tasks = await taskService.listTasks();
          openTaskEditorSheet({
            task: null,
            categories: collectCategories(tasks),
            pushBackInterceptor: router.pushBackInterceptor,
            onSaved: async () => {},
          });
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge' }, [createIcon('checkSquare', 20)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'New Task' }),
            createEl('span', { className: 't-micro', text: 'Add due date, priority, and tag' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: () => {
          sheetControl.close();
          openHabitEditorSheet({
            habit: null,
            pushBackInterceptor: router.pushBackInterceptor,
            onSaved: async () => {},
          });
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge icon-badge--cyan' }, [createIcon('repeat', 20)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'New Habit' }),
            createEl('span', { className: 't-micro', text: 'Daily or weekday schedule' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: async () => {
          sheetControl.close();
          const subjects = await studyService.listSubjects();
          openSessionEditorSheet({
            session: null,
            subjects,
            pushBackInterceptor: router.pushBackInterceptor,
            onSaved: async () => {},
          });
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge icon-badge--warning' }, [createIcon('bookOpen', 20)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'Log Study Session' }),
            createEl('span', { className: 't-micro', text: 'Record subject, duration, and notes' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: () => {
          sheetControl.close();
          openGoalEditorSheet({
            goal: null,
            pushBackInterceptor: router.pushBackInterceptor,
            onSaved: async () => {},
          });
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge' }, [createIcon('target', 20)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'New Goal' }),
            createEl('span', { className: 't-micro', text: 'Track milestones or % progress' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: () => {
          sheetControl.close();
          openWritingEditor({
            kind: 'note',
            note: null,
            pushBackInterceptor: router.pushBackInterceptor,
            onSaved: async () => {},
          });
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge icon-badge--cyan' }, [createIcon('fileText', 20)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'New Note' }),
            createEl('span', { className: 't-micro', text: 'Write an offline formatted note' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: async () => {
          sheetControl.close();
          const todayKey = toLocalDateKey();
          const existing = await notesService.getJournalByDate(todayKey);
          openWritingEditor({
            kind: 'journal',
            note: existing,
            dateKey: todayKey,
            pushBackInterceptor: router.pushBackInterceptor,
            onSaved: async () => {},
          });
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge icon-badge--warning' }, [createIcon('calendar', 20)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: "Today's Journal" }),
            createEl('span', { className: 't-micro', text: 'Reflect on today locally' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
    createEl('hr', { className: 'divider' }),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: () => {
          sheetControl.close();
          openBackup();
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge icon-badge--success' }, [createIcon('shield', 20)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'Data & Local Backup' }),
            createEl('span', { className: 't-micro', text: 'Export or restore JSON snapshots' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
  ]);

  sheetControl = openBottomSheet({
    title: 'Quick Actions',
    content,
    pushBackInterceptor: router.pushBackInterceptor,
  });
}
