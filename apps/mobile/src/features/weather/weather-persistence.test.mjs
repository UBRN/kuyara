import assert from 'node:assert/strict';
import test from 'node:test';

import {
  weatherDailyForecastMaximumEntries,
  weatherV2SuccessSchema,
} from '@kuyara/contracts';

import { WeatherApplicationController } from './application/weather-application-controller.ts';
import { getManualLocation } from './domain/manual-location-catalog.ts';
import { mapWorkerWeatherToProvidedSnapshot } from './data/worker-weather-mapper.ts';
import { LocalWeatherRepository } from './data/weather-repository.ts';
import { WeatherRepositoryError } from './domain/weather-repository.ts';
import { SqliteWeatherLocalDataSource } from './data/sqlite-weather-local-data-source.ts';
import {
  deviceLocationDisplayName,
  normalizeCoordinates,
  weatherClockSkewToleranceMilliseconds,
  weatherFreshness,
  weatherFreshnessWindowMilliseconds,
} from './domain/weather.ts';
import { latestDatabaseVersion, migrateDatabase } from '../../infrastructure/sqlite/migrations.ts';
import { NodeSqliteDatabase } from '../../../test/node-sqlite-database.mjs';

const profileId = 'profile-weather-test';
const firstId = '018f0f4d-1d45-4ae7-a8f1-796e8297d3b4';
const secondId = '118f0f4d-1d45-4ae7-a8f1-796e8297d3b4';
const thirdId = '218f0f4d-1d45-4ae7-a8f1-796e8297d3b4';
const fourthId = '318f0f4d-1d45-4ae7-a8f1-796e8297d3b4';
const fifthId = '418f0f4d-1d45-4ae7-a8f1-796e8297d3b4';

async function setup() {
  const database = new NodeSqliteDatabase();
  await migrateDatabase(database);
  await database.runAsync(
    `INSERT INTO local_profiles (
      singleton_key, id, gender, language_preference, theme_preference,
      onboarding_completed, created_at, updated_at, deleted_at
    ) VALUES (1, ?, 'woman', 'en', 'light', 1, ?, ?, NULL)`,
    [profileId, '2026-07-30T09:00:00.000Z', '2026-07-30T09:00:00.000Z'],
  );
  const dataSource = new SqliteWeatherLocalDataSource(database);
  const ids = [firstId, secondId, thirdId];
  const repository = new LocalWeatherRepository(dataSource, {
    createId: () => ids.shift() ?? firstId,
    now: () => '2026-07-30T10:00:00.000Z',
  });
  return { database, dataSource, repository };
}

function provided(location, fetchedAt, temperature = 16) {
  return {
    locationKey: location.locationKey,
    timeZone: location.timeZone,
    fetchedAt,
    origin: { kind: 'sample', sourceId: 'test-fixture' },
    current: {
      observedAt: fetchedAt,
      temperatureCelsius: temperature,
      apparentTemperatureCelsius: temperature - 1,
      condition: 'rain',
      precipitationProbability: 0.5,
      windSpeedMetersPerSecond: 4,
      humidity: 0.7,
      uvIndex: 2,
    },
    minimumTemperatureCelsius: temperature - 4,
    maximumTemperatureCelsius: temperature + 3,
    hourly: [{
      forecastAt: fetchedAt,
      temperatureCelsius: temperature,
      apparentTemperatureCelsius: temperature - 1,
      condition: 'rain',
      precipitationProbability: 0.5,
      windSpeedMetersPerSecond: 4,
      humidity: 0.7,
      uvIndex: 2,
    }],
  };
}

test('coordinates normalize before persistence, freshness has an exact 30-minute boundary, and clock skew is tolerated', () => {
  assert.deepEqual(normalizeCoordinates(41.0082, 28.9784), {
    latitudeE2: 4101,
    longitudeE2: 2898,
  });
  assert.equal(Object.is(normalizeCoordinates(-0.001, -0.001).latitudeE2, -0), false);
  const fetched = '2026-07-30T10:00:00.000Z';
  assert.equal(weatherFreshness(fetched, new Date(Date.parse(fetched) + weatherFreshnessWindowMilliseconds).toISOString()), 'fresh');
  assert.equal(weatherFreshness(fetched, new Date(Date.parse(fetched) + weatherFreshnessWindowMilliseconds + 1).toISOString()), 'stale');
  assert.equal(
    weatherFreshness(new Date(Date.parse(fetched) + weatherClockSkewToleranceMilliseconds).toISOString(), fetched),
    'fresh',
  );
  assert.equal(
    weatherFreshness(new Date(Date.parse(fetched) + weatherClockSkewToleranceMilliseconds + 1).toISOString(), fetched),
    'invalid',
  );
  // Tolerated skew extends freshness by up to the tolerance, so the budget stays small:
  // five minutes ahead reads fresh for thirty-five minutes, a whole window would be an hour.
  assert.equal(weatherClockSkewToleranceMilliseconds, 5 * 60 * 1000);
  assert.ok(weatherClockSkewToleranceMilliseconds < weatherFreshnessWindowMilliseconds);
  const ahead = (minutes) =>
    weatherFreshness(new Date(Date.parse(fetched) + minutes * 60 * 1000).toISOString(), fetched);
  assert.equal(ahead(4), 'fresh');
  assert.equal(ahead(5), 'fresh');
  assert.equal(ahead(6), 'invalid');
  assert.equal(ahead(30), 'invalid');
});

