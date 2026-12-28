import type { ErrorBoundaryProps } from 'expo-router';
import { StyleSheet } from 'react-native';

import { AppText, Button, Screen, Surface } from '@/components/ui';
import { useErrorAnnouncement } from '@/components/ui/use-error-announcement';
import { useMessages } from '@/localization/use-messages';
import { spacing } from '@/theme/theme';

/**
 * Expo Router's `ErrorBoundary` export for the routes of the root stack and each tab stack: a
 * screen that fails to draw is replaced by a short message and Try again, which draws it again,
 * instead of closing the app. The error itself is not shown or sent anywhere.
 *
 * It sits below the app's providers, never on the root layout: Try again there would build the
 * providers again, a second analytics client among them, and the message could not draw if a
 * provider were what failed.
 */
export function RouteErrorBoundary({ retry }: ErrorBoundaryProps) {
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
