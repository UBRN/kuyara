import { Stack } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { type ComponentProps, type ReactNode, use } from 'react';

import { LaunchStatusBarContext } from '@/components/ui/launch-curtain';

type ScreenOptions = Exclude<ComponentProps<typeof Stack>['screenOptions'], ((...args: never[]) => unknown) | undefined>;

/**
 * The stack every screen of the app sits in. Each screen names the status bar's style: iOS asks
 * the screen in view, and a full-screen modal by itself, and one that names none follows the
 * system appearance instead of the app's. While a launch layer is on screen it names the style.
 */
export function StatusBarStack({ children, screenOptions }: Readonly<{
  children?: ReactNode;
  screenOptions?: ScreenOptions;
}>) {
  const { dark } = useTheme();
  const launch = use(LaunchStatusBarContext);
  return (
    <Stack
      screenOptions={{
        animation: 'default',
        headerShown: false,
        statusBarStyle: launch ?? (dark ? 'light' : 'dark'),
        ...screenOptions,
      }}>
      {children}
    </Stack>
  );
}
