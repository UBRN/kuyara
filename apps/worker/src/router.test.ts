import assert from 'node:assert/strict';
import test from 'node:test';

import {
  aiProbeV1SuccessSchema,
  aiProbeV2SuccessSchema,
  weatherV1SuccessSchema,
  weatherV2SuccessSchema,
} from '@kuyara/contracts';

import { createAiHandler } from './ai/ai-handler.ts';
import type { AiProvider } from './ai/ai-provider.ts';
import { createProbeHandler, createProbeV2Handler } from './ai/probe-handler.ts';
import { createRouter, type ExecutionContext } from './router.ts';
import { createWeatherHandler } from './weather-handler.ts';
import { DeterministicMockWeatherProvider } from './weather/__tests__/mock-weather-provider.ts';

const fixedNow = '2026-08-01T09:30:00.000Z';
const weatherBody = {
  latitudeE2: 4101,
  longitudeE2: 2898,
  timeZone: 'Europe/Istanbul',
};

// A fake `ExecutionContext`; the router only forwards it to the handlers.
function fakeContext() {
  const pending: Promise<unknown>[] = [];
  return { pending, waitUntil(promise: Promise<unknown>) { pending.push(promise); } };
}

function router({ aiReady = true, providers = [] }: { aiReady?: boolean; providers?: AiProvider[] } = {}) {
  const probeDependencies = {
    providers,
    rateLimiter: { limit: async () => ({ success: true }) },
    dailyCounter: { increment: async () => 1 },
    now: () => new Date(fixedNow),
  };
  const route = createRouter({
    placeSearchHandler: async () => Response.json({ data: { places: [], attribution: ['open-meteo', 'geonames'] } }),
    accountDeleteHandler: async () => Response.json({ data: { status: 'deleted' } }),
    feedbackHandler: async () => Response.json({ data: { status: 'received' } }),
    weatherHandler: createWeatherHandler({
      provider: new DeterministicMockWeatherProvider({ now: () => fixedNow }),
      rateLimiter: { limit: async () => ({ success: true }) },
    }),
    aiHandler: createAiHandler({ providers }),
    probeHandler: createProbeHandler(probeDependencies),
    probeV2Handler: createProbeV2Handler(probeDependencies),
    appConfigHandler: async () => Response.json({ data: { siriCard: 'on' } }),
    aiReady,
  });
  return (request: Request, ctx: ExecutionContext = fakeContext()) => route(request, ctx);
}

function validAiOutput() {
  return { data: { picks: [
    { optionId: 'probe-casual', archetypeId: 'weekend_relaxed' },
    { optionId: 'probe-smart', archetypeId: 'smart_casual' },
    { optionId: 'probe-formal', archetypeId: 'office_ready' },
  ] } };
}

async function assertJson(response: Response, status: number, body: unknown) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.deepEqual(await response.json(), body);
}

test('GET health returns ok and other methods return Allow GET', async () => {
  const handle = router();
  await assertJson(
    await handle(new Request('http://localhost/v1/health')),
    200,
    { data: { status: 'ok' } },
  );
  const response = await handle(new Request('http://localhost/v1/health', { method: 'POST' }));
  assert.equal(response.headers.get('allow'), 'GET');
  await assertJson(response, 405, { error: { code: 'method_not_allowed' } });
});

test('AI readiness reports plain configuration state without calling a provider', async () => {
  let providerCalls = 0;
  const spyProvider: AiProvider = {
    id: 'workers-ai',
    model: '@cf/example/model',
    async generateOutfits() {
      providerCalls += 1;
      throw new Error('readiness must not call providers');
    },
  };
  await assertJson(
    await router({ aiReady: true, providers: [spyProvider] })(
      new Request('http://localhost/v1/ai/ready'),
    ),
    200,
    { data: { status: 'ready' } },
  );
  await assertJson(
    await router({ aiReady: false, providers: [] })(
      new Request('http://localhost/v1/ai/ready'),
    ),
    200,
    { data: { status: 'not_configured' } },
  );
  assert.equal(providerCalls, 0);
});

