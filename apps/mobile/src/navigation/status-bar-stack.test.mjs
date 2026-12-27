import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// A screen in a bare stack names no status bar style and follows the system appearance.
test('every stack of the app is the one that names the status bar style', () => {
  const root = new URL('../', import.meta.url);
  const bare = readdirSync(root, { recursive: true })
    .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))
    .filter((file) => /<Stack[\s>]/.test(readFileSync(new URL(file, root), 'utf8')));
  assert.deepEqual(bare, ['navigation/status-bar-stack.tsx']);
});
