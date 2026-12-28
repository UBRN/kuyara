import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { productAnalyticsForProcess } from './data/create-product-analytics.ts';

// React may run a component's state initialiser again for one mount: a first render that throws
// below it is retried from the root, and a root can mount again in the same process. Each run
// gets the one client, so a withdrawal always reaches the client that sends (ADR 0033 section 4).
test('the process has one analytics client however often it is asked for', (t) => {
  // Exercise the process cache without loading native storage under Node.
  const key = process.env.EXPO_PUBLIC_POSTHOG_API_KEY;
  const host = process.env.EXPO_PUBLIC_POSTHOG_HOST;
  t.after(() => {
    if (key !== undefined) process.env.EXPO_PUBLIC_POSTHOG_API_KEY = key;
    if (host !== undefined) process.env.EXPO_PUBLIC_POSTHOG_HOST = host;
  });
  delete process.env.EXPO_PUBLIC_POSTHOG_API_KEY;
  delete process.env.EXPO_PUBLIC_POSTHOG_HOST;
  const first = productAnalyticsForProcess(false, 'granted');
  assert.equal(productAnalyticsForProcess(false, 'granted'), first);
  assert.equal(productAnalyticsForProcess(false, 'withdrawn'), first);
});

// The root layout cannot load under Node (it opens the database at module scope), so its use of
// the one client is checked in its source.
test('the root layout takes the process client, never a new one', async () => {
  const layout = await readFile(new URL('../../app/_layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /productAnalyticsForProcess\(__DEV__, profile\.analyticsConsent, launchSeen\)/);
  assert.doesNotMatch(layout, /\bcreateProductAnalytics\b/);
});
