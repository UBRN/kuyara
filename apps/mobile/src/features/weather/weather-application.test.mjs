import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import ts from 'typescript';

import { WeatherApplicationController } from './application/weather-application-controller.ts';
import { DeterministicFakeWeatherProvider } from './__tests__/deterministic-fake-weather-provider.ts';
import { getManualLocation } from './domain/manual-location-catalog.ts';
import { WeatherProviderError } from './domain/weather-provider-error.ts';
import { WorkerWeatherProvider } from './data/worker-weather-provider.ts';
import { resolveDeviceLocationTimeZone } from './domain/weather.ts';

const nativeModuleMocks = new Map([
  ['expo-crypto', 'export function randomUUID() { return "test-id"; }'],
  ['expo-location', `
    export const Accuracy = { Low: 1 };
    export const PermissionStatus = { UNDETERMINED: 'undetermined' };
  `],
  ['expo-sqlite', `
    export async function openDatabaseAsync() { throw new Error("unused"); }
    export function openDatabaseSync() { throw new Error("unused"); }
  `],
  ['react-native', `
    export const AppState = { currentState: 'active', addEventListener() { return { remove() {} }; } };
    export const Linking = { openSettings() { return Promise.resolve(); } };
    export const Platform = { OS: 'ios' };
  `],
]);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const mock = nativeModuleMocks.get(specifier);
    if (mock) {
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(mock)}`,
      };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (
      url.endsWith('/application/weather-application-provider.tsx')
      || url.endsWith('/infrastructure/sqlite/expo-sqlite-database.ts')
    ) {
      const source = readFileSync(new URL(url), 'utf8');
      return {
        format: 'module',
        shortCircuit: true,
        source: ts.transpileModule(source, {
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
      };
    }
    return nextLoad(url, context);
  },
});

const profileId = 'profile-id';

function snapshotFor(location, fetchedAt, temperature = 15) {
  return {
    id: '018f0f4d-1d45-4ae7-a8f1-796e8297d3b4', localProfileId: profileId,
    locationKey: location.locationKey, timeZone: location.timeZone, fetchedAt,
    origin: { kind: 'sample', sourceId: 'test' },
    current: {
      observedAt: fetchedAt, temperatureCelsius: temperature,
      apparentTemperatureCelsius: temperature - 1, condition: 'clear',
      precipitationProbability: 0.1, windSpeedMetersPerSecond: 2,
      humidity: 0.5, uvIndex: 3,
    },
    minimumTemperatureCelsius: temperature - 4,
    maximumTemperatureCelsius: temperature + 4,
    hourly: [{
      forecastAt: fetchedAt, temperatureCelsius: temperature,
      apparentTemperatureCelsius: temperature - 1, condition: 'clear',
      precipitationProbability: 0.1, windSpeedMetersPerSecond: 2,
      humidity: 0.5, uvIndex: 3,
    }],
  };
}

function providedFor(location, fetchedAt, temperature = 15) {
  const { id: _id, localProfileId: _profile, ...provided } = snapshotFor(location, fetchedAt, temperature);
  return provided;
}

function createHarness({
  active = null,
  snapshots = [],
  now = '2026-07-30T10:00:00.000Z',
  provider,
  permissionState = { kind: 'undetermined' },
  requestedPermission = { kind: 'granted', accuracy: 'approximate' },
  locationResult,
  snapshotReadFailureFor = null,
  captureAnalyticsEvent,
  repositoryLoadFailures = 0,
} = {}) {
  const currentTime = () => typeof now === 'function' ? now() : now;
  const byKey = new Map(snapshots.map((entry) => [entry.locationKey, entry]));
  const calls = { permissionRequests: 0, lookups: 0, settings: 0, provider: 0 };
  let activeLocation = active;
  const repository = {
    async getActiveLocation() { return activeLocation; },
    async setActiveLocation(_profile, location) { activeLocation = location; return location; },
    async getSnapshot(_profile, key) {
      if (key === snapshotReadFailureFor) throw new Error('snapshot read failed');
      return byKey.get(key) ?? null;
    },
    async saveSnapshot(_profile, provided) {
      const saved = { ...provided, id: `saved-${calls.provider}`, localProfileId: profileId };
      byKey.set(saved.locationKey, saved);
      return saved;
    },
  };
  const deviceLocation = {
    async getPermissionState() { return permissionState; },
    async requestForegroundPermission() { calls.permissionRequests += 1; return requestedPermission; },
    async getCurrentLocation() {
      calls.lookups += 1;
      return locationResult ?? {
        kind: 'success',
        location: {
          source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
          coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
        },
      };
    },
    async openApplicationSettings() { calls.settings += 1; },
  };
  const weatherProvider = provider ?? {
    async fetchSnapshot(location) {
      calls.provider += 1;
      return providedFor(location, currentTime(), 18);
    },
  };
  const wrappedProvider = {
    async fetchSnapshot(location) {
      if (provider) calls.provider += 1;
      return weatherProvider.fetchSnapshot(location);
    },
  };
  let repositoryLoadsLeftToFail = repositoryLoadFailures;
  const controller = new WeatherApplicationController(profileId, {
    loadRepository: async () => {
      if (repositoryLoadsLeftToFail > 0) {
        repositoryLoadsLeftToFail -= 1;
        throw new Error('database busy');
      }
      return repository;
    },
    provider: wrappedProvider,
    deviceLocation,
    now: currentTime,
    captureAnalyticsEvent,
  });
  return { controller, calls, repository, byKey, deviceLocation };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const searchedPlace = {
  id: 'place.745044', displayName: 'İstanbul', region: 'İstanbul, Türkiye',
  latitudeE2: 4101, longitudeE2: 2898, timeZone: 'Europe/Istanbul',
};

test('device location time zone prefers valid geocoded data and falls back safely', () => {
  assert.equal(resolveDeviceLocationTimeZone('America/Los_Angeles', 'Europe/Istanbul'), 'America/Los_Angeles');
  assert.equal(resolveDeviceLocationTimeZone('invalid', 'Europe/Istanbul'), 'Europe/Istanbul');
  assert.equal(resolveDeviceLocationTimeZone(null, 'UTC'), 'UTC');
  assert.equal(resolveDeviceLocationTimeZone(undefined, 'UTC'), 'UTC');
  assert.equal(resolveDeviceLocationTimeZone('invalid', 'also-invalid'), null);
});

test('a searched place persists its name and normalized identity through the existing selection path', async () => {
  const active = getManualLocation('sample.london');
  const harness = createHarness({ active, snapshots: [snapshotFor(active, '2026-07-30T10:00:00.000Z')] });
  await harness.controller.initialize();
  const states = [];
  harness.controller.subscribe(() => states.push(harness.controller.getSnapshot()));
  await harness.controller.selectPlaceSearchResult(searchedPlace);
  await settle();
  const expected = {
    source: 'manual', catalogId: searchedPlace.id, locationKey: 'manual:place.745044',
    displayName: 'İstanbul', coordinates: { latitudeE2: 4101, longitudeE2: 2898 },
    timeZone: 'Europe/Istanbul',
  };
  assert.deepEqual(await harness.repository.getActiveLocation(), expected);
  assert.deepEqual(harness.controller.getSnapshot().activeLocation, expected);
  assert.ok(states.some((state) =>
    state.activeLocation?.catalogId === searchedPlace.id
    && state.snapshot?.locationKey === active.locationKey
    && state.freshness === 'stale'));
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, expected.locationKey);
  assert.equal(harness.calls.provider, 1);
});

test('a searched place without a time zone leaves the persisted location and snapshot untouched', async () => {
  const active = getManualLocation('sample.istanbul');
  const snapshot = snapshotFor(active, '2026-07-30T10:00:00.000Z');
  const harness = createHarness({ active, snapshots: [snapshot] });
  await harness.controller.initialize();
  await harness.controller.selectPlaceSearchResult({ ...searchedPlace, timeZone: null });
  assert.deepEqual(await harness.repository.getActiveLocation(), active);
  assert.deepEqual(harness.controller.getSnapshot().snapshot, snapshot);
  assert.equal(harness.calls.provider, 0);
});

test('a failed searched-place save preserves the active location and last snapshot', async () => {
  const active = getManualLocation('sample.london');
  const snapshot = snapshotFor(active, '2026-07-30T10:00:00.000Z');
  const harness = createHarness({ active, snapshots: [snapshot] });
  await harness.controller.initialize();
  harness.repository.setActiveLocation = async () => { throw new Error('storage failure'); };
  await harness.controller.selectPlaceSearchResult(searchedPlace);
  assert.deepEqual(harness.controller.getSnapshot().activeLocation, active);
  assert.deepEqual(harness.controller.getSnapshot().snapshot, snapshot);
  assert.equal(harness.controller.getSnapshot().locationFlow, 'selection-failed');
  assert.equal(harness.calls.provider, 0);
});

test('a failed location save restores only its own fields over a refresh that finished meanwhile', async () => {
  const london = getManualLocation('sample.london');
  const cached = snapshotFor(london, '2026-07-30T09:55:00.000Z');
  const harness = createHarness({ active: london, snapshots: [cached] });
  await harness.controller.initialize();
  let rejectSave;
  harness.repository.setActiveLocation = () => new Promise((_resolve, reject) => { rejectSave = reject; });

  const refreshing = harness.controller.refresh();
  const selecting = harness.controller.selectManualLocation('sample.istanbul');
  await refreshing;
  assert.equal(harness.controller.getSnapshot().isRefreshing, false);
  rejectSave(new Error('storage failure'));
  await selecting;

  const state = harness.controller.getSnapshot();
  assert.equal(state.isRefreshing, false);
  assert.equal(state.snapshot.fetchedAt, '2026-07-30T10:00:00.000Z');
  assert.equal(state.activeLocation.locationKey, london.locationKey);
  assert.equal(state.isSelectingLocation, false);
  assert.equal(state.locationFlow, 'selection-failed');
});

test('bootstrap with no active location never requests permission or weather', async () => {
  const { controller, calls } = createHarness();
  await controller.initialize();
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.equal(controller.getSnapshot().activeLocation, null);
  assert.deepEqual(calls, { permissionRequests: 0, lookups: 0, settings: 0, provider: 0 });
});

test('an explicit refresh re-initializes a controller whose bootstrap failed', async () => {
  const harness = createHarness({ active: getManualLocation('sample.istanbul'), repositoryLoadFailures: 1 });
  await harness.controller.initialize();
  assert.equal(harness.controller.getSnapshot().status, 'error');
  await harness.controller.refresh();
  await settle();
  assert.equal(harness.controller.getSnapshot().status, 'ready');
  assert.equal(harness.calls.provider, 1);
});

test('a foreground retries a failed bootstrap once', async () => {
  const harness = createHarness({ active: getManualLocation('sample.istanbul'), repositoryLoadFailures: 1 });
  await harness.controller.initialize();
  assert.equal(harness.controller.getSnapshot().status, 'error');
  await harness.controller.onForeground();
  await settle();
  assert.equal(harness.controller.getSnapshot().status, 'ready');
  assert.equal(harness.calls.provider, 1);
});

test('weather bootstrap degrades missing production configuration to retryable unavailable state', async () => {
  const configuredUrl = process.env.EXPO_PUBLIC_KUYARA_WORKER_BASE_URL;
  const isDevelopment = globalThis.__DEV__;
  delete process.env.EXPO_PUBLIC_KUYARA_WORKER_BASE_URL;
  globalThis.__DEV__ = false;

  try {
    let providerModule;
    await assert.doesNotReject(async () => {
      providerModule = await import('./application/weather-application-provider.tsx');
    });

    process.env.EXPO_PUBLIC_KUYARA_WORKER_BASE_URL = 'https://weather.example.com';
    assert.ok(providerModule.createWeatherProvider() instanceof WorkerWeatherProvider);

    delete process.env.EXPO_PUBLIC_KUYARA_WORKER_BASE_URL;
    let provider;
    assert.doesNotThrow(() => {
      provider = providerModule.createWeatherProvider();
    });
    const istanbul = getManualLocation('sample.istanbul');
    await assert.rejects(
      () => provider.fetchSnapshot(istanbul),
      (error) => error instanceof WeatherProviderError && error.kind === 'service',
    );

    const harness = createHarness({ active: istanbul, provider });
    await harness.controller.initialize();
    await settle();
    assert.equal(harness.controller.getSnapshot().refreshFailure, 'unavailable');
    assert.equal(harness.calls.provider, 1);

    await harness.controller.refresh();
    assert.equal(harness.controller.getSnapshot().refreshFailure, 'unavailable');
    assert.equal(harness.calls.provider, 2);
  } finally {
    if (configuredUrl === undefined) delete process.env.EXPO_PUBLIC_KUYARA_WORKER_BASE_URL;
    else process.env.EXPO_PUBLIC_KUYARA_WORKER_BASE_URL = configuredUrl;
    if (isDevelopment === undefined) delete globalThis.__DEV__;
    else globalThis.__DEV__ = isDevelopment;
  }
});

test('device selection requests permission directly and accepts approximate success', async () => {
  const { controller, calls } = createHarness();
  await controller.initialize();
  const flows = [];
  controller.subscribe(() => flows.push(controller.getSnapshot().locationFlow));
  await controller.beginDeviceLocationSelection();
  await settle();
  assert.deepEqual([...new Set(flows)], ['idle']);
  assert.equal(calls.permissionRequests, 1);
  assert.equal(calls.lookups, 1);
  assert.equal(controller.getSnapshot().activeLocation.source, 'device');
  assert.equal(controller.getSnapshot().activeLocation.accuracy, 'approximate');
  assert.equal(controller.getSnapshot().snapshot.locationKey, 'device:4101:2898');
});

const travelledFrom = {
  source: 'device', accuracy: 'approximate', locationKey: 'device:5151:-13',
  coordinates: { latitudeE2: 5151, longitudeE2: -13 }, timeZone: 'Europe/London',
};

test('foreground re-acquires the device location and replaces it once the traveller has moved', async () => {
  const cached = snapshotFor(travelledFrom, '2026-07-30T09:55:00.000Z');
  const harness = createHarness({
    active: travelledFrom,
    snapshots: [cached],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
  });
  await harness.controller.initialize();
  assert.equal(harness.calls.lookups, 0);

  await harness.controller.onForeground();
  await settle();

  assert.equal(harness.calls.lookups, 1);
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, 'device:4101:2898');
  assert.equal(harness.controller.getSnapshot().activeLocation.timeZone, 'Europe/Istanbul');
  assert.equal((await harness.repository.getActiveLocation()).locationKey, 'device:4101:2898');
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, 'device:4101:2898');
});

test('a moved device location keeps the previous snapshot when its refresh fails', async () => {
  const cached = snapshotFor(travelledFrom, '2026-07-30T09:55:00.000Z');
  const harness = createHarness({
    active: travelledFrom,
    snapshots: [cached],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
  });
  await harness.controller.initialize();

  await harness.controller.onForeground();
  await settle();

  const state = harness.controller.getSnapshot();
  assert.equal(state.activeLocation.locationKey, 'device:4101:2898');
  assert.equal(state.snapshot.locationKey, travelledFrom.locationKey);
  assert.equal(state.snapshot.fetchedAt, cached.fetchedAt);
  assert.equal(state.freshness, 'stale');
  assert.equal(state.refreshFailure, 'offline');
});

test('foreground keeps a fresh snapshot when the device has not moved, and stays silent when the lookup fails', async () => {
  const stayed = {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
    coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
  };
  const cached = snapshotFor(stayed, '2026-07-30T09:55:00.000Z');
  const harness = createHarness({
    active: stayed,
    snapshots: [cached],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
  });
  await harness.controller.initialize();

  await harness.controller.onForeground();
  await settle();

  assert.equal(harness.calls.lookups, 1);
  assert.equal(harness.calls.provider, 0);
  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, cached.fetchedAt);
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');

  const failing = createHarness({
    active: stayed,
    snapshots: [cached],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    locationResult: { kind: 'lookup-failed' },
  });
  await failing.controller.initialize();

  await failing.controller.onForeground();
  await settle();

  assert.equal(failing.controller.getSnapshot().locationFlow, 'idle');
  assert.equal(failing.controller.getSnapshot().activeLocation.locationKey, stayed.locationKey);
  assert.equal(failing.controller.getSnapshot().snapshot.fetchedAt, cached.fetchedAt);
});

test('foreground keeps the stored locality name when reverse geocoding returns no name', async () => {
  const stayed = {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
    displayName: 'Kadikoy', coordinates: { latitudeE2: 4101, longitudeE2: 2898 },
    timeZone: 'Europe/Istanbul',
  };
  const cached = snapshotFor(stayed, '2026-07-30T09:55:00.000Z');
  const harness = createHarness({
    active: stayed,
    snapshots: [cached],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    locationResult: { kind: 'success', location: { ...stayed, displayName: null } },
  });
  await harness.controller.initialize();
  let writes = 0;
  harness.repository.setActiveLocation = async () => { writes += 1; };
  const states = [];
  harness.controller.subscribe(() => states.push(harness.controller.getSnapshot()));

  await harness.controller.onForeground();

  assert.equal((await harness.repository.getActiveLocation()).displayName, 'Kadikoy');
  assert.equal(harness.controller.getSnapshot().activeLocation.displayName, 'Kadikoy');
  assert.equal(writes, 0);
  assert.ok(states.every((state) => !state.isSelectingLocation));
});

test('foreground re-persists a different resolved locality name without invalidating the cached snapshot', async () => {
  const stayed = {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
    displayName: 'Kadikoy', coordinates: { latitudeE2: 4101, longitudeE2: 2898 },
    timeZone: 'Europe/Istanbul',
  };
  const cached = snapshotFor(stayed, '2026-07-30T09:55:00.000Z');
  const harness = createHarness({
    active: stayed,
    snapshots: [cached],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    locationResult: {
      kind: 'success',
      location: { ...stayed, displayName: 'Istanbul' },
    },
  });
  await harness.controller.initialize();

  await harness.controller.onForeground();

  assert.equal((await harness.repository.getActiveLocation()).displayName, 'Istanbul');
  assert.equal(harness.controller.getSnapshot().activeLocation.displayName, 'Istanbul');
  assert.equal(harness.controller.getSnapshot().snapshot, cached);
  assert.equal(harness.calls.provider, 0);
});

test('foreground stores a changed accuracy in place, keeping the locality name and the cached snapshot', async () => {
  const stayed = {
    source: 'device', accuracy: 'full', locationKey: 'device:4101:2898',
    displayName: 'Kadikoy', coordinates: { latitudeE2: 4101, longitudeE2: 2898 },
    timeZone: 'Europe/Istanbul',
  };
  const cached = snapshotFor(stayed, '2026-07-30T09:55:00.000Z');
  const harness = createHarness({
    active: stayed,
    snapshots: [cached],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    locationResult: {
      kind: 'success',
      location: { ...stayed, accuracy: 'approximate', displayName: null },
    },
  });
  await harness.controller.initialize();

  await harness.controller.onForeground();

  const stored = await harness.repository.getActiveLocation();
  assert.equal(stored.accuracy, 'approximate');
  assert.equal(stored.displayName, 'Kadikoy');
  assert.equal(harness.controller.getSnapshot().activeLocation.accuracy, 'approximate');
  assert.equal(harness.controller.getSnapshot().activeLocation.displayName, 'Kadikoy');
  assert.equal(harness.controller.getSnapshot().snapshot, cached);
  assert.equal(harness.calls.provider, 0);
});

test('a manual pick still saving when the foreground lookup lands wins over the moved device', async () => {
  const harness = createHarness({
    active: travelledFrom,
    snapshots: [snapshotFor(travelledFrom, '2026-07-30T09:55:00.000Z')],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
  });
  await harness.controller.initialize();
  const moved = await harness.deviceLocation.getCurrentLocation();
  let resolveLookup;
  harness.deviceLocation.getCurrentLocation = () => new Promise((resolve) => { resolveLookup = resolve; });
  // Writes queue as the device's exclusive transactions do; the first one, the manual pick,
  // is held until the lookup has answered.
  const write = harness.repository.setActiveLocation;
  let releaseManual;
  const manualHeld = new Promise((resolve) => { releaseManual = resolve; });
  let tail = manualHeld;
  harness.repository.setActiveLocation = (profile, location) => {
    const result = tail.then(() => write(profile, location));
    tail = result.catch(() => undefined);
    return result;
  };

  const foreground = harness.controller.onForeground();
  await settle();
  const picking = harness.controller.selectManualLocation('sample.istanbul');
  resolveLookup(moved);
  await settle();
  releaseManual();
  await Promise.all([foreground, picking]);
  await settle();

  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, 'manual:sample.istanbul');
  assert.equal((await harness.repository.getActiveLocation()).locationKey, 'manual:sample.istanbul');
});

test('only a return from the background is a foreground event, so a permission alert looks up once', async () => {
  const { AppState } = await import('react-native');
  const { subscribeToForeground } = await import('./application/weather-application-provider.tsx');
  const handlers = new Set();
  const addEventListener = AppState.addEventListener;
  AppState.addEventListener = (_event, handler) => {
    handlers.add(handler);
    return { remove: () => handlers.delete(handler) };
  };
  const change = (next) => handlers.forEach((handler) => handler(next));
  try {
    let foregrounds = 0;
    const unsubscribe = subscribeToForeground(() => { foregrounds += 1; });
    change('inactive');
    change('active');
    assert.equal(foregrounds, 0);
    change('inactive');
    change('background');
    change('active');
    assert.equal(foregrounds, 1);
    unsubscribe();
    assert.equal(handlers.size, 0);

    const harness = createHarness({
      active: travelledFrom,
      snapshots: [snapshotFor(travelledFrom, '2026-07-30T09:55:00.000Z')],
    });
    let permission = { kind: 'undetermined' };
    harness.deviceLocation.getPermissionState = async () => permission;
    harness.deviceLocation.requestForegroundPermission = async () => {
      // The system alert makes the app inactive and gives the screen back on an answer.
      change('inactive');
      permission = { kind: 'granted', accuracy: 'approximate' };
      change('active');
      return permission;
    };
    await harness.controller.initialize();
    const stop = subscribeToForeground(() => void harness.controller.onForeground());
    await harness.controller.beginDeviceLocationSelection();
    await settle();
    stop();
    assert.equal(harness.calls.lookups, 1);
  } finally {
    AppState.addEventListener = addEventListener;
  }
});

/** A provider whose fetches each wait until the test answers them, oldest first. */
function heldProvider() {
  const pending = [];
  return {
    pending,
    fetchSnapshot: (location) => new Promise((resolve, reject) => { pending.push({ location, resolve, reject }); }),
  };
}

test('a stale foreground refresh starts at once, without waiting for the device location fix', async () => {
  let clock = '2026-07-30T10:00:00.000Z';
  const stayed = {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
    coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
  };
  const provider = heldProvider();
  const harness = createHarness({
    active: stayed, snapshots: [snapshotFor(stayed, '2026-07-30T09:55:00.000Z')], now: () => clock,
    permissionState: { kind: 'granted', accuracy: 'approximate' }, provider,
  });
  await harness.controller.initialize();
  clock = '2026-07-30T13:00:00.000Z';
  let answerLookup;
  harness.deviceLocation.getCurrentLocation = () => new Promise((resolve) => { answerLookup = resolve; });

  const foreground = harness.controller.onForeground();
  await settle();

  assert.equal(provider.pending.length, 1);
  assert.equal(harness.controller.getSnapshot().isRefreshing, true);
  answerLookup({ kind: 'success', location: stayed });
  provider.pending[0].resolve(providedFor(stayed, clock, 21));
  await foreground;
  await settle();

  assert.equal(harness.calls.provider, 1);
  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, clock);
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');
});

test('a move found after the stale refresh started shows the new place, and the old place\'s late answer does not replace it', async () => {
  let clock = '2026-07-30T10:00:00.000Z';
  const provider = heldProvider();
  const harness = createHarness({
    active: travelledFrom, snapshots: [snapshotFor(travelledFrom, '2026-07-30T09:55:00.000Z')], now: () => clock,
    permissionState: { kind: 'granted', accuracy: 'approximate' }, provider,
  });
  await harness.controller.initialize();
  clock = '2026-07-30T13:00:00.000Z';
  const moved = await harness.deviceLocation.getCurrentLocation();
  let answerLookup;
  harness.deviceLocation.getCurrentLocation = () => new Promise((resolve) => { answerLookup = resolve; });

  const foreground = harness.controller.onForeground();
  await settle();
  assert.deepEqual(provider.pending.map(({ location }) => location.locationKey), [travelledFrom.locationKey]);
  answerLookup(moved);
  await settle();

  assert.deepEqual(provider.pending.map(({ location }) => location.locationKey), [travelledFrom.locationKey, 'device:4101:2898']);
  provider.pending[1].resolve(providedFor(provider.pending[1].location, clock, 25));
  await settle();
  provider.pending[0].resolve(providedFor(travelledFrom, clock, 12));
  await foreground;
  await settle();

  const state = harness.controller.getSnapshot();
  assert.equal(state.activeLocation.locationKey, 'device:4101:2898');
  assert.equal(state.snapshot.locationKey, 'device:4101:2898');
  assert.equal(state.snapshot.current.temperatureCelsius, 25);
  assert.equal(state.freshness, 'fresh');
});

test('a renamed place whose refresh lands while the selection reads its cache keeps the newer weather and fetches once', async () => {
  let clock = '2026-07-30T10:00:00.000Z';
  const stayed = {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898', displayName: 'Kadikoy',
    coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
  };
  const provider = heldProvider();
  const harness = createHarness({
    active: stayed, snapshots: [snapshotFor(stayed, '2026-07-30T09:55:00.000Z')], now: () => clock,
    permissionState: { kind: 'granted', accuracy: 'approximate' }, provider,
    locationResult: { kind: 'success', location: { ...stayed, displayName: 'Istanbul' } },
  });
  await harness.controller.initialize();
  clock = '2026-07-30T13:00:00.000Z';
  // The selection's read returns what the store held when it started, after the refresh saved.
  const read = harness.repository.getSnapshot.bind(harness.repository);
  let releaseRead = null;
  harness.repository.getSnapshot = async (...args) => {
    const held = await read(...args);
    if (harness.controller.getSnapshot().activeLocation.displayName !== 'Istanbul') return held;
    await new Promise((resolve) => { releaseRead = resolve; });
    return held;
  };

  const foreground = harness.controller.onForeground();
  await settle();
  assert.equal(provider.pending.length, 1);
  provider.pending[0].resolve(providedFor(stayed, clock, 21));
  await settle();
  releaseRead?.();
  await foreground;
  await settle();

  const state = harness.controller.getSnapshot();
  assert.equal(state.activeLocation.displayName, 'Istanbul');
  assert.equal(state.snapshot.fetchedAt, clock);
  assert.equal(state.freshness, 'fresh');
  assert.equal(harness.calls.provider, 1);
});

test('a manual location is never re-acquired on foreground', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:55:00.000Z')],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
  });
  await harness.controller.initialize();

  await harness.controller.onForeground();

  assert.equal(harness.calls.lookups, 0);
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, istanbul.locationKey);
});

test('foreground adopts a fresh snapshot the background task stored instead of fetching', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  let clock = '2026-07-30T10:00:00.000Z';
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:55:00.000Z')],
    now: () => clock,
    permissionState: { kind: 'granted', accuracy: 'approximate' },
  });
  await harness.controller.initialize();
  await settle();
  assert.equal(harness.calls.provider, 0);

  clock = '2026-07-30T13:00:00.000Z';
  const stored = snapshotFor(istanbul, '2026-07-30T12:55:00.000Z', 21);
  harness.byKey.set(stored.locationKey, stored);

  await harness.controller.onForeground();
  await settle();

  assert.equal(harness.calls.provider, 0);
  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, stored.fetchedAt);
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');
});

// Holds every stored-snapshot read until the test releases it, oldest first.
function deferSnapshotReads(repository) {
  const pending = [];
  const read = repository.getSnapshot.bind(repository);
  repository.getSnapshot = (...args) => new Promise((resolve, reject) => {
    pending.push(() => read(...args).then(resolve, reject));
  });
  return async () => {
    pending.shift()();
    await settle();
  };
}

test('a revalidation finishing its stored read late never clears a refresh another one started', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  let now = '2026-07-30T10:00:00.000Z';
  let resolveFetch;
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:45:00.000Z')],
    now: () => now,
    provider: { fetchSnapshot: (location) => new Promise((resolve) => {
      resolveFetch = () => resolve(providedFor(location, now, 18));
    }) },
  });
  await harness.controller.initialize();
  const releaseRead = deferSnapshotReads(harness.repository);

  now = '2026-07-30T10:16:00.000Z';
  const first = harness.controller.revalidateFreshness();
  const second = harness.controller.revalidateFreshness();
  await releaseRead();
  assert.equal(harness.controller.getSnapshot().isRefreshing, true);
  await releaseRead();
  assert.equal(harness.controller.getSnapshot().isRefreshing, true);
  assert.equal(harness.calls.provider, 1);

  resolveFetch();
  await Promise.all([first, second]);
  assert.equal(harness.controller.getSnapshot().isRefreshing, false);
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');
});

test('a permission answer given while a revalidation reads the store survives it', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  let now = '2026-07-30T10:00:00.000Z';
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:45:00.000Z')],
    now: () => now,
    requestedPermission: { kind: 'denied', canRequestAgain: true },
  });
  await harness.controller.initialize();
  const releaseRead = deferSnapshotReads(harness.repository);

  now = '2026-07-30T10:16:00.000Z';
  const revalidation = harness.controller.revalidateFreshness();
  await harness.controller.beginDeviceLocationSelection();
  assert.equal(harness.controller.getSnapshot().permission.kind, 'denied');
  await releaseRead();
  await revalidation;

  assert.equal(harness.controller.getSnapshot().permission.kind, 'denied');
  assert.equal(harness.controller.getSnapshot().locationFlow, 'denied-requestable');
});

test('adopting a fresh stored snapshot clears the last refresh failure', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  let now = '2026-07-30T10:00:00.000Z';
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:00:00.000Z')],
    now: () => now,
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
  });
  await harness.controller.initialize();
  await settle();
  assert.equal(harness.controller.getSnapshot().refreshFailure, 'offline');

  now = '2026-07-30T10:10:00.000Z';
  const stored = snapshotFor(istanbul, '2026-07-30T10:05:00.000Z', 21);
  harness.byKey.set(stored.locationKey, stored);
  await harness.controller.revalidateFreshness();

  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, stored.fetchedAt);
  assert.equal(harness.controller.getSnapshot().refreshFailure, null);
});

test('revalidateFreshness republishes freshness on focus and starts the stale refresh once', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const cached = snapshotFor(istanbul, '2026-07-30T09:45:00.000Z');
  let now = '2026-07-30T10:00:00.000Z';
  const harness = createHarness({ active: istanbul, snapshots: [cached], now: () => now });
  await harness.controller.initialize();
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');
  assert.equal(harness.calls.provider, 0);

  now = '2026-07-30T10:16:00.000Z';
  await Promise.all([
    harness.controller.revalidateFreshness(),
    harness.controller.revalidateFreshness(),
  ]);
  await settle();

  assert.equal(harness.calls.provider, 1);
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');
  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, now);
});

test('revalidateFreshness publishes nothing when neither the snapshot nor its freshness moved', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const harness = createHarness({
    active: istanbul, snapshots: [snapshotFor(istanbul, '2026-07-30T09:45:00.000Z')],
  });
  await harness.controller.initialize();
  const published = harness.controller.getSnapshot();
  let notifications = 0;
  harness.controller.subscribe(() => { notifications += 1; });

  await harness.controller.revalidateFreshness();
  await harness.controller.revalidateFreshness();

  assert.equal(notifications, 0);
  assert.equal(harness.controller.getSnapshot(), published);
});

test('fresh cache is immediate, while stale bootstrap deduplicates refresh and keeps cache on failure', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const fresh = snapshotFor(istanbul, '2026-07-30T09:45:00.000Z');
  const freshHarness = createHarness({ active: istanbul, snapshots: [fresh] });
  await freshHarness.controller.initialize();
  assert.equal(freshHarness.controller.getSnapshot().freshness, 'fresh');
  assert.equal(freshHarness.calls.provider, 0);

  let rejectRequest;
  const deferredFailure = new Promise((_resolve, reject) => { rejectRequest = reject; });
  const stale = snapshotFor(istanbul, '2026-07-30T09:29:59.999Z');
  const staleHarness = createHarness({
    active: istanbul,
    snapshots: [stale],
    provider: { fetchSnapshot: async () => deferredFailure },
  });
  await staleHarness.controller.initialize();
  const first = staleHarness.controller.refresh();
  const second = staleHarness.controller.onForeground();
  assert.equal(staleHarness.calls.provider, 1);
  rejectRequest(new Error('offline'));
  await Promise.all([first, second]);
  assert.equal(staleHarness.controller.getSnapshot().snapshot.fetchedAt, stale.fetchedAt);
  assert.equal(staleHarness.controller.getSnapshot().freshness, 'stale');
  assert.equal(staleHarness.controller.getSnapshot().refreshFailure, 'unavailable');
});

test('foreground publishes newly stale freshness before a failed refresh', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const cached = snapshotFor(istanbul, '2026-07-30T09:30:00.000Z');
  let now = '2026-07-30T10:00:00.000Z';
  const harness = createHarness({
    active: istanbul,
    snapshots: [cached],
    now: () => now,
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
  });
  await harness.controller.initialize();
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');

  now = '2026-07-30T10:00:00.001Z';
  await harness.controller.onForeground();
  assert.equal(harness.controller.getSnapshot().freshness, 'stale');
  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, cached.fetchedAt);
});

test('reselecting the active location preserves its snapshot when the cache read fails', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const cached = snapshotFor(istanbul, '2026-07-30T09:45:00.000Z');
  const harness = createHarness({ active: istanbul, snapshots: [cached] });
  await harness.controller.initialize();
  harness.repository.getSnapshot = async () => { throw new Error('snapshot read failed'); };

  await harness.controller.selectManualLocation('sample.istanbul');
  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, cached.fetchedAt);
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');
});

test('changing location keeps the previous location snapshot while its fetch runs after a cache read failure', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const london = getManualLocation('sample.london');
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:45:00.000Z')],
  });
  await harness.controller.initialize();
  harness.repository.getSnapshot = async () => { throw new Error('snapshot read failed'); };

  await harness.controller.selectManualLocation('sample.london');
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, london.locationKey);
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, istanbul.locationKey);
  assert.equal(harness.controller.getSnapshot().freshness, 'stale');
  assert.equal(harness.controller.getSnapshot().refreshFailure, null);
  assert.equal(harness.controller.getSnapshot().isRefreshing, true);
});

test('a revalidation while the new location loads keeps the retained snapshot stale', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const london = getManualLocation('sample.london');
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:45:00.000Z')],
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
  });
  await harness.controller.initialize();
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');

  await harness.controller.selectManualLocation('sample.london');
  await settle();
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, london.locationKey);
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, istanbul.locationKey);
  assert.equal(harness.controller.getSnapshot().freshness, 'stale');
  assert.equal(harness.calls.provider, 1);

  // The retained snapshot's own timestamp is still inside the window, but it describes
  // the previous location, so revalidating must not call London fresh and skip its fetch.
  await harness.controller.revalidateFreshness();
  await settle();
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, istanbul.locationKey);
  assert.equal(harness.controller.getSnapshot().freshness, 'stale');
  assert.equal(harness.controller.getSnapshot().refreshFailure, 'offline');
  assert.equal(harness.calls.provider, 2);
});

test('manual refresh bypasses freshness and an old request cannot replace a newly active location', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const ankara = getManualLocation('sample.ankara');
  let resolveIstanbul;
  const oldRequest = new Promise((resolve) => { resolveIstanbul = resolve; });
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:50:00.000Z')],
    now: '2026-07-30T10:05:00.000Z',
    provider: {
      fetchSnapshot: (location) => location.locationKey === istanbul.locationKey
        ? oldRequest
        : Promise.resolve(providedFor(location, '2026-07-30T10:01:00.000Z', 12)),
    },
  });
  await harness.controller.initialize();
  const forced = harness.controller.refresh();
  await harness.controller.selectManualLocation('sample.ankara');
  await settle();
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, ankara.locationKey);
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, ankara.locationKey);
  resolveIstanbul(providedFor(istanbul, '2026-07-30T10:02:00.000Z', 20));
  await forced;
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, ankara.locationKey);
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, ankara.locationKey);
  assert.equal(harness.byKey.get(istanbul.locationKey).current.temperatureCelsius, 20);
});

test('a committed location remains active and fetches when its follow-up cache read fails', async () => {
  const london = getManualLocation('sample.london');
  const harness = createHarness({ snapshotReadFailureFor: london.locationKey });
  await harness.controller.initialize();
  await harness.controller.selectManualLocation('sample.london');
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, london.locationKey);
  assert.equal(harness.controller.getSnapshot().snapshot, null);
  assert.equal(harness.controller.getSnapshot().refreshFailure, null);
  assert.equal(harness.controller.getSnapshot().isRefreshing, true);
  assert.equal(harness.controller.getSnapshot().locationFlow, 'idle');
});

test('requestable and permanent denial, services failure, and Settings remain explicit', async () => {
  const requestable = createHarness({ requestedPermission: { kind: 'denied', canRequestAgain: true } });
  await requestable.controller.initialize();
  await requestable.controller.beginDeviceLocationSelection();
  assert.equal(requestable.calls.permissionRequests, 1);
  assert.equal(requestable.controller.getSnapshot().locationFlow, 'denied-requestable');

  // Where the platform still lets the app ask after a denial, the tap asks again.
  const askAgain = createHarness({
    permissionState: { kind: 'denied', canRequestAgain: true },
    requestedPermission: { kind: 'granted', accuracy: 'full' },
  });
  await askAgain.controller.initialize();
  await askAgain.controller.beginDeviceLocationSelection();
  assert.equal(askAgain.calls.permissionRequests, 1);
  assert.equal(askAgain.controller.getSnapshot().activeLocation.source, 'device');

  const permanent = createHarness({ permissionState: { kind: 'denied', canRequestAgain: false } });
  await permanent.controller.initialize();
  await permanent.controller.beginDeviceLocationSelection();
  assert.equal(permanent.controller.getSnapshot().locationFlow, 'denied-permanent');
  assert.equal(permanent.calls.permissionRequests, 0);
  const trip = permanent.controller.openApplicationSettings();
  await settle();
  assert.equal(permanent.calls.settings, 1);
  // Back without granting anything: the trip ends and nothing is looked up.
  await permanent.controller.onForeground();
  await trip;
  assert.equal(permanent.calls.lookups, 0);
  assert.equal(permanent.controller.getSnapshot().locationFlow, 'denied-permanent');

  const services = createHarness({
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    locationResult: { kind: 'services-unavailable' },
  });
  await services.controller.initialize();
  await services.controller.beginDeviceLocationSelection();
  assert.equal(services.controller.getSnapshot().locationFlow, 'services-unavailable');
});

function permanentlyDenied() {
  const harness = createHarness({ permissionState: { kind: 'denied', canRequestAgain: false } });
  let permission = { kind: 'denied', canRequestAgain: false };
  harness.deviceLocation.getPermissionState = async () => permission;
  return { ...harness, grant: () => { permission = { kind: 'granted', accuracy: 'full' }; } };
}

test('access granted in Settings from the denial card finds the device location on return, once', async () => {
  const harness = permanentlyDenied();
  await harness.controller.initialize();
  await harness.controller.beginDeviceLocationSelection();
  let tripEnded = false;
  const trip = harness.controller.openApplicationSettings().then(() => { tripEnded = true; });
  await settle();
  assert.equal(tripEnded, false);
  harness.grant();
  await harness.controller.onForeground();
  await trip;
  assert.equal(harness.calls.lookups, 1);
  assert.equal(harness.calls.permissionRequests, 0);
  assert.equal(harness.controller.getSnapshot().activeLocation.source, 'device');
  assert.equal(harness.controller.getSnapshot().locationFlow, 'idle');
});

test('a plain foreground with access granted looks nothing up for a person who never went to Settings', async () => {
  const harness = permanentlyDenied();
  await harness.controller.initialize();
  await harness.controller.beginDeviceLocationSelection();
  harness.grant();
  await harness.controller.onForeground();
  assert.equal(harness.calls.lookups, 0);
  assert.equal(harness.controller.getSnapshot().activeLocation, null);
});

test('a Settings trip ended by a manual pick, a dismissal or a return without access finds nothing later', async () => {
  const picked = permanentlyDenied();
  await picked.controller.initialize();
  await picked.controller.beginDeviceLocationSelection();
  const pickedTrip = picked.controller.openApplicationSettings();
  await settle();
  await picked.controller.selectPlaceSearchResult(searchedPlace);
  await pickedTrip;
  picked.grant();
  await picked.controller.onForeground();
  assert.equal(picked.calls.lookups, 0);
  assert.equal(picked.controller.getSnapshot().activeLocation.source, 'manual');

  const dismissed = permanentlyDenied();
  await dismissed.controller.initialize();
  await dismissed.controller.beginDeviceLocationSelection();
  const dismissedTrip = dismissed.controller.openApplicationSettings();
  await settle();
  dismissed.controller.dismissLocationFlow();
  await dismissedTrip;
  dismissed.grant();
  await dismissed.controller.onForeground();
  assert.equal(dismissed.calls.lookups, 0);

  const returned = permanentlyDenied();
  await returned.controller.initialize();
  await returned.controller.beginDeviceLocationSelection();
  const returnedTrip = returned.controller.openApplicationSettings();
  await settle();
  await returned.controller.onForeground();
  await returnedTrip;
  returned.grant();
  await returned.controller.onForeground();
  assert.equal(returned.calls.lookups, 0);
});

test('a manual pick made while the return reads the permission wins over the Settings trip', async () => {
  const harness = permanentlyDenied();
  await harness.controller.initialize();
  await harness.controller.beginDeviceLocationSelection();
  const trip = harness.controller.openApplicationSettings();
  await settle();
  harness.grant();
  const foreground = harness.controller.onForeground();
  await harness.controller.selectPlaceSearchResult(searchedPlace);
  await Promise.all([foreground, trip]);
  assert.equal(harness.calls.lookups, 0);
  assert.equal(harness.controller.getSnapshot().activeLocation.source, 'manual');
});

test('a reasonably future provider timestamp is treated as fresh clock skew and persisted as received', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  // Three minutes ahead of the harness clock, inside the skew budget, so it is read as
  // skew and stored as received instead of being rejected as an invalid timestamp.
  const future = providedFor(istanbul, '2026-07-30T10:03:00.000Z');
  const harness = createHarness({
    active: istanbul,
    provider: { fetchSnapshot: async () => future },
  });
  await harness.controller.initialize();
  await settle();
  assert.equal(harness.controller.getSnapshot().snapshot.fetchedAt, future.fetchedAt);
  assert.equal(harness.controller.getSnapshot().freshness, 'fresh');
  assert.equal(harness.controller.getSnapshot().refreshFailure, null);
  assert.equal(harness.byKey.get(istanbul.locationKey).fetchedAt, future.fetchedAt);
  assert.equal(harness.calls.provider, 1);
});

test('offline start after the clock moves back keeps cached weather and attempts one refresh', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const cached = snapshotFor(istanbul, '2026-07-30T10:10:00.000Z');
  const harness = createHarness({ active: istanbul, snapshots: [cached],
    now: '2026-07-30T10:00:00.000Z',
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } } });
  await harness.controller.initialize();
  await settle();
  const state = harness.controller.getSnapshot();
  assert.equal(state.snapshot.fetchedAt, cached.fetchedAt);
  assert.equal(state.freshness, 'stale');
  assert.equal(state.refreshFailure, 'offline');
  assert.equal(harness.calls.provider, 1);
});

test('selecting a place whose cache is ahead of a moved-back clock keeps that cache as stale', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const london = getManualLocation('sample.london');
  const skewed = snapshotFor(london, '2026-07-30T10:10:00.000Z');
  const harness = createHarness({ active: istanbul, snapshots: [skewed],
    now: '2026-07-30T10:00:00.000Z',
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } } });
  await harness.controller.initialize();
  await settle();
  await harness.controller.selectManualLocation('sample.london');
  await settle();
  const state = harness.controller.getSnapshot();
  assert.equal(state.snapshot.locationKey, london.locationKey);
  assert.equal(state.freshness, 'stale');
  assert.equal(state.refreshFailure, 'offline');
});

test('an unparseable cache is not displayed and a no-cache failure is explicit', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const corrupt = snapshotFor(istanbul, 'not-a-timestamp');
  const harness = createHarness({
    active: istanbul,
    snapshots: [corrupt],
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
  });
  await harness.controller.initialize();
  await settle();
  assert.equal(harness.controller.getSnapshot().snapshot, null);
  assert.equal(harness.controller.getSnapshot().refreshFailure, 'offline');
});

test('a network failure with no cached snapshot is offline and preserves the active location', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const harness = createHarness({
    active: istanbul,
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
  });

  await harness.controller.initialize();
  await settle();
  assert.equal(harness.controller.getSnapshot().snapshot, null);
  assert.equal(harness.controller.getSnapshot().refreshFailure, 'offline');
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, istanbul.locationKey);
});

test('provider failures preserve a cached stale snapshot and active location for both outcomes', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const stale = snapshotFor(istanbul, '2026-07-30T09:29:59.999Z');
  const cases = [
    ['network', 'offline'],
    ['service', 'unavailable'],
    ['invalid-response', 'unavailable'],
    ['rate-limited', 'rate-limited'],
  ];

  for (const [providerFailure, refreshFailure] of cases) {
    const harness = createHarness({
      active: istanbul,
      snapshots: [stale],
      provider: {
        fetchSnapshot: async () => { throw new WeatherProviderError(providerFailure); },
      },
    });
    await harness.controller.initialize();
    await settle();
    const state = harness.controller.getSnapshot();
    assert.equal(state.activeLocation.locationKey, istanbul.locationKey);
    assert.equal(state.snapshot.fetchedAt, stale.fetchedAt);
    assert.equal(state.freshness, 'stale');
    assert.equal(state.refreshFailure, refreshFailure);
  }

  // Weather cannot produce the shared 'unknown' category: a throw that is not a provider
  // error is a repository or invariant failure, which stays 'unavailable'.
  const unclassified = createHarness({
    active: istanbul,
    snapshots: [stale],
    provider: { fetchSnapshot: async () => { throw new Error('not a provider error'); } },
  });
  await unclassified.controller.initialize();
  await settle();
  assert.equal(unclassified.controller.getSnapshot().refreshFailure, 'unavailable');
});

test('a cacheless service failure is unavailable and retry clears only after success', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const outcomes = [
    new WeatherProviderError('service'),
    new WeatherProviderError('network'),
    providedFor(istanbul, '2026-07-30T10:00:00.000Z', 17),
  ];
  const harness = createHarness({
    active: istanbul,
    provider: {
      async fetchSnapshot() {
        const outcome = outcomes.shift();
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    },
  });

  await harness.controller.initialize();
  await settle();
  assert.equal(harness.controller.getSnapshot().refreshFailure, 'unavailable');
  assert.equal(harness.controller.getSnapshot().snapshot, null);
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, istanbul.locationKey);

  await harness.controller.refresh();
  assert.equal(harness.controller.getSnapshot().refreshFailure, 'offline');
  assert.equal(harness.controller.getSnapshot().snapshot, null);
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, istanbul.locationKey);

  await harness.controller.refresh();
  assert.equal(harness.controller.getSnapshot().refreshFailure, null);
  assert.equal(harness.controller.getSnapshot().snapshot.current.temperatureCelsius, 17);
  assert.equal(harness.controller.getSnapshot().activeLocation.locationKey, istanbul.locationKey);
});

test('deterministic fake supports delay, failure, hourly data, and later refresh times', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  let now = '2026-07-30T10:00:00.000Z';
  let delayed = 0;
  const provider = new DeterministicFakeWeatherProvider({
    now: () => now,
    delay: async () => { delayed += 1; },
    scenarios: { [istanbul.locationKey]: ['delayed-success', 'success', 'failure'] },
  });
  const first = await provider.fetchSnapshot(istanbul);
  assert.equal(delayed, 1);
  assert.equal(first.hourly.length, 37);
  assert.equal(first.hourly.at(-1).forecastAt, '2026-07-31T21:00:00.000Z');
  assert.equal(first.origin.kind, 'sample');
  now = '2026-07-30T10:05:00.000Z';
  const second = await provider.fetchSnapshot(istanbul);
  assert.equal(second.fetchedAt, now);
  await assert.rejects(() => provider.fetchSnapshot(istanbul));
});

test('weather_refreshed reports each trigger and condition on success', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const captured = [];
  const harness = createHarness({
    active: istanbul,
    captureAnalyticsEvent: (name, properties) => captured.push({ name, properties }),
  });
  await harness.controller.initialize();
  await settle();
  assert.deepEqual(captured, [{
    name: 'weather_refreshed',
    properties: {
      schema_version: 6,
      trigger_method: 'automatic_no_cache',
      result: 'success',
      condition_category: 'clear',
    },
  }]);

  captured.length = 0;
  await harness.controller.refresh();
  assert.deepEqual(captured, [{
    name: 'weather_refreshed',
    properties: {
      schema_version: 6,
      trigger_method: 'manual',
      result: 'success',
      condition_category: 'clear',
    },
  }]);
});

test('weather_refreshed reports automatic_stale on foreground and location_changed on selection, and a coalesced duplicate emits once', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const stale = snapshotFor(istanbul, '2026-07-30T09:00:00.000Z');
  const captured = [];
  const harness = createHarness({
    active: istanbul,
    snapshots: [stale],
    captureAnalyticsEvent: (name, properties) => captured.push({ name, properties }),
  });
  await harness.controller.initialize();
  await settle();
  assert.equal(captured.length, 1);
  assert.equal(captured[0].properties.trigger_method, 'automatic_stale');

  captured.length = 0;
  const [first, second] = [harness.controller.refresh(), harness.controller.onForeground()];
  await Promise.all([first, second]);
  // The two calls coalesce into the single in-flight `refreshOnce`, so only the first
  // caller's trigger is reported, once.
  assert.equal(captured.length, 1);
  assert.equal(captured[0].properties.trigger_method, 'manual');

  captured.length = 0;
  const london = getManualLocation('sample.london');
  await harness.controller.selectManualLocation(london.catalogId);
  await settle();
  assert.equal(captured.length, 1);
  assert.equal(captured[0].properties.trigger_method, 'location_changed');
});

test('weather_refreshed reports automatic_stale when a selection keeps the same place', async () => {
  let clock = '2026-07-30T10:00:00.000Z';
  const stayed = {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
    displayName: 'Kadikoy', coordinates: { latitudeE2: 4101, longitudeE2: 2898 },
    timeZone: 'Europe/Istanbul',
  };
  const captured = [];
  const renamed = createHarness({
    active: stayed,
    snapshots: [snapshotFor(stayed, '2026-07-30T09:55:00.000Z')],
    now: () => clock,
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    locationResult: { kind: 'success', location: { ...stayed, displayName: 'Istanbul' } },
    captureAnalyticsEvent: (name, properties) => captured.push({ name, properties }),
  });
  await renamed.controller.initialize();
  clock = '2026-07-30T10:40:00.000Z';
  await renamed.controller.onForeground();
  await settle();
  assert.equal(renamed.controller.getSnapshot().activeLocation.displayName, 'Istanbul');
  assert.deepEqual(captured.map(({ properties }) => properties.trigger_method), ['automatic_stale']);

  captured.length = 0;
  clock = '2026-07-30T10:00:00.000Z';
  const istanbul = getManualLocation('sample.istanbul');
  const repicked = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:55:00.000Z')],
    now: () => clock,
    captureAnalyticsEvent: (name, properties) => captured.push({ name, properties }),
  });
  await repicked.controller.initialize();
  clock = '2026-07-30T10:40:00.000Z';
  await repicked.controller.selectManualLocation(istanbul.catalogId);
  await settle();
  assert.deepEqual(captured.map(({ properties }) => properties.trigger_method), ['automatic_stale']);
});

test('weather_refreshed reports failure_no_snapshot and failure_kept_last_known', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const captured = [];
  const failingHarness = createHarness({
    active: istanbul,
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
    captureAnalyticsEvent: (name, properties) => captured.push({ name, properties }),
  });
  await failingHarness.controller.initialize();
  await settle();
  assert.deepEqual(captured, [{
    name: 'weather_refreshed',
    properties: { schema_version: 6, trigger_method: 'automatic_no_cache', result: 'failure_no_snapshot' },
  }]);

  const cached = snapshotFor(istanbul, '2026-07-30T09:00:00.000Z');
  captured.length = 0;
  const cachedHarness = createHarness({
    active: istanbul,
    snapshots: [cached],
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
    captureAnalyticsEvent: (name, properties) => captured.push({ name, properties }),
  });
  await cachedHarness.controller.initialize();
  await settle();
  assert.deepEqual(captured, [{
    name: 'weather_refreshed',
    properties: { schema_version: 6, trigger_method: 'automatic_stale', result: 'failure_kept_last_known' },
  }]);
});

test('a snapshot kept from another place is no cache for analytics when the new place fails to load', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const london = getManualLocation('sample.london');
  const captured = [];
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:55:00.000Z')],
    provider: { fetchSnapshot: async () => { throw new WeatherProviderError('network'); } },
    captureAnalyticsEvent: (name, properties) => captured.push({ name, properties }),
  });
  await harness.controller.initialize();
  await settle();
  assert.deepEqual(captured, []);

  await harness.controller.selectManualLocation(london.catalogId);
  await settle();
  // The screen still holds Istanbul's weather, but London has no last known result.
  assert.notEqual(harness.controller.getSnapshot().snapshot, null);
  assert.deepEqual(captured.map(({ properties }) => [properties.trigger_method, properties.result]), [
    ['location_changed', 'failure_no_snapshot'],
  ]);

  captured.length = 0;
  await harness.controller.revalidateFreshness();
  await settle();
  assert.deepEqual(captured.map(({ properties }) => [properties.trigger_method, properties.result]), [
    ['automatic_no_cache', 'failure_no_snapshot'],
  ]);
});

test('Expo and raw coordinate details remain isolated to the device adapter', async () => {
  const [adapter, controller, screen, repository] = await Promise.all([
    readFile(new URL('./data/expo-device-location-gateway.ts', import.meta.url), 'utf8'),
    readFile(new URL('./application/weather-application-controller.ts', import.meta.url), 'utf8'),
    readFile(new URL('./presentation/weather-screen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./data/weather-repository.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(adapter, /expo-location/);
  assert.match(adapter, /Accuracy\.Low/);
  assert.match(adapter, /mayShowUserSettingsDialog: false/);
  assert.match(adapter, /reverseGeocodeAsync/);
  assert.doesNotMatch(
    `${controller}${screen}${repository}`,
    /expo-location|coords\.latitude|coords\.longitude|reverseGeocodeAsync/,
  );
  assert.doesNotMatch(`${adapter}${controller}${screen}${repository}`, /console\.(log|warn|error).*coord/i);
});

test('native config requests only localized foreground location with reduced accuracy by default', async () => {
  const [appSource, englishSource, turkishSource] = await Promise.all([
    readFile(new URL('../../../app.json', import.meta.url), 'utf8'),
    readFile(new URL('../../localization/native/en.json', import.meta.url), 'utf8'),
    readFile(new URL('../../localization/native/tr.json', import.meta.url), 'utf8'),
  ]);
  const app = JSON.parse(appSource).expo;
  const locationPlugin = app.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-location');
  assert.ok(locationPlugin);
  assert.equal(locationPlugin[1].locationAlwaysAndWhenInUsePermission, false);
  assert.equal(locationPlugin[1].locationAlwaysPermission, false);
  // Left out, the plugin writes an English prompt for the precise location the app never asks for.
  assert.equal(locationPlugin[1].locationFullAccuracyPermission, false);
  assert.equal(locationPlugin[1].isIosBackgroundLocationEnabled, false);
  assert.equal(locationPlugin[1].isAndroidBackgroundLocationEnabled, false);
  assert.equal(locationPlugin[1].isAndroidForegroundServiceEnabled, false);
  assert.equal(app.ios.infoPlist.NSLocationDefaultAccuracyReduced, true);
  for (const permission of [
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_BACKGROUND_LOCATION',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_LOCATION',
  ]) assert.ok(app.android.blockedPermissions.includes(permission));
  assert.ok(JSON.parse(englishSource).ios.NSLocationWhenInUseUsageDescription);
  assert.ok(JSON.parse(turkishSource).ios.NSLocationWhenInUseUsageDescription);
});

test('a time-zone-only move of the device location does not keep the old zone snapshot as fresh', async () => {
  const london = { ...travelledFrom, timeZone: 'Europe/London' };
  const sameCoordinatesInIstanbul = { ...london, timeZone: 'Europe/Istanbul' };
  const harness = createHarness({
    active: london,
    snapshots: [snapshotFor(london, '2026-07-30T09:55:00.000Z')],
    permissionState: { kind: 'granted', accuracy: 'approximate' },
    locationResult: { kind: 'success', location: sameCoordinatesInIstanbul },
  });
  await harness.controller.initialize();
  await harness.controller.onForeground();
  await settle();

  const state = harness.controller.getSnapshot();
  assert.equal(state.activeLocation.timeZone, 'Europe/Istanbul');
  assert.equal(state.snapshot.timeZone, 'Europe/Istanbul');
  assert.equal(harness.calls.provider, 1);
});

test('a refresh request joining a refresh already running keeps the refreshing state', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  let releaseFetch;
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:00:00.000Z')],
    provider: {
      fetchSnapshot: (location) => new Promise((resolve) => {
        releaseFetch = () => resolve(providedFor(location, '2026-07-30T10:00:00.000Z'));
      }),
    },
  });
  await harness.controller.initialize();
  assert.equal(harness.controller.getSnapshot().isRefreshing, true);

  await harness.controller.selectManualLocation('sample.istanbul');
  const pull = harness.controller.refresh();
  await settle();
  assert.equal(harness.controller.getSnapshot().isRefreshing, true);

  releaseFetch();
  await pull;
  assert.equal(harness.controller.getSnapshot().isRefreshing, false);
});

test('a snapshot read failure while selecting a place is treated as no cache and fetches the new place', async () => {
  const istanbul = getManualLocation('sample.istanbul');
  const london = getManualLocation('sample.london');
  const fetched = [];
  const harness = createHarness({
    active: istanbul,
    snapshots: [snapshotFor(istanbul, '2026-07-30T09:55:00.000Z')],
    snapshotReadFailureFor: london.locationKey,
    provider: {
      fetchSnapshot: async (location) => {
        fetched.push(location.locationKey);
        return providedFor(location, '2026-07-30T10:00:00.000Z');
      },
    },
  });
  await harness.controller.initialize();

  await harness.controller.selectManualLocation('sample.london');
  await settle();

  assert.deepEqual(fetched, [london.locationKey]);
  assert.equal(harness.controller.getSnapshot().snapshot.locationKey, london.locationKey);
  assert.equal(harness.controller.getSnapshot().refreshFailure, null);
});

test('a place picked while "Use my current location" is still finding the device wins, and the late fix is dropped', async () => {
  const harness = createHarness({ permissionState: { kind: 'granted', accuracy: 'approximate' } });
  await harness.controller.initialize();
  let answerLookup;
  harness.deviceLocation.getCurrentLocation = () => new Promise((resolve) => { answerLookup = resolve; });
  const lookup = harness.controller.beginDeviceLocationSelection();
  await settle();
  assert.equal(harness.controller.getSnapshot().isSelectingLocation, true);
  await harness.controller.selectPlaceSearchResult(searchedPlace);
  assert.equal(harness.controller.getSnapshot().activeLocation?.catalogId, searchedPlace.id);
  answerLookup({
    kind: 'success',
    location: {
      source: 'device', accuracy: 'approximate', locationKey: 'device:3998:3277',
      coordinates: { latitudeE2: 3998, longitudeE2: 3277 }, timeZone: 'Europe/Istanbul',
    },
  });
  await lookup;
  await settle();
  assert.equal(harness.controller.getSnapshot().activeLocation.catalogId, searchedPlace.id);
  assert.equal((await harness.repository.getActiveLocation()).catalogId, searchedPlace.id);
  assert.equal(harness.controller.getSnapshot().isSelectingLocation, false);
  assert.equal(harness.controller.getSnapshot().locationFlow, 'idle');
});

for (const timing of ['before the save', 'after the save', 'during a retry']) {
  test(`a failed city pick keeps the device forecast when the cache read finishes ${timing}`, async () => {
    const active = getManualLocation('sample.ankara');
    const device = snapshotFor(travelledFrom, '2026-07-30T09:55:00.000Z');
    const { controller, repository, calls } = createHarness({
      active, snapshots: [snapshotFor(active, '2026-07-30T10:00:00.000Z'), device],
      locationResult: { kind: 'success', location: travelledFrom },
    });
    await controller.initialize();
    const reading = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const read = repository.getSnapshot;
    repository.getSnapshot = async (profile, key) => {
      reading.resolve();
      await resume.promise;
      return read(profile, key);
    };
    const lookup = controller.beginDeviceLocationSelection();
    await reading.promise;
    if (timing === 'during a retry') {
      repository.setActiveLocation = async () => { throw new Error('storage failure'); };
      await controller.selectPlaceSearchResult(searchedPlace);
      assert.equal(controller.getSnapshot().locationFlow, 'selection-failed');
    }
    const save = Promise.withResolvers();
    repository.setActiveLocation = () => save.promise;
    const pick = controller.selectPlaceSearchResult(searchedPlace);
    if (timing === 'after the save') {
      save.reject(new Error('storage failure'));
      await pick;
      resume.resolve();
    } else {
      resume.resolve();
      await settle();
      assert.equal(controller.getSnapshot().selectionSource, 'manual');
      save.reject(new Error('storage failure'));
    }
    await Promise.all([lookup, pick]);
    const state = controller.getSnapshot();
    assert.equal(state.locationFlow, 'selection-failed');
    assert.equal(state.isSelectingLocation, false);
    assert.deepEqual(state.activeLocation, travelledFrom);
    assert.deepEqual(state.activeLocation, await repository.getActiveLocation());
    assert.equal(state.snapshot.locationKey, device.locationKey);
    assert.equal(state.freshness, 'fresh');
    assert.equal(calls.provider, 0);
  });
}

for (const stage of ['permission check', 'permission request', 'device save', 'device cache read']) {
  test(`a city picked during the ${stage} wins in storage and on screen`, async () => {
    const { controller, repository, deviceLocation, calls } = createHarness();
    await controller.initialize();
    const held = Promise.withResolvers();
    const granted = { kind: 'granted', accuracy: 'approximate' };
    if (stage === 'permission check') deviceLocation.getPermissionState = () => held.promise;
    if (stage === 'permission request') deviceLocation.requestForegroundPermission = () => held.promise;
    if (stage === 'device save') {
      const save = repository.setActiveLocation;
      repository.setActiveLocation = async (profile, location) => {
        if (location.source === 'device') await held.promise;
        return save(profile, location);
      };
    }
    if (stage === 'device cache read') {
      repository.getSnapshot = async (_profile, key) => {
        if (key.startsWith('device:')) await held.promise;
        return null;
      };
    }
    const lookup = controller.beginDeviceLocationSelection();
    await settle();
    assert.equal(controller.getSnapshot().isSelectingLocation, true);
    const pick = controller.selectPlaceSearchResult(searchedPlace);
    await settle();
    held.resolve(granted);
    await Promise.all([lookup, pick]);
    await settle();
    assert.equal(controller.getSnapshot().activeLocation?.catalogId, searchedPlace.id);
    assert.equal((await repository.getActiveLocation()).catalogId, searchedPlace.id);
    assert.equal(controller.getSnapshot().snapshot.locationKey, 'manual:place.745044');
    assert.equal(controller.getSnapshot().isSelectingLocation, false);
    assert.equal(calls.provider, 1);
    if (stage.startsWith('permission')) assert.equal(calls.lookups, 0);
  });
}
