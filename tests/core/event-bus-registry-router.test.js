import test from 'node:test';
import assert from 'node:assert/strict';

import { createEventBus } from '../../www/src/core/event-bus.js';
import { createModuleRegistry } from '../../www/src/core/registry.js';
import { normalizeRoute } from '../../www/src/core/router.js';

test('eventBus delivers events and supports unsubscribing and once', () => {
  const bus = createEventBus();
  const seen = [];

  const unsub = bus.on('ping', (val) => seen.push(`on:${val}`));
  bus.once('ping', (val) => seen.push(`once:${val}`));

  bus.emit('ping', 1);
  bus.emit('ping', 2);
  unsub();
  bus.emit('ping', 3);

  assert.deepEqual(seen, ['on:1', 'once:1', 'on:2']);
});

test('moduleRegistry separates primary and more navigation and guards duplicates', () => {
  const registry = createModuleRegistry();

  registry.register({
    id: 'dashboard',
    route: '/dashboard',
    title: 'LifeOS',
    navLabel: 'Home',
    icon: 'home',
    navPlacement: 'primary',
    status: 'shell',
    description: 'Home',
    loader: async () => ({ mount() {} }),
  });

  registry.register({
    id: 'goals',
    route: '/goals',
    title: 'Goals',
    navLabel: 'Goals',
    icon: 'target',
    navPlacement: 'more',
    status: 'planned',
    description: 'Goals',
    loader: async () => ({ mount() {} }),
  });

  assert.equal(registry.getPrimaryNav().length, 1);
  assert.equal(registry.getMoreModules().length, 1);
  assert.equal(registry.getByRoute('/goals')?.id, 'goals');

  assert.throws(() => {
    registry.register({
      id: 'dashboard',
      route: '/dashboard-2',
      title: 'Dup',
      navLabel: 'Dup',
      icon: 'home',
      navPlacement: 'primary',
      status: 'planned',
      description: 'Dup',
      loader: async () => ({ mount() {} }),
    });
  });
});

test('normalizeRoute normalizes hashes and empty routes', () => {
  assert.equal(normalizeRoute(''), '/dashboard');
  assert.equal(normalizeRoute('#/'), '/dashboard');
  assert.equal(normalizeRoute('#tasks'), '/tasks');
  assert.equal(normalizeRoute('#/habits'), '/habits');
});
