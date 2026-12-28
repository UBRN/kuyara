// The typed catalog of the thirty-two custom events in `docs/analytics-taxonomy.md`
// section 5. Every enum here is closed: a new value is added to the taxonomy first, in the
// same change that adds it to the code it is derived from, and it bumps the schema version.
// Nothing in this module talks to a provider; it is the contract the `ProductAnalytics`
// port is generic over.
import type { DressStyle, OutfitArchetypeId } from '@kuyara/contracts';

import type {
  LanguagePreference,
  TemperatureUnitPreference,
  ThemePreference,
  WindSpeedUnitPreference,
} from '@/domain/preferences';
import type { GarmentTypeId } from '@/features/catalog/domain/garment-taxonomy';
import type { WardrobeEntryState } from '@/features/wardrobe/domain/wardrobe-item';

// Taxonomy 5.0: incremented only when an existing event's properties change meaning or an
// allowed value set changes, never when a new event is added.
export const ANALYTICS_SCHEMA_VERSION = 6;

type AnalyticsEventBase = Readonly<{
  schema_version: typeof ANALYTICS_SCHEMA_VERSION;
}>;

// Taxonomy 3: the only two profile-derived properties, on three events and nowhere else.
export const ageBuckets = [
  'under_18',
  '18_24',
  '25_34',
  '35_44',
  '45_54',
  '55_64',
  '65_plus',
  'unknown',
] as const;
export type AgeBucket = (typeof ageBuckets)[number];

type ProfileSegmentation = Readonly<{
  dress_style: DressStyle;
  age_bucket: AgeBucket;
}>;

// Taxonomy 5.13: the two notification kinds ADR 0004 schedules, and the three reasons its
// one contextual offer can name. Both are closed here rather than imported: the notification
// domain spells them identically, so a value it adds or renames fails at the call site.
export type NotificationKindProperty = 'weather_alert' | 'morning_briefing';
export type WeatherAlertOfferKindProperty =
  | 'precipitation_onset'
  | 'temperature_swing'
  | 'morning_briefing';

// Taxonomy 5.10: the snake_case form of the shared domain `FailureCategory`.
export type FailureCategoryProperty =
  | 'offline'
  | 'unavailable'
  | 'rate_limited'
  | 'unknown';

// Taxonomy 5.0: the snake_case form of the domain's generation mode.
export type GenerationModeProperty =
  | 'on_device_ai'
  | 'ai_assisted'
  | 'deterministic_fallback';

// Taxonomy 5.5: the seven trigger mappings.
export type TriggerReasonProperty =
  | 'first_recommendation'
  | 'location_changed'
  | 'clothing_preference_changed'
  | 'dress_style_changed'
  | 'new_calendar_day'
  | 'explicit_request'
  | 'regenerate';

// Taxonomy 5.4: a total bucketing of the eleven-code condition vocabulary.
export type ConditionCategory =
  | 'clear'
  | 'cloudy'
  | 'fog'
  | 'precipitation'
  | 'snow'
  | 'storm';

// Taxonomy 5.7 and 5.10: one through four, five and above collapsed.
export type CountBucket = 1 | 2 | 3 | 4 | '5+';

type RefreshResult = 'success' | 'failure_kept_last_known' | 'failure_no_snapshot';

export type ErrorSurface =
  | 'today'
  | 'weather'
  | 'recommendation'
  | 'closet'
  | 'settings';

// Taxonomy 5.6: where the worn outfit came from, and the closed slot ids of its pieces.
export type WornSourceProperty = 'recommended' | 'edited' | 'composed';
export type OutfitSlotProperty =
  | 'primary_top'
  | 'bottom'
  | 'one_piece'
  | 'mid_layer'
  | 'outer_layer'
  | 'footwear'
  | 'head'
  | 'neck'
  | 'hands'
  | 'handheld';

// Taxonomy 5.6: the pieces the reader chose to build around, three or more collapsed.
export type ComposedPieceCount = 1 | 2 | 3;

// Taxonomy 5.6: the reader's verdict on one of the three, and what did not work about a dislike.
export type OutfitVerdictProperty = 'like' | 'dislike';
export type OutfitRatingReasonProperty = 'too_warm' | 'too_light' | 'not_my_style' | 'not_for_today';

// The one of the three a rating is about: its place, kuyara's archetype and the day's mode.
type RatedOutfit = Readonly<{
  outfit_position: 1 | 2 | 3;
  archetype: OutfitArchetypeId;
  generation_mode: GenerationModeProperty;
}>;

