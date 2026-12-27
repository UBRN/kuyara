import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { enableLegacyHeaderAppearance, router, Stack, usePathname } from 'expo-router';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Platform, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ReducedMotionConfig, ReduceMotion } from 'react-native-reanimated';
import { use, useCallback, useEffect, useState } from 'react';

import {
  LaunchCurtain,
  type LaunchReadiness,
  LaunchScreenReadyContext,
  useLaunchReveal,
} from '@/components/ui/launch-curtain';
import { shareContent, useKeyboardPresentationHold } from '@/components/ui/system-presentation';

import { AccountApplicationProvider } from '@/features/account/application/account-application-provider';
import {
  AnalyticsConsentGate,
  isAnalyticsConsentGateEligible,
  useAnalyticsConsentHold,
} from '@/features/analytics/application/analytics-consent-gate';
import {
  AnalyticsConsentTriggerProvider,
  useAnalyticsConsentTrigger,
} from '@/features/analytics/application/analytics-consent-trigger';
import { ProductAnalyticsProvider } from '@/features/analytics/application/product-analytics-provider';
import { PerformanceTelemetryContext } from '@/features/analytics/application/use-performance-telemetry';
import { ProcessClockContext } from '@/features/analytics/application/use-process-clock';
import { analyticsConsentState } from '@/features/analytics/domain/analytics-consent-state';
import { readAnalyticsConsentSync } from '@/features/analytics/data/analytics-consent-sync-source';
import { createProductAnalytics } from '@/features/analytics/data/create-product-analytics';
import { createLaunchSession, useLaunchSessionIndex } from '@/features/analytics/application/launch-session';
import { countLaunchedSession } from '@/features/analytics/data/expo-file-session-counter';
import { launchVisibility } from '@/features/analytics/data/launch-visibility';
import {
  configureObserveTelemetry,
  observePerformanceTelemetry,
  withObserveRoot,
} from '@/features/analytics/data/observe-performance-telemetry';
import { processClock } from '@/features/analytics/data/process-clock';
import { telemetryDispatchingEnabled } from '@/features/analytics/domain/performance-telemetry';
import { ReviewRequestObserver } from '@/features/feedback/application/review-request-observer';
import { NotificationApplicationProvider } from '@/features/notifications/application/notification-application-provider';
import { NotificationApplicationContext } from '@/features/notifications/application/notification-context';
import { WeatherAlertObserver } from '@/features/notifications/application/weather-alert-observer';
import {
  registerBackgroundWeatherAlertTask,
  unregisterBackgroundWeatherAlertTask,
} from '@/features/notifications/data/expo-background-weather-alert-task';
import type { BootstrapReport } from '@/features/profile/application/profile-application-controller';
import { ProfileApplicationProvider } from '@/features/profile/application/profile-application-provider';
import { useProfileApplication } from '@/features/profile/application/profile-context';
import { wantsAnyNotification, type LocalProfile } from '@/features/profile/domain/profile';
import { BootstrapScreen } from '@/features/profile/presentation/bootstrap-screen';
import { composeBootstrapReportText } from '@/features/profile/presentation/bootstrap-report-text';
import { RecommendationApplicationProvider } from '@/features/recommendation/application/recommendation-application-provider';
import { WeatherApplicationProvider } from '@/features/weather/application/weather-application-provider';
import { WardrobeApplicationProvider } from '@/features/wardrobe/application/wardrobe-application-provider';
import { WalkthroughProvider } from '@/features/walkthrough/application/walkthrough-provider';
import { isDeepLinkLaunch } from '@/features/walkthrough/domain/walkthrough-rules';
import { defaultGarmentCut, GarmentCutProvider } from '@/garment-art';
import { openKuyaraDatabaseSync } from '@/infrastructure/sqlite/expo-sqlite-database';
import { StatusBarStack } from '@/navigation/status-bar-stack';
import { useKuyaraTheme } from '@/theme/theme-context';

// A failure to draw anything below, the providers included, shows a short message with Try
// again instead of closing the app.
export { RouteErrorBoundary as ErrorBoundary } from '@/navigation/route-error-boundary';