test('non-GET readiness returns method_not_allowed with Allow GET', async () => {
  const response = await router()(
    new Request('http://localhost/v1/ai/ready', { method: 'POST' }),
  );
  assert.equal(response.headers.get('allow'), 'GET');
  await assertJson(response, 405, { error: { code: 'method_not_allowed' } });
});

test('POST AI probe routes to the probe handler', async () => {
  const response = await router({ providers: [{
    id: 'workers-ai',
    model: '@cf/example/model',
    generateOutfits: async () => validAiOutput(),
  }] })(new Request('http://localhost/v1/ai/probe', { method: 'POST' }));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(aiProbeV1SuccessSchema.safeParse(body).success, true);
  assert.equal(body.data.status, 'ok');
});

test('POST v2 AI probe routes to the v2 probe handler and names Haiku', async () => {
  const response = await router({ providers: [{
    id: 'haiku',
    model: 'claude-haiku-5-5',
    generateOutfits: async () => validAiOutput(),
  }] })(new Request('http://localhost/v2/ai/probe', { method: 'POST' }));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(aiProbeV2SuccessSchema.safeParse(body).success, true);
  assert.deepEqual(body.data.assistant, { providerId: 'haiku', model: 'claude-haiku-5-5' });
});

test('GET AI probe returns method_not_allowed with Allow POST', async () => {
  const response = await router()(new Request('http://localhost/v1/ai/probe'));
  assert.equal(response.headers.get('allow'), 'POST');
  await assertJson(response, 405, { error: { code: 'method_not_allowed' } });
});

test('unknown paths return not_found for GET and POST', async () => {
  const handle = router();
  for (const method of ['GET', 'POST']) {
    await assertJson(
      await handle(new Request('http://localhost/v1/unknown', { method })),
      404,
      { error: { code: 'not_found' } },
    );
  }
});

test('weather POST still succeeds and weather GET still owns its 405 response', async () => {
  const handle = router();
  const successResponse = await handle(new Request('http://localhost/v1/weather', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(weatherBody),
  }));
  const body = await successResponse.json();
  assert.equal(successResponse.status, 200);
  assert.equal(successResponse.headers.get('cache-control'), 'no-store');
  assert.equal(weatherV1SuccessSchema.safeParse(body).success, true);

  const methodResponse = await handle(new Request('http://localhost/v1/weather'));
  assert.equal(methodResponse.headers.get('allow'), 'POST');
  await assertJson(methodResponse, 405, { error: { code: 'method_not_allowed' } });
});

test('the weather route is served at both versions by the same handler', async () => {
  const handle = router();
  const response = await handle(new Request('http://localhost/v2/weather', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(weatherBody),
  }));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(weatherV2SuccessSchema.safeParse(body).success, true);
  assert.equal(body.data.daily.length, 7);

  const methodResponse = await handle(new Request('http://localhost/v2/weather'));
  assert.equal(methodResponse.headers.get('allow'), 'POST');
  await assertJson(methodResponse, 405, { error: { code: 'method_not_allowed' } });
});

test('the router forwards the execution context to every route handler', async () => {
  const seen: [string, ExecutionContext][] = [];
  const handler = (name: string) => async (_request: Request, ctx: ExecutionContext) => {
    seen.push([name, ctx]);
    return new Response(null, { status: 204 });
  };
  const route = createRouter({
    placeSearchHandler: handler('places'),
    accountDeleteHandler: handler('account'),
    feedbackHandler: handler('feedback'),
    weatherHandler: handler('weather'),
    aiHandler: handler('ai'),
    probeHandler: handler('probe'),
    probeV2Handler: handler('probe-v2'),
    appConfigHandler: handler('app-config'),
    aiReady: true,
  });
  const ctx = fakeContext();
  const paths = ['/v1/places/search', '/v1/account/delete', '/v1/feedback', '/v1/weather', '/v2/weather', '/v1/ai/recommend',
    '/v2/ai/recommend', '/v1/ai/probe', '/v2/ai/probe', '/v1/app-config'];
  for (const path of paths) {
    await route(new Request(`http://localhost${path}`, { method: 'POST' }), ctx);
  }
  assert.deepEqual(seen, [
    ['places', ctx], ['account', ctx], ['feedback', ctx], ['weather', ctx], ['weather', ctx], ['ai', ctx], ['ai', ctx], ['probe', ctx], ['probe-v2', ctx], ['app-config', ctx],
  ]);
});

