import type { PlaceSearchResult } from '@kuyara/contracts';

import {
  failureCategoryFromErrorKind,
  type FailureCategory,
} from '@/domain/failure-category';
import {
  ANALYTICS_SCHEMA_VERSION,
} from '@/features/analytics/domain/analytics-events';
import { conditionCategory } from '@/features/analytics/domain/analytics-mappers';
import type { PerformanceTelemetry } from '@/features/analytics/domain/performance-telemetry';
import { weatherRefreshedAttributes } from '@/features/analytics/domain/performance-telemetry-events';
import type { CaptureAnalyticsEvent } from '@/features/analytics/domain/product-analytics';
import type {
  DeviceLocationGateway,
  LocationPermissionState,
} from '@/features/weather/domain/device-location-gateway';
import type { WeatherProvider } from '@/features/weather/domain/weather-provider';
import { getManualLocation } from '@/features/weather/domain/manual-location-catalog';
import { WeatherProviderError } from '@/features/weather/domain/weather-provider-error';
import {
  WeatherRepositoryError,
  type WeatherRepository,
} from '@/features/weather/domain/weather-repository';
import {
  acceptProvidedSnapshot,
  activeLocationSnapshot,
  isManualLocationId,
  isSameWeatherLocation,
  manualLocationKey,
  normalizeCoordinates,
  weatherFreshness,
  type ActiveLocation,
  type DeviceActiveLocation,
  type ManualLocationId,
  type WeatherFreshness,
  type WeatherSnapshot,
} from '@/features/weather/domain/weather';

// Taxonomy 5.4: the exact four fetch paths `refreshOnce` can be entered from. Values are
// already the `weather_refreshed` `trigger_method` strings, so no separate mapper is needed.
export type WeatherRefreshTrigger =
  | 'manual'
  | 'automatic_no_cache'
  | 'automatic_stale'
  | 'location_changed';

export type LocationFlowState =
  | 'idle'
  | 'denied-requestable'
  | 'denied-permanent'
  | 'services-unavailable'
  | 'lookup-failed'
  | 'selection-failed';

export type WeatherReadyState = Readonly<{
  status: 'ready';
  activeLocation: ActiveLocation | null;
  snapshot: WeatherSnapshot | null;
  freshness: WeatherFreshness | null;
  permission: LocationPermissionState;
  locationFlow: LocationFlowState;
  isSelectingLocation: boolean;
  selectionSource?: ActiveLocation['source'];
  isRefreshing: boolean;
  refreshFailure: FailureCategory | null;
}>;

export type WeatherApplicationState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'error' }>
  | WeatherReadyState;

/** The location in use has no weather yet and its fetch is running; a failed fetch ends it. */
export function awaitsPlaceWeather(state: WeatherApplicationState): boolean {
  return state.status === 'ready' && state.activeLocation !== null && state.isRefreshing
    && !activeLocationSnapshot(state.snapshot, state.activeLocation);
}

type Dependencies = Readonly<{
  loadRepository: () => Promise<WeatherRepository>;
  provider: WeatherProvider;
  deviceLocation: DeviceLocationGateway;
  now: () => string;
  // Optional: `weather_refreshed` fires on every completed attempt regardless of trigger,
  // including a coalesced duplicate's single underlying attempt, which only `refreshOnce`
  // can observe. A no-op default keeps existing composition and tests unchanged.
  captureAnalyticsEvent?: CaptureAnalyticsEvent;
  // Observability, not product analytics: how long the Worker round trip took and which
  // attribution source answered. Optional, so existing composition and tests are unchanged.
  telemetry?: PerformanceTelemetry;
}>;

type Listener = () => void;
type DeviceSelection = { write?: Promise<ActiveLocation> };

function cachedWeatherFreshness(fetchedAt: string, now: string): WeatherFreshness | 'invalid' {
  const freshness = weatherFreshness(fetchedAt, now);
  // A clock moved backwards does not corrupt a previously validated cache. A newly
  // fetched response still goes through the stricter provider timestamp check.
  return freshness === 'invalid' && Number.isFinite(Date.parse(fetchedAt)) &&
    Number.isFinite(Date.parse(now)) ? 'stale' : freshness;
}

function refreshKey(location: ActiveLocation): string {
  return `${location.locationKey}|${location.timeZone}`;
}