test('migration v4 enforces one active location and maps manual and device variants', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const version = await database.getFirstAsync('PRAGMA user_version');
  assert.equal(version.user_version, latestDatabaseVersion);

  const istanbul = getManualLocation('sample.istanbul');
  const manual = await repository.setActiveLocation(profileId, istanbul);
  assert.deepEqual(manual, istanbul);

  const device = await repository.setActiveLocation(profileId, {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
    coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
  });
  assert.equal(device.source, 'device');
  assert.equal(device.accuracy, 'approximate');
  const rows = await database.getAllAsync('SELECT local_profile_id, source FROM active_locations');
  assert.deepEqual(rows.map((row) => ({ ...row })), [{ local_profile_id: profileId, source: 'device' }]);
  await assert.rejects(() => database.runAsync(
    `INSERT INTO active_locations VALUES (?, 'bad', 'device', 'sample.istanbul', 0, 0, 'UTC', NULL, ?, ?, NULL)`,
    [profileId, '2026-07-30T10:00:00.000Z', '2026-07-30T10:00:00.000Z'],
  ));
});

for (const [stage, previous] of [
  ['during the write', getManualLocation('sample.london')],
  ['after commit', getManualLocation('sample.london')],
  ['after the first commit', null],
]) {
  test(`a failed city pick preserves the previous location on relaunch when it interrupts a device save ${stage}`, async (t) => {
    const { database, repository } = await setup();
    t.after(() => database.close());
    if (previous) {
      await repository.setActiveLocation(profileId, previous);
      await repository.saveSnapshot(profileId, provided(previous, '2026-07-30T09:55:00.000Z'));
      // Switching away would prune London's forecast because another one arrived later.
      await repository.saveSnapshot(profileId, provided(getManualLocation('sample.ankara'), '2026-07-30T10:00:00.000Z'));
    }
    // Before commit, rollback must work even if the store cannot accept any further city write.
    const reject = stage === 'during the write' ? "NEW.source = 'manual'" : "NEW.manual_catalog_id = 'place.745044'";
    await database.execAsync(`CREATE TRIGGER reject_city BEFORE INSERT ON active_locations
      WHEN ${reject} BEGIN SELECT RAISE(ABORT, 'save failed'); END`);
    const open = () => new WeatherApplicationController(profileId, {
      loadRepository: async () => repository,
      now: () => '2026-07-30T10:00:00.000Z',
      deviceLocation: {
        getPermissionState: async () => ({ kind: 'granted', accuracy: 'approximate' }),
        getCurrentLocation: async () => ({
          kind: 'success',
          location: {
            source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
            coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
          },
        }),
      },
    });
    const controller = open();
    await controller.initialize();
    const before = controller.getSnapshot();
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const transaction = database.withExclusiveTransactionAsync.bind(database);
    database.withExclusiveTransactionAsync = async (task) => {
      database.withExclusiveTransactionAsync = transaction;
      if (stage === 'during the write') {
        return transaction(async (db) => {
          started.resolve();
          await resume.promise;
          await task(db);
        });
      }
      await transaction(task);
      started.resolve();
      await resume.promise;
    };
    const lookup = controller.beginDeviceLocationSelection();
    await started.promise;
    const pick = controller.selectPlaceSearchResult({
      id: 'place.745044', displayName: 'İstanbul', region: 'Türkiye',
      latitudeE2: 4101, longitudeE2: 2898, timeZone: 'Europe/Istanbul',
    });
    resume.resolve();
    await Promise.all([lookup, pick]);
    const state = controller.getSnapshot();
    assert.equal(state.locationFlow, 'selection-failed');
    assert.equal(state.isSelectingLocation, false);
    assert.deepEqual(state.activeLocation, previous);
    assert.deepEqual(state.snapshot, before.snapshot);
    const reopened = open();
    await reopened.initialize();
    assert.deepEqual(reopened.getSnapshot().activeLocation, previous);
    assert.deepEqual(reopened.getSnapshot().snapshot, state.snapshot);
  });
}

