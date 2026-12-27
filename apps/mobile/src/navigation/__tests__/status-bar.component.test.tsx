import { Slot, Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { renderRouter } from 'expo-router/testing-library';
import { screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import * as profileStackLayout from '@/app/(tabs)/(profile)/_layout';
import * as todayStackLayout from '@/app/(tabs)/(today)/_layout';
import * as weatherStackLayout from '@/app/(tabs)/weather/_layout';
import { LaunchStatusBarContext } from '@/components/ui/launch-curtain';
import { StatusBarStack } from '@/navigation/status-bar-stack';

type Node = Readonly<{ type: string; props: Record<string, unknown>; children: readonly (Node | string)[] }>;

const leaf = () => <Text>leaf</Text>;

// iOS asks the screen in view for the status bar style, and a screen that names none follows the
// system appearance instead of the app's (react-native-screens, `RNSScreenWindowTraits.mm`). It
// asks a full-screen modal by itself, so every screen names its own.
async function screenStyles(
  initialUrl: string,
  { dark = false, launch = null }: { dark?: boolean; launch?: 'light' | 'dark' | null } = {},
) {
  await renderRouter(
    {
      _layout: {
        unstable_settings: { anchor: '(tabs)' },
        default: () => (
          <ThemeProvider value={dark ? DarkTheme : DefaultTheme}>
            <LaunchStatusBarContext value={launch}>
              <StatusBarStack>
                <Stack.Screen name="analytics-consent" options={{ presentation: 'formSheet' }} />
              </StatusBarStack>
            </LaunchStatusBarContext>
          </ThemeProvider>
        ),
      },
      onboarding: leaf,
      'analytics-consent': leaf,
      '(tabs)/_layout': () => <Slot />,
      '(tabs)/(today)/_layout': todayStackLayout,
      '(tabs)/(today)/index': leaf,
      '(tabs)/(today)/[id]': leaf,
      '(tabs)/weather/_layout': weatherStackLayout,
      '(tabs)/weather/index': leaf,
      '(tabs)/(profile)/_layout': profileStackLayout,
      '(tabs)/(profile)/profile': leaf,
      '(tabs)/(profile)/settings/index': leaf,
      '(tabs)/(profile)/wardrobe/new': leaf,
      '(tabs)/(profile)/wardrobe/[id]': leaf,
    },
    { initialUrl },
  );
  const styles: unknown[] = [];
  const visit = (node: Node | string) => {
    if (typeof node === 'string') return;
    if (/^RNS(Modal)?Screen$/.test(node.type)) {
      styles.push(node.props.statusBarStyle);
      // A modal's header sits in an inner screen of its own, which iOS answers for with the modal's.
      if (node.props.stackPresentation !== 'push') return;
    }
    node.children?.forEach(visit);
  };
  visit(screen.toJSON() as Node);
  return styles;
}

const places = [
  ['a tab root', '/'],
  ['a pushed screen', '/settings'],
  ['the full-screen Closet form', '/wardrobe/new'],
  ['the consent sheet', '/analytics-consent'],
  ['onboarding', '/onboarding'],
] as const;

describe.each([['light', false, 'dark'], ['dark', true, 'light']] as const)('in the %s theme', (_theme, dark, style) => {
  test.each(places)('every screen under %s names a status bar the theme can be read under', async (_name, url) => {
    const styles = await screenStyles(url, { dark });
    expect(styles.length).toBeGreaterThan(0);
    expect(new Set(styles)).toEqual(new Set([style]));
  });
});

test.each([['light', false], ['dark', true]] as const)(
  'a launch layer names the status bar over the %s app theme', async (_theme, dark) => {
    expect(new Set(await screenStyles('/', { dark, launch: 'light' }))).toEqual(new Set(['light']));
    expect(new Set(await screenStyles('/', { dark, launch: 'dark' }))).toEqual(new Set(['dark']));
  },
);