// The one start mark every "since launch" duration is measured from, taken here once, ahead of
// the Observe configuration and the first render (`recommendation.first_shown` reads it).
processClock.mark();

// Module scope, before the first render: Observe's expo-router integration has to be
// enabled before any screen mounts, and the same call decides whether anything is
// dispatched. The consent answer is therefore read synchronously from SQLite here, once, and
// held in memory for every gate. A consent change inside the session is stored by the profile
// repository and re-applies the configuration through the port (`setDispatching`), so
// withdrawal takes effect immediately rather than at the next launch.
analyticsConsentState.set(readAnalyticsConsentSync(openKuyaraDatabaseSync));
configureObserveTelemetry({
  dispatchingEnabled: telemetryDispatchingEnabled(analyticsConsentState.current()),
});

// Before any stack mounts: pushed screens keep the themed bar and its title font instead of the
// router's transparent iOS 26 default.
enableLegacyHeaderAppearance();

// A session is one app process the person has seen. A foreground launch is counted here, once,
// before the first render; one iOS started in the background for the weather-alert task is
// counted when it is first opened, and never if nobody opens it.
// ADR 0033 section 6: the Today consent sheet, for a profile that finished onboarding with the
// question unanswered, is asked for from the second session onwards.
const launchSession = createLaunchSession(launchVisibility, countLaunchedSession);
// The analytics client is built only then too: the SDK captures an app open as it is built.
const launchSeen = new Promise<void>((resolve) => launchVisibility.onSeen(resolve));

// A process plays its launch once: a root that mounts again in the same process (a scene
// reconnecting) is not a cold launch.
let launchPlayed = false;

// The native splash stays until the launch curtain has drawn its first frame, the same
// picture, and hands over without a fade: iOS has none by default, and Android's 400 ms
// fade would cross-dissolve over the curtain's own motion.
void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions(Platform.OS === 'android' ? { duration: 0 } : { fade: false });

// The bootstrap screen renders before the router, the database and the consent answer exist,
// so the only channel a user has for a launch failure is the system share sheet. The text is
// composed on the device and shown in the sheet before anything is sent; a dismissed or
// unavailable sheet rejects and is ignored.
function shareBootstrapReport(report: BootstrapReport): void {
  void shareContent({
    message: composeBootstrapReportText(report, {
      appVersion: Constants.expoConfig?.version,
      buildNumber: Constants.platform?.ios?.buildNumber
        ?? Constants.platform?.android?.versionCode?.toString(),
      osName: Device.osName,
      osVersion: Device.osVersion,
      modelName: Device.modelName,
    }),
  }).catch(() => undefined);
}

type ShellReport = Readonly<{ shortened: boolean; onToday: boolean }>;

/**
 * The shell's navigator has mounted. A launch from a tapped notification or a link plays the
 * shortened curtain, read from the same sources the tour reads. Both can arrive after the
 * shell: the tap that launched the app reaches the count one commit later, from the
 * notification provider's own effect, and a development client hands the router its link
 * after the first route. The report follows each, and the curtain takes the one it holds
 * when it starts.
 */
function LaunchReadyReport({ onReady }: Readonly<{ onReady: (report: ShellReport) => void }>) {
  const openedNotifications = use(NotificationApplicationContext)?.openedNotifications ?? 0;
  const pathname = usePathname();
  useEffect(() => {
    onReady({
      shortened: isDeepLinkLaunch(pathname) || openedNotifications > 0,
      onToday: pathname === '/',
    });
  }, [onReady, openedNotifications, pathname]);
  return null;
}

type ReadyApplicationShellProps = Readonly<{
  profile: LocalProfile;
  updateNotificationsOptIn: (optIn: boolean) => Promise<void>;
  onLaunchReady: (report: ShellReport) => void;
}>;

