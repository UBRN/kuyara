import assert from 'node:assert/strict';
import test from 'node:test';

import { createAccountSyncFlow } from '../../features/account/application/account-sync.ts';
import { createSqliteAccountRowsSource } from '../../features/account/data/sqlite-account-rows-source.ts';
import { emptyRows, historyDay, stamp, uuid, wardrobeItem } from '../../features/account/__tests__/account-fixtures.mjs';
import { SqliteOutfitHistoryRepository } from '../../features/recommendation/data/sqlite-outfit-history-repository.ts';
import { createWardrobeFormValues, mapWardrobeUpdateValues } from '../../features/wardrobe/application/wardrobe-form.ts';
import { SqliteWardrobeLocalDataSource } from '../../features/wardrobe/data/sqlite-wardrobe-local-data-source.ts';
import { LocalWardrobeRepository } from '../../features/wardrobe/data/wardrobe-repository.ts';
import { migrateDatabase } from './migrations.ts';
import { NodeSqliteDatabase } from '../../../test/node-sqlite-database.mjs';

// Photos stay on the phone (ADR 0041 section 3). These pin that a photo change never sends the
// row's synced fields, and that keeping it off the account loses no other phone's edit.

const profileId = '018f0f4d-1d45-4ae7-a8f1-796e8297d3b4';
const day = '2026-09-10';
const closetPhoto = `kuyara/wardrobe/photos/${uuid(7)}.jpg`;
const lookPhoto = `kuyara/history/photos/${uuid(8)}.jpg`;

/** The account's Closet and History: each upload arrives after the last, and the last arrival wins. */
function createAccount() {
  let arrivals = 0;
  const tables = { wardrobeItems: new Map(), outfitHistory: new Map() };
  const account = {
    uploads: [],
    duringUpload: null,
    arrive(table, row) {
      arrivals += 1;
      tables[table].set(row.id, { row, serverUpdatedAt: `2026-10-01T00:00:00.${String(arrivals).padStart(6, '0')}Z` });
    },
    row: (table, id) => tables[table].get(id).row,
    pullSnapshot: async () => assert.fail('first link'),
    async upload(_user, sent, confirm) {
      account.uploads.push(sent);
      for (const table of Object.keys(tables)) sent[table].forEach((row) => account.arrive(table, row));
      const during = account.duringUpload;
      account.duringUpload = null;
      await during?.();
      await confirm(sent);
    },
    async pull(_user, cursor) {
      const read = (table) => [...tables[table].values()]
        .filter(({ serverUpdatedAt }) => cursor[table] === null || serverUpdatedAt >= cursor[table]);
      const wardrobeItems = read('wardrobeItems');
      const outfitHistory = read('outfitHistory');
      return { ...emptyRows(), wardrobeItems, outfitHistory, arrivals: [
        ...wardrobeItems.map(({ serverUpdatedAt }) => ({ table: 'wardrobeItems', serverUpdatedAt })),
        ...outfitHistory.map(({ serverUpdatedAt }) => ({ table: 'outfitHistory', serverUpdatedAt })),
      ] };
    },
  };
  return account;
}

/** The Closet's data source with a hook between the repository's read of a piece and its write. */
class RacingWardrobeSource extends SqliteWardrobeLocalDataSource {
  race = null;

  async getActiveItem(...args) {
    const record = await super.getActiveItem(...args);
    const race = this.race;
    this.race = null;
    await race?.();
    return record;
  }
}

async function setup(t) {
  const database = new NodeSqliteDatabase();
  t.after(() => database.close());
  await migrateDatabase(database);
  await database.runAsync(`INSERT INTO local_profiles (singleton_key, id, language_preference, theme_preference,
    onboarding_completed, created_at, updated_at) VALUES (1, ?, 'system', 'system', 0, ?, ?)`, [profileId, stamp(0), stamp(0)]);
  let clock = Date.parse(stamp(20));
  const now = () => new Date(clock += 60_000).toISOString();
  const closetSource = new RacingWardrobeSource(database);
  const closet = new LocalWardrobeRepository(closetSource, { createId: () => uuid(50), now });
  const photos = { resolveUri: () => null, copyStaged: async () => lookPhoto, discardStaged: async () => {},
    deleteStored: async () => {} };
  const history = new SqliteOutfitHistoryRepository(database, () => uuid(51), now, photos);
  const account = createAccount();
  const source = createSqliteAccountRowsSource(database);
  const sync = () => createAccountSyncFlow(source, account, now).sync('user-a', true);
  const stored = async (sql) => ({ ...(await database.getFirstAsync(sql)) });
  // Both phones hold the piece and the look.
  account.arrive('wardrobeItems', wardrobeItem(1, { name: 'Old name' }));
  account.arrive('outfitHistory', historyDay(2, day));
  await sync();
  const changeLookPhoto = async () => {
    const [look] = await history.day(profileId, day);
    await history.log(profileId, day, look.outfit, { kind: 'replace', stagedUri: 'file:///staged.jpg' }, look.pieceColors);
  };
  return { closet, closetSource, history, account, sync, stored, changeLookPhoto };
}