export class WeatherApplicationController {
  private state: WeatherApplicationState = { status: 'loading' };
  private repository: WeatherRepository | null = null;
  private initializationPromise: Promise<void> | null = null;
  private readonly refreshes = new Map<string, Promise<void>>();
  private readonly listeners = new Set<Listener>();
  private readonly localProfileId: string;
  private readonly dependencies: Dependencies;
  private readonly captureAnalyticsEvent: CaptureAnalyticsEvent;
  private readonly telemetry: PerformanceTelemetry | null;
  // Set while the person is in system Settings from the permanent-denial card: the next
  // return from the background ends it, and finds the device location when access was
  // granted there. Held in memory only, so a cold launch never resumes it.
  private endSettingsTrip: (() => void) | null = null;
  // A manual pick can take over from the permission check through the last cache read.
  private deviceSelection: DeviceSelection | null = null;
  private cityWrite: Promise<ActiveLocation> | null = null;

  constructor(
    localProfileId: string,
    dependencies: Dependencies,
  ) {
    this.localProfileId = localProfileId;
    this.dependencies = dependencies;
    this.captureAnalyticsEvent = dependencies.captureAnalyticsEvent ?? (() => undefined);
    this.telemetry = dependencies.telemetry ?? null;
  }

  getSnapshot = (): WeatherApplicationState => this.state;
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  initialize(): Promise<void> {
    if (!this.initializationPromise) {
      this.initializationPromise = this.initializeOnce();
    }
    return this.initializationPromise;
  }

  retry(): Promise<void> {
    if (this.state.status === 'error') {
      this.initializationPromise = null;
      this.state = { status: 'loading' };
      this.emit();
    }
    return this.initialize();
  }

  dismissLocationFlow(): void {
    this.cancelSettingsTrip();
    if (this.state.status === 'ready') this.setReady({ ...this.state, locationFlow: 'idle' });
  }

  // The tap asks the system directly, whose alert carries the purpose string, whenever the
  // platform still lets the app ask; a permanent denial can only be lifted in Settings.
  async beginDeviceLocationSelection(): Promise<void> {
    this.cancelSettingsTrip();
    const current = this.requireReady();
    const selection = {};
    this.deviceSelection = selection;
    this.setReady({ ...current, isSelectingLocation: true, locationFlow: 'idle' });
    let permission = await this.dependencies.deviceLocation.getPermissionState();
    if (this.deviceSelection !== selection) return;
    if (permission.kind === 'undetermined' || (permission.kind === 'denied' && permission.canRequestAgain)) {
      permission = await this.dependencies.deviceLocation.requestForegroundPermission();
      if (this.deviceSelection !== selection) return;
    }
    if (permission.kind === 'granted') {
      this.setReady({ ...this.requireReady(), permission });
      await this.acquireDeviceLocation(selection);
      return;
    }
    this.deviceSelection = null;
    this.setReady({
      ...this.requireReady(),
      permission, isSelectingLocation: false,
      locationFlow: permission.kind === 'denied' && permission.canRequestAgain
        ? 'denied-requestable'
        : 'denied-permanent',
    });
  }

  // Resolves once the Settings trip is over: after the return from the background, and after
  // the device lookup that return starts when access was granted there.
  async openApplicationSettings(): Promise<void> {
    this.cancelSettingsTrip();
    const tripEnded = new Promise<void>((resolve) => { this.endSettingsTrip = resolve; });
    try {
      await this.dependencies.deviceLocation.openApplicationSettings();
    } catch {
      this.cancelSettingsTrip();
      const current = this.requireReady();
      this.setReady({ ...current, locationFlow: 'selection-failed' });
      return;
    }
    await tripEnded;
  }

  private cancelSettingsTrip(): void {
    const end = this.endSettingsTrip;
    this.endSettingsTrip = null;
    end?.();
  }

  async selectManualLocation(id: ManualLocationId): Promise<void> {
    const location = getManualLocation(id);
    if (!location) return;
    this.cancelSettingsTrip();
    await this.selectLocation(location);
  }

  async selectPlaceSearchResult(place: PlaceSearchResult): Promise<void> {
    if (place.timeZone === null || !isManualLocationId(place.id)) return;
    if (this.requireReady().selectionSource === 'manual') return;
    this.cancelSettingsTrip();
    await this.selectLocation({
      source: 'manual',
      catalogId: place.id,
      locationKey: manualLocationKey(place.id),
      displayName: place.displayName,
      coordinates: normalizeCoordinates(place.latitudeE2 / 100, place.longitudeE2 / 100),
      timeZone: place.timeZone,
    });
  }

