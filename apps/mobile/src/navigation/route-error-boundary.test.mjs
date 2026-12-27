import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const exportLine = /^export \{ RouteErrorBoundary as ErrorBoundary \} from '@\/navigation\/route-error-boundary';$/m;
const route = (file) => readFile(new URL(`../app/${file}`, import.meta.url), 'utf8');

// Every route the root stack shows catches a drawing failure below the app's providers, so Try
// again draws the route again and nothing above it. The root layout itself has no boundary: its
// Try again would build the providers a second time, and with them a second analytics client
// beside the first (ADR 0033 section 4). These routes cannot all load under Jest, so their
// exports are checked here.
test('the root stack routes catch a drawing failure, and the root layout does not', async () => {
  for (const file of ['(tabs)/_layout.tsx', 'onboarding.tsx', 'analytics-consent.tsx']) {
    assert.match(await route(file), exportLine, file);
  }
  assert.doesNotMatch(await route('_layout.tsx'), /\bErrorBoundary\b/);
});
