import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// A drawing failure anywhere above the tab stacks, the providers included, shows the short
// message with Try again instead of closing the app. The root layout cannot load under Jest
// (it opens the database at module scope), so its export is checked here.
test('the root layout exports the route error boundary', async () => {
  const layout = await readFile(new URL('../app/_layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /^export \{ RouteErrorBoundary as ErrorBoundary \} from '@\/navigation\/route-error-boundary';$/m);
});
