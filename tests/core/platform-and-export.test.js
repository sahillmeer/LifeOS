import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cleanupStaleCacheFiles,
  getPlatform,
  isNativePlatform,
  isShareCanceledError,
  parseCssColor,
  registerBackButtonHandler,
  resolveTopBarSurfaceColor,
  shareCacheFile,
  syncSystemBars,
} from '../../www/src/core/platform.js';
import {
  BACKUP_FORMAT,
  createBackupFilename,
  downloadBackupJson,
} from '../../www/src/core/backup.js';
import {
  createBackupExportButton,
  getExportResultFeedback,
} from '../../www/src/shell/backup-sheet.js';

test('platform helpers detect web vs native Capacitor environments cleanly', () => {
  assert.equal(isNativePlatform(undefined), false);
  assert.equal(getPlatform(undefined), 'web');

  const androidCap = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {},
  };
  assert.equal(isNativePlatform(androidCap), true);
  assert.equal(getPlatform(androidCap), 'android');
});

test('registerBackButtonHandler prefers App.minimizeApp when unhandled, preserves handled back, and falls back gracefully', async () => {
  let listenerCb = null;
  let removed = false;
  let minimized = 0;
  let exited = 0;

  const capWithMinimize = {
    isNativePlatform: () => true,
    Plugins: {
      App: {
        addListener(event, cb) {
          assert.equal(event, 'backButton');
          listenerCb = cb;
          return Promise.resolve({ remove: () => { removed = true; } });
        },
        minimizeApp() {
          minimized += 1;
          return Promise.reject(new Error('Simulated async failure'));
        },
        exitApp() {
          exited += 1;
          return Promise.resolve();
        },
      },
    },
  };

  let shouldHandle = true;
  const unsub = registerBackButtonHandler(() => shouldHandle, capWithMinimize);

  listenerCb();
  assert.equal(minimized, 0);
  assert.equal(exited, 0);

  shouldHandle = false;
  listenerCb();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(minimized, 1);
  assert.equal(exited, 0);

  unsub();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(removed, true);

  // Fallback to exitApp only when minimizeApp is unavailable
  let fallbackListener = null;
  let fallbackExits = 0;
  registerBackButtonHandler(() => false, {
    isNativePlatform: () => true,
    Plugins: {
      App: {
        addListener(_ev, cb) {
          fallbackListener = cb;
          return { remove: () => {} };
        },
        exitApp() {
          fallbackExits += 1;
        },
      },
    },
  });
  fallbackListener();
  assert.equal(fallbackExits, 1);
});

test('resolveTopBarSurfaceColor dynamically computes status bar hex from CSS tokens', () => {
  assert.deepEqual(parseCssColor('#0b0d12'), { r: 11, g: 13, b: 18, a: 1 });
  assert.deepEqual(parseCssColor('rgba(15, 19, 28, 0.88)'), { r: 15, g: 19, b: 28, a: 0.88 });
  assert.deepEqual(parseCssColor('rgba(255, 255, 255, 0.88)'), { r: 255, g: 255, b: 255, a: 0.88 });

  const origGetComputedStyle = globalThis.getComputedStyle;
  let currentTheme = 'dark';

  const fakeDoc = {
    documentElement: { id: 'root' },
    querySelector: () => null,
  };

  globalThis.getComputedStyle = () => ({
    getPropertyValue(prop) {
      if (currentTheme === 'light') {
        if (prop === '--bg-canvas') return '#f5f7fb';
        if (prop === '--bg-bar') return 'rgba(255, 255, 255, 0.88)';
      } else {
        if (prop === '--bg-canvas') return '#0b0d12';
        if (prop === '--bg-bar') return 'rgba(15, 19, 28, 0.88)';
      }
      return '';
    },
  });

  try {
    currentTheme = 'dark';
    assert.equal(resolveTopBarSurfaceColor(fakeDoc), '#0f121b');

    currentTheme = 'light';
    assert.equal(resolveTopBarSurfaceColor(fakeDoc), '#fefeff');
  } finally {
    globalThis.getComputedStyle = origGetComputedStyle;
  }
});

