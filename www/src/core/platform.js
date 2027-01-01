/**
 * LifeOS Capacitor & Platform Bridge
 *
 * Isolates native Capacitor 9 plugin integrations (App, SystemBars, StatusBar,
 * Filesystem, Share) while cleanly falling back to standard browser APIs.
 */

const DEFAULT_STALE_CACHE_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Checks whether the app is running inside a native Capacitor shell.
 * @param {any} [cap=globalThis.Capacitor]
 * @returns {boolean}
 */
export function isNativePlatform(cap = globalThis.Capacitor) {
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

/**
 * Returns the platform name ('android', 'ios', or 'web').
 * @param {any} [cap=globalThis.Capacitor]
 * @returns {string}
 */
export function getPlatform(cap = globalThis.Capacitor) {
  if (cap && typeof cap.getPlatform === 'function') {
    return cap.getPlatform();
  }
  return 'web';
}

/**
 * Resolves a Capacitor plugin proxy from `Capacitor.Plugins`.
 * @param {string} name
 * @param {any} [cap=globalThis.Capacitor]
 * @returns {any | null}
 */
export function getNativePlugin(name, cap = globalThis.Capacitor) {
  return cap?.Plugins?.[name] ?? null;
}

/**
 * Invokes a native app lifecycle method (Promise or sync) without throwing.
 * @param {any} plugin
 * @param {string} methodName
 * @returns {boolean} True if method existed and was invoked synchronously
 */
function invokePluginMethodSafely(plugin, methodName) {
  const fn = plugin?.[methodName];
  if (typeof fn !== 'function') {
    return false;
  }
  try {
    Promise.resolve(fn.call(plugin)).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/**
 * Registers an Android hardware back-button handler via `@capacitor/app`.
 * When `onBack()` returns `false` (root screen with no open modals/sheets),
 * minimizes the app via `App.minimizeApp()` (falling back to `exitApp()`).
 *
 * @param {() => boolean} onBack
 * @param {any} [cap=globalThis.Capacitor]
 * @returns {() => void} Cleanup callback
 */
export function registerBackButtonHandler(onBack, cap = globalThis.Capacitor) {
  const appPlugin = getNativePlugin('App', cap);
  if (!appPlugin || typeof appPlugin.addListener !== 'function') {
    return () => {};
  }

  const handle = appPlugin.addListener('backButton', () => {
    let handled = false;
    try {
      handled = Boolean(onBack());
    } catch {
      handled = false;
    }

    if (handled) {
      return;
    }

    if (!invokePluginMethodSafely(appPlugin, 'minimizeApp')) {
      invokePluginMethodSafely(appPlugin, 'exitApp');
    }
  });

  return () => {
    Promise.resolve(handle).then((listener) => listener?.remove?.()).catch(() => {});
  };
}

/**
 * Registers a native app-resume / foreground listener via `@capacitor/app`.
 * Falls back cleanly to a no-op cleanup in web/browser environments where
 * `visibilitychange` and `focus` events are handled directly.
 *
 * @param {() => void} onResume
 * @param {any} [cap=globalThis.Capacitor]
 * @returns {() => void} Cleanup callback
 */
export function registerAppResumeHandler(onResume, cap = globalThis.Capacitor) {
  const appPlugin = getNativePlugin('App', cap);
  if (!appPlugin || typeof appPlugin.addListener !== 'function') {
    return () => {};
  }

  const handle = appPlugin.addListener('appStateChange', (state) => {
    if (state?.isActive) {
      try {
        onResume();
      } catch {
        // Never allow listener errors to disrupt app lifecycle
      }
    }
  });

  return () => {
    Promise.resolve(handle).then((listener) => listener?.remove?.()).catch(() => {});
  };
}

/**
 * Parses a CSS `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, or `rgba()` string.
 * @param {string} raw
 * @returns {{ r: number, g: number, b: number, a: number } | null}
 */
export function parseCssColor(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    const clamp = (n) => Math.max(0, Math.min(255, Math.round(Number(n))));
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%')
        ? parseFloat(rgbMatch[4]) / 100
        : parseFloat(rgbMatch[4]);
      a = Math.max(0, Math.min(1, Number.isFinite(a) ? a : 1));
    }
    return {
      r: clamp(rgbMatch[1]),
      g: clamp(rgbMatch[2]),
      b: clamp(rgbMatch[3]),
      a,
    };
  }

  return null;
}

/**
 * Alpha-composites foreground over opaque background and formats `#rrggbb`.
 * @param {{ r: number, g: number, b: number, a: number }} fg
 * @param {{ r: number, g: number, b: number }} bg
 * @returns {string}
 */
function compositeOverToHex(fg, bg) {
  const alpha = Math.max(0, Math.min(1, fg.a ?? 1));
  const mix = (cFg, cBg) => Math.round(cFg * alpha + cBg * (1 - alpha));
  const toHex = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(mix(fg.r, bg.r))}${toHex(mix(fg.g, bg.g))}${toHex(mix(fg.b, bg.b))}`;
}

/**
 * Resolves the effective opaque `#rrggbb` top bar color from computed CSS design tokens
 * (`--bg-bar` composited over `--bg-canvas`, falling back to `--bg-surface`),
 * so native status bar and `<meta name="theme-color">` stay synchronized without hardcoded colors.
 *
 * @param {Document} [doc=globalThis.document]
 * @returns {string | null}
 */
export function resolveTopBarSurfaceColor(doc = globalThis.document) {
  const root = doc?.documentElement;
  if (!root || typeof globalThis.getComputedStyle !== 'function') {
    return null;
  }

  const rootStyle = globalThis.getComputedStyle(root);
  const canvasRaw =
    rootStyle?.getPropertyValue?.('--bg-canvas')?.trim() ||
    (doc.body ? globalThis.getComputedStyle(doc.body)?.backgroundColor : '');
  const canvasColor = parseCssColor(canvasRaw);

  const topBarEl = doc.querySelector?.('.top-bar');
  const topBarStyle = topBarEl ? globalThis.getComputedStyle(topBarEl) : null;
  const barRaw =
    rootStyle?.getPropertyValue?.('--bg-bar')?.trim() ||
    topBarStyle?.backgroundColor ||
    rootStyle?.getPropertyValue?.('--bg-surface')?.trim();
  const barColor = parseCssColor(barRaw);

  if (barColor && canvasColor) {
    return compositeOverToHex(barColor, canvasColor);
  }
  if (barColor && barColor.a > 0) {
    return compositeOverToHex(barColor, { r: 0, g: 0, b: 0 });
  }
  if (canvasColor && canvasColor.a > 0) {
    return compositeOverToHex(canvasColor, { r: 0, g: 0, b: 0 });
  }
  return null;
}

/**
 * Synchronizes native Android system bars (status bar and gesture/navigation bar)
 * via Capacitor 9's built-in `SystemBars` and `@capacitor/status-bar`.
 *
 * @param {'dark' | 'light'} theme
 * @param {Object | any} [optionsOrCap={}] Optional `{ surfaceColor, doc, cap }` or Capacitor instance
 * @param {any} [capArg]
 */
export async function syncSystemBars(theme, optionsOrCap = {}, capArg) {
  const isCapArg =
    optionsOrCap &&
    (typeof optionsOrCap.isNativePlatform === 'function' ||
      typeof optionsOrCap.Plugins === 'object');
  const options = isCapArg ? {} : (optionsOrCap ?? {});
  const cap = isCapArg ? optionsOrCap : (capArg ?? options.cap ?? globalThis.Capacitor);

  if (!isNativePlatform(cap)) return;

  const isLight = theme === 'light';
  // Capacitor Style.DARK = light icons for dark surfaces; Style.LIGHT = dark icons for light surfaces
  const style = isLight ? 'LIGHT' : 'DARK';
  const surfaceColor =
    options.surfaceColor ??
    resolveTopBarSurfaceColor(options.doc) ??
    (isLight ? '#f5f3ee' : '#0a0b10');

  const systemBars = getNativePlugin('SystemBars', cap);
  if (systemBars && typeof systemBars.setStyle === 'function') {
    try {
      await systemBars.setStyle({ style });
    } catch {
      // Continue to StatusBar fallback below
    }
  }

  const statusBar = getNativePlugin('StatusBar', cap);
  if (!statusBar) return;

  if (typeof statusBar.setStyle === 'function') {
    try {
      await statusBar.setStyle({ style });
    } catch {
      // Ignore on unsupported OS versions
    }
  }

  // Keep Android < 15 / WebView < 140 status bar color matched to top bar surface;
  // Android 15+ edge-to-edge ignores setBackgroundColor safely inside plugin.
  if (typeof statusBar.setBackgroundColor === 'function') {
    try {
      await statusBar.setBackgroundColor({ color: surfaceColor });
    } catch {
      // Ignore on edge-to-edge Android 15+
    }
  }
}

/**
 * Detects explicit user cancellation rejections from `@capacitor/share`.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isShareCanceledError(error) {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : String(error ?? '');
  return /cancel/i.test(message);
}

/**
 * Best-effort cleanup of stale LifeOS backup files in app cache before creating a new export.
 * Never deletes active/recent files or throws if listing/removal is unavailable.
 *
 * @param {any} filesystem
 * @param {Object} [options]
 * @param {string} [options.prefix='lifeos-backup-']
 * @param {string} [options.suffix='.json']
 * @param {string} [options.excludeName='']
 * @param {number} [options.maxAgeMs=3600000]
 * @param {number} [options.now=Date.now()]
 * @returns {Promise<number>} Count of stale files removed
 */
export async function cleanupStaleCacheFiles(
  filesystem,
  {
    prefix = 'lifeos-backup-',
    suffix = '.json',
    excludeName = '',
    maxAgeMs = DEFAULT_STALE_CACHE_MAX_AGE_MS,
    now = Date.now(),
  } = {}
) {
  if (
    !filesystem ||
    typeof filesystem.readdir !== 'function' ||
    typeof filesystem.deleteFile !== 'function'
  ) {
    return 0;
  }

  let deleted = 0;
  try {
    const listing = await filesystem.readdir({ path: '', directory: 'CACHE' });
    const entries = Array.isArray(listing?.files) ? listing.files : [];

    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry : entry?.name;
      const type = typeof entry === 'object' && entry !== null ? entry.type : 'file';
      const mtime = typeof entry === 'object' && entry !== null ? Number(entry.mtime) : NaN;

      if (!name || typeof name !== 'string' || type === 'directory') continue;
      if (name === excludeName) continue;
      if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
      if (!Number.isFinite(mtime) || now - mtime < maxAgeMs) continue;

      try {
        await filesystem.deleteFile({ path: name, directory: 'CACHE' });
        deleted += 1;
      } catch {
        // Ignore individual deletion failures
      }
    }
  } catch {
    // Cleanup is strictly best-effort and must never fail export
  }

  return deleted;
}

