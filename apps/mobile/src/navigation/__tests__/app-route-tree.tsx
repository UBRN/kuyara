import { Redirect, Stack, Tabs } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import * as profileStackLayout from '@/app/(tabs)/(profile)/_layout';
import * as todayStackLayout from '@/app/(tabs)/(today)/_layout';
import * as weatherStackLayout from '@/app/(tabs)/weather/_layout';
import * as nativeIntent from '@/app/+native-intent';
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

/**
 * Opens `url` from a cold start on the app's whole route tree: the real stack layouts, link
 * intake and not-found route, over screens that only show their own file name. The tabs'
 * layout redirects to setup while it is unfinished, as the app's own does.
 */
export async function openLink(url: string, { setupFinished = true }: Readonly<{ setupFinished?: boolean }> = {}) {
  const screens = Object.fromEntries(screenFiles.map((file) => [file, () => <Text>{file}</Text>]));
  await renderRouter(
    {
      ...screens,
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
    { initialUrl: url },
  );
}