// Taxonomy 5.5: how the day's formality was chosen.
export type DayStyleChoiceSourceProperty = 'morning' | 'chip' | 'plan' | 'random';

// Taxonomy 5.12: the account events. Every value is a closed word; the provider is the sign-in
// method, never an account, an email or a provider subject.
export type AccountProviderProperty = 'apple' | 'google';

// How a sign-in failed: no connection, the method cannot be used in this build, or anything else.
export type AccountSignInFailureProperty = 'offline' | 'unavailable' | 'failed';

// What started a sync pass.
export type AccountSyncTriggerProperty =
  | 'sign_in'
  | 'consent_answered'
  | 'foreground'
  | 'local_write'
  | 'reconnected'
  | 'manual'
  | 'sign_out';

// How a sync pass failed: the request, the answer that could not be read, or anything else.
export type AccountSyncFailureProperty = 'request' | 'response' | 'other';

// The Worker's closed deletion error codes, plus `unknown` for a failure that carried none.
export type AccountDeletionFailureProperty =
  | 'invalid_request'
  | 'not_found'
  | 'method_not_allowed'
  | 'unauthorized'
  | 'rate_limited'
  | 'unavailable'
  | 'internal_error'
  | 'unknown';

export type RefreshSurface = 'today' | 'weather' | 'closet';

export type ScreenName =
  | 'today'
  | 'outfit_detail'
  | 'weather'
  | 'weather_location'
  | 'profile'
  | 'closet_list'
  | 'closet_item_form'
  | 'settings'
  | 'settings_notifications'
  | 'settings_birth_date'
  | 'settings_ai_status'
  | 'settings_privacy'
  | 'settings_easier_to_see'
  | 'settings_account'
  | 'settings_delete_account'
  | 'settings_feedback'
  | 'history';

export type FeatureName =
  | 'closet'
  | 'manual_refresh'
  | 'ai_status_probe'
  | 'location_override'
  | 'appearance_override'
  | 'language_override'
  | 'notifications';

// Taxonomy 5.8: which categories changed, never any value.
export type ClosetFieldChanged =
  | 'garment_type'
  | 'name'
  | 'color_family'
  | 'thermal_level_override'
  | 'water_protection_override'
  | 'wind_protection_override'
  | 'breathability_override'
  | 'arm_coverage_override'
  | 'leg_coverage_override'
  | 'traction_suitability_override'
  | 'state'
  | 'photo';

type ClosetEntryPoint = 'closet_list' | 'outfit_detail';

