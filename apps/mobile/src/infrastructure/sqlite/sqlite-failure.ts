/** The two launch failures the person can act on: free some space, or ask for help. */
export type DatabaseFailure = 'disk-full' | 'corrupt';

// expo-sqlite rejects every SQLite failure with one code, ERR_INTERNAL_SQLITE_ERROR, on both
// platforms. A prepared statement puts the SQLite result code in its message as
// "Error code <n>" (an extended code keeps its primary code in the low byte); exec, which the
// migrations run through, gives only SQLite's own errmsg, so those fixed English texts count too.
const SQLITE_CORRUPT = 11;
const SQLITE_FULL = 13;
const SQLITE_NOTADB = 26;

export function databaseFailureOf(error: unknown): DatabaseFailure | null {
  if (!(error instanceof Error)) return null;
  const code = /\bError code (\d+)\b/.exec(error.message)?.[1];
  const primary = code === undefined ? null : Number(code) & 0xff;
  if (primary === SQLITE_FULL || error.message.includes('database or disk is full')) return 'disk-full';
  if (
    primary === SQLITE_CORRUPT
    || primary === SQLITE_NOTADB
    || error.message.includes('database disk image is malformed')
    || error.message.includes('malformed database schema')
    || error.message.includes('file is not a database')
  ) return 'corrupt';
  return null;
}
