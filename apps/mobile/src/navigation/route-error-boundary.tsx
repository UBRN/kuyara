import type { ErrorBoundaryProps } from 'expo-router';
import { use } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';

import { AppText, Button, Screen, Surface } from '@/components/ui';
import { useErrorAnnouncement } from '@/components/ui/use-error-announcement';
import { LocalizationContext } from '@/localization/localization-context';
import { LocalizationProvider } from '@/localization/localization-provider';
import { useMessages } from '@/localization/use-messages';
import { createKuyaraTheme, resolveColorScheme, spacing, type SystemColorScheme } from '@/theme/theme';
import { KuyaraThemeContext } from '@/theme/theme-context';

/**
 * Expo Router's `ErrorBoundary` export for the root layout and each tab stack: a screen that
 * fails to draw is replaced by a short message and Try again, which draws it again, instead of
 * closing the app. The error itself is not shown or sent anywhere.
 *
 * The root layout's boundary sits above the profile's language and theme providers, so there
 * it draws in the device language and the system appearance.
 */
export function RouteErrorBoundary({ retry }: ErrorBoundaryProps) {
  const localization = use(LocalizationContext);
  const theme = use(KuyaraThemeContext);
  const colorScheme = useColorScheme() as SystemColorScheme;
  const content = <RouteErrorScreen retry={retry} />;
  const themed = theme
    ? content
    : <KuyaraThemeContext value={createKuyaraTheme(resolveColorScheme('system', colorScheme))}>{content}</KuyaraThemeContext>;
  return localization ? themed : <LocalizationProvider>{themed}</LocalizationProvider>;
}

function RouteErrorScreen({ retry }: Readonly<{ retry: () => Promise<void> }>) {
  const copy = useMessages().routeError;
  // VoiceOver ignores the alert role, so iOS speaks the failure itself.
  useErrorAnnouncement(`${copy.title}. ${copy.body}`);

  return (
    <Screen contentContainerStyle={styles.content} fill testID="route-error-screen">
      <Surface accessibilityRole="alert" style={styles.card} variant="elevated">
        <AppText accessibilityRole="header" style={styles.centered} variant="title">
          {copy.title}
        </AppText>
        <AppText colorRole="textSecondary" style={styles.centered}>
          {copy.body}
        </AppText>
        <Button label={copy.retryAction} onPress={() => void retry()} testID="route-error-retry" />
      </Surface>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
  },
  card: {
    alignItems: 'center',
    gap: spacing.md,
    maxWidth: 520,
    padding: spacing.lg,
    width: '100%',
  },
  centered: {
    textAlign: 'center',
  },
});
