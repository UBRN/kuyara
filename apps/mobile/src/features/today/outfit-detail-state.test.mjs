import assert from 'node:assert/strict';
import test from 'node:test';

import { todayActiveLocation, todayScreenState, todayWeatherSnapshot } from './__tests__/fixtures.ts';
import { assignComposedArchetypes, composeOutfitPool, outfitOptionId } from '../recommendation/application/recommend-outfits.ts';
import {
  closetSeedOffer,
  detailOutfit,
  ideaDetail,
  outfitWornState,
  previewPeriod,
  tomorrowDetailPeriod,
  tomorrowDetailState,
  wornOutfitOrNull,
} from './application/outfit-detail-state.ts';

const recommendation = todayScreenState.snapshot.recommendation;
const outfits = recommendation.status === 'recommended' ? recommendation.outfits : [];
const forecastRow = Object.freeze({
  dateKey: '2026-08-14', condition: 'rain', minimumTemperatureCelsius: 15,
  maximumTemperatureCelsius: 23, precipitationProbability: 0.6, precipitationMillimetres: 4,
});
const weather = Object.freeze({
  status: 'ready',
  activeLocation: todayActiveLocation,
  snapshot: { ...todayWeatherSnapshot, daily: [forecastRow] },
  freshness: 'fresh',
  permission: { kind: 'undetermined' },
  locationFlow: 'idle',
  isSelectingLocation: false,
  isRefreshing: false,
  refreshFailure: null,
});
const preview = Object.freeze({
  locationKey: todayActiveLocation.locationKey,
  localDayKey: '2026-08-14',
  coverageStart: '2026-08-14T05:00:00.000Z',
  coverageEnd: '2026-08-14T17:00:00.000Z',
  recommendation,
});

test('tomorrow detail draws the preview with the forecast row it was chosen for', () => {
  const state = tomorrowDetailState(weather, preview, '2026-08-13T06:10:00.000Z');
  assert.equal(state.kind, 'loaded');
  assert.equal(state.forecastDay, forecastRow);
  assert.equal(state.snapshot.freshness, 'fresh');
  assert.equal(state.snapshot.coverageStart, preview.coverageStart);
  assert.equal(tomorrowDetailState(weather, preview, '2026-08-13T08:10:00.000Z').snapshot.freshness, 'stale');
});

test('tomorrow detail is unavailable without the preview, the place, its forecast row or a match', () => {
  const now = '2026-08-13T06:10:00.000Z';
  assert.equal(tomorrowDetailState(weather, null, now).kind, 'unavailable');
  assert.equal(tomorrowDetailState({ status: 'loading' }, preview, now).kind, 'unavailable');
  assert.equal(tomorrowDetailState({ ...weather, activeLocation: null }, preview, now).kind, 'unavailable');
  assert.equal(tomorrowDetailState({ ...weather, snapshot: { ...weather.snapshot, daily: [] } }, preview, now).kind,
    'unavailable');
  assert.equal(tomorrowDetailState(weather, { ...preview, locationKey: 'manual:elsewhere' }, now).kind, 'unavailable');
  assert.equal(tomorrowDetailState(weather, { ...preview, timeZone: 'Europe/London' }, now).kind, 'unavailable');
});

test('tomorrow detail is titled this morning only between midnight and 04:00 of its own day', () => {
  const state = tomorrowDetailState(weather, preview, '2026-08-13T06:10:00.000Z');
  assert.equal(tomorrowDetailPeriod(state, Date.parse('2026-08-13T22:30:00.000Z')), 'morning');
  assert.equal(tomorrowDetailPeriod(state, Date.parse('2026-08-14T02:00:00.000Z')), 'today');
  assert.equal(tomorrowDetailPeriod(state, Date.parse('2026-08-13T18:00:00.000Z')), 'tomorrow');
  assert.equal(tomorrowDetailPeriod({ kind: 'unavailable' }, Date.parse('2026-08-13T22:30:00.000Z')), 'tomorrow');
});

test('a detail route finds its outfit by option id, with its place among the three', () => {
  assert.deepEqual(detailOutfit(recommendation, outfits[1].optionId), { outfit: outfits[1], position: 2 });
  assert.deepEqual(detailOutfit(recommendation, 'gone'), { outfit: null, position: null });
  assert.deepEqual(detailOutfit(null, outfits[0].optionId), { outfit: null, position: null });
});

test('the worn state compares the open outfit with every look of the day', () => {
  const thisWorn = wornOutfitOrNull(outfits[0]);
  const otherWorn = wornOutfitOrNull(outfits[1]);
  assert.ok(thisWorn && otherWorn);
  const look = (outfit, pieceColors = null) => ({ outfit, pieceColors });
  assert.equal(outfitWornState(false, { looks: [look(thisWorn)] }, thisWorn, {}), 'this');
  assert.equal(outfitWornState(false, { looks: [look(otherWorn), look(thisWorn)] }, thisWorn, {}), 'this');
  assert.equal(outfitWornState(false, { looks: [look(otherWorn)] }, thisWorn, {}), 'other');
  assert.equal(outfitWornState(false, { looks: [] }, thisWorn, {}), 'none');
  assert.equal(outfitWornState(false, null, thisWorn, {}), 'unknown');
  assert.equal(outfitWornState(false, { looks: [look(thisWorn)] }, null, {}), 'unknown');
  assert.equal(outfitWornState(true, { looks: [look(thisWorn)] }, thisWorn, {}), 'unknown');
});

