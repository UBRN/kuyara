import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { telemetryFilteredRouteParams } from '@/features/analytics/domain/telemetry-route-params';

import { cleanIncomingLink } from './incoming-link.ts';

function clean(link) {
  const held = [];
  return { link: cleanIncomingLink(link, (phrase) => held.push(phrase)), held };
}

test('a link without parameters passes unchanged', () => {
  for (const link of ['kuyara:///', 'kuyara:///outfit-1', '/settings/units', '']) {
    assert.deepEqual(clean(link), { link, held: [] });
  }
});

const itemId = '3f0c1f5e-8c1b-4b52-9a51-0d6a6c1d2e3f';

test('a parameter the routes read keeps a value of its own closed set, written afresh', () => {
  for (const kept of ['accountScenario=offline', `added=${itemId}`, 'category=top', 'colors=primary_top.navy%2Cbottom.black',
    'day=tomorrow', 'filter=wanted', 'from=band']) {
    assert.deepEqual(clean(`/wardrobe?${kept}`), { link: `/wardrobe?${kept}`, held: [] });
  }
  assert.deepEqual(clean('/wardrobe?category=%74op&screen=x&%66ilter=wanted&params=y&filter#z'),
    { link: '/wardrobe?category=top&filter=wanted', held: [] });
  assert.equal(clean('/outfit-1?colors=primary_top.navy.gizli').link, '/outfit-1?colors=primary_top.navy');
});

test('any other value drops its parameter, one that would grow a parameter of its own included', () => {
  for (const name of telemetryFilteredRouteParams) {
    for (const value of ['', 'gizli', 'mavi%20kazak', 'top%26not%3Dgizli', 'top%23gizli', 'wanted%2526not%253Dgizli',
      'tomorrow%26not%3Dgizli', 'band%23gizli', 'offline%26not%3Dgizli', `${itemId}%26not%3Dgizli`, 'primary_top.navy%26not%3Dgizli',
      'primary_top.navy,gizli.navy', '__proto__', '%']) {
      assert.deepEqual(clean(`/wardrobe?${name}=${value}`), { link: '/wardrobe', held: [] }, `${name}=${value}`);
    }
  }
  assert.deepEqual(clean('kuyara:///profile?__proto__=x&constructor=y#z'), { link: 'kuyara:///profile', held: [] });
});

test('a phrase is held and leaves its arrival number in its place', () => {
  assert.deepEqual(clean('kuyara:///wardrobe/new?phrase=lacivert%20keten+g%C3%B6mlek&category=top'),
    { link: 'kuyara:///wardrobe/new?category=top&arrival=1', held: ['lacivert keten gömlek'] });
  assert.deepEqual(clean('/wardrobe/new?phrase=a%3Db=c').held, ['a=b=c']);
});

test('a phrase repeated with a value that cannot be read is dropped whole', () => {
  for (const query of ['phrase=etek&phrase=%C3', 'phrase=%FF&phrase=etek', 'phrase=%C3', 'phrase=etek&%70hrase=%C3']) {
    assert.deepEqual(clean(`/wardrobe/new?${query}`), { link: '/wardrobe/new', held: [] }, query);
  }
});

test('a repeated phrase, one for another page and a number the link brings are dropped', () => {
  assert.deepEqual(clean('/wardrobe/new?phrase=a&phrase=b'), { link: '/wardrobe/new', held: [] });
  assert.deepEqual(clean('/profile?phrase=a'), { link: '/profile', held: [] });
  assert.deepEqual(clean('/wardrobe/new?arrival=1'), { link: '/wardrobe/new', held: [] });
});

test('a malformed escape never throws', () => {
  assert.deepEqual(clean('/wardrobe/new?phrase=%E0%A4%A&%=1&category=%'), { link: '/wardrobe/new', held: [] });
});

test('the route tree the component suite opens links on holds every screen under src/app', () => {
  const files = readdirSync(new URL('../app/', import.meta.url), { recursive: true })
    .filter((file) => file.endsWith('.tsx') && !/_layout\.tsx$|^\+/.test(file))
    .map((file) => file.replace(/\.tsx$/, ''));
  const tree = readFileSync(new URL('./__tests__/app-route-tree.tsx', import.meta.url), 'utf8');
  const [, list] = tree.match(/const screenFiles = \[([\s\S]*?)\] as const;/);
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map(([, file]) => file).sort(), files.sort());
});
