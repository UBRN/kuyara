import { Redirect, Stack, Tabs } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

import * as profileStackLayout from '@/app/(tabs)/(profile)/_layout';
import * as todayStackLayout from '@/app/(tabs)/(today)/_layout';
import * as weatherStackLayout from '@/app/(tabs)/weather/_layout';
import NotFoundRoute from '@/app/+not-found';

// Every screen file under `src/app`; `incoming-link.test.mjs` compares it with the
// folder, so a new route joins the tree or fails there.
const screenFiles = [
  '(tabs)/(profile)/history',
  '(tabs)/(profile)/profile',
  '(tabs)/(profile)/settings/account',
  '(tabs)/(profile)/settings/birth-date',
  '(tabs)/(profile)/settings/delete-account',
  '(tabs)/(profile)/settings/easier-to-see',
  '(tabs)/(profile)/settings/feedback',
  '(tabs)/(profile)/settings/index',
  '(tabs)/(profile)/settings/notifications',
  '(tabs)/(profile)/settings/privacy',
  '(tabs)/(profile)/settings/service-providers',
  '(tabs)/(profile)/settings/units',
  '(tabs)/(profile)/wardrobe/[id]',
  '(tabs)/(profile)/wardrobe/index',
  '(tabs)/(profile)/wardrobe/new',
  '(tabs)/(today)/[id]',
  '(tabs)/(today)/index',
  '(tabs)/weather/index',
  '(tabs)/weather/location',
  'analytics-consent',
  'onboarding',
] as const;

// The system's record of the last link, warm ones included, as iOS keeps it.
let launchLink: string | null;
let receiveLink: (event: Readonly<{ url: string }>) => void;
let nativeIntent: typeof import('@/app/+native-intent');

// The two ways the system hands the router a link: the launch link and the listener, which the
// testing library's own stand-in drops.
jest.doMock('expo-linking', () => ({
  ...jest.requireActual<typeof import('expo-linking')>('expo-linking'),
  __esModule: true,
  getLinkingURL: () => launchLink,
  clearInitialURL: () => { launchLink = null; },
  addEventListener: (_type: 'url', listener: typeof receiveLink) => {
    receiveLink = listener;
    return { remove() {} };
  },
}));

type OpenOptions = Readonly<{
  setupFinished?: boolean;
  /** Real route files that take the place of their stand-ins. */
  routes?: Readonly<Partial<Record<(typeof screenFiles)[number], () => ReactNode>>>;
}>;

/**
 * Opens `url` from a cold start on the app's whole route tree: the real stack layouts, link
 * intake and not-found route, over screens that only show their own file name. The tabs'
 * layout redirects to setup while it is unfinished, as the app's own does.
 */
export async function openLink(url: string, { setupFinished = true, routes = {} }: OpenOptions = {}) {
  launchLink = url;
  // Required here, after the stand-in below is in place, so the intake reads it too.
  nativeIntent = jest.requireActual('@/app/+native-intent');
  const screens = Object.fromEntries(screenFiles.map((file) => [file, () => <Text>{file}</Text>]));
  return renderRouter(
    {
      ...screens,
      ...routes,
      _layout: () => <Stack />,
      '+native-intent': nativeIntent,
      '+not-found': NotFoundRoute,
      '(tabs)/_layout': () => (setupFinished ? (
        <Tabs>
          <Tabs.Screen name="(today)" />
          <Tabs.Screen name="weather" />
          <Tabs.Screen name="(profile)" />
        </Tabs>
      ) : <Redirect href="/onboarding" />),
      '(tabs)/(today)/_layout': todayStackLayout,
      '(tabs)/weather/_layout': weatherStackLayout,
      '(tabs)/(profile)/_layout': profileStackLayout,
    },
    // Without a url the router reads the launch link the system keeps, as it does on a phone.
    { initialUrl: null as unknown as string },
  );
}

/** Builds the router again in the same process: it reads what the system still keeps. */
export async function reopen() {
  // Without a kept link the router starts at its root, as it does on a phone.
  return openLink(launchLink ?? '/');
}

/** Hands the running app `url` through the router's own link listener. */
export async function deliverLink(url: string) {
  launchLink = url;
  await act(async () => receiveLink({ url }));
}

/** Opens the app at Today, then hands it `url`. */
export async function openLinkWhileRunning(url: string) {
  await openLink('/');
  await deliverLink(url);
}