test('a photo change alone sends nothing, so it never brings back a piece or a look deleted on another phone', async (t) => {
  const { closet, account, sync, stored, changeLookPhoto } = await setup(t);
  account.arrive('wardrobeItems', wardrobeItem(1, { name: 'Old name', updatedAt: stamp(5), deletedAt: stamp(5) }));
  account.arrive('outfitHistory', historyDay(2, day, { updatedAt: stamp(5), deletedAt: stamp(5) }));

  // Before this phone pulls the deletions, it changes only the photos.
  await closet.updateItem({ id: uuid(1), localProfileId: profileId, photoRelativePath: closetPhoto });
  await changeLookPhoto();
  await sync();

  assert.deepEqual(account.uploads, []);
  assert.equal(account.row('wardrobeItems', uuid(1)).deletedAt, stamp(5));
  assert.equal(account.row('outfitHistory', uuid(2)).deletedAt, stamp(5));
  assert.deepEqual(await stored('SELECT deleted_at, photo_relative_path, pending_sync FROM wardrobe_items'),
    { deleted_at: stamp(5), photo_relative_path: closetPhoto, pending_sync: 0 });
  assert.deepEqual(await stored('SELECT deleted_at, photo_path, pending_sync FROM outfit_history'),
    { deleted_at: stamp(5), photo_path: lookPhoto, pending_sync: 0 });
});

test('a photo saved from a form opened before another phone renamed the piece keeps the new name', async (t) => {
  const { closet, account, sync, stored } = await setup(t);
  const initialValues = createWardrobeFormValues(await closet.getActiveItem(profileId, uuid(1)));
  account.arrive('wardrobeItems', wardrobeItem(1, { name: 'Renamed elsewhere', updatedAt: stamp(6) }));
  await sync();

  // Saved as it opened, the form names no field and writes nothing.
  const asOpened = mapWardrobeUpdateValues(initialValues, initialValues);
  assert.equal((await closet.updateItem({ ...asOpened, id: uuid(1), localProfileId: profileId })).name, 'Renamed elsewhere');
  // The person changes only the photo and saves the form as it opened.
  await closet.updateItem({ ...asOpened, id: uuid(1), localProfileId: profileId, photoRelativePath: closetPhoto });
  await sync();

  assert.deepEqual(await stored('SELECT name, photo_relative_path, pending_sync FROM wardrobe_items'),
    { name: 'Renamed elsewhere', photo_relative_path: closetPhoto, pending_sync: 0 });
  assert.equal(account.row('wardrobeItems', uuid(1)).name, 'Renamed elsewhere');
  assert.deepEqual(account.uploads, []);
});

test('a rename landing between a photo save\'s read and its write stays, on the phone and on the account', async (t) => {
  const { closet, closetSource, account, sync, stored } = await setup(t);
  closetSource.race = async () => {
    account.arrive('wardrobeItems', wardrobeItem(1, { name: 'Renamed elsewhere', updatedAt: stamp(6) }));
    await sync();
  };

  await closet.updateItem({ id: uuid(1), localProfileId: profileId, photoRelativePath: closetPhoto });

  assert.deepEqual(await stored('SELECT name, photo_relative_path, pending_sync FROM wardrobe_items'),
    { name: 'Renamed elsewhere', photo_relative_path: closetPhoto, pending_sync: 0 });
  await sync();
  assert.equal(account.row('wardrobeItems', uuid(1)).name, 'Renamed elsewhere');
  assert.deepEqual(account.uploads, []);
});

test('a photo changed while an upload waits for the account leaves nothing waiting, so a later deletion elsewhere stands', async (t) => {
  const { closet, history, account, sync, stored, changeLookPhoto } = await setup(t);
  // This phone renames the piece and repaints the look, so both wait to upload.
  await closet.updateItem({ id: uuid(1), localProfileId: profileId, name: 'Renamed here' });
  const [look] = await history.day(profileId, day);
  await history.log(profileId, day, look.outfit, { kind: 'keep' }, { primary_top: 'burgundy' });
  account.duringUpload = async () => {
    await closet.updateItem({ id: uuid(1), localProfileId: profileId, photoRelativePath: closetPhoto });
    await changeLookPhoto();
  };
  await sync();

  assert.equal(account.uploads.length, 1);
  assert.deepEqual(await stored('SELECT name, photo_relative_path, pending_sync FROM wardrobe_items'),
    { name: 'Renamed here', photo_relative_path: closetPhoto, pending_sync: 0 });
  assert.deepEqual(await stored('SELECT photo_path, pending_sync FROM outfit_history'),
    { photo_path: lookPhoto, pending_sync: 0 });

  // The other phone then deletes both; the next pass sends nothing over the deletions.
  account.arrive('wardrobeItems', wardrobeItem(1, { name: 'Renamed here', updatedAt: stamp(9), deletedAt: stamp(9) }));
  account.arrive('outfitHistory', historyDay(2, day, { updatedAt: stamp(9), deletedAt: stamp(9) }));
  await sync();
  assert.equal(account.uploads.length, 1);
  assert.equal(account.row('wardrobeItems', uuid(1)).deletedAt, stamp(9));
  assert.equal(account.row('outfitHistory', uuid(2)).deletedAt, stamp(9));
});