// The event catalog. Each member is the complete property payload for one event name.
export type AnalyticsEventCatalog = {
  screen_viewed: AnalyticsEventBase & Readonly<{ screen_name: ScreenName }>;
  // Taxonomy 5.4: `condition_category` exists only on a successful refresh.
  weather_refreshed: AnalyticsEventBase &
    Readonly<{
      trigger_method:
        | 'manual'
        | 'automatic_no_cache'
        | 'automatic_stale'
        | 'location_changed';
    }> &
    (
      | Readonly<{ result: 'success'; condition_category: ConditionCategory }>
      | Readonly<{ result: 'failure_kept_last_known' | 'failure_no_snapshot' }>
    );
  location_changed: AnalyticsEventBase &
    Readonly<{
      method: 'device' | 'manual_selection';
      change_context: 'weather_tab';
    }>;
  recommendation_viewed: AnalyticsEventBase &
    ProfileSegmentation &
    Readonly<{
      generation_mode: GenerationModeProperty;
      cache_state: 'fresh' | 'stale_shown' | 'refreshing';
      // Taxonomy 5.5: the success contract selects exactly three suggestions.
      outfit_count: 3;
    }>;
  // Taxonomy 5.5: both failure forms omit `generation_mode`; no new result exists.
  // `regeneration_source` qualifies a success of the `regenerate` trigger alone: where that
  // tap's three came from, the AI chain or the already-composed pool. Never a provider, a
  // model, a quota or a remaining allowance.
  recommendation_regenerated: AnalyticsEventBase &
    Readonly<{ trigger_reason: TriggerReasonProperty }> &
    (
      | Readonly<{
          result: 'success';
          generation_mode: GenerationModeProperty;
          regeneration_source?: 'ai' | 'pool';
        }>
      | Readonly<{ result: 'failure_kept_last_known' | 'failure_no_snapshot' }>
    );
  outfit_detail_opened: AnalyticsEventBase &
    ProfileSegmentation &
    Readonly<{
      outfit_position: 1 | 2 | 3;
      archetype: OutfitArchetypeId;
      generation_mode: GenerationModeProperty;
    }>;
  // Taxonomy 5.6: the reader confirmed "Wore this today" and the History write succeeded.
  // `dress_style` is the worn outfit's own formality, not segmentation; `generation_mode` is
  // omitted for a composed result and for an idea that is not one of the three.
  outfit_worn_logged: AnalyticsEventBase &
    Readonly<{
      worn_source: WornSourceProperty;
      archetype: OutfitArchetypeId;
      dress_style: DressStyle;
      generation_mode?: GenerationModeProperty;
    }>;
  // Taxonomy 5.6: one piece changed on outfit detail; `outfit_position` is omitted for a
  // composed result and for an idea, which have no place among the three.
  outfit_piece_changed: AnalyticsEventBase &
    Readonly<{ slot: OutfitSlotProperty; outfit_position?: 1 | 2 | 3 }>;
  // Taxonomy 5.6: a compose around chosen pieces settled.
  outfit_composed: AnalyticsEventBase &
    Readonly<{ piece_count: ComposedPieceCount; result: 'composed' | 'no_match' }>;
  // Taxonomy 5.6: a verdict set or switched on one of the three; clearing it sends nothing.
  outfit_rated: AnalyticsEventBase & RatedOutfit & Readonly<{ verdict: OutfitVerdictProperty }>;
  // Taxonomy 5.6: a reason set or switched beside a dislike; clearing it sends nothing.
  outfit_rating_reason_given: AnalyticsEventBase & RatedOutfit &
    Readonly<{ reason: OutfitRatingReasonProperty }>;
  // Taxonomy 5.5: a new formality was written for the dressing day. `dress_style` is the
  // value chosen, not segmentation.
  day_style_changed: AnalyticsEventBase &
    Readonly<{ dress_style: DressStyle; choice_source: DayStyleChoiceSourceProperty }>;
  // Taxonomy 5.6: tomorrow's preview was opened from Today.
  tomorrow_preview_opened: AnalyticsEventBase &
    Readonly<{ generation_mode?: GenerationModeProperty }>;
  // Taxonomy 5.7: Closet refresh starts from a loaded list, so it has no no-snapshot form.
  manual_refresh_triggered: AnalyticsEventBase &
    (
      | Readonly<{ surface: 'today' | 'weather'; result: RefreshResult }>
      | Readonly<{
          surface: 'closet';
          result: 'success' | 'failure_kept_last_known';
        }>
    );
  retry_after_failure_triggered: AnalyticsEventBase &
    Readonly<{
      surface: RefreshSurface;
      attempt_number: CountBucket;
      result: 'success' | 'failure';
    }>;
  closet_item_created: AnalyticsEventBase &
    ProfileSegmentation &
    Readonly<{
      state: WardrobeEntryState;
      garment_type_id: GarmentTypeId;
      has_photo: boolean;
      entry_point: ClosetEntryPoint;
    }>;
  closet_item_updated: AnalyticsEventBase &
    Readonly<{
      fields_changed: readonly ClosetFieldChanged[];
      garment_type_id: GarmentTypeId;
      entry_point: ClosetEntryPoint;
    }>;
  closet_item_deleted: AnalyticsEventBase &
    Readonly<{ state: WardrobeEntryState; had_photo: boolean }>;
  // Taxonomy 5.9: gender, birth date, style aesthetics and the display name carry no value,
  // since none of them is an allowed property.
  setting_changed: AnalyticsEventBase &
    (
      | Readonly<{ setting_name: 'appearance_theme'; new_value: ThemePreference }>
      | Readonly<{ setting_name: 'language'; new_value: LanguagePreference }>
      | Readonly<{ setting_name: 'notifications_enabled'; new_value: boolean }>
      | Readonly<{ setting_name: 'morning_briefing_enabled'; new_value: boolean }>
      | Readonly<{ setting_name: 'dress_style'; new_value: DressStyle }>
      | Readonly<{ setting_name: 'temperature_unit'; new_value: TemperatureUnitPreference }>
      | Readonly<{ setting_name: 'wind_speed_unit'; new_value: WindSpeedUnitPreference }>
      | Readonly<{ setting_name: 'morning_sheet_enabled'; new_value: boolean }>
      | Readonly<{
          setting_name: 'gender' | 'birth_date' | 'style_aesthetics' | 'display_name';
        }>
    );
  ai_probe_triggered: AnalyticsEventBase &
    Readonly<{ result: 'ok' | 'unavailable' | 'rate_limited' | 'error' }>;
  error_shown: AnalyticsEventBase &
    Readonly<{
      surface: ErrorSurface;
      failure_category: FailureCategoryProperty;
      occurrence_count: CountBucket;
    }>;
  error_recovered: AnalyticsEventBase &
    Readonly<{ surface: ErrorSurface; failure_category: FailureCategoryProperty }>;
  feature_used_first_time: AnalyticsEventBase &
    Readonly<{ feature_name: FeatureName }>;
  // Taxonomy 5.13: `can_request_again` only qualifies a blocked outcome.
  notification_permission_resolved: AnalyticsEventBase &
    (
      | Readonly<{ outcome: 'enabled' }>
      | Readonly<{ outcome: 'blocked'; can_request_again: boolean }>
    );
  // Taxonomy 5.13: which of the two kinds was tapped, and nothing else about it.
  notification_opened: AnalyticsEventBase & Readonly<{ kind: NotificationKindProperty }>;
  // Taxonomy 5.13: ADR 0004's one contextual offer, answered. `kind` names the reason the
  // offer was made, never the weather behind it.
  weather_alert_offer_resolved: AnalyticsEventBase &
    Readonly<{ outcome: 'accepted' | 'dismissed'; kind: WeatherAlertOfferKindProperty }>;
  analytics_consent_granted: AnalyticsEventBase &
    Readonly<{ surface: 'onboarding' | 'today_sheet' | 'settings_privacy' }>;
  analytics_consent_withdrawn: AnalyticsEventBase;
  // Taxonomy 5.12: a sign-in settled. A cancel by the person is a result, not a failure, and
  // `failure_category` exists only on `failed`.
  account_sign_in_finished: AnalyticsEventBase &
    Readonly<{ provider: AccountProviderProperty }> &
    (
      | Readonly<{ result: 'success' | 'cancelled' }>
      | Readonly<{ result: 'failed'; failure_category: AccountSignInFailureProperty }>
    );
  // Taxonomy 5.12: a sync pass settled. Never a row count, an id or a timestamp.
  account_sync_finished: AnalyticsEventBase &
    Readonly<{ trigger: AccountSyncTriggerProperty }> &
    (
      | Readonly<{ result: 'success' }>
      | Readonly<{ result: 'failed'; failure_category: AccountSyncFailureProperty }>
    );
  // Taxonomy 5.12: an account deletion settled.
  account_deleted: AnalyticsEventBase &
    (
      | Readonly<{ result: 'success' | 'cancelled' }>
      | Readonly<{ result: 'failed'; failure_category: AccountDeletionFailureProperty }>
    );
  // Taxonomy 5.12: the person ended the session on purpose. It names nothing else.
  account_signed_out: AnalyticsEventBase;
};

