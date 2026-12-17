import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import { buildHeatmapCells } from '../../www/src/modules/habits/service.js';
import { buildJournalMonthGrid } from '../../www/src/modules/notes/service.js';
import {
  DEFAULT_PREFERENCES,
  applyPreferencesToDocument,
  createSettingsService,
  normalizePreferences,
  resolveEffectiveTheme,
} from '../../www/src/modules/settings/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('normalizePreferences enforces valid themes, accents, landing routes, and defaults', () => {
  const clean = normalizePreferences({
    theme: 'invalid',
    accent: 'unknown',
    defaultRoute: '/nonexistent',
    weekStartDay: 1,
    compactMode: true,
    dashboardSections: { habits: false },
  });

  assert.equal(clean.theme, DEFAULT_PREFERENCES.theme);
  assert.equal(clean.accent, DEFAULT_PREFERENCES.accent);
  assert.equal(clean.defaultRoute, '/dashboard');
  assert.equal(clean.weekStartDay, 1);
  assert.equal(clean.compactMode, true);
  assert.equal(clean.dashboardSections.habits, false);
  assert.equal(clean.dashboardSections.tasks, true);
});

test('resolveEffectiveTheme handles dark, light, and system preferences', () => {
  assert.equal(resolveEffectiveTheme('dark'), 'dark');
  assert.equal(resolveEffectiveTheme('light'), 'light');

  const origMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true });
  assert.equal(resolveEffectiveTheme('system'), 'light');
  globalThis.matchMedia = () => ({ matches: false });
  assert.equal(resolveEffectiveTheme('system'), 'dark');
  globalThis.matchMedia = origMatchMedia;
});

test('settingsService persists preferences, preserves legacy theme, and clears all data', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_settings' });
  const bus = createEventBus();
  const events = [];
  bus.on('settings:changed', (p) => events.push(p.accent));

  // Legacy theme from Phase 1 should be respected initially
  await client.put('settings', { key: 'theme', value: 'light' });

  const svc = createSettingsService(client, bus);
  const initial = await svc.getPreferences();
  assert.equal(initial.theme, 'light');

  await svc.updatePreferences({
    theme: 'dark',
    accent: 'emerald',
    weekStartDay: 1,
    defaultRoute: '/analytics',
    dashboardSections: { goals: false },
  });

  // Simulate reload with fresh service instance
  const reloadedSvc = createSettingsService(client, createEventBus());
  const reloaded = await reloadedSvc.getPreferences();
  assert.equal(reloaded.theme, 'dark');
  assert.equal(reloaded.accent, 'emerald');
  assert.equal(reloaded.weekStartDay, 1);
  assert.equal(reloaded.defaultRoute, '/analytics');
  assert.equal(reloaded.dashboardSections.goals, false);
  assert.equal(reloaded.dashboardSections.tasks, true);
  assert.deepEqual(events, ['emerald']);

  // Seed another store and verify clearAllLocalData wipes all stores
  await client.put('tasks', { id: 't1', title: 'To clear', status: 'todo' });
  await svc.clearAllLocalData();
  assert.deepEqual(await client.getAll('tasks'), []);
  assert.equal((await svc.getPreferences()).accent, 'indigo');
});

test('Monday weekStartDay aligns Journal month grid and Habit heatmap cleanly', () => {
  // Dec 1, 2026 is Tuesday (day 2). With Sunday start -> 2 leading blanks; with Monday start -> 1 leading blank
  const sunGrid = buildJournalMonthGrid(2026, 11, new Set(), '2026-12-17', '2026-12-17', 0);
  const monGrid = buildJournalMonthGrid(2026, 11, new Set(), '2026-12-17', '2026-12-17', 1);
  assert.equal(sunGrid.cells.filter((c) => c.blank).length, 2);
  assert.equal(monGrid.cells.filter((c) => c.blank).length, 1);

  const cellsMon = buildHeatmapCells({
    habits: [],
    logsByHabitId: new Map(),
    todayKey: '2026-12-17', // Thursday
    weeks: 2,
    weekStartDay: 1,
  });
  // Last cell of final Monday-aligned column is Sunday 2026-12-20
  assert.equal(cellsMon[cellsMon.length - 1].dateKey, '2026-12-20');
});

test('applyPreferencesToDocument syncs meta theme-color, accent tokens, and native bars for dark, light, and system modes', async () => {
  const origDoc = globalThis.document;
  const origCap = globalThis.Capacitor;
  const origMatchMedia = globalThis.matchMedia;
  const origGetComputedStyle = globalThis.getComputedStyle;

  const props = new Map();
  let metaColor = '#0f121b';
  const rootEl = {
    dataset: {},
    style: {
      setProperty(k, v) {
        props.set(k, v);
      },
    },
  };

  globalThis.document = {
    documentElement: rootEl,
    querySelector(sel) {
      if (sel === 'meta[name="theme-color"]') {
        return {
          setAttribute(k, v) {
            if (k === 'content') metaColor = v;
          },
        };
      }
      return null;
    },
  };

  globalThis.getComputedStyle = () => ({
    getPropertyValue(prop) {
      if (rootEl.dataset.theme === 'light') {
        if (prop === '--bg-canvas') return '#f5f7fb';
        if (prop === '--bg-bar') return 'rgba(255, 255, 255, 0.88)';
      } else {
        if (prop === '--bg-canvas') return '#0b0d12';
        if (prop === '--bg-bar') return 'rgba(15, 19, 28, 0.88)';
      }
      return '';
    },
  });

  const barCalls = [];
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      SystemBars: {
        async setStyle(opts) {
          barCalls.push(['SystemBars.setStyle', opts.style]);
        },
      },
      StatusBar: {
        async setStyle(opts) {
          barCalls.push(['StatusBar.setStyle', opts.style]);
        },
        async setBackgroundColor(opts) {
          barCalls.push(['StatusBar.setBackgroundColor', opts.color]);
        },
      },
    },
  };

  try {
    await applyPreferencesToDocument(normalizePreferences({ theme: 'dark', accent: 'emerald' }));
    assert.equal(rootEl.dataset.theme, 'dark');
    assert.equal(metaColor, '#0f121b');
    assert.equal(props.get('--accent-primary'), '#34d399');

    globalThis.matchMedia = () => ({ matches: true });
    await applyPreferencesToDocument(normalizePreferences({ theme: 'system', accent: 'rose' }));
    assert.equal(rootEl.dataset.theme, 'light');
    assert.equal(metaColor, '#fefeff');
    assert.equal(props.get('--accent-primary'), '#e11d48');

    assert.deepEqual(barCalls, [
      ['SystemBars.setStyle', 'DARK'],
      ['StatusBar.setStyle', 'DARK'],
      ['StatusBar.setBackgroundColor', '#0f121b'],
      ['SystemBars.setStyle', 'LIGHT'],
      ['StatusBar.setStyle', 'LIGHT'],
      ['StatusBar.setBackgroundColor', '#fefeff'],
    ]);
  } finally {
    globalThis.document = origDoc;
    globalThis.Capacitor = origCap;
    globalThis.matchMedia = origMatchMedia;
    globalThis.getComputedStyle = origGetComputedStyle;
  }
});
