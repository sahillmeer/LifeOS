import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tokensCss = readFileSync(new URL('../../www/styles/tokens.css', import.meta.url), 'utf8');
const layoutCss = readFileSync(new URL('../../www/styles/layout.css', import.meta.url), 'utf8');
const componentsCss = readFileSync(new URL('../../www/styles/components.css', import.meta.url), 'utf8');
const appShellJs = readFileSync(new URL('../../www/src/shell/app-shell.js', import.meta.url), 'utf8');

test('floating glass dock defines dark and light glass tokens with opaque fallback', () => {
  assert.match(tokensCss, /--bg-dock-fallback:\s*rgba\(/);
  assert.match(tokensCss, /--bg-dock:\s*rgba\(/);
  assert.match(tokensCss, /--border-dock:/);
  assert.match(tokensCss, /--dock-clearance:/);

  // Supports block must gate backdrop-filter over opaque fallback
  assert.match(layoutCss, /background:\s*var\(--bg-dock-fallback\);/);
  assert.match(layoutCss, /@supports\s*\(\(backdrop-filter:\s*blur\(1px\)\)/);
  assert.match(layoutCss, /backdrop-filter:\s*blur\(/);
});

test('floating dock clears content, FAB, toasts, gesture safe area, narrow screens, and keyboard', () => {
  assert.match(layoutCss, /bottom:\s*calc\(var\(--dock-bottom-gap\)\s*\+\s*var\(--safe-bottom\)\);/);
  assert.match(layoutCss, /border-radius:\s*var\(--radius-pill\);/);
  assert.match(layoutCss, /\.app-main\s*\{[\s\S]*var\(--dock-clearance\)\s*\+\s*var\(--safe-bottom\)/);
  assert.match(layoutCss, /\.fab\s*\{[\s\S]*var\(--dock-clearance\)\s*\+\s*var\(--safe-bottom\)/);
  assert.match(componentsCss, /\.toast-region\s*\{[\s\S]*var\(--dock-clearance\)\s*\+\s*var\(--safe-bottom\)/);
  assert.match(layoutCss, /\[data-keyboard-open='true'\]\s*\.bottom-nav/);
  assert.match(layoutCss, /@media\s*\(max-width:\s*360px\)/);
});

test('sliding active capsule tracks primary tabs and More route without layout thrash', () => {
  assert.match(layoutCss, /\.bottom-nav__indicator\s*\{[\s\S]*width:\s*20%;[\s\S]*translateX\(calc\(var\(--dock-active-index/);
  assert.match(appShellJs, /bottom-nav__track/);
  assert.match(appShellJs, /bottom-nav__indicator/);
  assert.match(appShellJs, /--dock-active-index/);
  assert.match(appShellJs, /dataset\.keyboardOpen/);
});

test('primary bottom nav preserves Home, Tasks, Habits, Goals and secondary More destinations', () => {
  const readMeta = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  assert.match(readMeta('../../www/src/modules/dashboard/index.js'), /navPlacement:\s*'primary'/);
  assert.match(readMeta('../../www/src/modules/tasks/index.js'), /navPlacement:\s*'primary'/);
  assert.match(readMeta('../../www/src/modules/habits/index.js'), /navPlacement:\s*'primary'/);
  assert.match(readMeta('../../www/src/modules/goals/index.js'), /navPlacement:\s*'primary'/);
  assert.match(readMeta('../../www/src/modules/study/index.js'), /navPlacement:\s*'more'/);
  assert.match(readMeta('../../www/src/modules/notes/index.js'), /navPlacement:\s*'more'/);
  assert.match(readMeta('../../www/src/modules/analytics/index.js'), /navPlacement:\s*'more'/);
  assert.match(readMeta('../../www/src/modules/settings/index.js'), /navPlacement:\s*'more'/);
});
