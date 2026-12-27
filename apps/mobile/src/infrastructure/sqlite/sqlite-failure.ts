/** The two launch failures the person can act on: free some space, or ask for help. */
export type DatabaseFailure = 'disk-full' | 'corrupt';

// expo-sqlite rejects every SQLite failure with one code, ERR_INTERNAL_SQLITE_ERROR, on both
// platforms; the SQLite result code is only in its message, as "Error code <n>". An extended
// code keeps its primary code in the low byte.
const SQLITE_CORRUPT = 11;
const SQLITE_FULL = 13;
const SQLITE_NOTADB = 26;

export function databaseFailureOf(error: unknown): DatabaseFailure | null {
  if (!(error instanceof Error)) return null;
  const code = /\bError code (\d+)\b/.exec(error.message)?.[1];
  if (code === undefined) return null;
  const primary = Number(code) & 0xff;
  if (primary === SQLITE_FULL) return 'disk-full';
  return primary === SQLITE_CORRUPT || primary === SQLITE_NOTADB ? 'corrupt' : null;
}
