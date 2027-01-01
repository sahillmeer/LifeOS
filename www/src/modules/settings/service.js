/**
 * LifeOS Settings & Personalisation Service
 *
 * Persists appearance, accent color, dashboard customization, default landing
 * screen, week-start day, and study preferences locally in IndexedDB.
 */

import { db as defaultDb } from '../../core/db.js';
import { eventBus as defaultBus } from '../../core/event-bus.js';
import { STORE_NAMES } from '../../core/migrations.js';
import { resolveTopBarSurfaceColor, syncSystemBars } from '../../core/platform.js';

export const APP_PREFERENCES_KEY = 'app_preferences';
export const LEGACY_THEME_KEY = 'theme';

export const ACCENT_PALETTES = Object.freeze([
  {
    id: 'indigo',
    label: 'Indigo',
    dark: { primary: '#8b5cf6', strong: '#a78bfa', soft: 'rgba(139, 92, 246, 0.20)', border: 'rgba(139, 92, 246, 0.42)', shadow: 'rgba(99, 102, 241, 0.36)' },
    light: { primary: '#7c3aed', strong: '#6d28d9', soft: 'rgba(124, 58, 237, 0.13)', border: 'rgba(124, 58, 237, 0.32)', shadow: 'rgba(79, 70, 229, 0.28)' },
  },
  {
    id: 'emerald',
    label: 'Emerald',
    dark: { primary: '#34d399', strong: '#6ee7b7', soft: 'rgba(52, 211, 153, 0.16)', shadow: 'rgba(52, 211, 153, 0.28)' },
    light: { primary: '#059669', strong: '#047857', soft: 'rgba(5, 150, 105, 0.12)', shadow: 'rgba(5, 150, 105, 0.26)' },
  },
  {
    id: 'sky',
    label: 'Sky',
    dark: { primary: '#38bdf8', strong: '#7dd3fc', soft: 'rgba(56, 189, 248, 0.16)', shadow: 'rgba(56, 189, 248, 0.28)' },
    light: { primary: '#0284c7', strong: '#0369a1', soft: 'rgba(2, 132, 199, 0.12)', shadow: 'rgba(2, 132, 199, 0.26)' },
  },
  {
    id: 'amber',
    label: 'Amber',
    dark: { primary: '#fbbf24', strong: '#fcd34d', soft: 'rgba(251, 191, 36, 0.16)', shadow: 'rgba(251, 191, 36, 0.26)' },
    light: { primary: '#d97706', strong: '#b45309', soft: 'rgba(217, 119, 6, 0.12)', shadow: 'rgba(217, 119, 6, 0.25)' },
  },
  {
    id: 'rose',
    label: 'Rose',
    dark: { primary: '#fb7185', strong: '#fda4af', soft: 'rgba(251, 113, 133, 0.16)', shadow: 'rgba(251, 113, 133, 0.28)' },
    light: { primary: '#e11d48', strong: '#be123c', soft: 'rgba(225, 29, 72, 0.12)', shadow: 'rgba(225, 29, 72, 0.25)' },
  },
  {
    id: 'violet',
    label: 'Violet',
    dark: { primary: '#a78bfa', strong: '#c4b5fd', soft: 'rgba(167, 139, 250, 0.16)', shadow: 'rgba(167, 139, 250, 0.28)' },
    light: { primary: '#7c3aed', strong: '#6d28d9', soft: 'rgba(124, 58, 237, 0.12)', shadow: 'rgba(124, 58, 237, 0.25)' },
  },
]);

export const LANDING_ROUTES = Object.freeze([
  { route: '/dashboard', label: 'Dashboard' },
  { route: '/tasks', label: 'Tasks' },
  { route: '/habits', label: 'Habits' },
  { route: '/study', label: 'Study' },
  { route: '/goals', label: 'Goals' },
  { route: '/notes', label: 'Notes & Journal' },
  { route: '/analytics', label: 'Analytics' },
]);

export const DEFAULT_PREFERENCES = Object.freeze({
  theme: /** @type {'dark' | 'light' | 'system'} */ ('dark'),
  accent: 'indigo',
  compactMode: false,
  reducedMotion: false,
  defaultRoute: '/dashboard',
  weekStartDay: 0, // 0 = Sunday, 1 = Monday
  defaultStudySubjectId: '',
  dashboardSections: Object.freeze({
    habits: true,
    tasks: true,
    goals: true,
    weeklyOverview: true,
  }),
});

/**
 * Validates and merges partial preferences with defaults.
 * @param {Record<string, any> | null | undefined} raw
 */
export function normalizePreferences(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const theme = ['dark', 'light', 'system'].includes(input.theme)
    ? input.theme
    : DEFAULT_PREFERENCES.theme;
  const accent = ACCENT_PALETTES.some((p) => p.id === input.accent)
    ? input.accent
    : DEFAULT_PREFERENCES.accent;
  const defaultRoute = LANDING_ROUTES.some((r) => r.route === input.defaultRoute)
    ? input.defaultRoute
    : DEFAULT_PREFERENCES.defaultRoute;
  const weekStartDay = Number(input.weekStartDay) === 1 ? 1 : 0;

  const rawDash = input.dashboardSections && typeof input.dashboardSections === 'object'
    ? input.dashboardSections
    : {};

  return {
    theme,
    accent,
    compactMode: Boolean(input.compactMode),
    reducedMotion: Boolean(input.reducedMotion),
    defaultRoute,
    weekStartDay,
    defaultStudySubjectId: String(input.defaultStudySubjectId ?? ''),
    dashboardSections: {
      habits: rawDash.habits !== false,
      tasks: rawDash.tasks !== false,
      goals: rawDash.goals !== false,
      weeklyOverview: rawDash.weeklyOverview !== false,
    },
  };
}