  // The explicit user-triggered refresh: Today and Weather both call this for their pull
  // gesture and visible control, and reuse it as the retry action when a failure is shown
  // (taxonomy 5.7 notes neither surface has a separate retry control). The caller reads the
  // outcome back through `getSnapshot()` after this resolves, since the state it needs is
  // committed synchronously inside `refreshOnce` before the promise settles. A bootstrap
  // that failed has nothing to refresh yet, so the same gesture starts it over.
  refresh(): Promise<void> {
    if (this.state.status === 'error') return this.retry();
    const active = this.state.status === 'ready' ? this.state.activeLocation : null;
    return active ? this.refreshLocation(active, 'manual') : Promise.resolve();
  }

  // Freshness moves with the clock, not with a state change, so the surfaces that show it
  // re-evaluate it when they regain focus, and foreground shares the same path. It is a
  // bound property because a focus effect depending on it must not re-run on every state
  // change.
  revalidateFreshness = async (): Promise<void> => {
    if (this.state.status !== 'ready') return;
    const before = this.state;
    // The background weather task stores snapshots too, so a stale view may already have a
    // fresh stored successor: adopt it rather than fetching what the device already holds.
    if (before.activeLocation && this.revalidated(before).freshness !== 'fresh') {
      const stored = await this.loadMatchingSnapshot(before.activeLocation).catch(() => null);
      const latest = this.state;
      if (
        stored && latest.status === 'ready'
        && isSameWeatherLocation(before.activeLocation, latest.activeLocation)
        && cachedWeatherFreshness(stored.fetchedAt, this.dependencies.now()) === 'fresh'
        && (!latest.snapshot || stored.fetchedAt > latest.snapshot.fetchedAt)
      ) {
        this.setReady({ ...latest, snapshot: stored, freshness: 'fresh', refreshFailure: null });
        return;
      }
    }
    // Everything below starts from the state as it is after the read: another revalidation,
    // a refresh or a permission answer may have moved it in the meantime.
    if (this.state.status !== 'ready') return;
    const current = this.state;
    const { snapshot, freshness } = this.revalidated(current);
    // Publishing an identical state still hands every subscriber a new object, and the
    // provider turns that into a new context value: both tabs revalidate on each focus, so
    // every tab switch drew Today and Weather again (measured 2026-09-29).
    if (snapshot !== current.snapshot || freshness !== current.freshness) {
      this.setReady({ ...current, snapshot, freshness });
    }
    if (!current.activeLocation || (snapshot && freshness === 'fresh')) return;
    // Taxonomy 5.4: a snapshot kept from another place is not a cache for this one.
    await this.refreshLocation(
      current.activeLocation,
      activeLocationSnapshot(snapshot, current.activeLocation)
        ? 'automatic_stale' : 'automatic_no_cache',
    );
  };

  private revalidated(state: WeatherReadyState): Readonly<{
    snapshot: WeatherSnapshot | null;
    freshness: WeatherFreshness | null;
  }> {
    const cached = state.snapshot
      ? cachedWeatherFreshness(state.snapshot.fetchedAt, this.dependencies.now())
      : null;
    const snapshot = cached === 'invalid' ? null : state.snapshot;
    // A snapshot retained from a previous location is the last valid result, never a
    // current reading of the active one: its own timestamp may still be inside the
    // window, so freshness alone would short-circuit the new location's first refresh.
    const describesActiveLocation = activeLocationSnapshot(snapshot, state.activeLocation) !== null;
    const freshness: WeatherFreshness | null = cached === null || cached === 'invalid'
      ? null
      : describesActiveLocation ? cached : 'stale';
    return { snapshot, freshness };
  }