function ReadyApplicationShell({
  profile,
  updateNotificationsOptIn,
  onLaunchReady,
}: ReadyApplicationShellProps) {
  const theme = useKuyaraTheme();
  // Nothing is presented over the launch curtain; the consent sheet waits for it to go.
  const launch = useLaunchReveal();
  // The task only ever refreshes weather to reschedule notifications, so it costs the
  // device a background window for nothing while both kinds are off (ADR 0004).
  const wantsBackgroundRefresh = wantsAnyNotification(profile);
  useEffect(() => {
    void (wantsBackgroundRefresh
      ? registerBackgroundWeatherAlertTask()
      : unregisterBackgroundWeatherAlertTask());
  }, [wantsBackgroundRefresh]);
  const [analytics] = useState(() => {
    // The loaded profile is the stored answer: it also covers a launch read that failed.
    analyticsConsentState.set(profile.analyticsConsent);
    return createProductAnalytics(__DEV__, profile.analyticsConsent, launchSeen);
  });
  const pathname = usePathname();
  const sessionIndex = useLaunchSessionIndex(launchSession);
  useAnalyticsConsentHold({ ...profile, sessionIndex });
  useKeyboardPresentationHold();
  const { recommendationShown, beginConsentPresentation } = useAnalyticsConsentTrigger();
  const presentAnalyticsConsent = useCallback(() => {
    const presentation = beginConsentPresentation();
    router.push({ pathname: '/analytics-consent', params: { presentation } });
  }, [beginConsentPresentation]);
  const baseNavigationTheme = theme.isDark ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...baseNavigationTheme,
    colors: {
      ...baseNavigationTheme.colors,
      primary: theme.colors.brandPrimary,
      background: theme.colors.background,
      // O14 dark cards B: the nav chrome takes the ground, so the card is the only lifted
      // plane. Light is unchanged: its elevated plane already equals the ground.
      card: theme.colors.background,
      text: theme.colors.textPrimary,
      border: theme.colors.borderSubtle,
      notification: theme.colors.brandAccent,
    },
  };

  return (
    <ProductAnalyticsProvider analytics={analytics}>
      {/* ADR 0041: the live account session, composed only while accounts are switched on. */}
      <AccountApplicationProvider localProfileId={profile.id}>
      <NotificationApplicationProvider
        notificationsOptIn={profile.notificationsOptIn}
        persistOptIn={updateNotificationsOptIn}>
        <WeatherApplicationProvider localProfileId={profile.id}>
          <WeatherAlertObserver />
          <ReviewRequestObserver />
          <LaunchReadyReport onReady={onLaunchReady} />
          <WardrobeApplicationProvider localProfileId={profile.id}>
            <RecommendationApplicationProvider localProfileId={profile.id}>
              <ThemeProvider value={navigationTheme}>
                {/* Every garment is drawn in the cut of the profile's catalog. */}
                <GarmentCutProvider cut={profile.clothingPreference ?? defaultGarmentCut}>
                <StatusBar style={theme.isDark ? 'light' : 'dark'} />
                <AnalyticsConsentGate
                  onPresent={presentAnalyticsConsent}
                  shouldPresent={launch.done && isAnalyticsConsentGateEligible({
                    analyticsConsent: profile.analyticsConsent,
                    onboardingCompleted: profile.onboardingCompleted,
                    pathname,
                    recommendationShown,
                    sessionIndex,
                  })}
                />
                {/* Phase 8: the coach-mark tour draws above the navigator, native tabs and
                    sheets included, and reads the launch it opens in. */}
                <WalkthroughProvider sessionIndex={sessionIndex}>
                <StatusBarStack>
                  <Stack.Screen name="(tabs)" />
                  <Stack.Screen
                    name="onboarding"
                    options={{ gestureEnabled: false }}
                  />
                  <Stack.Screen
                    name="analytics-consent"
                    options={{
                      // ADR 0033 section 3: one clear question, answered before any event
                      // is captured. Accept and decline are the only exits.
                      gestureEnabled: false,
                      presentation: Platform.OS === 'ios' ? 'formSheet' : 'modal',
                      ...(Platform.OS === 'ios' ? {
                        sheetAllowedDetents: 'fitToContents' as const,
                        sheetGrabberVisible: false,
                      } : {}),
                    }}
                  />
                </StatusBarStack>
                </WalkthroughProvider>
                </GarmentCutProvider>
              </ThemeProvider>
            </RecommendationApplicationProvider>
          </WardrobeApplicationProvider>
        </WeatherApplicationProvider>
      </NotificationApplicationProvider>
      </AccountApplicationProvider>
    </ProductAnalyticsProvider>
  );
}

