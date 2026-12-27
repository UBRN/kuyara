import assert from 'node:assert/strict';
import test from 'node:test';

import { databaseFailureOf } from './sqlite-failure.ts';

// The message shapes expo-sqlite 58 rejects with, from its native sources. A prepared statement
// reports "Error code <n>: <errmsg>" (ios/SQLiteResult.swift, android sqliteErrorMessage); exec,
// which every migration runs through, reports SQLite's errmsg alone (ios/NativeDatabase.swift
// `exec`, android NativeDatabaseBinding `sqlite3_exec`). The module bridge prefixes the call.
const statementError = (code, errmsg) =>
  new Error(`Calling the 'runAsync' function has failed\n→ Caused by: Error code ${code}: ${errmsg}`);
const execError = (errmsg) =>
  new Error(`Calling the 'execAsync' function has failed\n→ Caused by: ${errmsg}`);

test('a full disk is told apart by its result code or by SQLite own message', () => {
  assert.equal(databaseFailureOf(statementError(13, 'database or disk is full')), 'disk-full');
  assert.equal(databaseFailureOf(execError('database or disk is full')), 'disk-full');
  assert.equal(databaseFailureOf(new Error('database or disk is full')), 'disk-full');
});

test('a damaged file is told apart by its result code or by SQLite own message', () => {
  assert.equal(databaseFailureOf(statementError(11, 'database disk image is malformed')), 'corrupt');
  assert.equal(databaseFailureOf(statementError(26, 'file is not a database')), 'corrupt');
  // An extended result code carries its primary code in the low byte (SQLITE_CORRUPT_INDEX).
  assert.equal(databaseFailureOf(statementError(779, 'database disk image is malformed')), 'corrupt');
  assert.equal(databaseFailureOf(execError('database disk image is malformed')), 'corrupt');
  assert.equal(databaseFailureOf(execError('file is not a database')), 'corrupt');
  // A damaged schema fails the first statement, the WAL pragma, before any table is read.
  assert.equal(databaseFailureOf(execError('malformed database schema (profile) - near "x": syntax error')), 'corrupt');
});

test('any other failure has no database classification', () => {
  assert.equal(databaseFailureOf(statementError(5, 'database is locked')), null);
  assert.equal(databaseFailureOf(execError('no such table: profile')), null);
  // A JSON function's complaint about a value is not a damaged file.
  assert.equal(databaseFailureOf(execError('malformed JSON')), null);
  assert.equal(databaseFailureOf('database or disk is full'), null);
  assert.equal(databaseFailureOf(undefined), null);
});
