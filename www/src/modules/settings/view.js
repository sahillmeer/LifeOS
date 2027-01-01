/**
 * LifeOS Settings & Personalisation UI View
 *
 * Appearance, accent colors, dashboard/landing/study/week-start preferences,
 * JSON backup/restore & storage inspector, and open-source/privacy info.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { formatCount } from '../../shared/utils/format.js';
import { db } from '../../core/db.js';
import { DB_VERSION } from '../../core/migrations.js';
import {
  APP_VERSION,
  readBackupFile,
  restoreBackupPayload,
  validateBackupPayload,
} from '../../core/backup.js';
import { createBackupExportButton } from '../../shell/backup-sheet.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openConfirmDialog } from '../../shared/ui/dialog.js';
import { showToast } from '../../shared/ui/toast.js';
import { studyService } from '../study/service.js';
import {
  ACCENT_PALETTES,
  LANDING_ROUTES,
  settingsService,
} from './service.js';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Mounts the Settings & Personalisation module into `container`.
 */
export async function mountSettingsView(container, { pushBackInterceptor, onEvent }) {
  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);
  let isDisposed = false;

  async function render() {
    const [prefs, targets, subjects, stats] = await Promise.all([
      settingsService.getPreferences(),
      studyService.getTargets(),
      studyService.listSubjects(),
      db.getStats(),
    ]);

    let storageEstimateText = 'Local IndexedDB';
    if (navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') {
          storageEstimateText =
            typeof est.quota === 'number'
              ? `${formatBytes(est.usage)} used of ${formatBytes(est.quota)}`
              : `${formatBytes(est.usage)} used`;
        }
      } catch {
        // Ignore browser storage estimate errors
      }
    }

    if (isDisposed) return;
    clearEl(root);

    // =======================================================================
    // A. APPEARANCE
    // =======================================================================
    const themeChips = createEl(
      'div',
      { className: 'segmented', style: 'grid-template-columns: repeat(3, minmax(0, 1fr));' },
      [
        { id: 'dark', label: 'Dark' },
        { id: 'light', label: 'Light' },
        { id: 'system', label: 'System' },
      ].map((opt) =>
        createEl('button', {
          type: 'button',
          className: `segmented__btn ${prefs.theme === opt.id ? 'is-active' : ''}`,
          text: opt.label,
          onClick: async () => {
            await settingsService.updatePreferences({ theme: opt.id });
            showToast({ message: `Theme set to ${opt.label}.`, variant: 'info', duration: 1800 });
            await render();
          },
        })
      )
    );

    const accentRow = createEl(
      'div',
      { className: 'color-swatch-row' },
      ACCENT_PALETTES.map((pal) =>
        createEl('button', {
          type: 'button',
          className: `color-swatch ${prefs.accent === pal.id ? 'is-selected' : ''}`,
          style: `background-color: ${pal.dark.primary};`,
          'aria-label': `${pal.label} accent color`,
          'aria-pressed': prefs.accent === pal.id ? 'true' : 'false',
          onClick: async () => {
            await settingsService.updatePreferences({ accent: pal.id });
            showToast({ message: `Accent: ${pal.label}`, variant: 'info', duration: 1600 });
            await render();
          },
        })
      )
    );

    const makeToggleRow = (label, hint, checked, onToggle) =>
      createEl('div', { className: 'row-between' }, [
        createEl('div', { className: 'stack-xs' }, [
          createEl('span', { className: 't-body', text: label }),
          createEl('span', { className: 't-micro', text: hint }),
        ]),
        createEl(
          'button',
          {
            type: 'button',
            className: 'toggle-switch',
            role: 'switch',
            'aria-checked': checked ? 'true' : 'false',
            'aria-label': label,
            onClick: onToggle,
          },
          [
            createEl('span', { className: 'toggle-switch__track', 'aria-hidden': 'true' }, [
              createEl('span', { className: 'toggle-switch__thumb' }),
            ]),
          ]
        ),
      ]);

    const appearanceCard = createEl('section', { className: 'card card--settings-appearance stack-md' }, [
      createEl('div', { className: 'mod-card-head__left' }, [
        createEl('span', { className: 'mod-icon-box mod-icon-box--primary', 'aria-hidden': 'true' }, [
          createIcon('sun', 17),
        ]),
        createEl('h2', { className: 'mod-card-head__title', text: 'Appearance' }),
      ]),
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Theme' }),
        themeChips,
      ]),
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Accent Colour' }),
        accentRow,
      ]),
      makeToggleRow(
        'Compact Cards',
        'Tighter card padding for dense overviews',
        prefs.compactMode,
        async () => {
          await settingsService.updatePreferences({ compactMode: !prefs.compactMode });
          await render();
        }
      ),
      makeToggleRow(
        'Reduce Motion',
        'Minimize animations and transitions',
        prefs.reducedMotion,
        async () => {
          await settingsService.updatePreferences({ reducedMotion: !prefs.reducedMotion });
          await render();
        }
      ),
    ]);

    // =======================================================================
    // B. PERSONALISATION
    // =======================================================================
    const landingSelect = createEl(
      'select',
      { className: 'select', 'aria-label': 'Default landing screen' },
      LANDING_ROUTES.map((item) =>
        createEl('option', { value: item.route, text: item.label })
      )
    );
    landingSelect.value = prefs.defaultRoute;
    landingSelect.addEventListener('change', async () => {
      await settingsService.updatePreferences({ defaultRoute: landingSelect.value });
      showToast({ message: 'Default landing screen saved.', variant: 'success', duration: 1800 });
    });

    const weekStartChips = createEl(
      'div',
      { className: 'segmented', style: 'grid-template-columns: repeat(2, minmax(0, 1fr));' },
      [
        { day: 0, label: 'Sunday' },
        { day: 1, label: 'Monday' },
      ].map((opt) =>
        createEl('button', {
          type: 'button',
          className: `segmented__btn ${prefs.weekStartDay === opt.day ? 'is-active' : ''}`,
          text: opt.label,
          onClick: async () => {
            await settingsService.updatePreferences({ weekStartDay: opt.day });
            showToast({ message: `Week starts on ${opt.label}.`, variant: 'info', duration: 1800 });
            await render();
          },
        })
      )
    );

    const dailyInput = createEl('input', {
      type: 'number',
      className: 'input',
      min: '5',
      max: '1440',
      value: String(targets.dailyMinutes),
      'aria-label': 'Daily study target minutes',
    });
    const weeklyInput = createEl('input', {
      type: 'number',
      className: 'input',
      min: '5',
      max: '10080',
      value: String(targets.weeklyMinutes),
      'aria-label': 'Weekly study target minutes',
    });

    const defaultSubjectSelect = createEl('select', {
      className: 'select',
      'aria-label': 'Default study subject',
    });
    defaultSubjectSelect.append(createEl('option', { value: '', text: 'First available / General' }));
    for (const s of subjects) {
      defaultSubjectSelect.append(createEl('option', { value: s.id, text: s.name }));
    }
    defaultSubjectSelect.value = prefs.defaultStudySubjectId || '';
    defaultSubjectSelect.addEventListener('change', async () => {
      await settingsService.updatePreferences({
        defaultStudySubjectId: defaultSubjectSelect.value,
      });
      showToast({ message: 'Default study subject updated.', variant: 'success', duration: 1600 });
    });

    const studyForm = createEl('form', { className: 'stack-sm' }, [
      createEl('div', { className: 'grid-2' }, [
        createEl('label', { className: 'field' }, [
          createEl('span', { className: 'field__label', text: 'Daily Study (min)' }),
          dailyInput,
        ]),
        createEl('label', { className: 'field' }, [
          createEl('span', { className: 'field__label', text: 'Weekly Study (min)' }),
          weeklyInput,
        ]),
      ]),
      createEl('button', {
        type: 'submit',
        className: 'btn btn--secondary btn--block',
        text: 'Save Study Targets',
      }),
    ]);

    studyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await studyService.updateTargets({
          dailyMinutes: dailyInput.value,
          weeklyMinutes: weeklyInput.value,
        });
        showToast({ message: 'Study targets saved.', variant: 'success' });
      } catch (err) {
        showToast({
          message: err instanceof Error ? err.message : 'Invalid study targets.',
          variant: 'error',
        });
      }
    });

    const personalCard = createEl('section', { className: 'card card--settings-personal stack-md' }, [
      createEl('div', { className: 'mod-card-head__left' }, [
        createEl('span', { className: 'mod-icon-box mod-icon-box--task', 'aria-hidden': 'true' }, [
          createIcon('sliders', 17),
        ]),
        createEl('h2', { className: 'mod-card-head__title', text: 'Personalisation' }),
      ]),
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Default Landing Screen' }),
        landingSelect,
      ]),
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Week Starts On' }),
        weekStartChips,
      ]),
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Dashboard Sections' }),
        createEl('div', { className: 'stack-sm' }, [
          makeToggleRow(
            "Today's Habits",
            'Show habit checklist and streaks on Home',
            prefs.dashboardSections.habits,
            async () => {
              await settingsService.updatePreferences({
                dashboardSections: { habits: !prefs.dashboardSections.habits },
              });
              await render();
            }
          ),
          makeToggleRow(
            'Pending & Overdue Tasks',
            'Show priority tasks on Home',
            prefs.dashboardSections.tasks,
            async () => {
              await settingsService.updatePreferences({
                dashboardSections: { tasks: !prefs.dashboardSections.tasks },
              });
              await render();
            }
          ),
          makeToggleRow(
            'Active Goals',
            'Show goal progress summary on Home',
            prefs.dashboardSections.goals,
            async () => {
              await settingsService.updatePreferences({
                dashboardSections: { goals: !prefs.dashboardSections.goals },
              });
              await render();
            }
          ),
          makeToggleRow(
            'Weekly Overview Chart',
            'Show 7-day completion bars on Home',
            prefs.dashboardSections.weeklyOverview,
            async () => {
              await settingsService.updatePreferences({
                dashboardSections: { weeklyOverview: !prefs.dashboardSections.weeklyOverview },
              });
              await render();
            }
          ),
        ]),
      ]),
      createEl('hr', { className: 'divider' }),
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Default Study Subject' }),
        defaultSubjectSelect,
      ]),
      studyForm,
    ]);

    // =======================================================================
    // C. DATA MANAGEMENT
    // =======================================================================
    const totalRecords = Object.values(stats).reduce((sum, n) => sum + n, 0);
    const storeSummaryRows = Object.entries(stats).map(([storeName, count]) =>
      createEl('div', { className: 'row-between' }, [
        createEl('span', { className: 't-micro', text: storeName }),
        createEl('span', { className: 't-micro t-num', text: String(count) }),
      ])
    );

    const fileInput = createEl('input', {
      type: 'file',
      accept: 'application/json,.json',
      className: 'sr-only',
      'aria-label': 'Select LifeOS JSON backup file',
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        const parsed = await readBackupFile(file);
        const check = validateBackupPayload(parsed);
        if (!check.valid) {
          showToast({ message: check.errors[0] || 'Invalid backup file.', variant: 'error' });
          return;
        }
        const ok = await openConfirmDialog({
          title: 'Restore Backup?',
          message: `Replace current local data with ${formatCount(check.summary.totalRecords, 'record')} from this backup?`,
          confirmLabel: 'Restore',
          cancelLabel: 'Cancel',
          danger: true,
          pushBackInterceptor,
        });
        if (!ok) return;
        const summary = await restoreBackupPayload(db, parsed, { mode: 'replace' });
        showToast({
          message: `Restored ${formatCount(summary.totalRecords, 'record')}.`,
          variant: 'success',
        });
        await render();
      } catch (err) {
        showToast({
          message: err instanceof Error ? err.message : 'Unable to restore backup.',
          variant: 'error',
        });
      }
    });

    const dataCard = createEl('section', { className: 'card card--settings-data stack-md' }, [
      createEl('div', { className: 'row-between' }, [
        createEl('div', { className: 'mod-card-head__left' }, [
          createEl('span', { className: 'mod-icon-box mod-icon-box--habit', 'aria-hidden': 'true' }, [
            createIcon('shield', 17),
          ]),
          createEl('h2', { className: 'mod-card-head__title', text: 'Data Management' }),
        ]),
        createEl('span', { className: 'badge badge--success', text: formatCount(totalRecords, 'record') }),
      ]),
      createEl('span', { className: 't-caption', text: `Storage: ${storageEstimateText}` }),
      createEl('div', { className: 'card card--nested stack-xs', style: 'padding: 12px;' }, storeSummaryRows),
      createEl('div', { className: 'stack-sm' }, [
        createBackupExportButton({
          db,
          label: 'Export Complete JSON Backup',
        }),
        createEl(
          'button',
          {
            type: 'button',
            className: 'btn btn--secondary btn--block',
            onClick: () => fileInput.click(),
          },
          [createIcon('upload', 18), 'Import & Restore Backup']
        ),
        fileInput,
        createEl(
          'button',
          {
            type: 'button',
            className: 'btn btn--danger btn--block',
            onClick: async () => {
              const ok = await openConfirmDialog({
                title: 'Clear All Local Data?',
                message:
                  'This permanently deletes all tasks, habits, study logs, goals, notes, and settings on this device. Export a JSON backup first if needed.',
                confirmLabel: 'Clear Everything',
                cancelLabel: 'Cancel',
                danger: true,
                pushBackInterceptor,
              });
              if (!ok) return;
              await settingsService.clearAllLocalData();
              showToast({ message: 'All local data cleared.', variant: 'info' });
              await render();
            },
          },
          [createIcon('trash', 18), 'Clear All Local Data']
        ),
      ]),
    ]);

    // =======================================================================
    // D. APP INFORMATION
    // =======================================================================
    const aboutCard = createEl('section', { className: 'card card--settings-about stack-sm' }, [
      createEl('div', { className: 'mod-card-head__left' }, [
        createEl('span', { className: 'mod-icon-box mod-icon-box--study', 'aria-hidden': 'true' }, [
          createIcon('database', 17),
        ]),
        createEl('h2', { className: 'mod-card-head__title', text: 'About LifeOS' }),
      ]),
      createEl('div', { className: 'row-between' }, [
        createEl('span', { className: 't-caption', text: 'Application' }),
        createEl('span', { className: 't-body t-num', text: `LifeOS v${APP_VERSION}` }),
      ]),
      createEl('div', { className: 'row-between' }, [
        createEl('span', { className: 't-caption', text: 'IndexedDB Schema' }),
        createEl('span', { className: 't-body t-num', text: `v${DB_VERSION}` }),
      ]),
      createEl('div', { className: 'row-between' }, [
        createEl('span', { className: 't-caption', text: 'License' }),
        createEl('span', { className: 't-body', text: 'MIT Open Source' }),
      ]),
      createEl('hr', { className: 'divider' }),
      createEl('p', {
        className: 't-caption',
        text: 'Local Privacy: All productivity records, journals, and preferences are stored strictly inside your device IndexedDB with zero telemetry, ads, or cloud servers.',
      }),
      createEl('p', {
        className: 't-micro',
        text: 'Credits & Dependencies: Built with zero runtime web dependencies using vanilla HTML, CSS, and ES Modules. Native Android packaging powered by Capacitor (@capacitor/core, @capacitor/cli, @capacitor/android — MIT License).',
      }),
    ]);

    root.append(appearanceCard, personalCard, dataCard, aboutCard);
  }

  await render();

  const unsubs = [
    onEvent('backup:restored', render),
    onEvent('tasks:changed', render),
    onEvent('habits:changed', render),
    onEvent('study:changed', render),
    onEvent('goals:changed', render),
    onEvent('goalLinks:changed', render),
    onEvent('dailyPlan:changed', render),
    onEvent('notes:changed', render),
  ];

  return {
    unmount() {
      isDisposed = true;
      for (const u of unsubs) u();
    },
  };
}