/**
 * Writes a UTF-8 file to app cache via `@capacitor/filesystem` and opens
 * the native share sheet via `@capacitor/share`.
 *
 * Newly created cache files are intentionally left intact after sharing so
 * target apps (e.g. Drive, email) can finish reading the FileProvider URI asynchronously.
 *
 * Note on Android `Share.share()`: if the share sheet stops the underlying activity
 * (`onStop`) before the user dismisses the chooser, Capacitor Android may resolve
 * with `{ activityType: "" }` instead of rejecting `"Share canceled"`. Because that
 * resolved value cannot be reliably distinguished from targets that omit an activity
 * callback, only explicit cancel rejections set `cancelled: true`.
 *
 * @param {Object} options
 * @param {string} options.filename
 * @param {string} options.data
 * @param {string} [options.title='LifeOS Backup']
 * @param {string} [options.dialogTitle='Export LifeOS Backup']
 * @param {any} [cap=globalThis.Capacitor]
 * @returns {Promise<{ method: 'share', filename: string, uri: string, cancelled: boolean, activityType: string }>}
 */
export async function shareCacheFile(
  { filename, data, title = 'LifeOS Backup', dialogTitle = 'Export LifeOS Backup' },
  cap = globalThis.Capacitor
) {
  const Filesystem = getNativePlugin('Filesystem', cap);
  const Share = getNativePlugin('Share', cap);

  if (
    !Filesystem ||
    typeof Filesystem.writeFile !== 'function' ||
    !Share ||
    typeof Share.share !== 'function'
  ) {
    throw new Error('Native export plugins (Filesystem/Share) are unavailable.');
  }

  await cleanupStaleCacheFiles(Filesystem, { excludeName: filename });

  const writeResult = await Filesystem.writeFile({
    path: filename,
    data,
    directory: 'CACHE',
    encoding: 'utf8',
    recursive: true,
  });

  let uri = writeResult?.uri;
  if (!uri && typeof Filesystem.getUri === 'function') {
    const uriResult = await Filesystem.getUri({
      path: filename,
      directory: 'CACHE',
    });
    uri = uriResult?.uri;
  }

  if (!uri || typeof uri !== 'string') {
    throw new Error('Failed to resolve native cache URI for backup file.');
  }

  try {
    const shareResult = await Share.share({
      title,
      dialogTitle,
      files: [uri],
    });
    const activityType =
      shareResult && typeof shareResult.activityType === 'string' ? shareResult.activityType : '';
    return { method: 'share', filename, uri, cancelled: false, activityType };
  } catch (err) {
    if (isShareCanceledError(err)) {
      return { method: 'share', filename, uri, cancelled: true, activityType: '' };
    }
    throw err instanceof Error ? err : new Error(String(err || 'Native share failed.'));
  }
}