  async onForeground(): Promise<void> {
    // A start that failed while the app was in the background is tried again here.
    if (this.state.status === 'error') return this.retry();
    if (this.state.status !== 'ready') return;
    const permission = await this.dependencies.deviceLocation.getPermissionState();
    // Read after the permission: a pick made meanwhile has already ended the trip and wins.
    const endSettingsTrip = this.endSettingsTrip;
    this.endSettingsTrip = null;
    const current = this.requireReady();
    this.setReady({
      ...current,
      permission,
      locationFlow: permission.kind === 'granted' ? 'idle' : current.locationFlow,
    });

    // A stale snapshot's refresh starts at once: re-acquiring the device location below can
    // take its whole fix and geocode wait, and the place it finds usually has not changed.
    const previous = this.requireReady().activeLocation;
    const revalidation = this.revalidateFreshness();
    if (endSettingsTrip && permission.kind === 'granted') {
      // Access granted in Settings finishes the tap that sent the person there.
      await Promise.all([revalidation, this.acquireDeviceLocation().finally(endSettingsTrip)]);
      return;
    }
    endSettingsTrip?.();
    if (previous?.source === 'device' && permission.kind === 'granted') {
      await Promise.all([revalidation, this.reacquireDeviceLocation(previous)]);
      return;
    }
    await revalidation;
  }

  // A traveller's device location is only ever read when they pick it, so the city under
  // "Current location" survives the flight. One bounded re-acquisition per foreground event
  // corrects it, and the selection refreshes the new place itself; a failed lookup is silent,
  // since the user asked for nothing here.
  private async reacquireDeviceLocation(previous: DeviceActiveLocation): Promise<void> {
    const result = await this.dependencies.deviceLocation.getCurrentLocation();
    const latest = this.requireReady();
    const active = latest.activeLocation;
    const moved = result.kind === 'success'
      && (result.location.locationKey !== previous.locationKey
        || result.location.timeZone !== previous.timeZone);
    // The same coordinates can still resolve a name the stored location does not carry, either
    // because it was stored before the name existed or because that geocode came back empty.
    const renamed = result.kind === 'success'
      && result.location.displayName != null
      && (result.location.displayName ?? null) !== (previous.displayName ?? null);
    // Precise Location switched in Settings changes only the accuracy the caption reports.
    const reaccurate = result.kind === 'success' && result.location.accuracy !== previous.accuracy;
    // A selection made while the lookup ran wins over the lookup it raced, including one
    // still being saved when the lookup answers.
    const unchanged = active?.locationKey === previous.locationKey
      && active.timeZone === previous.timeZone && !latest.isSelectingLocation;
    if (result.kind !== 'success' || !(moved || renamed || reaccurate) || !unchanged) return;
    // A place that has not moved keeps its name when this geocode came back empty.
    await this.selectLocation(moved ? result.location : {
      ...result.location,
      displayName: result.location.displayName ?? previous.displayName,
    }, {});
  }

  private async initializeOnce(): Promise<void> {
    try {
      this.repository = await this.dependencies.loadRepository();
      const [activeLocation, permission] = await Promise.all([
        this.repository.getActiveLocation(this.localProfileId),
        this.dependencies.deviceLocation.getPermissionState(),
      ]);
      const loadedSnapshot = activeLocation ? await this.loadMatchingSnapshot(activeLocation) : null;
      const loadedFreshness = loadedSnapshot
        ? cachedWeatherFreshness(loadedSnapshot.fetchedAt, this.dependencies.now()) : null;
      const snapshot = loadedFreshness === 'invalid' ? null : loadedSnapshot;
      const freshness = loadedFreshness === 'invalid' ? null : loadedFreshness;
      this.setReady({
        status: 'ready', activeLocation, snapshot,
        freshness,
        permission, locationFlow: 'idle', isSelectingLocation: false,
        isRefreshing: false, refreshFailure: null,
      });
      if (activeLocation && freshness !== 'fresh') {
        void this.refreshLocation(
          activeLocation,
          snapshot ? 'automatic_stale' : 'automatic_no_cache',
        );
      }
    } catch {
      this.state = { status: 'error' };
      this.emit();
    }
  }

  private async acquireDeviceLocation(selection: DeviceSelection = {}): Promise<void> {
    this.deviceSelection = selection;
    const current = this.requireReady();
    this.setReady({ ...current, isSelectingLocation: true, locationFlow: 'idle' });
    const result = await this.dependencies.deviceLocation.getCurrentLocation();
    if (this.deviceSelection !== selection) return;
    const ready = this.requireReady();
    if (result.kind !== 'success') {
      this.deviceSelection = null;
      this.setReady({
        ...ready,
        isSelectingLocation: false,
        locationFlow: result.kind === 'services-unavailable' ? 'services-unavailable' : 'lookup-failed',
      });
      return;
    }
    await this.selectLocation(result.location, selection);
  }

