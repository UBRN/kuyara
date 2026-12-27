import type {
  LanguagePreference,
  TemperatureUnitPreference,
  ThemePreference,
  WindSpeedUnitPreference,
} from '@/domain/preferences';
import { TelemetryError } from '@/features/analytics/domain/performance-telemetry';
import type { ProfileRepository } from '@/features/profile/data/profile-repository';
import type {
  AnalyticsConsent,
  LocalProfile,
  Profile,
  OnboardingPreferences,
  DressStyle,
  Gender,
  StyleAesthetic,
} from '@/features/profile/domain/profile';
import { catalogPreferenceByGender } from '@/features/profile/domain/profile';
import { coalescedRun } from '@/domain/coalesced-run';
import { databaseFailureOf, type DatabaseFailure } from '@/infrastructure/sqlite/sqlite-failure';

const singleLine = (value: string): string => value.replace(/[\r\n]+/g, ' ');

function applicationProfile(profile: Profile): LocalProfile {
  return {
    ...profile,
    clothingPreference: profile.gender === null ? null : catalogPreferenceByGender[profile.gender],
  };
}

export type ProfileApplicationState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'error'; report: BootstrapReport }>
  | Readonly<{
      status: 'ready';
      profile: LocalProfile;
      isSaving: boolean;
    }>;

export type ProfileBootstrapFailureReason =
  | 'database-open'
  | 'migration'
  | 'profile-load';

// The value the user can share from the bootstrap screen, and the value the local console
// line prints. It is composed here because this is where the failure is classified; it holds
// no identifier and no profile data, and the newline stripping and the 200 character cap are
// applied once, at this boundary.
export type BootstrapReport = Readonly<{
  stage: ProfileBootstrapFailureReason;
  errorName: string;
  errorMessage: string;
  /** A full disk or a damaged file, at any stage; it decides the sentence the person reads. */
  databaseFailure: DatabaseFailure | null;
}>;

export class ProfileBootstrapError extends Error {
  readonly reason: Exclude<ProfileBootstrapFailureReason, 'profile-load'>;

  constructor(
    reason: Exclude<ProfileBootstrapFailureReason, 'profile-load'>,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'ProfileBootstrapError';
    this.reason = reason;
  }
}

type Listener = () => void;

export class ProfileApplicationController {
  private state: ProfileApplicationState = { status: 'loading' };
  private repository: ProfileRepository | null = null;
  private initializationPromise: Promise<void> | null = null;
  private updatePromise: Promise<void> | null = null;
  private readonly reloadRun = coalescedRun(() => this.reloadOnce());
  private readonly listeners = new Set<Listener>();
  private readonly loadRepository: () => Promise<ProfileRepository>;
  private readonly reportError: (error: TelemetryError) => void;

  // `reportError` is optional so existing composition and tests are unchanged. The bootstrap
  // stage is the one failure the user cannot work around and cannot report, so it is worth a
  // diagnostic.
  constructor(
    loadRepository: () => Promise<ProfileRepository>,
    reportError: (error: TelemetryError) => void = () => undefined,
  ) {
    this.loadRepository = loadRepository;
    this.reportError = reportError;
  }

  getSnapshot = (): ProfileApplicationState => this.state;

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
    if (this.state.status === 'loading' && this.initializationPromise) {
      return this.initializationPromise;
    }

