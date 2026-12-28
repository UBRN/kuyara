import assert from 'node:assert/strict';
import test from 'node:test';

import { todayActiveLocation, todayScreenState, todayWeatherSnapshot } from './__tests__/fixtures.ts';
import { classifyTodayState, moreIdeas, paletteBasisOf } from './application/today-state.ts';
import { composeOutfitPool, outfitOptionId } from '../recommendation/application/recommend-outfits.ts';
import { todayFreshness } from './model.ts';

function weather(overrides = {}) {
  return {
    status: 'ready',
    activeLocation: todayActiveLocation,
    snapshot: null,
    freshness: null,
    permission: { kind: 'undetermined' },
    locationFlow: 'idle',
    isSelectingLocation: false,
    isRefreshing: false,
    refreshFailure: null,
    ...overrides,
  };
}

function classify(weatherState, surface = 'today') {
  return classifyTodayState({
    weather: weatherState,
    recommendation: {
      status: 'ready', snapshot: null, isRefreshing: false, lastFailure: null,
      phase: null, exhausted: false, showFirstGenerationOverlay: false,
    },
    profile: { status: 'loading' },
    surface,
    ...(surface === 'detail' ? { now: '2026-08-13T06:10:00.000Z' } : {}),
  });
}

test('the first weather fetch with no snapshot yet reads as loading, not unavailable', () => {
  for (const surface of ['today', 'detail']) {
    const fetching = classify(weather({ isRefreshing: true }), surface);
    assert.equal(fetching.state.kind, 'loading');
    assert.equal(fetching.todayFailure, undefined);
    const selecting = classify(weather({ isSelectingLocation: true }), surface);
    assert.equal(selecting.state.kind, 'loading');
  }
});

test('no snapshot with a settled failure or no fetch in flight stays unavailable', () => {
  const failed = classify(weather({ refreshFailure: 'offline' }));
  assert.equal(failed.state.kind, 'unavailable');
  assert.equal(failed.todayFailure, 'offline');
  const failedWhileRetrying = classify(weather({ refreshFailure: 'offline', isRefreshing: true }));
  assert.equal(failedWhileRetrying.state.kind, 'unavailable');
  assert.equal(classify(weather()).state.kind, 'unavailable');
});

// The detail surface measures freshness against the instant its route hands in:
// five minutes after the fetch reads fresh, thirty-one minutes after reads stale.
test('the detail surface reads freshness against the given now, not the ambient clock', () => {
  const loaded = (now) => classifyTodayState({
    weather: weather({
      snapshot: todayWeatherSnapshot,
      activeLocation: { ...todayActiveLocation, locationKey: todayWeatherSnapshot.locationKey },
      freshness: 'stale',
    }),
    recommendation: {
      status: 'ready',
      snapshot: {
        locationKey: todayWeatherSnapshot.locationKey,
        recommendation: todayScreenState.snapshot.recommendation,
      },
      isRefreshing: false, lastFailure: null, phase: null, exhausted: false,
      showFirstGenerationOverlay: false,
    },
    profile: { status: 'loading' },
    surface: 'detail',
    now,
  });
  const fresh = loaded('2026-08-13T06:10:00.000Z');
  assert.equal(fresh.state.kind, 'loaded');
  assert.equal(fresh.state.snapshot.freshness, 'fresh');
  assert.equal(loaded('2026-08-13T06:36:00.000Z').state.snapshot.freshness, 'stale');
});

test('only a fresh weather shows as fresh', () => {
  assert.equal(todayFreshness('fresh'), 'fresh');
  assert.equal(todayFreshness('stale'), 'stale');
  assert.equal(todayFreshness('invalid'), 'stale');
  assert.equal(todayFreshness(null), 'stale');
});

test('the palette basis is the stored palette weather with its day, or none', () => {
  const paletteWeather = { temperatureC: 12, condition: 'rain' };
  assert.deepEqual(paletteBasisOf({ paletteWeather, localDayKey: '2026-08-13' }),
    { temperatureC: 12, condition: 'rain', localDayKey: '2026-08-13' });
  assert.deepEqual(paletteBasisOf({ paletteWeather, localDayKey: null }),
    { temperatureC: 12, condition: 'rain', localDayKey: null });
  assert.equal(paletteBasisOf({ localDayKey: '2026-08-13' }), undefined);
  assert.equal(paletteBasisOf(null), undefined);
});