// The look recorded is its pieces and the colours they were drawn in: the same pieces in other
// colours are another look, so "Wore this today" offers itself again. A look recorded without
// colours can only be told by its pieces.
test('the worn state counts a look as this one only in the colours drawn', () => {
  const thisWorn = wornOutfitOrNull(outfits[0]);
  const slots = Object.keys(thisWorn.garments);
  const drawn = Object.fromEntries(slots.map((slot) => [slot, 'navy']));
  const recorded = (colors) => ({ looks: [{ outfit: thisWorn, pieceColors: colors }] });
  assert.equal(outfitWornState(false, recorded(drawn), thisWorn, drawn), 'this');
  assert.equal(outfitWornState(false, recorded({ ...drawn, [slots[0]]: 'plum' }), thisWorn, drawn), 'other');
  assert.equal(outfitWornState(false, recorded(drawn), thisWorn, { ...drawn, [slots[0]]: 'plum' }), 'other');
  assert.equal(outfitWornState(false, recorded(null), thisWorn, drawn), 'this');
});

test('a worn record that does not parse is none', () => {
  assert.equal(wornOutfitOrNull({ ...outfits[0], archetypeId: 'not-an-archetype' }), null);
});

test('the Closet seed offer stands while the Closet is empty and once after it filled', () => {
  const onSeed = () => undefined;
  assert.deepEqual(closetSeedOffer(null, true, onSeed), { status: 'offer', addedCount: 0, onSeed });
  assert.deepEqual(closetSeedOffer({ status: 'busy' }, true, onSeed), { status: 'busy', addedCount: 0, onSeed });
  assert.deepEqual(closetSeedOffer({ status: 'failed' }, true, onSeed), { status: 'failed', addedCount: 0, onSeed });
  assert.deepEqual(closetSeedOffer({ status: 'added', count: 4 }, false, onSeed), { status: 'added', addedCount: 4, onSeed });
  assert.equal(closetSeedOffer(null, false, onSeed), null);
});

test('the coming morning is "this morning" up to 03:59 and not from 04:00', () => {
  const period = (iso) => previewPeriod(Date.parse(iso), 'UTC', '2026-08-14');
  assert.equal(period('2026-08-14T03:59:00.000Z'), 'morning');
  assert.equal(period('2026-08-14T04:00:00.000Z'), 'today');
  assert.equal(period('2026-08-13T17:59:00.000Z'), 'tomorrow');
  assert.equal(period('2026-08-13T18:00:00.000Z'), 'tomorrow');
});

test('an idea from "More ideas" opens as kuyara\'s on-device outfit, alone and without a place among the three', () => {
  const pool = composeOutfitPool(recommendation.requirements, 'womens', 0);
  const shown = new Set(outfits.map(({ optionId }) => optionId));
  const ideas = assignComposedArchetypes(
    pool.outfits.filter((outfit) => !shown.has(outfitOptionId(outfit))), recommendation.requirements);
  const aiState = {
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      moreIdeas: ideas,
      recommendation: { ...recommendation, generationMode: 'ai-assisted', insightSentence: 'Rain later.', insightLocale: 'en' },
    },
  };
  const idea = ideaDetail(aiState, ideas[1].optionId);
  const opened = idea.snapshot.recommendation;
  assert.deepEqual(opened.outfits, [ideas[1]]);
  assert.equal(opened.generationMode, 'deterministic-fallback');
  assert.equal(opened.insightSentence, undefined);
  assert.equal(opened.requirements, recommendation.requirements);
  assert.equal(idea.snapshot.moreIdeas, undefined);
  // A shown outfit, an unknown id and a state without ideas open no idea.
  assert.equal(ideaDetail(aiState, outfits[0].optionId), null);
  assert.equal(ideaDetail(aiState, 'outfit:unknown'), null);
  assert.equal(ideaDetail(todayScreenState, ideas[1].optionId), null);
  assert.equal(ideaDetail({ kind: 'loading' }, ideas[1].optionId), null);
});

test('a detail route finds an idea in the provider\'s composed pool, with no place among the three', () => {
  const pool = composeOutfitPool(recommendation.requirements, 'womens', 0).outfits;
  const shown = new Set(outfits.map(({ optionId }) => optionId));
  const ideaId = outfitOptionId(pool.find((outfit) => !shown.has(outfitOptionId(outfit))));
  const ready = {
    status: 'ready', isRefreshing: false, lastFailure: null, phase: null, exhausted: false,
    showFirstGenerationOverlay: false, pool,
    snapshot: { dressStyle: 'smart', styleAesthetics: [], localDayKey: '2026-08-13', recommendation },
  };
  const found = detailOutfit(recommendation, ideaId, ready);
  assert.equal(found.outfit.optionId, ideaId);
  assert.equal(found.position, null);
  assert.equal(detailOutfit(recommendation, outfits[1].optionId, ready).position, 2);
  // Without the provider's state, or for a previous place, the pool offers nothing.
  assert.equal(detailOutfit(recommendation, ideaId).outfit, null);
  assert.equal(detailOutfit(null, ideaId, ready).outfit, null);
  assert.equal(detailOutfit(recommendation, ideaId, { ...ready, pool: null }).outfit, null);
});
