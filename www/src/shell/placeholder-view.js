/**
 * LifeOS Phase 1 App Shell Placeholder Views
 *
 * Renders the refined Phase 1 Dashboard overview and clean module placeholders
 * prior to implementing full productivity modules in Phases 2–4.
 */

import { createEl } from '../shared/utils/dom.js';
import { formatReadableDate, getGreeting } from '../shared/utils/date.js';
import { formatCount } from '../shared/utils/format.js';
import { createIcon } from '../shared/ui/icon.js';
import { createEmptyState } from '../shared/ui/empty-state.js';

/**
 * Renders the Phase 1 Dashboard shell view.
 *
 * @param {Object} ctx
 * @param {ReturnType<import('../core/db.js').createDatabaseClient>} ctx.db
 * @param {import('../core/registry.js').ModuleDescriptor[]} ctx.modules
 * @param {(route: string) => void} ctx.navigate
 * @param {() => void} ctx.openBackup
 * @returns {Promise<HTMLElement>}
 */
export async function renderDashboardShell({ db, modules, navigate, openBackup }) {
  const stats = await db.getStats();
  const totalRecords = Object.values(stats).reduce((sum, n) => sum + n, 0);
  const now = new Date();

  const container = createEl('div', { className: 'stack-md animate-in' });

  // Hero summary card
  const heroCard = createEl('section', { className: 'card card--elevated stack-sm' }, [
    createEl('div', { className: 'row-between' }, [
      createEl('span', { className: 'badge badge--primary', text: formatReadableDate(now) }),
      createEl('span', { className: 'badge badge--success', text: 'Offline Ready' }),
    ]),
    createEl('div', { className: 'stack-xs' }, [
      createEl('h1', { className: 't-display', text: getGreeting(now) }),
      createEl('p', {
        className: 't-caption',
        text: 'LifeOS Phase 1 foundation is active. All storage stays private on your device.',
      }),
    ]),
    createEl('div', { className: 'progress-track', 'aria-hidden': 'true' }, [
      createEl('div', { className: 'progress-fill', style: 'width: 20%' }),
    ]),
    createEl('div', { className: 'row-between' }, [
      createEl('span', { className: 't-micro', text: 'Phase 1 of 5 · Core Shell & Storage' }),
      createEl('span', {
        className: 't-micro t-num',
        text: formatCount(totalRecords, 'local record'),
      }),
    ]),
  ]);

  // Quick cards row (Backup + Chart style preview)
  const backupCard = createEl(
    'button',
    {
      type: 'button',
      className: 'card card--interactive stack-xs',
      onClick: openBackup,
    },
    [
      createEl('div', { className: 'icon-badge icon-badge--success' }, [createIcon('shield', 20)]),
      createEl('span', { className: 't-heading', text: 'Local Backup' }),
      createEl('span', {
        className: 't-micro',
        text: 'Export or restore JSON snapshots',
      }),
    ]
  );

  const bars = [28, 44, 36, 56, 48, 62, 52];
  const chartPreview = createEl(
    'button',
    {
      type: 'button',
      className: 'card card--interactive stack-xs',
      onClick: () => navigate('/analytics'),
    },
    [
      createEl('div', { className: 'row-between' }, [
        createEl('span', { className: 't-heading', text: 'Insights' }),
        createEl('span', { className: 't-micro', text: 'Phase 4' }),
      ]),
      createEl(
        'div',
        { className: 'chart-preview', 'aria-hidden': 'true' },
        bars.map((pct, idx) =>
          createEl('div', {
            className: `chart-preview__bar ${idx >= 4 ? 'chart-preview__bar--active' : ''}`,
            style: `height: ${pct}%`,
          })
        )
      ),
    ]
  );

  const quickGrid = createEl('div', { className: 'grid-2' }, [backupCard, chartPreview]);

  // Planned modules architecture list
  const moduleList = createEl('div', { className: 'stack-xs' });
  for (const mod of modules.filter((m) => m.id !== 'dashboard')) {
    moduleList.append(
      createEl(
        'button',
        {
          type: 'button',
          className: 'list-row',
          onClick: () => navigate(mod.route),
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

  const roadmapSection = createEl('section', { className: 'stack-sm' }, [
    createEl('div', { className: 'row-between' }, [
      createEl('h2', { className: 't-heading', text: 'Modular Workspace' }),
      createEl('span', { className: 't-micro', text: `${modules.length} modules` }),
    ]),
    moduleList,
  ]);

  container.append(heroCard, quickGrid, roadmapSection);
  return container;
}

/**
 * Renders a clean placeholder screen for modules queued for upcoming phases.
 *
 * @param {import('../core/registry.js').ModuleDescriptor} descriptor
 * @param {(route: string) => void} navigate
 * @returns {HTMLElement}
 */
export function renderModulePlaceholder(descriptor, navigate) {
  const backBtn = createEl('button', {
    type: 'button',
    className: 'btn btn--secondary',
    text: 'Back to Dashboard',
    onClick: () => navigate('/dashboard'),
  });

  return createEmptyState({
    icon: descriptor.icon,
    badge: 'Shell Ready · Next Phase',
    title: descriptor.title,
    description: `${descriptor.description} IndexedDB stores and route hooks are provisioned for upcoming implementation.`,
    action: backBtn,
  });
}