  private async selectLocation(location: ActiveLocation, selection: DeviceSelection | null = null): Promise<void> {
    const previousWrite = this.deviceSelection?.write;
    this.deviceSelection = selection;
    this.setReady({ ...this.requireReady(), isSelectingLocation: true, locationFlow: 'idle' });
    // Wait for the device transaction to roll back or finish committing before saving the city.
    const displaced = previousWrite ? await previousWrite.catch(() => null) : null;
    const repository = this.requireRepository();
    let persisted: ActiveLocation;
    try {
      const write = repository.setActiveLocation(
        this.localProfileId, location, selection ? () => this.deviceSelection === selection : undefined,
      );
      if (selection) selection.write = write;
      else this.cityWrite = write;
      try {
        persisted = await write;
      } finally {
        if (this.cityWrite === write) this.cityWrite = null;
      }
    } catch {
      if (this.deviceSelection !== selection) return;
      // A tap can arrive after SQLite started committing but before the device write returned.
      // Only an unpublished fix still has a pending write to undo.
      const { activeLocation, snapshot } = this.requireReady();
      if (displaced) {
        try {
          await repository.undoDeviceLocation(this.localProfileId, displaced.locationKey, activeLocation, snapshot);
        } catch {
          // Storage could not restore the choice. Require a reload instead of showing a stale one.
          this.state = { status: 'error' };
          this.emit();
          return;
        }
      }
      this.deviceSelection = null;
      // Only the fields this selection set are put back: a refresh or permission answer that
      // landed while the save ran is newer than anything from before it.
      this.setReady({ ...this.requireReady(), isSelectingLocation: false, locationFlow: 'selection-failed' });
      return;
    }

    if (this.deviceSelection !== selection) return;
    if (selection) delete selection.write;
    const current = this.requireReady();
    const locationChanged = persisted.locationKey !== current.activeLocation?.locationKey
      || persisted.timeZone !== current.activeLocation?.timeZone;
    this.setReady({
      ...current, activeLocation: persisted,
      // The previous location's weather is still the last valid result. Keep it visible,
      // but never label it fresh while the newly selected location is being fetched.
      snapshot: current.snapshot,
      freshness: locationChanged && current.snapshot ? 'stale' : current.freshness,
      isRefreshing: false, refreshFailure: null,
    });

    // A cache that cannot be read is no cache: the new place still gets its fetch.
    const stored = await this.loadMatchingSnapshot(persisted).catch(() => null);
    // Several city picks can fail during one device cache read. Wait for the current
    // save before deciding whether the published device location still owns the forecast.
    if (this.deviceSelection !== selection) {
      if (!selection) return;
      while (this.cityWrite) {
        const city = await this.cityWrite.catch(() => null);
        if (city) return;
      }
      if (this.state.status !== 'ready' || this.state.activeLocation !== persisted
        || this.state.isSelectingLocation) return;
    }
    this.deviceSelection = null;
    const ready = this.requireReady();
    // A refresh of this place that landed while the cache was read is newer than the read.
    const landed = activeLocationSnapshot(ready.snapshot, persisted);
    const loadedSnapshot = landed && (!stored || landed.fetchedAt > stored.fetchedAt) ? landed : stored;
    const loadedFreshness = loadedSnapshot
      ? cachedWeatherFreshness(loadedSnapshot.fetchedAt, this.dependencies.now())
      : null;
    const validLoadedFreshness = loadedFreshness === 'invalid' ? null : loadedFreshness;
    const validLoadedSnapshot = validLoadedFreshness ? loadedSnapshot : null;
    const snapshot = validLoadedSnapshot ?? ready.snapshot;
    this.setReady({
      ...ready,
      snapshot,
      freshness: validLoadedSnapshot ? validLoadedFreshness : ready.freshness,
      isSelectingLocation: false, isRefreshing: false, refreshFailure: null,
    });
    // Taxonomy 5.4: only a changed place is `location_changed`. The same place picked again
    // or renamed refreshes for the state of its cache, as a foreground refresh does.
    const trigger: WeatherRefreshTrigger = locationChanged
      ? 'location_changed'
      : snapshot ? 'automatic_stale' : 'automatic_no_cache';
    if (loadedFreshness !== 'fresh') void this.refreshLocation(persisted, trigger);
  }