const shownRecommendation = todayScreenState.snapshot.recommendation;
const composedPool = composeOutfitPool(shownRecommendation.requirements, 'womens', 0);
const storedSnapshot = {
  locationKey: todayWeatherSnapshot.locationKey,
  dressStyle: 'smart',
  styleAesthetics: [],
  localDayKey: '2026-08-13',
  recommendation: shownRecommendation,
};

test('offline weather near the device cannot leave an out-of-range outfit loading', () => {
  const { timeZone } = todayWeatherSnapshot;
  for (const surface of ['today', 'detail']) {
    for (const snapshot of [
      { ...storedSnapshot, locationKey: 'device:4101:2898', timeZone },
      { ...storedSnapshot, locationKey: 'device:4101:2903' },
    ]) {
      const result = classifyTodayState({
        weather: weather({
          activeLocation: { source: 'device', locationKey: 'device:4101:2904', timeZone },
          snapshot: { ...todayWeatherSnapshot, locationKey: 'device:4101:2903' },
          freshness: 'stale',
          refreshFailure: 'offline',
        }),
        recommendation: { status: 'ready', snapshot, isRefreshing: false, lastFailure: null },
        profile: { status: 'ready', profile: { clothingPreference: 'womens' } },
        surface,
        now: '2026-08-13T06:10:00.000Z',
      });
      assert.deepEqual(result.state, { kind: 'unavailable', failure: 'offline' });
      assert.equal(result.todayFailure, 'offline');
      assert.equal(result.launchReady, true);
    }
  }
});

test('Today and detail keep the three outfits before and after a nearby device forecast lands', () => {
  const timeZone = todayWeatherSnapshot.timeZone;
  const saved = { ...storedSnapshot, locationKey: 'device:4101:2898', timeZone };
  const active = { source: 'device', locationKey: 'device:4101:2899', timeZone };
  for (const surface of ['today', 'detail']) {
    const show = (location, retained = false) => classifyTodayState({
      weather: weather({
        activeLocation: location,
        snapshot: { ...todayWeatherSnapshot, locationKey: retained ? saved.locationKey : location.locationKey,
          timeZone: retained ? timeZone : location.timeZone },
        freshness: retained ? 'stale' : 'fresh',
        refreshFailure: retained ? 'offline' : null,
      }),
      recommendation: { status: 'ready', snapshot: saved, isRefreshing: false, lastFailure: null },
      profile: { status: 'ready', profile: { clothingPreference: 'womens' } },
      surface,
      now: '2026-08-13T06:10:00.000Z',
    }).state;
    const fresh = show(active);
    assert.equal(fresh.kind, 'loaded');
    assert.equal(fresh.snapshot.recommendation, shownRecommendation);
    const offline = show(active, true);
    assert.equal(offline.kind, 'loaded');
    assert.equal(offline.snapshot.recommendation, shownRecommendation);
    assert.equal(offline.snapshot.freshness, 'stale');
    assert.equal(offline.refreshFailed, true);
    assert.equal(show({ ...active, locationKey: 'device:4101:2904' }).kind, 'loading');
    assert.equal(show({ ...active, timeZone: 'Europe/Athens' }).kind, 'loading');
    assert.equal(show({ ...active, timeZone: 'Europe/Athens' }, true).kind, 'unavailable');
  }
});

test('more ideas are the composed pool past the outfits on screen, each labelled, none composed anew', () => {
  assert.equal(composedPool.status, 'composed');
  const shown = new Set(shownRecommendation.outfits.map(({ optionId }) => optionId));
  const ideas = moreIdeas(composedPool.outfits, storedSnapshot);
  assert.equal(ideas.length, composedPool.outfits.length - 3);
  assert.ok(ideas.every(({ optionId }) => !shown.has(optionId)));
  assert.deepEqual(new Set(ideas.map(({ optionId }) => optionId)),
    new Set(composedPool.outfits.map(outfitOptionId).filter((id) => !shown.has(id))));
  assert.ok(ideas.every(({ archetypeId }) => typeof archetypeId === 'string'));
  // The same pool and snapshot answer with the same list, so the strip never redraws for nothing.
  assert.equal(moreIdeas(composedPool.outfits, storedSnapshot), ideas);
});