test('a failed forecast restore rolls back the location change too', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const previous = await repository.setActiveLocation(profileId, getManualLocation('sample.london'));
  const cached = await repository.saveSnapshot(profileId, provided(previous, '2026-07-30T09:55:00.000Z'));
  await repository.saveSnapshot(profileId, provided(getManualLocation('sample.ankara'), '2026-07-30T09:58:00.000Z'));
  const device = await repository.setActiveLocation(profileId, {
    source: 'device', accuracy: 'approximate', locationKey: 'device:4101:2898',
    coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
  });
  const current = await repository.saveSnapshot(profileId, provided(device, '2026-07-30T10:00:00.000Z'));
  assert.equal(await repository.getSnapshot(profileId, previous.locationKey), null);
  await database.execAsync(`CREATE TRIGGER reject_hour BEFORE INSERT ON weather_hourly_entries
    BEGIN SELECT RAISE(ABORT, 'forecast save failed'); END`);

  await assert.rejects(() => repository.undoDeviceLocation(profileId, device.locationKey, previous, cached),
    (error) => error.code === 'unavailable');
  const active = await repository.getActiveLocation(profileId);
  assert.equal(active.locationKey, device.locationKey);
  assert.deepEqual(await repository.getSnapshot(profileId, active.locationKey), current);
  assert.equal(await repository.getSnapshot(profileId, previous.locationKey), null);
});

test('the device location carries the geocode locality, persists it, and stays valid without one', async (t) => {
  assert.equal(deviceLocationDisplayName('  Kadıköy  ', 'İstanbul'), 'Kadıköy');
  assert.equal(deviceLocationDisplayName(null, 'İstanbul'), 'İstanbul');
  assert.equal(deviceLocationDisplayName(null, null), null);
  assert.equal(deviceLocationDisplayName('   ', undefined), null);
  assert.equal(deviceLocationDisplayName('x'.repeat(201), null), null);

  const { database, repository } = await setup();
  t.after(() => database.close());
  const device = {
    source: 'device', accuracy: 'full', locationKey: 'device:4101:2898',
    coordinates: { latitudeE2: 4101, longitudeE2: 2898 }, timeZone: 'Europe/Istanbul',
    displayName: 'Kadıköy',
  };
  assert.deepEqual(await repository.setActiveLocation(profileId, device), device);
  const [row] = await database.getAllAsync('SELECT display_name FROM active_locations');
  assert.equal(row.display_name, 'Kadıköy');
  const reloaded = new LocalWeatherRepository(new SqliteWeatherLocalDataSource(database), {
    createId: () => secondId, now: () => '2026-07-30T11:00:00.000Z',
  });
  assert.deepEqual(await reloaded.getActiveLocation(profileId), device);

  // A lookup that resolved no name, and a row written before names existed, both read back as null.
  assert.deepEqual(
    await reloaded.setActiveLocation(profileId, { ...device, displayName: null }),
    { ...device, displayName: null },
  );
  await database.runAsync('UPDATE active_locations SET display_name = NULL');
  assert.deepEqual(await reloaded.getActiveLocation(profileId), { ...device, displayName: null });

  await assert.rejects(
    () => reloaded.setActiveLocation(profileId, { ...device, displayName: ' ' }),
    (error) => error.code === 'invalid-input',
  );
  // Migration 9's check is the second guard: a blank name cannot reach a row at all.
  await assert.rejects(() => database.runAsync("UPDATE active_locations SET display_name = ' '"));
});

test('snapshot and hourly data round-trip, remain location-bound, and retain active plus one previous', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  const ankara = getManualLocation('sample.ankara');
  const london = getManualLocation('sample.london');
  await repository.setActiveLocation(profileId, istanbul);
  const saved = await repository.saveSnapshot(profileId, provided(istanbul, '2026-07-30T10:00:00.000Z', 16));
  assert.deepEqual(Object.keys(saved.current).sort(), [
    'apparentTemperatureCelsius',
    'condition',
    'humidity',
    'observedAt',
    'precipitationProbability',
    'temperatureCelsius',
    'uvIndex',
    'windSpeedMetersPerSecond',
  ]);
  await repository.saveSnapshot(profileId, provided(ankara, '2026-07-30T11:00:00.000Z', 11));
  await repository.saveSnapshot(profileId, provided(london, '2026-07-30T12:00:00.000Z', 20));

  assert.equal((await repository.getSnapshot(profileId, istanbul.locationKey)).current.temperatureCelsius, 16);
  assert.equal(await repository.getSnapshot(profileId, ankara.locationKey), null);
  assert.equal((await repository.getSnapshot(profileId, london.locationKey)).timeZone, 'Europe/London');
  const snapshots = await database.getAllAsync('SELECT location_key FROM weather_snapshots ORDER BY location_key');
  assert.deepEqual(snapshots.map(({ location_key }) => location_key), [
    'manual:sample.istanbul', 'manual:sample.london',
  ]);
});

