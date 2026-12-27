// The app's only importer of `expo-observe`, guarded by architecture-invariants.test.mjs. Everything
// above this file depends on the `PerformanceTelemetry` port, exactly as product analytics
// depends on `ProductAnalytics` rather than on PostHog.
//
// Verified against the installed `expo-observe@58.1.2` and `expo-app-metrics@58.1.2`:
//
// - `configure()` is a full replacement the native side persists in its own UserDefaults
//   suite, and `shouldDispatch()` reads that persisted value at dispatch time, so calling
//   it again with a new `dispatchingEnabled` takes effect in the same session. Re-calling
//   it with the same `integrations` is safe: the router integration's `enable()` only sets
//   a boolean, and the provider only throws when the integration is *toggled* after mount.
// - `errorHandlingEnabled` is left at its default. Unhandled JS errors are recorded from the
//   first import of `expo-app-metrics`; only dispatch is consent-gated.
// - The library has its own consent, which it reads as granted while Info.plist carries none,
//   and then it stores rows and later sends crash reports from before the answer. The config
//   plugin in app.json starts every install at `not-granted`. The stored answer reaches Observe
//   at launch and a withdrawal revokes at once: while not granted it stores nothing, and a revoke
//   deletes what it kept. A grant inside the session reaches Observe only at the next launch,
//   because a grant makes it save the current launch's startup metrics, measured before the
//   answer. `dispatchingEnabled` stays as a second gate. Network traces are opt-in and off.
// - Both packages call `requireNativeModule` at module scope, which throws wherever the
//   native module is absent (web, a build without the module). The require below is guarded
//   so importing this adapter is always safe and telemetry simply goes silent.
// - `dispatchingEnabled` gates delivery, not recording. A disabled dispatch advances the
//   native cursor past stored rows, so a grant must finish one before enabling delivery.
//   Consent also gates the app's own emission through `canEmit()` below.
import { useCallback } from 'react';
import type { ComponentType } from 'react';

import type {
  PerformanceTelemetry,
  PerformanceTelemetryEventName,
  TelemetryAttributes,
  TelemetryError,
} from '@/features/analytics/domain/performance-telemetry';
import { telemetryFilteredRouteParams } from '@/features/analytics/domain/telemetry-route-params';
import { analyticsConsentState } from '@/features/analytics/domain/analytics-consent-state';
import { launchVisibility } from '@/features/analytics/data/launch-visibility';
import type { AnalyticsConsent } from '@/features/profile/domain/profile';

type ObserveApi = typeof import('expo-observe');

function loadObserve(): ObserveApi | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-observe') as ObserveApi;
  } catch {
    return null;
  }
}

// Resolved once, at import time, so the hook binding below is a module constant rather than
// a per-render decision.
const observe = loadObserve();

type ObserveConfiguration = Readonly<{
  dispatchingEnabled: boolean;
  environment: string;
  dispatchInDebug: boolean;
}>;

let applied: ObserveConfiguration | null = null;
let dispatchChange = 0;
let readStoredConsent: () => AnalyticsConsent = analyticsConsentState.current;

function apply(configuration: ObserveConfiguration): void {
  try {
    observe?.Observe.configure({
      dispatchingEnabled: configuration.dispatchingEnabled,
      dispatchInDebug: configuration.dispatchInDebug,
      environment: configuration.environment,
      integrations: {
        'expo-router': { filteredParams: [...telemetryFilteredRouteParams] },
      },
    });
  } catch (error) {
    // A consent change must observe this failure before it stores the new answer.
    throw error;
  }
  applied = configuration;
}

async function handLaunchConsent(granted: boolean): Promise<void> {
  try {
    await observe?.Observe.setConsent(granted ? 'granted' : 'not-granted');
  } catch {
    // Safe: the answer stays stored and `dispatchingEnabled` still gates delivery.
  }
}

async function revokeConsent(): Promise<void> {
  await observe?.Observe.setConsent('not-granted');
}

// A debug build dispatches nothing in normal operation. The flag exists so one verification
// run can reach the dashboard, and it is off unless the environment sets it explicitly.
function dispatchInDebugRequested(): boolean {
  return process.env.EXPO_PUBLIC_KUYARA_OBSERVE_DISPATCH_IN_DEBUG === '1';
}

/**
 * Called once at module scope from the root layout, before any screen mounts, because the
 * expo-router integration cannot be enabled after the tree is mounted.
 */