  private refreshLocation(location: ActiveLocation, trigger: WeatherRefreshTrigger): Promise<void> {
    // Joining a running refresh still shows it: a selection or revalidation may have
    // switched the indicator off while the request it belongs to is in flight.
    if (this.isActive(location) && this.state.status === 'ready' && !this.state.isRefreshing) {
      this.setReady({ ...this.state, isRefreshing: true });
    }
    const key = refreshKey(location);
    const existing = this.refreshes.get(key);
    if (existing) return existing;
    const promise = this.refreshOnce(location, trigger).finally(() => this.refreshes.delete(key));
    this.refreshes.set(key, promise);
    return promise;
  }

  private async refreshOnce(location: ActiveLocation, trigger: WeatherRefreshTrigger): Promise<void> {
    const startedAt = Date.now();
    try {
      const provided = acceptProvidedSnapshot(
        location, await this.dependencies.provider.fetchSnapshot(location), this.dependencies.now());
      const snapshot = await this.requireRepository().saveSnapshot(this.localProfileId, provided);
      if (this.isActive(location) && this.state.status === 'ready') {
        const freshness = weatherFreshness(snapshot.fetchedAt, this.dependencies.now());
        this.setReady({
          ...this.state, snapshot,
          freshness: freshness === 'invalid' ? null : freshness,
          isRefreshing: false, refreshFailure: null,
        });
      }
      // Taxonomy 5.4: fires on every completed attempt, coalesced duplicates included,
      // regardless of whether this location is still the active one when it resolves.
      this.captureAnalyticsEvent('weather_refreshed', {
        schema_version: ANALYTICS_SCHEMA_VERSION,
        trigger_method: trigger,
        result: 'success',
        condition_category: conditionCategory(snapshot.current.condition),
      });
      this.telemetry?.logEvent(
        'weather.refreshed',
        weatherRefreshedAttributes({
          durationMs: Date.now() - startedAt,
          outcome: 'success',
          source: snapshot.origin.sourceId,
        }),
      );
    } catch (error) {
      if (this.isActive(location) && this.state.status === 'ready') {
        this.setReady({
          ...this.state,
          isRefreshing: false,
          // Weather cannot produce 'unknown': a throw that is not a provider error here
          // is a repository or invariant failure, which stays 'unavailable' as before.
          refreshFailure: error instanceof WeatherProviderError
            ? failureCategoryFromErrorKind(error.kind)
            : 'unavailable',
        });
      }
      this.captureAnalyticsEvent('weather_refreshed', {
        schema_version: ANALYTICS_SCHEMA_VERSION,
        trigger_method: trigger,
        result: this.holdsSnapshotFor(location) ? 'failure_kept_last_known' : 'failure_no_snapshot',
      });
      // No `source` on a failure: nothing answered, so there is no attribution to report.
      this.telemetry?.logEvent(
        'weather.refreshed',
        weatherRefreshedAttributes({
          durationMs: Date.now() - startedAt,
          outcome: 'failure',
          source: null,
        }),
      );
    }
  }

  // For analytics only: the screen may keep another place's snapshot visible, but that is no
  // last known result for the place being refreshed (taxonomy 5.4).
  private holdsSnapshotFor(location: ActiveLocation): boolean {
    return this.state.status === 'ready'
      && activeLocationSnapshot(this.state.snapshot, location) !== null;
  }

  private async loadMatchingSnapshot(location: ActiveLocation): Promise<WeatherSnapshot | null> {
    try {
      const snapshot = await this.requireRepository().getSnapshot(this.localProfileId, location.locationKey);
      return snapshot && isSameWeatherLocation(snapshot, location) ? snapshot : null;
    } catch (error) {
      if (error instanceof WeatherRepositoryError && error.code === 'invalid-data') return null;
      throw error;
    }
  }

  private isActive(location: ActiveLocation): boolean {
    return this.state.status === 'ready' && isSameWeatherLocation(location, this.state.activeLocation);
  }

  private requireRepository(): WeatherRepository {
    if (!this.repository) throw new Error('Weather repository is unavailable.');
    return this.repository;
  }

  private requireReady(): WeatherReadyState {
    if (this.state.status !== 'ready') throw new Error('Weather application is not ready.');
    return this.state;
  }

  private setReady(state: WeatherReadyState): void {
    const selectionSource = this.deviceSelection ? 'device' : 'manual';
    this.state = { ...state, selectionSource: state.isSelectingLocation ? selectionSource : undefined };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