test('switching to a place with no snapshot yet keeps only the newest previous one', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  const ankara = getManualLocation('sample.ankara');
  const london = getManualLocation('sample.london');
  await repository.setActiveLocation(profileId, istanbul);
  await repository.saveSnapshot(profileId, provided(istanbul, '2026-07-30T10:00:00.000Z'));
  await repository.setActiveLocation(profileId, ankara);
  await repository.saveSnapshot(profileId, provided(ankara, '2026-07-30T11:00:00.000Z'));
  await repository.setActiveLocation(profileId, london);

  assert.equal(await repository.getSnapshot(profileId, istanbul.locationKey), null);
  assert.equal((await repository.getSnapshot(profileId, ankara.locationKey)).locationKey, ankara.locationKey);
  const snapshots = await database.getAllAsync('SELECT location_key FROM weather_snapshots');
  assert.deepEqual(snapshots.map(({ location_key }) => location_key), [ankara.locationKey]);
  const hourly = await database.getAllAsync('SELECT DISTINCT snapshot_id FROM weather_hourly_entries');
  assert.equal(hourly.length, 1);
});

test('concurrent foreground and background results keep the newest fetched snapshot', async (t) => {
  const { database, repository: foreground } = await setup();
  t.after(() => database.close());
  // Expo queues exclusive transactions; the synchronous Node adapter needs that queue
  // made explicit when both callers start in the same event-loop turn.
  const transaction = database.withExclusiveTransactionAsync.bind(database);
  let tail = Promise.resolve();
  database.withExclusiveTransactionAsync = (task) => {
    const result = tail.then(() => transaction(task));
    tail = result.catch(() => undefined);
    return result;
  };
  const backgroundIds = [fourthId, fifthId];
  const background = new LocalWeatherRepository(new SqliteWeatherLocalDataSource(database), {
    createId: () => backgroundIds.shift() ?? fifthId,
    now: () => '2026-07-30T12:00:00.000Z',
  });
  const location = getManualLocation('sample.istanbul');
  await foreground.setActiveLocation(profileId, location);
  const older = provided(location, '2026-07-30T10:00:00.000Z', 16);
  const newer = provided(location, '2026-07-30T11:00:00.000Z', 20);
  const first = await foreground.saveSnapshot(profileId, older);
  assert.equal(first.current.temperatureCelsius, 16);
  const second = await background.saveSnapshot(profileId, newer);
  assert.equal(second.current.temperatureCelsius, 20);
  assert.equal((await foreground.saveSnapshot(profileId, older)).id, second.id);
  assert.equal((await foreground.getSnapshot(profileId, location.locationKey)).id, second.id);

  const equal = await foreground.saveSnapshot(profileId, newer);
  assert.equal(equal.id, second.id);

  const otherLocation = getManualLocation('sample.ankara');
  await foreground.setActiveLocation(profileId, otherLocation);
  const otherForeground = new LocalWeatherRepository(new SqliteWeatherLocalDataSource(database), {
    createId: () => thirdId, now: () => '2026-07-30T12:00:00.000Z',
  });
  const simultaneous = await Promise.all([
    otherForeground.saveSnapshot(profileId, provided(otherLocation, older.fetchedAt, 16)),
    background.saveSnapshot(profileId, provided(otherLocation, newer.fetchedAt, 20)),
  ]);
  assert.equal(simultaneous[1].fetchedAt, newer.fetchedAt);
  assert.equal((await foreground.getSnapshot(profileId, otherLocation.locationKey)).fetchedAt, newer.fetchedAt);
  assert.equal((await background.saveSnapshot(profileId, provided(otherLocation, older.fetchedAt, 16))).id,
    simultaneous[1].id);
  const rows = await database.getAllAsync('SELECT id FROM weather_snapshots WHERE local_profile_id = ?', [profileId]);
  assert.equal(rows.length, 2);
});