export type AnalyticsEventName = keyof AnalyticsEventCatalog;

// Taxonomy 5.1: the five events the provider SDK captures on its own. They are the only
// non-catalog event names the adapter lets through (besides the consent-gated `$exception`
// path), and `sdk-lifecycle-events.test.mjs` compares this list with the installed SDK.
export const sdkLifecycleEventNames = [
  'Application Installed',
  'Application Updated',
  'Application Opened',
  'Application Became Active',
  'Application Backgrounded',
] as const;

export type AnalyticsEventProperties<Name extends AnalyticsEventName> =
  AnalyticsEventCatalog[Name];

// The exhaustive runtime list. `satisfies` rejects a name the catalog does not define, and
// the guard test compares it against the property-key catalog, which the compiler forces to
// carry every event.
export const analyticsEventNames = [
  'screen_viewed',
  'weather_refreshed',
  'location_changed',
  'recommendation_viewed',
  'recommendation_regenerated',
  'outfit_detail_opened',
  'outfit_worn_logged',
  'outfit_piece_changed',
  'outfit_composed',
  'outfit_rated',
  'outfit_rating_reason_given',
  'day_style_changed',
  'tomorrow_preview_opened',
  'manual_refresh_triggered',
  'retry_after_failure_triggered',
  'closet_item_created',
  'closet_item_updated',
  'closet_item_deleted',
  'setting_changed',
  'ai_probe_triggered',
  'error_shown',
  'error_recovered',
  'feature_used_first_time',
  'notification_permission_resolved',
  'notification_opened',
  'weather_alert_offer_resolved',
  'analytics_consent_granted',
  'analytics_consent_withdrawn',
  'account_sign_in_finished',
  'account_sync_finished',
  'account_deleted',
  'account_signed_out',
] as const satisfies readonly AnalyticsEventName[];