export function configureObserveTelemetry(
  input: Readonly<{
    dispatchingEnabled: boolean;
    readConsent?: () => AnalyticsConsent;
  }>,
): void {
  if (input.readConsent) readStoredConsent = input.readConsent;
  void handLaunchConsent(input.dispatchingEnabled);
  try {
    apply({
      dispatchingEnabled: input.dispatchingEnabled,
      environment: __DEV__ ? 'development' : 'production',
      dispatchInDebug: dispatchInDebugRequested(),
    });
  } catch {
    // Launch stays usable; an interactive consent change reports configuration failures.
  }
}

// The app records nothing of its own before the person has answered. `applied` is null until the root
// layout configures, so the window before configuration is silent too.
function canEmit(): boolean {
  return applied?.dispatchingEnabled === true && readStoredConsent() === 'granted';
}

export const observePerformanceTelemetry: PerformanceTelemetry = {
  isApplied: () => applied?.dispatchingEnabled === true,
  logEvent(name: PerformanceTelemetryEventName, attributes: TelemetryAttributes) {
    if (!canEmit()) return;
    try {
      observe?.Observe.logEvent(name, { attributes: { ...attributes } });
    } catch {
      // Telemetry never breaks the path it observes.
    }
  },
  reportError(error: TelemetryError) {
    if (!canEmit()) return;
    try {
      observe?.Observe.reportError(error);
    } catch {
      // As above: this is called from a catch block.
    }
  },
  discardPending() {
    // While delivery is disabled the native dispatch advances the cursor past the stored
    // rows instead of sending them. While it is enabled that call would deliver them.
    // Limit: the native dispatch checks an in-memory retry wait first, so while Observe waits
    // to retry a failed send this moves nothing, and JavaScript cannot clear that wait.
    if (applied?.dispatchingEnabled !== false) return Promise.resolve();
    return observe?.Observe.dispatchEvents() ?? Promise.resolve();
  },
  setDispatching(enabled: boolean) {
    const change = ++dispatchChange;
    const configuration = {
      dispatchingEnabled: enabled,
      environment: applied?.environment ?? (__DEV__ ? 'development' : 'production'),
      dispatchInDebug: applied?.dispatchInDebug ?? dispatchInDebugRequested(),
    };
    if (!enabled) {
      // Every withdrawal asks Observe, even when delivery is already off: a revoke it could not
      // save leaves delivery off, and the retry must not take that for success.
      const revoke = revokeConsent();
      if (applied?.dispatchingEnabled === false) return revoke;
      try {
        apply(configuration);
      } catch (error) {
        revoke.catch(() => {
          // The configure failure below is the one this withdrawal reports.
        });
        throw error;
      }
      return revoke;
    }
    if (applied?.dispatchingEnabled === enabled) return Promise.resolve();
    // A failed cursor flush must leave delivery disabled. A later withdrawal cancels
    // an in-flight grant so it cannot re-enable dispatch after consent changes.
    return (observe?.Observe.dispatchEvents() ?? Promise.resolve())
      .then(() => {
        if (change === dispatchChange && readStoredConsent() === 'granted') {
          apply(configuration);
        }
      });
  },
};

export type MarkInteractive = (params: TelemetryAttributes) => void;

function useObserveMarkInteractive(): MarkInteractive {
  // Safe: this binding is only exported when `observe` resolved, and that decision is made
  // once at module load, so a component always calls the same hook implementation.
  const { markInteractive } = observe!.useObserve();
  return useCallback(
    (params: TelemetryAttributes) => {
      // Native TTI runs from the launch to the first mark of the process, so a launch nobody
      // saw is never marked, before or after it is opened (domain/launch-visibility.ts).
      if (!launchVisibility.isTimed() || !canEmit()) return;
      try {
        void markInteractive({ params: { ...params } });
      } catch {
        // As above.
      }
    },
    [markInteractive],
  );
}

const noopMarkInteractive: MarkInteractive = () => undefined;

function useNoopMarkInteractive(): MarkInteractive {
  return noopMarkInteractive;
}

/**
 * `useObserve().markInteractive` rather than the raw module call: with the expo-router
 * integration active the hook fills in the route pattern, which is what turns the mark into
 * a per-route `tti` metric.
 */
export const useObserveInteractiveMark: () => MarkInteractive = observe
  ? useObserveMarkInteractive
  : useNoopMarkInteractive;

/**
 * `ObserveRoot` marks the first render and mounts the router integration's provider. It is
 * applied to the root layout's default export; without the native module it is the identity
 * so the tree is unchanged.
 */
export function withObserveRoot<Props extends Record<string, unknown>>(
  Component: ComponentType<Props>,
): ComponentType<Props> {
  return observe ? observe.ObserveRoot.wrap(Component) : Component;
}
