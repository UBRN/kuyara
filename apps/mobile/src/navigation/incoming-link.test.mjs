import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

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

test('only the parameters the routes read are kept, as they were written', () => {
  assert.deepEqual(clean('/wardrobe?category=top&screen=x&added=a%2Fb&params=y&%66ilter=wanted&filter#z'),
    { link: '/wardrobe?category=top&added=a%2Fb&%66ilter=wanted&filter', held: [] });
  assert.deepEqual(clean('kuyara:///profile?__proto__=x&constructor=y#z'), { link: 'kuyara:///profile', held: [] });
});

test('a phrase is held and leaves its arrival number in its place', () => {
  assert.deepEqual(clean('kuyara:///wardrobe/new?phrase=lacivert%20keten+g%C3%B6mlek&category=top'),
    { link: 'kuyara:///wardrobe/new?category=top&arrival=1', held: ['lacivert keten gömlek'] });
  assert.deepEqual(clean('/wardrobe/new?phrase=a%3Db=c').held, ['a=b=c']);
});

test('a repeated phrase, one for another page and a number the link brings are dropped', () => {
  assert.deepEqual(clean('/wardrobe/new?phrase=a&phrase=b'), { link: '/wardrobe/new', held: [] });
  assert.deepEqual(clean('/profile?phrase=a'), { link: '/profile', held: [] });
  assert.deepEqual(clean('/wardrobe/new?arrival=1'), { link: '/wardrobe/new', held: [] });
});

test('a malformed escape never throws', () => {
  assert.deepEqual(clean('/wardrobe/new?phrase=%E0%A4%A&%=1&category=%'), { link: '/wardrobe/new?category=%', held: [] });
});

test('the route tree the component suite opens links on holds every screen under src/app', () => {
  const files = readdirSync(new URL('../app/', import.meta.url), { recursive: true })
    .filter((file) => file.endsWith('.tsx') && !/_layout\.tsx$|^\+/.test(file))
    .map((file) => file.replace(/\.tsx$/, ''));
  const tree = readFileSync(new URL('./__tests__/app-route-tree.tsx', import.meta.url), 'utf8');
  const [, list] = tree.match(/const screenFiles = \[([\s\S]*?)\] as const;/);
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map(([, file]) => file).sort(), files.sort());
});