test('both writers preserve the newest snapshot across every completion and stored-state order', async () => {
  for (const newerWriter of ['foreground', 'background']) {
    for (const completion of ['newer-first', 'older-first', 'simultaneous']) {
      for (const stored of ['none', 'older', 'newer']) {
        const { database, repository: foreground } = await setup();
        try {
          // The test adapter shares one synchronous connection. Queue its transactions
          // to model the production BEGIN IMMEDIATE lock for simultaneous requests.
          const transaction = database.withExclusiveTransactionAsync.bind(database);
          let tail = Promise.resolve();
          database.withExclusiveTransactionAsync = (task) => {
            const result = tail.then(() => transaction(task));
            tail = result.catch(() => undefined);
            return result;
          };
          const background = new LocalWeatherRepository(new SqliteWeatherLocalDataSource(database), {
            createId: () => fourthId, now: () => '2026-07-30T12:00:00.000Z',
          });
          const location = getManualLocation('sample.istanbul');
          await foreground.setActiveLocation(profileId, location);
          if (stored !== 'none') {
            await foreground.saveSnapshot(profileId, provided(location,
              stored === 'older' ? '2026-07-30T09:00:00.000Z' : '2026-07-30T12:00:00.000Z'));
          }
          const newer = () => (newerWriter === 'foreground' ? foreground : background)
            .saveSnapshot(profileId, provided(location, '2026-07-30T11:00:00.000Z', 20));
          const older = () => (newerWriter === 'foreground' ? background : foreground)
            .saveSnapshot(profileId, provided(location, '2026-07-30T10:00:00.000Z', 16));
          if (completion === 'newer-first') {
            await newer(); await older();
          } else if (completion === 'older-first') {
            await older(); await newer();
          } else {
            await Promise.all([newer(), older()]);
          }
          const final = await foreground.getSnapshot(profileId, location.locationKey);
          assert.equal(final.fetchedAt,
            stored === 'newer' ? '2026-07-30T12:00:00.000Z' : '2026-07-30T11:00:00.000Z',
            `${newerWriter}, ${completion}, ${stored}`);
        } finally {
          database.close();
        }
      }
    }
  }
});

test('replacing and pruning snapshots removes their hourly rows without the cascade', async (t) => {
  const { database, dataSource, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  const ankara = getManualLocation('sample.ankara');
  const london = getManualLocation('sample.london');
  await repository.setActiveLocation(profileId, istanbul);
  await repository.saveSnapshot(profileId, provided(istanbul, '2026-07-30T10:00:00.000Z', 16));
  const seeded = await dataSource.getSnapshot(profileId, istanbul.locationKey);
  assert.equal(seeded.id, firstId);

  // The device enforces foreign keys on every transaction connection, so the cascade fires
  // there too. Switch it off here so the explicit delete in `replaceSnapshot` is proven to
  // own the hourly-row removal on its own.
  await database.execAsync('PRAGMA foreign_keys = OFF');
  const replaced = await dataSource.replaceSnapshot({
    ...seeded, id: secondId, fetchedAt: '2026-07-30T11:00:00.000Z',
  });
  await dataSource.replaceSnapshot({
    ...seeded, id: thirdId, locationKey: ankara.locationKey, timeZone: ankara.timeZone,
    fetchedAt: '2026-07-30T12:00:00.000Z',
  });
  await dataSource.replaceSnapshot({
    ...seeded, id: fourthId, locationKey: london.locationKey, timeZone: london.timeZone,
    fetchedAt: '2026-07-30T13:00:00.000Z',
  });
  await database.execAsync('PRAGMA foreign_keys = ON');

  assert.equal(replaced.hourly.length, 1);
  assert.deepEqual(await database.getAllAsync('PRAGMA foreign_key_check'), []);
  const snapshots = await database.getAllAsync('SELECT id FROM weather_snapshots ORDER BY id');
  assert.deepEqual(snapshots.map(({ id }) => id), [secondId, fourthId]);
  const hourly = await database.getAllAsync(
    'SELECT DISTINCT snapshot_id FROM weather_hourly_entries ORDER BY snapshot_id');
  assert.deepEqual(hourly.map(({ snapshot_id }) => snapshot_id), [secondId, fourthId]);
});

test('failed hourly replacement rolls back and corrupt stored data fails predictably', async (t) => {
  const { database, dataSource, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, istanbul);
  await repository.saveSnapshot(profileId, provided(istanbul, '2026-07-30T10:00:00.000Z'));
  const record = await dataSource.getSnapshot(profileId, istanbul.locationKey);
  await assert.rejects(() => dataSource.replaceSnapshot({
    ...record,
    id: secondId,
    fetchedAt: '2026-07-30T11:00:00.000Z',
    hourly: [record.hourly[0], record.hourly[0]],
  }));
  assert.equal((await repository.getSnapshot(profileId, istanbul.locationKey)).fetchedAt, '2026-07-30T10:00:00.000Z');

  await database.runAsync(`UPDATE weather_snapshots SET source_id = '' WHERE location_key = ?`, [istanbul.locationKey]);
  await assert.rejects(
    () => repository.getSnapshot(profileId, istanbul.locationKey),
    (error) => error instanceof WeatherRepositoryError && error.code === 'invalid-data',
  );
});

test('repository accepts a cross-day window and rejects hourly rows outside 36 hours', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');

  await assert.rejects(
    () => repository.setActiveLocation(profileId, {
      ...istanbul,
      locationKey: 'manual:sample.ankara',
    }),
    (error) => error instanceof WeatherRepositoryError && error.code === 'invalid-input',
  );

  const validSnapshot = provided(istanbul, '2026-07-30T20:00:00.000Z');
  validSnapshot.hourly = [
    validSnapshot.hourly[0],
    {
      ...validSnapshot.hourly[0],
      forecastAt: '2026-07-31T20:00:00.000Z',
    },
  ];
  const saved = await repository.saveSnapshot(profileId, validSnapshot);
  assert.equal(saved.hourly.at(-1).forecastAt, '2026-07-31T20:00:00.000Z');

  const invalidSnapshot = provided(istanbul, '2026-07-30T20:00:00.000Z');
  invalidSnapshot.hourly = [{
    ...invalidSnapshot.hourly[0],
    forecastAt: '2026-08-01T08:00:00.001Z',
  }];
  await assert.rejects(
    () => repository.saveSnapshot(profileId, invalidSnapshot),
    (error) => error instanceof WeatherRepositoryError && error.code === 'invalid-input',
  );
});