type ThemedApplicationShellProps = Readonly<{
  onLaunchReady: (report: ShellReport) => void;
  onLaunchFailed: () => void;
}>;

function ThemedApplicationShell({ onLaunchFailed, onLaunchReady }: ThemedApplicationShellProps) {
  const { retry, state, updateNotificationsOptIn } = useProfileApplication();
  const failed = state.status === 'error';
  useEffect(() => {
    if (failed) onLaunchFailed();
  }, [failed, onLaunchFailed]);

  if (state.status === 'loading') {
    return <BootstrapScreen status="loading" />;
  }

  if (state.status === 'error') {
    return (
      <BootstrapScreen
        onReportProblem={() => shareBootstrapReport(state.report)}
        onRetry={() => void retry()}
        databaseFailure={state.report.databaseFailure}
        reason={state.report.stage}
        status="error"
      />
    );
  }

  return (
    <AnalyticsConsentTriggerProvider>
      <ReadyApplicationShell
        onLaunchReady={onLaunchReady}
        profile={state.profile}
        updateNotificationsOptIn={updateNotificationsOptIn}
      />
    </AnalyticsConsentTriggerProvider>
  );
}

// Phase 7: the outfit detail board's tap and swipe are gesture-handler gestures, which do
// nothing, and report nothing, without this root. The package has been a native dependency
// of every build, so this is JavaScript only.
// ADR 0020: every animation plays in full whatever the system motion setting. Reanimated jumps
// to the end state under that setting by default; the override is the root's first child so
// its effect runs before any animated subtree's.
function RootLayout() {
  const [cold] = useState(() => !launchPlayed);
  useEffect(() => {
    launchPlayed = true;
  }, []);
  // A process iOS starts in the background, for the weather-alert task, plays its launch the
  // first time the person opens it rather than unseen.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    launchVisibility.onSeen(() => setSeen(true));
  }, []);
  // A full launch on Today waits for Today to draw what the device holds, so the dive never
  // plays over that render; any other first screen is ready with the shell. A shell may still learn it
  // was opened by a notification. The curtain takes the answer it holds on the frame it
  // starts and ignores any later one.
  const [shell, setShell] = useState<ShellReport | null>(null);
  const [todayDrawn, setTodayDrawn] = useState(false);
  const [failed, setFailed] = useState(false);
  const reportReady = useCallback((report: ShellReport) => {
    setShell((current) => (current?.shortened ? current : report));
  }, []);
  const reportFailed = useCallback(() => setFailed(true), []);
  const reportTodayDrawn = useCallback(() => setTodayDrawn(true), []);
  const launch: LaunchReadiness = failed ? 'failed'
    : shell === null ? 'pending'
      : shell.shortened ? 'shortened'
        : shell.onToday && !todayDrawn ? 'pending' : 'ready';

  return (
    <GestureHandlerRootView style={styles.root}>
      <ReducedMotionConfig mode={ReduceMotion.Never} />
      <LaunchCurtain cold={cold} onFirstFrame={SplashScreen.hide} readiness={launch} seen={seen}>
        <LaunchScreenReadyContext value={reportTodayDrawn}>
          <PerformanceTelemetryContext value={observePerformanceTelemetry}>
            <ProcessClockContext value={processClock}>
              <ProfileApplicationProvider>
                <ThemedApplicationShell onLaunchFailed={reportFailed} onLaunchReady={reportReady} />
              </ProfileApplicationProvider>
            </ProcessClockContext>
          </PerformanceTelemetryContext>
        </LaunchScreenReadyContext>
      </LaunchCurtain>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

// `ObserveRoot` marks the first render and mounts the router integration's storage provider.
export default withObserveRoot(RootLayout);
