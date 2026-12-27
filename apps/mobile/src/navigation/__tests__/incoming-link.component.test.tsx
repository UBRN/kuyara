import { screen } from '@testing-library/react-native';
import { unstable_enablePerformanceIntegration, unstable_performance } from 'expo-router';
import { getNavigationMetricParams } from '../../../node_modules/expo-observe/build/integrations/navigationConfig';

import { telemetryFilteredRouteParams } from '@/features/analytics/domain/telemetry-route-params';
import { openLink, openLinkWhileRunning } from '@/navigation/__tests__/app-route-tree';

unstable_enablePerformanceIntegration();

type PageDetail = Readonly<{ params?: Record<string, unknown>; pathname: string }>;

// What Observe attaches to each navigation metric, computed by its own code from the marks the
// router recorded for this link.
function navigationMetrics() {
  return unstable_performance.getEntriesByName('expo-router:page-focused').map((entry) => {
    const { params, pathname } = (entry as PerformanceEntry & { detail: PageDetail }).detail;
    return getNavigationMetricParams({ filteredParams: [...telemetryFilteredRouteParams] }, params, pathname);
  });
}

beforeEach(() => unstable_performance.clearMarks());

test('a link to a page the app does not have opens Today', async () => {
  await openLink('/no-such-page/missing');
  expect(screen.getByText('(tabs)/(today)/index')).toBeOnTheScreen();
  expect(screen).toHavePathname('/');
});

test('a link to a page the app does not have opens setup while setup is unfinished', async () => {
  await openLink('/no-such-page/missing', { setupFinished: false });
  expect(screen.getByText('onboarding')).toBeOnTheScreen();
  expect(screen).toHavePathname('/onboarding');
});

// ADR 0033 section 7: a navigation metric carries the route pattern and nothing a link wrote.
test.each([
  ['a parameter named like a router key', '/profile?params=gizli%20not', '/profile'],
  ['a parameter the app does not know', '/history?baska=gizli', '/history'],
  ['a fragment', '/settings/units#gizli', '/settings/units'],
  ['a full link', 'kuyara:///profile?screen=gizli&params=gizli', '/profile'],
])('%s never reaches a navigation metric', async (_name, url, pathname) => {
  await openLink(url);
  expect(screen).toHavePathname(pathname);
  expect(navigationMetrics()).toEqual([{ routeParams: {}, url: pathname }]);
});

test.each([
  ['an unknown path', '/gizli/not'],
  ['an outfit id', '/gizli-not'],
  ['a known parameter', '/wardrobe?category=gizli&added=gizli'],
])('%s never reaches a navigation metric', async (_name, url) => {
  await openLink(url);
  const metrics = navigationMetrics();
  expect(metrics.length).toBeGreaterThan(0);
  expect(JSON.stringify(metrics)).not.toContain('gizli');
});

// The router decodes a value more than once and reads what comes out as a query again.
describe.each([['cold', openLink], ['warm', openLinkWhileRunning]])('a %s start', (_start, open) => {
  test.each([
    ['an encoded ampersand', 'category=top%26not%3Dgizli'],
    ['an encoded hash', 'category=top%23gizli'],
    ['an ampersand encoded twice', 'filter=wanted%2526not%253Dgizli'],
    ['free text', 'category=gizli%20kazak&added=gizli&colors=primary_top.navy.gizli'],
  ])('leaves %s in a known parameter out of the router', async (_name, query) => {
    await open(`kuyara:///wardrobe?${query}`);
    expect(screen.getByText('(tabs)/(profile)/wardrobe/index')).toBeOnTheScreen();
    expect(navigationMetrics().length).toBeGreaterThan(0);
    expect(JSON.stringify(unstable_performance.getEntries())).not.toContain('gizli');
  });

  test('gives the route a value it knows', async () => {
    await open('kuyara:///wardrobe?category=top&filter=wanted#gizli');
    expect(screen).toHaveSearchParams({ category: 'top', filter: 'wanted' });
  });

  test('never makes a parameter of an encoded path', async () => {
    await open('kuyara:///profile%3Fnot%3Dgizli%23gizli');
    expect(screen.getByText('(tabs)/(today)/[id]')).toBeOnTheScreen();
    expect(JSON.stringify(navigationMetrics())).not.toContain('gizli');
  });
});

// ADR 0042 section 6: the phrase is stored nowhere, the router's own record of marks included.
test('a Siri phrase never enters the router', async () => {
  await openLink('kuyara:///wardrobe/new?phrase=gizli%20g%C3%B6mlek');
  expect(screen.getByText('(tabs)/(profile)/wardrobe/new')).toBeOnTheScreen();
  expect(unstable_performance.getEntries().length).toBeGreaterThan(0);
  expect(JSON.stringify(unstable_performance.getEntries())).not.toContain('gizli');
});