test('repository still reads an ordered legacy same-day snapshot with older hours', async (t) => {
  const { database, dataSource, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, istanbul);
  await repository.saveSnapshot(
    profileId,
    provided(istanbul, '2026-07-30T20:00:00.000Z'),
  );
  const record = await dataSource.getSnapshot(profileId, istanbul.locationKey);
  await dataSource.replaceSnapshot({
    ...record,
    fetchedAt: '2026-07-30T20:00:00.001Z',
    hourly: [
      { ...record.hourly[0], forecastAt: '2026-07-29T22:00:00.000Z' },
      record.hourly[0],
    ],
  });

  const reloaded = await repository.getSnapshot(profileId, istanbul.locationKey);
  assert.deepEqual(reloaded.hourly.map(({ forecastAt }) => forecastAt), [
    '2026-07-29T22:00:00.000Z',
    '2026-07-30T20:00:00.000Z',
  ]);
});

test('searched place identity and display name survive a repository reload and switching locations', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const place = {
    source: 'manual', catalogId: 'place.311046', displayName: 'İzmir',
    locationKey: 'manual:place.311046', coordinates: { latitudeE2: 3841, longitudeE2: 2714 }, timeZone: 'Europe/Istanbul',
  };
  assert.deepEqual(await repository.setActiveLocation(profileId, place), place);
  await repository.saveSnapshot(profileId, provided(place, '2026-07-30T10:00:00.000Z'));
  const reloaded = new LocalWeatherRepository(new SqliteWeatherLocalDataSource(database), { createId: () => secondId, now: () => '2026-07-30T11:00:00.000Z' });
  assert.deepEqual(await reloaded.getActiveLocation(profileId), place);
  await reloaded.setActiveLocation(profileId, getManualLocation('sample.london'));
  assert.equal((await reloaded.getSnapshot(profileId, place.locationKey)).locationKey, place.locationKey);
  await reloaded.setActiveLocation(profileId, place);
  assert.deepEqual(await reloaded.getActiveLocation(profileId), place);
});

test('invalid manual ids, names and coordinates fail before writing and corrupt rows fail on read', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const original = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, original);
  for (const patch of [
    { catalogId: 'place.01', locationKey: 'manual:place.01' },
    { displayName: ' ' }, { displayName: 'x'.repeat(201) },
    { coordinates: { latitudeE2: 1.5, longitudeE2: 0 } },
  ]) {
    await assert.rejects(() => repository.setActiveLocation(profileId, { ...original, ...patch }), (error) => error.code === 'invalid-input');
    assert.deepEqual(await repository.getActiveLocation(profileId), original);
  }
  await database.runAsync("UPDATE active_locations SET manual_catalog_id = 'bad', location_key = 'manual:bad'");
  await assert.rejects(() => repository.getActiveLocation(profileId), (error) => error.code === 'invalid-data');
  await database.runAsync("UPDATE active_locations SET manual_catalog_id = 'place.1', location_key = 'manual:place.1', display_name = NULL");
  await assert.rejects(() => repository.getActiveLocation(profileId), (error) => error.code === 'invalid-data');
});