// Keys of a union member are the union's keys, so the optional and variant properties are
// visible to the privacy guard test as well.
type PropertyKeyOf<Payload> = Payload extends unknown ? keyof Payload : never;

// The runtime projection of the catalog's property keys, for the privacy guard test in
// `analytics-events.test.mjs`. Types do not survive to runtime; this list does.
export const analyticsEventPropertyKeys = {
  screen_viewed: ['schema_version', 'screen_name'],
  weather_refreshed: [
    'schema_version',
    'trigger_method',
    'result',
    'condition_category',
  ],
  location_changed: ['schema_version', 'method', 'change_context'],
  recommendation_viewed: [
    'schema_version',
    'dress_style',
    'age_bucket',
    'generation_mode',
    'cache_state',
    'outfit_count',
  ],
  recommendation_regenerated: [
    'schema_version',
    'trigger_reason',
    'result',
    'generation_mode',
    'regeneration_source',
  ],
  outfit_detail_opened: [
    'schema_version',
    'dress_style',
    'age_bucket',
    'outfit_position',
    'archetype',
    'generation_mode',
  ],
  outfit_worn_logged: [
    'schema_version',
    'worn_source',
    'archetype',
    'dress_style',
    'generation_mode',
  ],
  outfit_piece_changed: ['schema_version', 'slot', 'outfit_position'],
  outfit_composed: ['schema_version', 'piece_count', 'result'],
  outfit_rated: ['schema_version', 'verdict', 'outfit_position', 'archetype', 'generation_mode'],
  outfit_rating_reason_given: ['schema_version', 'reason', 'outfit_position', 'archetype', 'generation_mode'],
  day_style_changed: ['schema_version', 'dress_style', 'choice_source'],
  tomorrow_preview_opened: ['schema_version', 'generation_mode'],
  manual_refresh_triggered: ['schema_version', 'surface', 'result'],
  retry_after_failure_triggered: [
    'schema_version',
    'surface',
    'attempt_number',
    'result',
  ],
  closet_item_created: [
    'schema_version',
    'dress_style',
    'age_bucket',
    'state',
    'garment_type_id',
    'has_photo',
    'entry_point',
  ],
  closet_item_updated: [
    'schema_version',
    'fields_changed',
    'garment_type_id',
    'entry_point',
  ],
  closet_item_deleted: ['schema_version', 'state', 'had_photo'],
  setting_changed: ['schema_version', 'setting_name', 'new_value'],
  ai_probe_triggered: ['schema_version', 'result'],
  error_shown: [
    'schema_version',
    'surface',
    'failure_category',
    'occurrence_count',
  ],
  error_recovered: ['schema_version', 'surface', 'failure_category'],
  feature_used_first_time: ['schema_version', 'feature_name'],
  notification_permission_resolved: [
    'schema_version',
    'outcome',
    'can_request_again',
  ],
  notification_opened: ['schema_version', 'kind'],
  weather_alert_offer_resolved: ['schema_version', 'outcome', 'kind'],
  analytics_consent_granted: ['schema_version', 'surface'],
  analytics_consent_withdrawn: ['schema_version'],
  account_sign_in_finished: [
    'schema_version',
    'provider',
    'result',
    'failure_category',
  ],
  account_sync_finished: ['schema_version', 'trigger', 'result', 'failure_category'],
  account_deleted: ['schema_version', 'result', 'failure_category'],
  account_signed_out: ['schema_version'],
} as const satisfies {
  [Name in AnalyticsEventName]: readonly PropertyKeyOf<
    AnalyticsEventProperties<Name>
  >[];
};

type MissingPropertyKey = {
  [Name in AnalyticsEventName]: Exclude<
    PropertyKeyOf<AnalyticsEventProperties<Name>>,
    (typeof analyticsEventPropertyKeys)[Name][number]
  >;
}[AnalyticsEventName];

// A property the catalog above forgot to list is a compile error here: only `never`
// satisfies the constraint, so the runtime projection cannot drift from the types.
type NoMissingPropertyKey<Key extends never> = Key;
export type AnalyticsPropertyKeysAreExhaustive =
  NoMissingPropertyKey<MissingPropertyKey>;
