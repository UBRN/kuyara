import assert from 'node:assert/strict';
import test from 'node:test';

import { messages } from '../../../localization/messages.ts';
import { hourlyRailColumns, hourlyTimeEmphasis, startsNewLocalDay } from './hourly-rail-columns.ts';

const hour = (forecastAt, temperatureCelsius = 17) => ({
  forecastAt, temperatureCelsius, apparentTemperatureCelsius: temperatureCelsius - 1,
  condition: 'clear', precipitationProbability: 0, windSpeedMetersPerSecond: 3,
  humidity: 0.6, uvIndex: 1,
});

// Kadıköy keeps Istanbul's clock, three hours ahead of UTC all year; the run's own zone is
// UTC (TZ=UTC in the test script), so a device-zone or double-offset slip moves every label.
const istanbulAfternoon = Array.from({ length: 14 }, (_, offset) => hour(
  new Date(Date.parse('2026-10-03T09:00:00.000Z') + offset * 3_600_000).toISOString(),
));
const snapshot = {
  timeZone: 'Europe/Istanbul',
  fetchedAt: '2026-10-03T10:50:00.000Z',
  current: { ...hour('2026-10-03T10:50:00.000Z'), observedAt: '2026-10-03T10:50:00.000Z' },
  hourly: istanbulAfternoon,
};
const wording = {
  copy: messages.en.weather,
  hour12: false,
  language: 'en',
  temperatureUnit: 'celsius',
  unitName: 'degrees Celsius',
};
const columnsAt = (now) => hourlyRailColumns(snapshot, Date.parse(now), undefined, wording);

test('the rail starts at the current hour of the place, read in its own time zone', () => {
  // 13:54 in Kadıköy: the 13:00 hour has not ended, so it leads the rail as "Now".
  const columns = columnsAt('2026-10-03T10:54:00.000Z');

  assert.equal(columns[0].key, '2026-10-03T10:00:00.000Z');
  assert.equal(columns[0].time, 'Now');
  assert.equal(columns[0].timeEmphasis, 'now');
  assert.deepEqual(columns.slice(1, 6).map(({ time }) => time), ['14:00', '15:00', '16:00', '17:00', '18:00']);
});

// VoiceOver hears what the column shows: the first one is "Now", with its clock time after it.
test('the current hour is spoken as now, every other hour by its clock time', () => {
  const english = columnsAt('2026-10-03T10:54:00.000Z');
  assert.match(english[0].accessibilityLabel, /^Now, 13:00\. /u);
  assert.match(english[1].accessibilityLabel, /^14:00\. /u);

  const turkish = hourlyRailColumns(snapshot, Date.parse('2026-10-03T10:54:00.000Z'), undefined, {
    ...wording, copy: messages.tr.weather, language: 'tr', unitName: 'santigrat derece',
  });
  assert.match(turkish[0].accessibilityLabel, /^Şimdi, saat 13:00\. /u);
  assert.match(turkish[1].accessibilityLabel, /^Saat 14:00\. /u);
});

test('the first hour of the next local day names the day instead of the clock', () => {
  const columns = columnsAt('2026-10-03T10:54:00.000Z');
  const midnight = columns.find(({ key }) => key === '2026-10-03T21:00:00.000Z');

  assert.equal(midnight.time, 'Sun');
  assert.equal(midnight.timeEmphasis, 'newDay');
  assert.match(midnight.accessibilityLabel, /^Sunday, 00:00\./u);
  assert.equal(columns.filter(({ timeEmphasis }) => timeEmphasis === 'newDay').length, 1);
});

test('the day changes at the place\'s midnight, never at UTC\'s', () => {
  const hours = [hour('2026-10-03T20:00:00.000Z'), hour('2026-10-03T21:00:00.000Z'), hour('2026-10-04T00:00:00.000Z')];

  assert.deepEqual(hours.map((_, index) => startsNewLocalDay(hours, index, 'Europe/Istanbul')), [false, true, false]);
  assert.deepEqual(hours.map((_, index) => startsNewLocalDay(hours, index, 'UTC')), [false, false, true]);
});

test('the first column is the current hour even when it opens a new day', () => {
  assert.equal(hourlyTimeEmphasis(0, false), 'now');
  assert.equal(hourlyTimeEmphasis(0, true), 'now');
  assert.equal(hourlyTimeEmphasis(3, true), 'newDay');
  assert.equal(hourlyTimeEmphasis(3, false), undefined);
});

test('the Now column wears the daypart of the moment, as the hero above it does', async () => {
  const { resolveDaypart } = await import('../domain/atmosphere-state.ts');
  const kadikoy = { latitudeE2: 4099, longitudeE2: 2903 };
  // Every five minutes across the evening: in the hour after sunset the hour's start is still
  // day, but the moment is night.
  for (let minute = 0; minute <= 180; minute += 5) {
    const now = new Date(Date.parse('2026-10-03T13:00:00.000Z') + minute * 60_000).toISOString();
    const [first] = hourlyRailColumns(snapshot, Date.parse(now), kadikoy, wording);
    assert.equal(first.daypart, resolveDaypart(now, 'Europe/Istanbul', kadikoy), now);
  }
});

test('the Now column shows the reading the hero shows while fresh, and the hour\'s forecast once stale', () => {
  const rainyHours = istanbulAfternoon.map((entry) => ({ ...entry, condition: 'rain', precipitationProbability: 0.8 }));
  const observed = { ...hour('2026-10-03T10:50:00.000Z', 14), condition: 'cloudy', precipitationProbability: 0.1,
    observedAt: '2026-10-03T10:50:00.000Z' };
  const measured = { ...snapshot, hourly: rainyHours, current: observed };

  const [fresh, next] = hourlyRailColumns(measured, Date.parse('2026-10-03T10:54:00.000Z'), undefined, wording);
  assert.equal(fresh.condition, 'cloudy');
  assert.equal(fresh.temperature, '14.0°');
  assert.equal(fresh.precipitationProbability, 0.1);
  assert.match(fresh.accessibilityLabel, /14\.0 degrees Celsius\. Cloudy\. 10%/u);
  assert.equal(next.condition, 'rain');

  // Forty minutes after the reading it is stale: the hour in progress speaks for now.
  const [stale] = hourlyRailColumns(measured, Date.parse('2026-10-03T11:30:00.000Z'), undefined, wording);
  assert.equal(stale.condition, 'rain');
  assert.equal(stale.temperature, '17.0°');
});