/**
 * Resolves `'dark' | 'light'` from `'dark' | 'light' | 'system'`.
 * @param {'dark' | 'light' | 'system'} themeMode
 * @returns {'dark' | 'light'}
 */
export function resolveEffectiveTheme(themeMode) {
  if (themeMode === 'light' || themeMode === 'dark') return themeMode;
  if (typeof globalThis.matchMedia === 'function') {
    return globalThis.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

/**
 * Applies appearance tokens, theme mode, compact density, and reduced-motion flags to DOM.
 * @param {ReturnType<typeof normalizePreferences>} prefs
 */
export async function applyPreferencesToDocument(prefs) {
  if (typeof document === 'undefined') return 'dark';
  const effectiveTheme = resolveEffectiveTheme(prefs.theme);
  const root = document.documentElement;
  root.dataset.theme = effectiveTheme;
  root.dataset.compact = prefs.compactMode ? 'true' : 'false';
  root.dataset.reducedMotion = prefs.reducedMotion ? 'true' : 'false';

  const palette = ACCENT_PALETTES.find((p) => p.id === prefs.accent) ?? ACCENT_PALETTES[0];
  const tone = palette[effectiveTheme];
  root.style.setProperty('--accent-primary', tone.primary);
  root.style.setProperty('--accent-primary-strong', tone.strong);
  root.style.setProperty('--accent-primary-soft', tone.soft);
  root.style.setProperty('--accent-primary-border', tone.border ?? tone.shadow);
  root.style.setProperty('--accent-primary-shadow', tone.shadow);
  root.style.setProperty('--border-focus', tone.strong);
  root.style.setProperty('--shadow-fab', `0 8px 20px rgba(0, 0, 0, 0.34), 0 2px 8px ${tone.soft}`);

  const surfaceColor =
    resolveTopBarSurfaceColor(document) ?? (effectiveTheme === 'light' ? '#f5f3ee' : '#0a0b10');

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', surfaceColor);
  }

  await syncSystemBars(effectiveTheme, { surfaceColor });
  return effectiveTheme;
}

/**
 * Creates a Settings service bound to IndexedDB and the app event bus.
 *
 * @param {ReturnType<import('../../core/db.js').createDatabaseClient>} [dbClient=defaultDb]
 * @param {ReturnType<import('../../core/event-bus.js').createEventBus>} [bus=defaultBus]
 */
export function createSettingsService(dbClient = defaultDb, bus = defaultBus) {
  /** @returns {Promise<ReturnType<typeof normalizePreferences>>} */
  async function getPreferences() {
    const saved = await dbClient.getById('settings', APP_PREFERENCES_KEY);
    if (saved) {
      return normalizePreferences(saved);
    }
    // Preserve Phase 1 legacy `theme` setting if user hasn't opened Settings yet
    const legacyTheme = await dbClient.getById('settings', LEGACY_THEME_KEY);
    return normalizePreferences({
      theme: legacyTheme?.value === 'light' ? 'light' : 'dark',
    });
  }

  /**
   * Saves partial preference updates and notifies listeners.
   * @param {Record<string, any>} patch
   */
  async function updatePreferences(patch) {
    const current = await getPreferences();
    const merged = normalizePreferences({
      ...current,
      ...patch,
      dashboardSections: {
        ...current.dashboardSections,
        ...(patch?.dashboardSections ?? {}),
      },
    });

    const now = new Date().toISOString();
    await dbClient.withTransaction('settings', 'readwrite', (tx) => {
      const store = tx.objectStore('settings');
      store.put({
        key: APP_PREFERENCES_KEY,
        ...merged,
        updatedAt: now,
      });
      store.put({
        key: LEGACY_THEME_KEY,
        value: resolveEffectiveTheme(merged.theme),
        updatedAt: now,
      });
    });

    await applyPreferencesToDocument(merged);
    bus.emit('settings:changed', merged);
    return merged;
  }

  /**
   * Clears every canonical IndexedDB object store and resets defaults.
   */
  async function clearAllLocalData() {
    const db = await dbClient.open();
    const activeStores = STORE_NAMES.filter((s) => db.objectStoreNames.contains(s));
    if (activeStores.length > 0) {
      await dbClient.withTransaction(activeStores, 'readwrite', (tx) => {
        for (const s of activeStores) {
          tx.objectStore(s).clear();
        }
      });
    }
    const defaults = normalizePreferences(DEFAULT_PREFERENCES);
    await applyPreferencesToDocument(defaults);
    bus.emit('settings:changed', defaults);
    bus.emit('backup:restored', { mode: 'replace', summary: { totalRecords: 0, storeCounts: {} } });
    return defaults;
  }

  return {
    getPreferences,
    updatePreferences,
    clearAllLocalData,
  };
}

export const settingsService = createSettingsService();