// An unexpected throw in any route answers with the stable JSON envelope in that route's own
// generic code, never workerd's HTML error page, and nothing of the thrown error (message, stack,
// provider text) leaves the Worker.
test('a route that throws answers its generic error code and leaks nothing of the error', async () => {
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const thrown = new Error('provider said: secret-token-123 at /internal/config');
    const handle = createRouter({
      placeSearchHandler: async () => { throw thrown; },
      accountDeleteHandler: async () => { throw thrown; },
      feedbackHandler: () => { throw thrown; },
      weatherHandler: async () => { throw thrown; },
      aiHandler: async () => { throw 'not an Error'; },
      probeHandler: async () => { throw thrown; },
      probeV2Handler: async () => { throw thrown; },
      appConfigHandler: async () => { throw thrown; },
      aiReady: true,
    });
    const send = (path: string) => handle(new Request(`http://localhost${path}`, { method: 'POST' }), fakeContext());
    // Each answer is the code that route's own contract lists for a failure it cannot name.
    for (const [path, status, code] of [
      ['/v1/weather', 500, 'internal_error'],
      ['/v2/ai/recommend', 500, 'internal_error'],
      ['/v1/places/search', 500, 'internal_error'],
      ['/v1/account/delete', 500, 'internal_error'],
      ['/v1/feedback', 503, 'unavailable'],
      ['/v1/app-config', 503, 'unavailable'],
    ] as const) {
      const response = await send(path);
      assert.equal((await response.clone().text()).includes('secret-token-123'), false, path);
      await assertJson(response, status, { error: { code } });
    }
  } finally {
    console.warn = originalWarn;
  }
});

// The log names the route and a closed class word, never the thrown value's own name, which
// any code can set to a provider's text.
test('a route that throws logs only the route and a fixed class word', async () => {
  const warnings: unknown[] = [];
  const originalWarn = console.warn;
  console.warn = (entry: unknown) => { warnings.push(entry); };
  try {
    const renamed = new TypeError('x');
    renamed.name = 'secret-token-123';
    const custom = new Error('x');
    custom.name = 'ProviderError: secret-token-123';
    const throwing = (value: unknown) => async () => { throw value; };
    const handle = createRouter({
      placeSearchHandler: throwing(custom),
      accountDeleteHandler: throwing(new RangeError('x')),
      feedbackHandler: throwing(new Error('x')),
      weatherHandler: throwing(renamed),
      aiHandler: throwing('not an Error'),
      probeHandler: throwing(new Error('x')),
      probeV2Handler: throwing(new Error('x')),
      appConfigHandler: throwing(new Error('x')),
      aiReady: true,
    });
    for (const path of ['/v1/weather', '/v2/ai/recommend', '/v1/places/search', '/v1/account/delete']) {
      await handle(new Request(`http://localhost${path}`, { method: 'POST' }), fakeContext());
    }
    assert.deepEqual(warnings, [
      { event: 'route_threw', route: '/v1/weather', error: 'TypeError' },
      { event: 'route_threw', route: '/v2/ai/recommend', error: 'other' },
      { event: 'route_threw', route: '/v1/places/search', error: 'Error' },
      { event: 'route_threw', route: '/v1/account/delete', error: 'RangeError' },
    ]);
  } finally {
    console.warn = originalWarn;
  }
});