test('syncSystemBars updates Capacitor 9 SystemBars icon style and synchronizes StatusBar surface color cleanly', async () => {
  const systemBarsCalls = [];
  const statusBarSyncCalls = [];

  const capWithBoth = {
    isNativePlatform: () => true,
    Plugins: {
      SystemBars: {
        async setStyle(opts) {
          systemBarsCalls.push(opts.style);
        },
      },
      StatusBar: {
        async setStyle(opts) {
          statusBarSyncCalls.push(['style', opts.style]);
        },
        async setBackgroundColor(opts) {
          statusBarSyncCalls.push(['bg', opts.color]);
        },
      },
    },
  };

  await syncSystemBars('light', { surfaceColor: '#fefeff', cap: capWithBoth });
  await syncSystemBars('dark', { surfaceColor: '#0f121b', cap: capWithBoth });
  assert.deepEqual(systemBarsCalls, ['LIGHT', 'DARK']);
  assert.deepEqual(statusBarSyncCalls, [
    ['style', 'LIGHT'],
    ['bg', '#fefeff'],
    ['style', 'DARK'],
    ['bg', '#0f121b'],
  ]);

  // Fallback when SystemBars throws and Android 15+ rejects setBackgroundColor
  const statusBarOnlyCalls = [];
  const capFallback = {
    isNativePlatform: () => true,
    Plugins: {
      SystemBars: {
        async setStyle() {
          throw new Error('SystemBars disabled');
        },
      },
      StatusBar: {
        async setStyle(opts) {
          statusBarOnlyCalls.push(['style', opts.style]);
        },
        async setBackgroundColor() {
          throw new Error('Edge-to-edge unsupported');
        },
      },
    },
  };

  await syncSystemBars('light', capFallback);
  await syncSystemBars('dark', capFallback);
  assert.deepEqual(statusBarOnlyCalls, [
    ['style', 'LIGHT'],
    ['style', 'DARK'],
  ]);

  // Web environment should no-op without throwing
  await syncSystemBars('dark', undefined);
});

test('native backup export writes to CACHE via Filesystem and opens Share sheet', async () => {
  const recorded = {};
  const nativeCap = {
    isNativePlatform: () => true,
    Plugins: {
      Filesystem: {
        async writeFile(opts) {
          recorded.write = opts;
          return { uri: `file:///cache/${opts.path}` };
        },
      },
      Share: {
        async share(opts) {
          recorded.share = opts;
          return { activityType: 'com.google.android.apps.docs' };
        },
      },
    },
  };

  const payload = {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    dbVersion: 4,
    appVersion: '0.1.0',
    exportedAt: '2026-12-17T12:00:00Z',
    stores: { tasks: [] },
  };

  const filename = createBackupFilename(new Date(2026, 11, 17, 14, 5, 9));
  assert.equal(filename, 'lifeos-backup-2026-12-17.json');

  const nativeFilename = createBackupFilename(new Date(2026, 11, 17, 14, 5, 9), {
    includeTime: true,
  });
  assert.equal(nativeFilename, 'lifeos-backup-2026-12-17-140509.json');

  const res = await downloadBackupJson(payload, undefined, { cap: nativeCap });
  assert.equal(res.method, 'share');
  assert.equal(res.cancelled, false);
  assert.match(res.filename, /^lifeos-backup-\d{4}-\d{2}-\d{2}-\d{6}\.json$/);
  assert.equal(recorded.write.directory, 'CACHE');
  assert.equal(recorded.write.encoding, 'utf8');
  assert.equal(recorded.write.path, res.filename);
  assert.deepEqual(recorded.share.files, [`file:///cache/${res.filename}`]);
});

test('cleanupStaleCacheFiles removes only stale LifeOS backups before write and shareCacheFile preserves the new file', async () => {
  const now = 1_800_000_000_000;
  const deleted = [];
  const operations = [];

  const mockFs = {
    async readdir(opts) {
      operations.push(['readdir', opts]);
      return {
        files: [
          { name: 'lifeos-backup-2026-12-15-090000.json', type: 'file', mtime: now - 3 * 3600 * 1000 },
          { name: 'lifeos-backup-2026-12-17-125000.json', type: 'file', mtime: now - 5 * 60 * 1000 },
          { name: 'other-cache-file.json', type: 'file', mtime: now - 10 * 3600 * 1000 },
          { name: 'lifeos-backup-dir.json', type: 'directory', mtime: now - 10 * 3600 * 1000 },
        ],
      };
    },
    async deleteFile(opts) {
      deleted.push(opts.path);
    },
  };

  const count = await cleanupStaleCacheFiles(mockFs, { now, maxAgeMs: 60 * 60 * 1000 });
  assert.equal(count, 1);
  assert.deepEqual(deleted, ['lifeos-backup-2026-12-15-090000.json']);

  // Verify shareCacheFile never deletes the newly written backup file after Share.share() resolves
  const postWriteDeletes = [];
  const cap = {
    isNativePlatform: () => true,
    Plugins: {
      Filesystem: {
        async readdir() {
          return {
            files: [
              { name: 'lifeos-backup-old.json', type: 'file', mtime: Date.now() - 5 * 3600 * 1000 },
            ],
          };
        },
        async deleteFile(opts) {
          postWriteDeletes.push(opts.path);
        },
        async writeFile({ path }) {
          return { uri: `file:///cache/${path}` };
        },
      },
      Share: {
        async share() {
          // Android chooser canceled after onStop() resolves with empty activityType
          return { activityType: '' };
        },
      },
    },
  };

  const res = await shareCacheFile({ filename: 'lifeos-backup-new.json', data: '{}' }, cap);
  assert.deepEqual(postWriteDeletes, ['lifeos-backup-old.json']);
  assert.equal(res.cancelled, false);
  assert.equal(res.activityType, '');
});