test('no recovered pool, or a pool no larger than the outfits on screen, offers no ideas', () => {
  assert.deepEqual(moreIdeas(null, storedSnapshot), []);
  assert.deepEqual(moreIdeas(undefined, storedSnapshot), []);
  const onScreen = composedPool.outfits.filter((outfit) =>
    shownRecommendation.outfits.some(({ optionId }) => optionId === outfitOptionId(outfit)));
  assert.deepEqual(moreIdeas(onScreen, storedSnapshot), []);
});

test('ideas on an evening key take the kind of the dressing day the evening belongs to', () => {
  // 2026-10-03 is a Saturday, so its evening is still the weekend.
  const casual = { ...storedSnapshot, dressStyle: 'casual' };
  const labels = (localDayKey) => moreIdeas(composedPool.outfits, { ...casual, localDayKey })
    .map(({ archetypeId }) => archetypeId);
  const saturday = labels('2026-10-03');
  assert.ok(saturday.includes('weekend_relaxed'));
  assert.deepEqual(labels('2026-10-03:evening'), saturday);
});

test('Today and detail both read the ideas from the state, and only for the active place', () => {
  const classifyWith = (pool, surface) => classifyTodayState({
    weather: weather({
      snapshot: todayWeatherSnapshot,
      activeLocation: { ...todayActiveLocation, locationKey: todayWeatherSnapshot.locationKey },
      freshness: 'fresh',
    }),
    recommendation: {
      status: 'ready', snapshot: storedSnapshot, isRefreshing: false, lastFailure: null, phase: null,
      exhausted: false, showFirstGenerationOverlay: false, pool,
    },
    profile: { status: 'loading' },
    surface,
    ...(surface === 'detail' ? { now: '2026-08-13T06:10:00.000Z' } : {}),
  });
  for (const surface of ['today', 'detail']) {
    const { state } = classifyWith(composedPool.outfits, surface);
    assert.equal(state.snapshot.moreIdeas.length, composedPool.outfits.length - 3);
    assert.equal(classifyWith(null, surface).state.snapshot.moreIdeas, undefined);
  }
});

// The cold launch waits only for what the device holds: once both stores have loaded, Today
// has drawn its surface, even while it waits for the day's new outfit.
test('Today is launch-ready once its stores have loaded, even while it waits for an outfit', () => {
  const placeWeather = weather({
    snapshot: todayWeatherSnapshot,
    activeLocation: { ...todayActiveLocation, locationKey: todayWeatherSnapshot.locationKey },
    freshness: 'fresh',
  });
  const readyProfile = { status: 'ready', profile: { clothingPreference: 'womens' } };
  const awaiting = (recommendation) => classifyTodayState({
    weather: placeWeather,
    recommendation: {
      status: 'ready', snapshot: null, isRefreshing: false, lastFailure: null,
      phase: null, exhausted: false, showFirstGenerationOverlay: false, ...recommendation,
    },
    profile: readyProfile,
    surface: 'today',
  });

  // A new dressing day with its question unanswered: no outfit is asked for yet.
  const questionPending = awaiting({});
  assert.equal(questionPending.state.kind, 'loading');
  assert.equal(questionPending.launchReady, true);
  // The day's outfit is being generated.
  const generating = awaiting({ isRefreshing: true, phase: 'preparing-outfits' });
  assert.equal(generating.state.kind, 'loading');
  assert.equal(generating.launchReady, true);

  // The very first weather fetch, with no snapshot for the place yet, still holds the launch.
  assert.equal(classify(weather({ isRefreshing: true })).launchReady, false);
  // So do stores still loading from the device.
  assert.equal(classify({ status: 'loading' }).launchReady, false);
  assert.equal(classifyTodayState({
    weather: placeWeather, recommendation: { status: 'loading' }, profile: readyProfile, surface: 'today',
  }).launchReady, false);
});
