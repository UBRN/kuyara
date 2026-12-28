// The composition point that turns configuration into an adapter. A missing development key
// selects local event logging for Simulator evidence; production stays on the no-op port, so
// missing configuration can never send anything (ADR 0033 section 3).
import { resolveProductAnalyticsConfiguration } from '@/config/product-analytics-config';
import { analyticsConsentState } from '@/features/analytics/domain/analytics-consent-state';
import { DevelopmentLoggingProductAnalytics } from '@/features/analytics/data/development-logging-product-analytics';
import { noopProductAnalytics } from '@/features/analytics/data/noop-product-analytics';
import {
  cleanupPendingKey,
  createFileStorage,
  createMemoryStorage,
  createPostHogProductAnalytics,
  forceOptedOutStorage,
  type SyncStringStorage,
} from '@/features/analytics/data/posthog-product-analytics';
import type { ProductAnalytics } from '@/features/analytics/domain/product-analytics';
import type { AnalyticsConsent } from '@/features/profile/domain/profile';

function disableTelemetryOnStartup(): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { observePerformanceTelemetry } = require('./observe-performance-telemetry') as typeof import('./observe-performance-telemetry');
  observePerformanceTelemetry.setDispatching(false);
}

export function createUnavailableProductAnalytics(
  consent: AnalyticsConsent,
  suppliedStorage?: SyncStringStorage,
  disableTelemetry: () => void = disableTelemetryOnStartup,
): ProductAnalytics {
  // A missing or invalid provider configuration does not remove Observe's cleanup duty.
  // Keep the same durable marker and clear any older PostHog state before a later grant.
  const storage = suppliedStorage ?? (
    // Node-only tests have no Expo file module; a native file failure must stay visible.
    typeof navigator !== 'undefined' && navigator.product === 'ReactNative'
      ? createFileStorage()
      : createMemoryStorage()
  );
  const markCleanupPending = () => storage.setItem(cleanupPendingKey, '1');
  const clearCleanupPending = () => storage.setItem(cleanupPendingKey, '0');
  const isCleanupPending = () => {
    try { return storage.getItem(cleanupPendingKey) === '1'; }
    catch { return true; }
  };
  const reconciliation = consent === 'withdrawn'
    ? Promise.resolve().then(() => {
      markCleanupPending();
      forceOptedOutStorage(storage);
      disableTelemetry();
      clearCleanupPending();
    }).catch(() => undefined)
    : Promise.resolve();
  return {
    ...noopProductAnalytics,
    markCleanupPending,
    clearCleanupPending,
    isCleanupPending,
    whenReady: () => reconciliation,
    prepareGrant: async () => {
      await reconciliation;
      forceOptedOutStorage(storage);
      clearCleanupPending();
    },
    withdraw: async () => { forceOptedOutStorage(storage); },
  };
}

export function createProductAnalytics(
  isDevelopment: boolean,
  consent: AnalyticsConsent,
  launchSeen?: Promise<void>,
): ProductAnalytics {
  const configuration = resolveProductAnalyticsConfiguration({
    apiKey: process.env.EXPO_PUBLIC_POSTHOG_API_KEY,
    host: process.env.EXPO_PUBLIC_POSTHOG_HOST,
    isDevelopment,
  });
  if (configuration.kind !== 'enabled') {
    return isDevelopment && !process.env.EXPO_PUBLIC_POSTHOG_API_KEY?.trim()
      ? new DevelopmentLoggingProductAnalytics(consent)
      : createUnavailableProductAnalytics(consent);
  }
  return createPostHogProductAnalytics({
    apiKey: configuration.apiKey,
    host: configuration.host,
    consent,
    readConsent: analyticsConsentState.current,
    disableTelemetryOnStartup,
    launchSeen,
  });
}

let processProductAnalytics: ProductAnalytics | undefined;

/**
 * The process's one analytics client, built on the first call from the consent stored then and
 * returned unchanged after. React may run a state initialiser again for the same mount (a first
 * render that throws below it is retried from the root) and a root can mount again in one
 * process; a second client beside the first would keep sending after a withdrawal reached only
 * one of them (ADR 0033 section 4). Consent changes reach this client through its own port.
 */
export function productAnalyticsForProcess(
  isDevelopment: boolean,
  consent: AnalyticsConsent,
  launchSeen?: Promise<void>,
): ProductAnalytics {
  processProductAnalytics ??= createProductAnalytics(isDevelopment, consent, launchSeen);
  return processProductAnalytics;
}
