import { Stack } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { type ComponentProps, type ReactNode, use } from 'react';

import { LaunchCoverContext } from '@/components/ui/launch-curtain';

type ScreenOptions = Exclude<ComponentProps<typeof Stack>['screenOptions'], ((...args: never[]) => unknown) | undefined>;

/**
 * The stack every screen of the app sits in. Each screen names the status bar's style: iOS asks
 * the screen in view, and a full-screen modal by itself, and one that names none follows the
 * system appearance instead of the app's. Under the launch curtain's Calm Current it is light.
 */
export function StatusBarStack({ children, screenOptions }: Readonly<{
  children?: ReactNode;
  screenOptions?: ScreenOptions;
}>) {
  const { dark } = useTheme();
  const covered = use(LaunchCoverContext);
  return (
    <Stack
      screenOptions={{
        animation: 'default',
        headerShown: false,
        statusBarStyle: dark || covered ? 'light' : 'dark',
        ...screenOptions,
      }}>
      {children}
    </Stack>
  );
}