const outlook = [
  {
    dateKey: '2026-07-30',
    condition: 'rain',
    minimumTemperatureCelsius: 12,
    maximumTemperatureCelsius: 19,
    precipitationProbability: 0.5,
    precipitationMillimetres: 1.4,
  },
  {
    dateKey: '2026-07-31',
    condition: 'cloudy',
    minimumTemperatureCelsius: 14,
    maximumTemperatureCelsius: 22,
    precipitationProbability: 0,
    precipitationMillimetres: null,
  },
];

test('the daily outlook round-trips through its column and a row without one still reads', async (t) => {
  const { database, dataSource, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, istanbul);

  // A Worker payload's outlook survives the domain, the column and the read back unchanged,
  // including the null amount, which must never come back as a zero.
  const saved = await repository.saveSnapshot(profileId, {
    ...provided(istanbul, '2026-07-30T10:00:00.000Z', 16),
    daily: outlook,
  });
  assert.deepEqual(saved.daily, outlook);
  assert.deepEqual(
    (await repository.getSnapshot(profileId, istanbul.locationKey)).daily,
    outlook,
  );
  const record = await dataSource.getSnapshot(profileId, istanbul.locationKey);
  assert.deepEqual(JSON.parse(record.dailyJson), outlook);

  // A provider that served no outlook writes null rather than an empty document, so the
  // column says "no outlook" in one way only.
  await repository.saveSnapshot(profileId, provided(istanbul, '2026-07-30T11:00:00.000Z', 16));
  assert.equal(
    (await database.getFirstAsync('SELECT daily_json FROM weather_snapshots')).daily_json,
    null,
  );
  const withoutOutlook = await repository.getSnapshot(profileId, istanbul.locationKey);
  assert.equal(withoutOutlook.daily, undefined);
  assert.equal(withoutOutlook.current.temperatureCelsius, 16);
  assert.equal(withoutOutlook.hourly.length, 1);
});

test('an unreadable outlook column costs the section and never the snapshot', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, istanbul);
  await repository.saveSnapshot(profileId, {
    ...provided(istanbul, '2026-07-30T10:00:00.000Z', 16),
    daily: outlook,
  });

  for (const stored of [
    'not json at all',
    '{}',
    '[]',
    // A code this build does not know, a reversed range, a chance out of range, an amount
    // below zero, and a date that is not a local calendar day.
    JSON.stringify([{ ...outlook[0], condition: 'hail' }]),
    JSON.stringify([{ ...outlook[0], minimumTemperatureCelsius: 30 }]),
    JSON.stringify([{ ...outlook[0], precipitationProbability: 1.5 }]),
    JSON.stringify([{ ...outlook[0], precipitationMillimetres: -1 }]),
    JSON.stringify([{ ...outlook[0], dateKey: '2026-07-30T00:00:00.000Z' }]),
    // One bad entry drops the whole outlook rather than a week that is quietly short.
    JSON.stringify([outlook[0], { ...outlook[1], precipitationProbability: null }]),
  ]) {
    await database.runAsync('UPDATE weather_snapshots SET daily_json = ?', [stored]);
    const snapshot = await repository.getSnapshot(profileId, istanbul.locationKey);
    assert.equal(snapshot.daily, undefined, stored);
    assert.equal(snapshot.current.temperatureCelsius, 16, stored);
  }
});

test('an outlook the provider could not have produced is refused before it is stored', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, istanbul);

  for (const daily of [
    [{ ...outlook[0], condition: 'hail' }],
    [{ ...outlook[0], maximumTemperatureCelsius: 5 }],
    [{ ...outlook[0], precipitationProbability: -0.1 }],
    [{ ...outlook[0], dateKey: '30-07-2026' }],
  ]) {
    await assert.rejects(
      () => repository.saveSnapshot(profileId, {
        ...provided(istanbul, '2026-07-30T10:00:00.000Z', 16),
        daily,
      }),
      (error) => error instanceof WeatherRepositoryError && error.code === 'invalid-input',
    );
  }
  assert.deepEqual(await database.getAllAsync('SELECT id FROM weather_snapshots'), []);
});

