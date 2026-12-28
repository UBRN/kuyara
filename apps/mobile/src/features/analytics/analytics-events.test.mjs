import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import {
  ANALYTICS_SCHEMA_VERSION,
  analyticsEventNames,
  analyticsEventPropertyKeys,
} from './domain/analytics-events.ts';

// docs/analytics-taxonomy.md section 5.0.
test('the catalog defines the thirty-two custom events, once each', () => {
  assert.equal(analyticsEventNames.length, 32);
  assert.equal(new Set(analyticsEventNames).size, 32);
  assert.deepEqual(
    [...analyticsEventNames].sort(),
    Object.keys(analyticsEventPropertyKeys).sort(),
  );
});

// Onboarding runs before the consent question, so nothing it could emit is ever sent.
test('no event or property exists only before consent', () => {
  const keys = new Set(Object.values(analyticsEventPropertyKeys).flat());
  for (const name of analyticsEventNames) assert.ok(!name.startsWith('onboarding_'), name);
  for (const key of ['step_name', 'step_index', 'skipped', 'location_method']) {
    assert.ok(!keys.has(key), `${key} is only emittable during onboarding`);
  }
});

test('every event carries schema_version', () => {
  assert.equal(ANALYTICS_SCHEMA_VERSION, 6);
  for (const name of analyticsEventNames) {
    assert.ok(
      analyticsEventPropertyKeys[name].includes('schema_version'),
      `${name} must carry schema_version`,
    );
  }
});

// docs/analytics-taxonomy.md section 4 defines the permitted event properties.
const forbiddenFragments = [
  'lat',
  'lon',
  'coord',
  'photo',
  'image',
  'path',
  'prompt',
  'response',
  'birth',
  'profile_id',
  'device_id',
];

// Section 5.8 defines these two as booleans reporting presence only; no photo, path, or
// image content is behind either of them.
const allowedPhotoFlags = new Set(['has_photo', 'had_photo']);

test('no event property key touches the privacy exclusion list', () => {
  for (const name of analyticsEventNames) {
    for (const key of analyticsEventPropertyKeys[name]) {
      if (allowedPhotoFlags.has(key)) continue;
      assert.notEqual(key, 'name', `${name}.${key} is free-form user text`);
      for (const fragment of forbiddenFragments) {
        assert.ok(
          !key.includes(fragment),
          `${name}.${key} matches the excluded fragment "${fragment}"`,
        );
      }
    }
  }
});

// docs/analytics-taxonomy.md section 5.3: the closed `screen_name` list and the call sites
// name the same screens, a screen shown only before consent names none, and every product
// screen pushed from Profile or Settings is named.
const sourceRoot = new URL('../../', import.meta.url);
const readSource = (path) => readFileSync(new URL(path, sourceRoot), 'utf8');
const sourceFiles = (directory) => readdirSync(new URL(directory, sourceRoot), { recursive: true })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|__tests__/.test(file))
  .map((file) => `${directory}/${file}`);
const screenViewedCalls = (source) =>
  [...source.matchAll(/useScreenViewed\('([a-z_]+)'/g)].map((match) => match[1]);

test('the taxonomy screen names are exactly the names the screens record', () => {
  const taxonomy = readFileSync(new URL('../../../docs/analytics-taxonomy.md', sourceRoot), 'utf8');
  const row = taxonomy.split('\n').find((line) => line.startsWith('| `screen_viewed` |'));
  const documented = [...row.split('`screen_name`:')[1].matchAll(/`([a-z_]+)`/g)].map((match) => match[1]);
  const recorded = [...sourceFiles('app'), ...sourceFiles('features')]
    .flatMap((file) => screenViewedCalls(readSource(file)));
  assert.deepEqual([...new Set(recorded)].sort(), [...documented].sort());
});

test('a screen shown only before consent records no screen view', () => {
  for (const route of ['app/onboarding.tsx', 'app/analytics-consent.tsx']) {
    assert.deepEqual(screenViewedCalls(readSource(route)), [], route);
  }
});

test('History, Account, Delete account, Feedback and Easier to see record their screen view', () => {
  for (const [route, screenName] of [
    ['app/(tabs)/(profile)/history.tsx', 'history'],
    ['app/(tabs)/(profile)/settings/account.tsx', 'settings_account'],
    ['app/(tabs)/(profile)/settings/delete-account.tsx', 'settings_delete_account'],
    ['app/(tabs)/(profile)/settings/feedback.tsx', 'settings_feedback'],
    ['app/(tabs)/(profile)/settings/easier-to-see.tsx', 'settings_easier_to_see'],
  ]) {
    assert.deepEqual(screenViewedCalls(readSource(route)), [screenName], route);
  }
});

// docs/analytics-taxonomy.md section 5.10: every documented failure surface has a screen that
// reports it, and no screen reports one the taxonomy does not name.
test('the taxonomy error surfaces are exactly the surfaces the screens report', () => {
  const taxonomy = readFileSync(new URL('../../../docs/analytics-taxonomy.md', sourceRoot), 'utf8');
  const row = taxonomy.split('\n').find((line) => line.startsWith('| `error_shown` |'));
  const documented = row.match(/`surface` \(([^)]*)\)/)[1].match(/[a-z_]+/g);
  const reported = [...sourceFiles('app'), ...sourceFiles('features')].flatMap((file) =>
    [...readSource(file).matchAll(/useFocusedErrorEpisode\(\s*'([a-z_]+)'/g)].map((match) => match[1]));
  assert.deepEqual([...new Set(reported)].sort(), [...documented].sort());
});
