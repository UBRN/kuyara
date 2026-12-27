import assert from 'node:assert/strict';
import test from 'node:test';

import { databaseFailureOf } from './sqlite-failure.ts';

// expo-sqlite rejects every SQLite failure with the one code ERR_INTERNAL_SQLITE_ERROR; the
// SQLite result code itself travels only as "Error code <n>" in the message, on iOS and Android.
const nativeError = (code, text) =>
  new Error(`Calling the 'execAsync' function has failed\n→ Caused by: Error code ${code}: ${text}`);

test('a full disk and a damaged file are told apart by the SQLite result code', () => {
  assert.equal(databaseFailureOf(nativeError(13, 'database or disk is full')), 'disk-full');
  assert.equal(databaseFailureOf(nativeError(11, 'database disk image is malformed')), 'corrupt');
  assert.equal(databaseFailureOf(nativeError(26, 'file is not a database')), 'corrupt');
  // An extended result code carries its primary code in the low byte (SQLITE_CORRUPT_INDEX).
  assert.equal(databaseFailureOf(nativeError(779, 'database disk image is malformed')), 'corrupt');
});

test('any other failure has no database classification', () => {
  assert.equal(databaseFailureOf(nativeError(5, 'database is locked')), null);
  assert.equal(databaseFailureOf(new Error('database or disk is full')), null);
  assert.equal(databaseFailureOf('Error code 13'), null);
  assert.equal(databaseFailureOf(undefined), null);
});
