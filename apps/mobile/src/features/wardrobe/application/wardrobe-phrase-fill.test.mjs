import assert from 'node:assert/strict';
import test from 'node:test';

import { createWardrobeFormValues, fillWardrobeFormFromPhrase } from './wardrobe-form.ts';

const empty = createWardrobeFormValues();

test('a matched phrase sets the type and the palette colour with its family', () => {
  const fill = fillWardrobeFormFromPhrase(empty, '  lacivert keten gömlek ', 'mens');
  assert.equal(fill.kind, 'filled');
  assert.equal(fill.values.garmentTypeId, 'shirt');
  assert.deepEqual(fill.values.colorChoice, { kind: 'option', id: 'navy' });
  assert.equal(fill.values.colorFamily, 'blue');
  assert.equal(fill.colorFilled, true);
});

test('a match with no colour leaves the colour as it was', () => {
  const chosen = { ...empty, colorChoice: { kind: 'option', id: 'tomato_red' }, colorFamily: 'red' };
  const fill = fillWardrobeFormFromPhrase(chosen, 'polar', null);
  assert.equal(fill.kind, 'filled');
  assert.equal(fill.values.garmentTypeId, 'fleece');
  assert.deepEqual(fill.values.colorChoice, { kind: 'option', id: 'tomato_red' });
  assert.equal(fill.values.colorFamily, 'red');
  assert.equal(fill.colorFilled, false);
});

test('the phrase never fills the name, so a phrase leaves the name as it was', () => {
  assert.equal(fillWardrobeFormFromPhrase(empty, 'lacivert keten gömlek.', 'mens').values.name, '');
  const written = fillWardrobeFormFromPhrase({ ...empty, name: 'Weekend shirt' }, 'black leather jacket', null);
  assert.equal(written.values.name, 'Weekend shirt');
  assert.equal(written.values.garmentTypeId, 'leather_jacket');
});

test('a type the clothing preference does not offer is not understood, and nothing changes', () => {
  assert.deepEqual(
    fillWardrobeFormFromPhrase(empty, 'çiçekli elbise', 'mens'),
    { kind: 'not-understood', reason: 'not-offered', choices: [] },
  );
  assert.equal(fillWardrobeFormFromPhrase(empty, 'çiçekli elbise', 'womens').kind, 'filled');
  // With no preference resolved yet the picker lists the whole catalogue, and so does the phrase.
  assert.equal(fillWardrobeFormFromPhrase(empty, 'çiçekli elbise', null).kind, 'filled');
});

test('each reason the matcher gives is passed through unchanged', () => {
  for (const [phrase, reason] of [
    ['zzqx', 'unknown'],
    ['çanta', 'unsupported'],
    ['puffer gilet', 'ambiguous'],
    ['kot pantolon ve beyaz gömlek', 'several-pieces'],
  ]) {
    assert.deepEqual(
      fillWardrobeFormFromPhrase(empty, phrase, null), { kind: 'not-understood', reason, choices: [] }, phrase,
    );
  }
});

test('an ambiguous phrase offers the types the preference offers, in catalog order', () => {
  const choices = (phrase, preference) =>
    fillWardrobeFormFromPhrase(empty, phrase, preference).choices.map(({ typeId }) => typeId);
  assert.deepEqual(choices('siyah ceket', 'mens'), ['light_jacket', 'blazer', 'bomber_jacket', 'leather_jacket']);
  assert.deepEqual(choices('şapka', null), ['brimmed_hat', 'cap']);
  assert.equal(fillWardrobeFormFromPhrase(empty, 'ceket', null).reason, 'ambiguous');
});

test('a chosen type fills the form with the phrase colour exactly as a match would', () => {
  const chosen = fillWardrobeFormFromPhrase(empty, 'siyah ceket', 'mens', 'blazer');
  assert.equal(chosen.kind, 'filled');
  assert.equal(chosen.values.garmentTypeId, 'blazer');
  assert.deepEqual(chosen.values.colorChoice, { kind: 'option', id: 'black' });
  assert.equal(chosen.values.colorFamily, 'black');
  assert.equal(chosen.colorFilled, true);
  // A type the phrase did not offer fills nothing.
  assert.equal(fillWardrobeFormFromPhrase(empty, 'siyah ceket', 'mens', 'parka').kind, 'not-understood');
  assert.equal(fillWardrobeFormFromPhrase(empty, 'siyah ceket', 'mens', 'parka').reason, 'ambiguous');
});

test('a blank phrase asks nothing', () => {
  assert.equal(fillWardrobeFormFromPhrase(empty, '   ', null), null);
});