    this.initializationPromise = null;
    this.repository = null;
    this.setState({ status: 'loading' });
    return this.initialize();
  }

  /** A start that failed while the app was in the background is tried again on the next foreground. */
  onForeground(): Promise<void> {
    return this.state.status === 'error' ? this.retry() : Promise.resolve();
  }

  /**
   * Reads the profile again after a write this controller did not make, such as a sync pull
   * landing the account's display name, gender, dress style or style aesthetics (ADR 0041
   * section 4). An unchanged profile keeps the shown state, so nothing downstream re-renders;
   * an update in progress finishes first, so its result stands. A request during a reload gets
   * one more read after it. Before the profile has loaded it reads nothing.
   */
  reload(): Promise<void> {
    return this.reloadRun();
  }

  completeOnboarding(preferences: OnboardingPreferences): Promise<void> {
    return this.updateProfile((repository) => repository.completeOnboarding(preferences));
  }

  updateGender(gender: Gender): Promise<void> {
    return this.updateProfile((repository) => repository.updateGender(gender));
  }

  updateDressStyle(dressStyle: DressStyle): Promise<void> {
    return this.updateProfile((repository) => repository.updateDressStyle(dressStyle));
  }

  updateStyleAesthetics(values: readonly StyleAesthetic[]): Promise<void> {
    return this.updateProfile((repository) => repository.updateStyleAesthetics(values));
  }

  updateMorningSheetEnabled(enabled: boolean): Promise<void> {
    return this.updateProfile((repository) => repository.updateMorningSheetEnabled(enabled));
  }

  updateEasierToSee(enabled: boolean): Promise<void> {
    return this.updateProfile((repository) => repository.updateEasierToSee(enabled));
  }

  updateBirthDate(birthDate: string | null): Promise<void> {
    return this.updateProfile((repository) => repository.updateBirthDate(birthDate));
  }

  updateDisplayName(displayName: string | null): Promise<void> {
    return this.updateProfile((repository) => repository.updateDisplayName(displayName));
  }

  updateLanguagePreference(preference: LanguagePreference): Promise<void> {
    return this.updateProfile((repository) =>
      repository.updateLanguagePreference(preference),
    );
  }

  updateThemePreference(preference: ThemePreference): Promise<void> {
    return this.updateProfile((repository) => repository.updateThemePreference(preference));
  }

  updateTemperatureUnitPreference(preference: TemperatureUnitPreference): Promise<void> {
    return this.updateProfile((repository) => repository.updateTemperatureUnitPreference(preference));
  }

  updateWindSpeedUnitPreference(preference: WindSpeedUnitPreference): Promise<void> {
    return this.updateProfile((repository) => repository.updateWindSpeedUnitPreference(preference));
  }

  updateNotificationsOptIn(optIn: boolean): Promise<void> {
    return this.updateProfile((repository) => repository.updateNotificationsOptIn(optIn));
  }

  updateMorningBriefingOptIn(optIn: boolean): Promise<void> {
    return this.updateProfile((repository) => repository.updateMorningBriefingOptIn(optIn));
  }

  markWeatherAlertOfferShown(): Promise<void> {
    return this.updateProfile((repository) => repository.markWeatherAlertOfferShown());
  }

  markWalkthroughSeen(): Promise<void> {
    return this.updateProfile((repository) => repository.markWalkthroughSeen());
  }

  markSwapHintShown(): Promise<void> {
    return this.updateProfile((repository) => repository.markSwapHintShown());
  }

  updateAnalyticsConsent(consent: AnalyticsConsent): Promise<void> {
    return this.updateProfile((repository) => repository.updateAnalyticsConsent(consent));
  }

  private async initializeOnce(): Promise<void> {
    try {
      const repository = await this.loadRepository();
      const profile = await repository.getOrCreateProfile();
      this.repository = repository;
      this.setState({ status: 'ready', profile: applicationProfile(profile), isSaving: false });
    } catch (error) {
      const reason = error instanceof ProfileBootstrapError
        ? error.reason
        : 'profile-load';
      const reportedError = error instanceof ProfileBootstrapError
        ? error.cause
        : error;
      const name = reportedError instanceof Error ? reportedError.name : 'Error';
      const message = reportedError instanceof Error
        ? reportedError.message
        : String(reportedError);
      const report: BootstrapReport = {
        stage: reason,
        errorName: singleLine(name),
        errorMessage: singleLine(message).slice(0, 200),
        databaseFailure: databaseFailureOf(reportedError),
      };
      console.error(
        `[profile-bootstrap] stage=${report.stage} error=${report.errorName} message=${report.errorMessage}`,
      );
      // Only the stage and the thrown value's class name. A SQLite or migration message can
      // quote row values, so it stays on the device: in the local console line, and in the
      // text the user reads in the share sheet before sending it.
      this.reportError(
        new TelemetryError('profile.bootstrap_failed', { stage: reason, error_name: name }),
      );
      this.setState({ status: 'error', report });
    }
  }

  /** Answers true when an update started during the read, so the reload reads once more after it. */
  private async reloadOnce(): Promise<boolean> {
    if (this.state.status !== 'ready' || !this.repository) return false;
    try {
      await this.updatePromise;
    } catch {
      // The update reports its own failure; the reload only reads after it.
    }
    const repository = this.repository;
    let profile: LocalProfile;
    try {
      profile = applicationProfile(await repository.getOrCreateProfile());
    } catch {
      // The shown profile stays; the next write reads again.
      return false;
    }
    // An update started meanwhile: read again after it, never over its result.
    if (this.updatePromise) return true;
    if (this.state.status === 'ready' && JSON.stringify(profile) !== JSON.stringify(this.state.profile)) {
      this.setState({ ...this.state, profile });
    }
    return false;
  }

  private updateProfile(
    operation: (repository: ProfileRepository) => Promise<Profile>,
  ): Promise<void> {
    if (this.state.status !== 'ready' || !this.repository) {
      return Promise.reject(new Error('The local profile is not ready.'));
    }

    const repository = this.repository;
    const run = async (): Promise<void> => {
      if (this.state.status !== 'ready') {
        throw new Error('The local profile is not ready.');
      }

      const previousProfile = this.state.profile;
      try {
        const profile = await operation(repository);
        this.setState({ status: 'ready', profile: applicationProfile(profile), isSaving: true });
      } catch (error) {
        this.setState({ status: 'ready', profile: previousProfile, isSaving: true });
        throw error;
      }
    };

    if (!this.updatePromise) {
      this.setState({ status: 'ready', profile: this.state.profile, isSaving: true });
    }
    const updatePromise = (this.updatePromise
      ? this.updatePromise.then(run, run)
      : run()
    )
      .finally(() => {
        if (this.updatePromise === updatePromise && this.state.status === 'ready') {
          this.updatePromise = null;
          this.setState({ status: 'ready', profile: this.state.profile, isSaving: false });
        }
      });

    this.updatePromise = updatePromise;
    return updatePromise;
  }

  private setState(state: ProfileApplicationState): void {
    this.state = state;
    for (const listener of this.listeners) {
      listener();
    }
  }
}
