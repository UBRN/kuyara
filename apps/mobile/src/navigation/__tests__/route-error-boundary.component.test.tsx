import { Slot } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import * as todayStackLayout from '@/app/(tabs)/(today)/_layout';
import * as profileStackLayout from '@/app/(tabs)/(profile)/_layout';
import * as weatherStackLayout from '@/app/(tabs)/weather/_layout';
import { LocalizationContext } from '@/localization/localization-context';
import { messages } from '@/localization/messages';
import { RouteErrorBoundary } from '@/navigation/route-error-boundary';
import { darkTheme } from '@/theme/theme';
import { KuyaraThemeContext } from '@/theme/theme-context';

let failing = true;
function Drawn() {
  if (failing) throw new Error('draw failed');
  return <Text>drawn</Text>;
}

beforeEach(() => {
  failing = true;
  // React reports the caught render error; the boundary is what is under test.
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

test('every tab stack catches a drawing failure in its own screens', () => {
  for (const layout of [todayStackLayout, weatherStackLayout, profileStackLayout]) {
    expect(layout).toHaveProperty('ErrorBoundary', RouteErrorBoundary);
  }
});

test('a screen that fails to draw inside a tab shows a short message, and Try again draws it again', async () => {
  await renderRouter(
    {
      _layout: () => (
        <LocalizationContext value={{ hour12: false, language: 'tr', messages: messages.tr }}>
          <KuyaraThemeContext value={darkTheme}>
            <Slot />
          </KuyaraThemeContext>
        </LocalizationContext>
      ),
      '(tabs)/_layout': () => <Slot />,
      '(tabs)/(today)/_layout': todayStackLayout,
      '(tabs)/(today)/index': Drawn,
    },
    { initialUrl: '/' },
  );

  expect(screen.getByText(messages.tr.routeError.title)).toBeOnTheScreen();
  expect(screen.getByText(messages.tr.routeError.body)).toBeOnTheScreen();
  failing = false;
  await act(async () => {
    fireEvent.press(screen.getByTestId('route-error-retry'));
  });
  expect(screen.getByText('drawn')).toBeOnTheScreen();
});

test('above every provider the message still draws, in the device language and theme', async () => {
  await renderRouter(
    {
      _layout: { default: () => <Drawn />, ErrorBoundary: RouteErrorBoundary },
      index: () => null,
    },
    { initialUrl: '/' },
  );

  expect(screen.getByText(messages.en.routeError.title)).toBeOnTheScreen();
  failing = false;
  await act(async () => {
    fireEvent.press(screen.getByTestId('route-error-retry'));
  });
  expect(screen.getByText('drawn')).toBeOnTheScreen();
});
