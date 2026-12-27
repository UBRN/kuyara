import assert from 'node:assert/strict';
import test from 'node:test';

import { reaskForDressingDay } from './reask-for-dressing-day.ts';

function harness() {
  const calls = [];
  const refreshes = [];
  return {
    calls,
    refreshes,
    dependencies: {
      localProfileId: 'profile-one',
      currentDayKey: '2026-09-29:evening',
      resolvedDressStyle: 'smart',
      hasCurrentDayChoice: true,
      choiceRepository: {
        upsert: async (_profile, key, formality) => {
          calls.push(['choice', key, formality]);
          return { key, formality };
        },
      },
      departureRepository: {
        upsert: async (_profile, key, departureAt, timeZone) => {
          calls.push(['departure', key, departureAt, timeZone]);
          return { dayKey: key, departureAt, timeZone };
        },
        clear: async (_profile, key) => { calls.push(['clear', key]); return true; },
      },
      currentInput: () => ({ marker: 1 }),
      refresh: async (input) => { refreshes.push(input); return null; },
      now: () => '2026-09-29T21:30:00.000Z',
    },
  };
}

// The keys are read off the device clock, whatever zone the place keeps: the same 10:00 UTC
// departure is this evening on a phone in Tokyo and last night's on one in Los Angeles.
test('a Later departure is keyed by the device dressing day, not the place time zone', async () => {
  for (const [deviceZone, dayKey] of [
    ['Asia/Tokyo', '2026-09-29:evening'],
    ['America/Los_Angeles', '2026-09-28:evening'],
  ]) {
    process.env.TZ = deviceZone;
    const { calls, refreshes, dependencies } = harness();

    const result = await reaskForDressingDay({
      formality: 'formal',
      departureAt: '2026-09-29T10:00:00.000Z',
      timeZone: 'America/New_York',
    }, { ...dependencies, currentDayKey: dayKey, now: () => '2026-09-29T09:30:00.000Z' });
    await result.settled;

    assert.deepEqual(calls, [
      ['choice', dayKey, 'formal'],
      ['departure', dayKey, '2026-09-29T10:00:00.000Z', 'America/New_York'],
    ], deviceZone);
    assert.equal(refreshes.length, 1);
    assert.equal(refreshes[0].dressStyle, 'formal');
    assert.equal(refreshes[0].departureAt, '2026-09-29T10:00:00.000Z');
    assert.equal(result.departure.dayKey, dayKey);
  }
});

test('a Later departure in a slash-less zone is stored, and an invalid zone writes nothing at all', async () => {
  process.env.TZ = 'UTC';
  const stored = harness();
  const result = await reaskForDressingDay({
    formality: 'formal', departureAt: '2026-09-29T20:00:00.000Z', timeZone: 'UTC',
  }, stored.dependencies);
  await result.settled;
  assert.deepEqual(stored.calls[1], ['departure', '2026-09-29:evening', '2026-09-29T20:00:00.000Z', 'UTC']);

  const refused = harness();
  await assert.rejects(() => reaskForDressingDay({
    formality: 'formal', departureAt: '2026-09-29T20:00:00.000Z', timeZone: '+03:00',
  }, refused.dependencies));
  assert.deepEqual(refused.calls, []);
});