test('a contracts v2 payload survives the schema, the mapper and the repository unchanged', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, istanbul);

  // The schema and the repository hold two separate rule sets over the same shape. If they
  // ever disagree, every refresh dies as `invalid-input` and the user sees only "couldn't
  // refresh", so a payload the Worker is allowed to send has to reach the column intact.
  const observedAt = '2026-07-30T10:00:00.000Z';
  const measurements = {
    temperatureCelsius: 16,
    apparentTemperatureCelsius: 15,
    condition: 'rain',
    precipitationProbability: 0.5,
    windSpeedMetersPerSecond: 4,
    humidity: 0.7,
    uvIndex: 2,
  };
  const body = weatherV2SuccessSchema.parse({
    data: {
      timeZone: istanbul.timeZone,
      fetchedAt: observedAt,
      origin: { kind: 'live', sourceId: 'weatherkit' },
      current: { observedAt, ...measurements },
      minimumTemperatureCelsius: 12,
      maximumTemperatureCelsius: 19,
      hourly: [{ forecastAt: observedAt, ...measurements }],
      // The contract's own edges: its ceiling of entries, a zero chance, a zero amount,
      // a null amount and a day whose low equals its high.
      daily: [
        { dateKey: '2026-07-30', condition: 'rain', minimumTemperatureCelsius: 12, maximumTemperatureCelsius: 19, precipitationProbability: 1, precipitationMillimetres: 24 },
        { dateKey: '2026-07-31', condition: 'clear', minimumTemperatureCelsius: 14, maximumTemperatureCelsius: 22, precipitationProbability: 0, precipitationMillimetres: 0 },
        { dateKey: '2026-08-01', condition: 'snow', minimumTemperatureCelsius: -3, maximumTemperatureCelsius: -3, precipitationProbability: 0.9, precipitationMillimetres: null },
        { dateKey: '2026-08-02', condition: 'fog', minimumTemperatureCelsius: 15, maximumTemperatureCelsius: 20, precipitationProbability: 0.05, precipitationMillimetres: null },
        { dateKey: '2026-08-03', condition: 'sleet', minimumTemperatureCelsius: 1, maximumTemperatureCelsius: 4, precipitationProbability: 0.6, precipitationMillimetres: 3.5 },
        { dateKey: '2026-08-04', condition: 'drizzle', minimumTemperatureCelsius: 11, maximumTemperatureCelsius: 17, precipitationProbability: 0.3, precipitationMillimetres: 0.2 },
        { dateKey: '2026-08-05', condition: 'thunderstorm', minimumTemperatureCelsius: 16, maximumTemperatureCelsius: 25, precipitationProbability: 0.75, precipitationMillimetres: 9 },
      ],
    },
  });
  assert.equal(body.data.daily.length, weatherDailyForecastMaximumEntries);

  const provided = mapWorkerWeatherToProvidedSnapshot(istanbul, body.data);
  const saved = await repository.saveSnapshot(profileId, provided);

  assert.deepEqual(saved.daily, body.data.daily);
  assert.deepEqual(
    (await repository.getSnapshot(profileId, istanbul.locationKey)).daily,
    body.data.daily,
  );
});

test('a snapshot or place outside the shared rules is refused before any write', async (t) => {
  const { database, repository } = await setup();
  t.after(() => database.close());
  const istanbul = getManualLocation('sample.istanbul');
  await repository.setActiveLocation(profileId, istanbul);
  const invalid = (error) => error instanceof WeatherRepositoryError && error.code === 'invalid-input';

  for (const coordinates of [
    { latitudeE2: 9001, longitudeE2: 0 }, { latitudeE2: -9001, longitudeE2: 0 },
    { latitudeE2: 0, longitudeE2: 18001 }, { latitudeE2: 0, longitudeE2: -18001 },
    { latitudeE2: Number.NaN, longitudeE2: 0 },
  ]) {
    await assert.rejects(() => repository.setActiveLocation(profileId, { ...istanbul, coordinates }), invalid);
  }

  const base = provided(istanbul, '2026-07-30T10:00:00.000Z');
  for (const patch of [
    { current: { ...base.current, condition: 'hail' } },
    { hourly: [{ ...base.hourly[0], condition: 'hail' }] },
    { origin: { kind: 'cached', sourceId: 'open-meteo' } },
    { origin: { kind: 'live', sourceId: ' ' } },
    { minimumTemperatureCelsius: base.maximumTemperatureCelsius + 1 },
    { maximumTemperatureCelsius: base.current.temperatureCelsius - 1 },
    { timeZone: 'Not/AZone' },
    { hourly: [] },
  ]) {
    await assert.rejects(() => repository.saveSnapshot(profileId, { ...base, ...patch }), invalid);
  }
  assert.equal(await repository.getSnapshot(profileId, istanbul.locationKey), null);
});