test('native backup export distinguishes user share cancellation from real errors', async () => {
  assert.equal(isShareCanceledError(new Error('Share canceled')), true);
  assert.equal(isShareCanceledError(new Error('Permission denied')), false);

  const canceledCap = {
    isNativePlatform: () => true,
    Plugins: {
      Filesystem: {
        async writeFile({ path }) {
          return { uri: `file:///cache/${path}` };
        },
      },
      Share: {
        async share() {
          throw new Error('Share canceled');
        },
      },
    },
  };

  const canceledResult = await shareCacheFile(
    { filename: 'test.json', data: '{}' },
    canceledCap
  );
  assert.equal(canceledResult.cancelled, true);

  const failingCap = {
    isNativePlatform: () => true,
    Plugins: {
      Filesystem: {
        async writeFile() {
          throw new Error('Disk full');
        },
      },
      Share: {
        async share() {},
      },
    },
  };

  await assert.rejects(
    () => shareCacheFile({ filename: 'test.json', data: '{}' }, failingCap),
    /Disk full/
  );

  await assert.rejects(
    () => shareCacheFile({ filename: 'test.json', data: '{}' }, { isNativePlatform: () => true, Plugins: {} }),
    /unavailable/i
  );
});

test('browser backup export uses Blob download path when not native', async () => {
  const origDoc = globalThis.document;
  const origUrl = globalThis.URL;
  let clicked = false;
  let downloadName = '';

  globalThis.URL = {
    createObjectURL: () => 'blob:lifeos-test',
    revokeObjectURL: () => {},
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'a');
      return {
        href: '',
        download: '',
        click() {
          clicked = true;
          downloadName = this.download;
        },
        remove() {},
      };
    },
    body: {
      append() {},
    },
  };

  try {
    const res = await downloadBackupJson(
      { format: BACKUP_FORMAT, schemaVersion: 1, stores: {} },
      'lifeos-backup-2026-12-17.json',
      { cap: undefined }
    );
    assert.equal(res.method, 'download');
    assert.equal(res.cancelled, false);
    assert.equal(clicked, true);
    assert.equal(downloadName, 'lifeos-backup-2026-12-17.json');
  } finally {
    globalThis.document = origDoc;
    globalThis.URL = origUrl;
  }
});

test('export feedback messaging and button protection prevent concurrent exports and restore state', async () => {
  assert.deepEqual(getExportResultFeedback({ method: 'share', cancelled: false }), {
    message: 'Backup ready to share.',
    variant: 'success',
  });
  assert.deepEqual(getExportResultFeedback({ method: 'share', cancelled: true }), {
    message: 'Backup export canceled.',
    variant: 'info',
  });
  assert.deepEqual(getExportResultFeedback({ method: 'download', cancelled: false }), {
    message: 'JSON backup exported.',
    variant: 'success',
  });

  const origDoc = globalThis.document;
  const makeFakeEl = (tag) => {
    const listeners = new Map();
    const attrs = new Map();
    return {
      tagName: tag.toUpperCase(),
      className: '',
      disabled: false,
      textContent: '',
      children: [],
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      click() {
        return listeners.get('click')?.();
      },
    };
  };

  globalThis.document = {
    createElement: makeFakeEl,
    createElementNS: (_ns, tag) => makeFakeEl(tag),
  };

  try {
    let resolveShare;
    let exportCalls = 0;
    const toasts = [];
    let nextDownload = () =>
      new Promise((resolve) => {
        resolveShare = resolve;
      });

    const btn = createBackupExportButton({
      db: {},
      label: 'Export JSON Backup',
      exportFn: async () => {
        exportCalls += 1;
        return { stores: {} };
      },
      downloadFn: () => nextDownload(),
      notify: (t) => toasts.push(t),
    });

    const firstClick = btn.click();
    assert.equal(btn.disabled, true);
    assert.equal(btn.getAttribute('aria-busy'), 'true');
    assert.equal(btn.children[1].textContent, 'Preparing backup...');

    // Second concurrent tap while share is in flight should be ignored
    await btn.click();
    assert.equal(exportCalls, 1);

    resolveShare({ method: 'share', cancelled: false });
    await firstClick;

    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), null);
    assert.equal(btn.children[1].textContent, 'Export JSON Backup');
    assert.deepEqual(toasts.at(-1), { message: 'Backup ready to share.', variant: 'success' });

    // Cancellation path restores button and notifies info
    nextDownload = async () => ({ method: 'share', cancelled: true });
    await btn.click();
    assert.equal(btn.disabled, false);
    assert.deepEqual(toasts.at(-1), { message: 'Backup export canceled.', variant: 'info' });

    // Error path restores button and notifies error
    nextDownload = async () => {
      throw new Error('Share failed');
    };
    await btn.click();
    assert.equal(btn.disabled, false);
    assert.equal(btn.children[1].textContent, 'Export JSON Backup');
    assert.deepEqual(toasts.at(-1), { message: 'Share failed', variant: 'error' });
  } finally {
    globalThis.document = origDoc;
  }
});
