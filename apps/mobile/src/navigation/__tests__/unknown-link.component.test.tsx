import { Redirect, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import NotFoundRoute from '@/app/+not-found';

// A cold start from a link to a path the app does not have. The tabs' layout redirects to setup
// while it is unfinished, as the app's own does, so the link must end on a drawn screen either way.
async function openUnknownLink({ setupFinished }: Readonly<{ setupFinished: boolean }>) {
  await renderRouter(
    {
      _layout: () => <Stack />,
      '+not-found': NotFoundRoute,
      '(tabs)/_layout': () => (setupFinished ? <Stack /> : <Redirect href="/onboarding" />),
      '(tabs)/index': () => <Text>Today</Text>,
      onboarding: () => <Text>Setup</Text>,
    },
    { initialUrl: '/no-such-page' },
  );
}

test('an unknown link opens Today', async () => {
  await openUnknownLink({ setupFinished: true });
  expect(screen.getByText('Today')).toBeOnTheScreen();
  expect(screen).toHavePathname('/');
});

test('an unknown link before setup is finished opens setup', async () => {
  await openUnknownLink({ setupFinished: false });
  expect(screen.getByText('Setup')).toBeOnTheScreen();
  expect(screen).toHavePathname('/onboarding');
});
