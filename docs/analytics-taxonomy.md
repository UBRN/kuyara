# Analytics event and property taxonomy

Status: implemented; the code catalog matches this taxonomy.

This document is the event and property schema that
[ADR 0023](adr/0023-behavioural-product-analytics-with-posthog.md), section 6, requires.
It is the contract the implemented `ProductAnalytics` boundary follows; the typed
catalog is `apps/mobile/src/features/analytics/domain/analytics-events.ts`.

Source of truth for the rules this taxonomy follows:

- [ADR 0023](adr/0023-behavioural-product-analytics-with-posthog.md): PostHog as provider,
  coverage over volume, the `ProductAnalytics` boundary, the privacy exclusion list, ATT
  and consent as separate questions.
- [ADR 0033](adr/0033-apple-privacy-obligations-for-first-party-analytics.md): consent
  before the first event, an in-app withdrawal control, identity severance on withdrawal,
  `personProfiles: identified_only`, and IP capture off. It withdraws ADR 0023's "no
  permanent toggle" preference, so where the two disagree ADR 0033 governs.
- [ADR 0031](adr/0031-dress-style-is-the-formality-signal.md): dress style and the coarse
  age bucket as the only profile-derived properties; the birth date and its year
  never leave the device.
- [Product decisions](product-decisions.md) and [ADR 0033](adr/0033-apple-privacy-obligations-for-first-party-analytics.md) for privacy and profile boundaries.

## 1. Design principles this taxonomy follows

- Coverage, not volume: enough structured events to reconstruct activation, funnels,
  feature adoption, retention, abandonment, and friction. No event exists only because it
  was technically easy to add.
- Every property is structured, language-independent, and low-cardinality: closed enums or
  bucketed numbers, never free text, never a raw provider value.
- Every enum in this document is closed. A new value is added here first, in the same
  change that adds it to the code it is derived from, and it bumps `schema_version`.
- High-frequency signals are aggregated, sampled, or omitted rather than sent per
  occurrence.
- All PostHog calls go through the project-owned `ProductAnalytics` boundary;
  this taxonomy is that boundary's contract, not an implementation.
- Where PostHog's React Native SDK already covers an area through a documented, built-in
  capability, this taxonomy prefers that capability over a hand-rolled duplicate, to keep
  the custom event count proportionate to what the built-in coverage cannot answer.
- Where a property would need a classification the code does not have yet, the taxonomy
  names that classification and makes it a prerequisite rather than inventing values the
  call site cannot supply.

## 2. Identity decision

**Decision: yes, a minimal anonymous analytics identity is needed, and it must not be
`localProfileId`.**

Funnels, retention, and abandonment all require grouping events from one install into one
timeline. Without any identity, every event is an unlinkable point and none of ADR 0023's
stated goals (activation, funnels, retention, before/after comparison) can be answered.

Constraints on that identity, all of them settled by ADR 0033 section 5 unless noted:

- It is the identity the PostHog SDK creates on its own: a random per-install value the SDK
  generates and persists. It is not derived from `localProfileId`, not derived from any
  hardware or OS-level identifier, and not read from or written to the app's SQLite
  database.
- It is not a "device identifier intended to fingerprint a physical device persistently"
  (the excluded category in ADR 0023 section 6), because it is an install-scoped random
  value with no hardware or vendor identifier behind it.
- `personProfiles` keeps its `identified_only` default, and `identify()`, `alias()`,
  `group()` and `setPersonProperties()` have no caller in the first release. Every
  event is therefore an anonymous event with no person profile. **Consequence for this
  taxonomy: there are no person properties.** Anything the analysis needs to segment by
  must be attached to the event itself, which is why section 3 states exactly which events
  carry `dress_style` and `age_bucket`.
- IP capture is disabled on the PostHog project, so no geo property is derived from the
  request and the Coarse Location category stays off the privacy questionnaire.
- `localProfileId` and the analytics identity are never sent in the same payload and never
  derived from one another, so the two identity spaces stay permanently separable.
- **Withdrawal severs the identity.** On withdrawal the app calls `optOut()`, `reset()`,
  and clears the separately persisted `$device_id`. `reset()` alone regenerates the
  anonymous id but keeps `$device_id`, which was seeded from the first anonymous id, so
  clearing it is what makes the severance real. That is a requirement of
  ADR 0033 section 6, not an optional refinement, and it means a later re-consent starts a
  new identity that cannot be joined to the old one.
- **The last identifier stays on the phone, not in analytics.** At withdrawal the app keeps
  the identifier it is about to sever in a small device-only file, outside the profile row
  and never read by analytics, so Privacy can still show it to quote in a deletion request.
  Turning sharing on again clears it before the new identity starts, and the person can
  remove it at any time.
- Resetting analytics data must not touch `localProfileId` or any application data, and
  clearing application data must not be required to reset analytics identity.

**Consent gate.** No event defined in section 5 is recorded or leaves the device before
consent is granted; the SDK client does not exist before then. While the answer is
`undecided`, captures are dropped rather than stored or queued, and recording starts at
acceptance. Every gate (capture, before-send, transport, flush, identifier reads and the
Observe emit check) reads one in-memory consent value, read from the stored answer once at
launch and updated the moment the profile write that changes it has committed, so withdrawal
closes them all at once and a failed write leaves the previous value. Onboarding's steps run before its last step, the consent question, so they are not measured here (section
5.2). A decline sends
nothing at all, not even a "declined" event (see section 5.14). Nothing in this taxonomy
overrides that gate.

**Accounts do not change the identity.** The anonymous identity is never linked to an
account ([ADR 0041](adr/0041-optional-accounts.md) section 12); `identify()` stays uncalled
and the Supabase user ID is never an analytics identifier.

## 3. Coarse age bucket and dress style: the only profile-derived properties, kept

Per ADR 0031, these are the only two profile-derived values that analytics may carry.
Attaching either value to events joined by the install identity combines the identifier
with profile data. **Both properties are kept,
and the install identifier is declared "linked to the user" in the App Privacy
questionnaire**. The privacy policy and ADR 0033 carry the same current rule. The
identifier still joins to nothing: not an account, not a `localProfileId` and not
another system, and the exclusion list in section 4 is unchanged. No other profile field, including gender, is an analytics property under this taxonomy.

| Property | Allowed values | Derivation rule |
| --- | --- | --- |
| `dress_style` | `casual`, `smart`, `formal` | The dressing day's resolved formality, falling back to the profile default; a null stored default reads as `smart`. It stays one scalar. Style aesthetics are not measured. |
| `age_bucket` | `under_18`, `18_24`, `25_34`, `35_44`, `45_54`, `55_64`, `65_plus`, `unknown` | Computed at emit time from the full birth date, as the age in whole years on that day, never sent as a date or year. `unknown` means no readable birth date on file, or one after today. |

**`under_18` is a distinct bucket.** ADR 0031's standard buckets start
at 18 to 24, and onboarding enforces no minimum date (the birth-date step caps the picker
at today and sets no lower bound), so a computed age under 18 is reachable. Folding it into
`unknown` would silently mix "no date on file" with "a real date below the first bucket"
and would hide the one segment where a product or legal question could arise. Both values
are still derived at emit time only; no bucket is stored, and the date and year never leave
the device.

**Attachment rule.** The two properties are attached to exactly three events: `recommendation_viewed`,
`outfit_detail_opened`, and `closet_item_created`. No other event in section 5 carries
either property. Three places carry a dress-style value for a different reason and are not
segmentation: `setting_changed`'s `new_value` when `setting_name` is `dress_style`,
`day_style_changed`, and `outfit_worn_logged`. The first two report the value being chosen;
the last reports the worn outfit's own formality. None of them carries `age_bucket`.

`gender` is intentionally never an analytics property.

## 4. Property exclusion checklist

Apply this checklist to every event definition and every `ProductAnalytics` call site
before it ships. An event fails review if any box is unchecked.

- [ ] No exact latitude or longitude, and no place name entered as free text.
- [ ] No Closet photo, image content, or file path.
- [ ] No free-form user text (display name, garment names, colors, notes, search input).
- [ ] No full AI prompt and no full AI model response.
- [ ] No raw WeatherKit or other provider response.
- [ ] No secret, token, or credential.
- [ ] No complete SQLite row.
- [ ] No persistent device fingerprint.
- [ ] `localProfileId` is never sent as, or derived into, an analytics identifier.
- [ ] No birth date and no birth year; only `age_bucket` (section 3) may leave the device.
- [ ] No `gender` value on any event or property.
- [ ] Every property value is a member of a closed enum or a bucketed/aggregated number,
      never an unbounded string.
- [ ] Any high-frequency signal is sampled, aggregated, or omitted per section 6, not sent
      per occurrence.
- [ ] Every custom event carries `schema_version`.
- [ ] Nothing the call site captures leaves the device before `optIn()`; before the answer it is dropped.

## 5. Event list, grouped by ADR 0023 section 5's coverage areas

Event names are stable, `snake_case`, and versioned only by adding new events, not by
renaming existing ones. "Trigger" is the exact user or system action that fires the event.

Sections 5.1 to 5.12 follow ADR 0023 section 5's twelve areas in order. Sections 5.13 and
5.14 are two areas that ADR 0023 could not have listed: local weather alerts shipped under
[ADR 0032](adr/0032-local-weather-alert-rules.md) after it was written, and the consent
surface became a requirement under ADR 0033.

### 5.0 Properties every event carries

Every custom event sent through the `ProductAnalytics` boundary carries `schema_version`
(integer). It is incremented when an existing event's properties change meaning or an
allowed value set changes. The current version is 6. The SDK-supplied app
version, OS version, and build number (already covered by the provider default, section 5.1)
are not duplicated as custom properties on any event.

**Count.** This document defines **thirty-two custom events**.

**Domain values are mapped, not passed through.** Several enums below are the `snake_case`
form of a kebab-case domain type. `generation_mode` is `on_device_ai` / `ai_assisted` / `deterministic_fallback`
for the domain's `'on-device-ai'` / `'ai-assisted'` / `'deterministic-fallback'`
(`features/recommendation/domain/generation-mode.ts`), and `trigger_reason` maps the seven
values of `RecommendationRefreshTrigger` the same way. The mapping lives in the
`ProductAnalytics` boundary, in one place, and a domain value with no mapping is a build
error rather than a passed-through string.

### 5.1 App lifecycle and session usage

Covered by PostHog's React Native SDK lifecycle autocapture (`captureAppLifecycleEvents`),
not a custom event: it emits `Application Installed`, `Application Updated`,
`Application Opened`, `Application Became Active` and `Application Backgrounded` with app
version, OS version, and build metadata as properties, all provider-added and already
structured and low-cardinality. `Application Opened` marks a cold start the person sees: a
launch iOS starts in the background for the weather-alert task builds no client until it is
first brought to the foreground, so it captures `Application Opened` then, or nothing;
`Application Became Active` marks a return to the foreground after that start, because the
SDK registers its app-state listener only after `Application Opened` is captured, inside a
client that exists only once consent is given. Foreground use is `Application Opened` plus
`Application Became Active`. Adding a hand-rolled duplicate would raise event volume for
no new coverage. Session boundaries and session length are PostHog's own session properties,
not a custom event.

| Event | Trigger | Properties | Notes |
| --- | --- | --- | --- |
| `Application Installed`, `Application Updated` | first launch of an install, first launch after a version change | SDK-supplied: app version and build number; the previous version and build on update are dropped | Provider default; the payload passes the section 5.1 allowlist like every other event. |
| `Application Opened` | cold start, or the first foreground of a process iOS started in the background | SDK-supplied: app version, OS version, build number; the launch URL is dropped | Provider default. |
| `Application Became Active` | the app returns to the foreground | none beyond the allowlisted SDK keys | Provider default. |
| `Application Backgrounded` | the app leaves the foreground | none beyond the allowlisted SDK keys | Provider default. |

The backgrounded event is also the flush point for the aggregation rules in section 6.

**SDK-default property audit.** ADR 0033 section 2 records the React Native SDK's device,
locale, and timezone metadata (`docs/adr/0033-apple-privacy-obligations-for-first-party-analytics.md:99-103`).
This taxonomy accepts the SDK's random install and session identifiers described in
section 2, app version and build metadata, OS name and version, coarse device name or type,
locale. Timezone names are dropped because they can contain a city. IP capture and every
IP-derived geo property are disabled. Advertising
identifiers, vendor identifiers, hardware identifiers, person-profile enrichment, and any
property on the exclusion checklist remain disabled. The event adapter admits only
`$device_id`, `$session_id`, `$app_version`, `$app_build`, `$os_name`, `$os_version`,
`$device_name`, `$device_type`, `$locale`, `$is_emulator`, `$lib`, `$lib_version`,
`$geoip_disable` and `$process_person_profile`. The two library keys identify the SDK for
ingestion and error tracking without identifying a person. `$is_emulator` is a boolean that
separates Simulator and emulator traffic from real devices; it describes the build target,
not the person. `$geoip_disable` prevents
location enrichment; `$process_person_profile` preserves the SDK's `false` control on
anonymous captures so PostHog does not create a person profile. The adapter drops every
other SDK property, including app namespace, device manufacturer, feature
flags and URLs. Exception events separately admit the closed fields in ADR 0035. A
version-dependent default outside this list is disabled
or added here through review, never accepted implicitly.

**Event names and per-event keys.** The adapter sends only an event whose name is one of the
thirty-two custom events of this section, the five lifecycle events above, or `$exception`;
every other SDK event is dropped. A custom event keeps only its own property keys from this
taxonomy plus the allowlisted SDK keys, so a key listed for one event, `dress_style` for
instance, never rides another. A lifecycle event keeps only the allowlisted SDK keys.

**Product questions answered.** Lifecycle autocapture answers "how often and how long is the
app used?"

### 5.2 Onboarding

The consent question is onboarding's last step, so every step before it runs before consent
(ADR 0033 sections 3 and 6). PostHog therefore carries no onboarding events, and none is
defined here. Downloads, onboarding and retention before consent are read from App Store
Connect App Analytics; PostHog measures from consent onward, starting with the
`analytics_consent_granted` of surface `onboarding` (section 5.14).

Nothing emitted by an onboarding screen is sent, and the code emits nothing from it: the
onboarding screen records no `screen_viewed`, its consent step included, and a place chosen
during onboarding records neither `location_changed` nor the first use of `location_override`.
The day type answered at the end of setup is written like any other, without a
`day_style_changed` (section 5.5).

### 5.3 Screen and navigation usage

One generic event with a closed `screen_name` enum instead of one custom event per route,
to keep coverage of "every screen" proportionate in event count.

| Event | Trigger | Properties |
| --- | --- | --- |
| `screen_viewed` | A tracked screen gains focus. | `screen_name`: `today`, `outfit_detail`, `weather`, `weather_location`, `profile`, `closet_list`, `closet_item_form`, `settings`, `settings_notifications`, `settings_birth_date`, `settings_ai_status`, `settings_privacy`, `settings_easier_to_see`, `settings_account`, `settings_delete_account`, `settings_feedback`, `history` |

The implemented values mirror routes that exist, including `settings_privacy`, which is the
Privacy surface under Settings. There is no `closet_item_detail` value because there is no
Closet detail screen: the grid's tile opens the edit form directly, so
`closet_item_form` covers both the
new and edit routes. Adding a route means adding a value here, not inventing an ad hoc name
at the call site.

The consent sheet on Today, which asks a profile that finished onboarding with the question
unanswered, has no value: it is only ever on screen while the answer is open, so nothing it
recorded could be sent. Onboarding, its consent step included, has none either (section 5.2).

**Product questions answered.**

- `screen_viewed`: which screens do people actually visit, and how often?

### 5.4 Weather interactions

| Event | Trigger | Properties |
| --- | --- | --- |
| `weather_refreshed` | A weather fetch attempt completes. | `trigger_method` (`manual`\|`automatic_no_cache`\|`automatic_stale`\|`location_changed`), `result` (`success`\|`failure_kept_last_known`\|`failure_no_snapshot`), `condition_category` (present only when `result` is `success`) |
| `location_changed` | The active location changes on the Weather tab. | `method` (`device`\|`manual_selection`), `change_context` (`weather_tab`) |

The trigger enum exhausts the controller's fetch paths. An explicit `refresh()` is
`manual`; startup or foreground refresh with no matching snapshot is
`automatic_no_cache`; startup or foreground refresh with a non-fresh snapshot is
`automatic_stale`; and the fetch started after a changed location is persisted is
`location_changed`. A location-triggered fetch takes precedence over the cache-state
labels. These paths are visible in
`apps/mobile/src/features/weather/application/weather-application-controller.ts:173-175,193-195,205-215,239-269`.
On failure, `failure_kept_last_known` means a prior snapshot of the place being refreshed
remains renderable and `failure_no_snapshot` means none exists. A snapshot the screen keeps
from a previously active place does not count: while a newly chosen place has not loaded
once, a failed fetch is `failure_no_snapshot` and the next refresh is `automatic_no_cache`,
even though the screen still shows the earlier place's weather.

`condition_category` is a bucket over the provider-neutral model's closed eleven-code
condition vocabulary (`weatherConditionCodes` in `packages/contracts/src/weather-v1.ts`,
mirrored in `features/weather/domain/weather.ts`), never a raw provider condition string.
The mapping is total and stated here so it cannot drift:

| `condition_category` | Condition codes |
| --- | --- |
| `clear` | `clear`, `mostly_clear` |
| `cloudy` | `partly_cloudy`, `cloudy` |
| `fog` | `fog` |
| `precipitation` | `drizzle`, `rain`, `heavy_rain` |
| `snow` | `sleet`, `snow` |
| `storm` | `thunderstorm` |

There is no `extreme` or `unknown` category: a failed refresh carries no new condition,
which is why the property is omitted for both failure results. A new condition code
extends the contract and this
table in the same change.

**Product questions answered.**

- `weather_refreshed`: how often do refreshes succeed versus fail, and under which
  conditions?
- `location_changed`: how do people set their location, and how often does it change after
  setup?

### 5.5 Recommendation impressions and interactions

| Event | Trigger | Properties |
| --- | --- | --- |
| `recommendation_viewed` | Today gains focus while a recommendation is visible, once per focus appearance. | `generation_mode` (`on_device_ai`\|`ai_assisted`\|`deterministic_fallback`), `cache_state` (`fresh`\|`stale_shown`\|`refreshing`), `outfit_count` (`3`), `dress_style` and `age_bucket` (section 3) |
| `recommendation_regenerated` | A recommendation generation attempt completes. | `trigger_reason` (seven emitted values, below), `result` (`success`\|`failure_kept_last_known`\|`failure_no_snapshot`), `generation_mode` (`on_device_ai`\|`ai_assisted`\|`deterministic_fallback`, present only when `result` is `success`), `regeneration_source` (`ai`\|`pool`, present only when `result` is `success` and `trigger_reason` is `regenerate`) |
| `day_style_changed` | A formality is written for a dressing day: the day question's answer or its dismissal, or a confirmed re-ask that writes one (below). | `dress_style` (`casual`\|`smart`\|`formal`, the formality written; section 3), `choice_source` (`morning`\|`chip`\|`plan`\|`random`) |

`recommendation_viewed` is an impression, not a render counter. Rerenders while Today
remains focused do not emit it again. When cache states overlap, `refreshing` takes
precedence over `stale_shown`, which takes precedence over `fresh`. The deterministic
composer supplies at most 24 candidate options and the success contract selects exactly
three suggestions. Therefore `outfit_count` is the fixed value `3`, not an unbounded
integer. Any other count is invalid and does not emit `recommendation_viewed`
(`packages/contracts/src/ai-v1.ts:150-151,293-299`).

For `recommendation_regenerated`, `success` means a new snapshot was saved and returned.
If the attempt returns the unchanged snapshot, the result is `failure_kept_last_known`; if
it returns `null`, the result is `failure_no_snapshot`. Both failure forms omit
`generation_mode`, because no newly generated result exists. `regeneration_source` qualifies a success of the `regenerate` trigger alone, and says
whether that tap reached the AI chain (`ai`) or composed the next three from the already
validated pool (`pool`). It never carries a provider, a model, a quota or a remaining
allowance, and no other trigger carries it. The controller's fallback,
unchanged-snapshot, and null paths are at
`apps/mobile/src/features/recommendation/application/recommendation-application-controller.ts:159-192`.

`trigger_reason` is the `snake_case` mapping of `RecommendationRefreshTrigger`
(`features/recommendation/application/recommendation-application-controller.ts`), which has
seven values:

| `trigger_reason` | Domain value |
| --- | --- |
| `first_recommendation` | `first-recommendation` |
| `location_changed` | `active-location-changed` |
| `clothing_preference_changed` | `clothing-preference-changed` |
| `dress_style_changed` | `dress-style-changed` |
| `new_calendar_day` | `local-day-changed` |
| `explicit_request` | `explicit` |
| `regenerate` | `regenerate` |

The domain trigger list includes first generation and explicit user requests. A weather-only
refresh updates the live weather and derived insight lines without regenerating outfits.
The stale-weather trigger no longer exists, so no `stale_weather_refresh` value is defined.

Today's pull to refresh produces `explicit_request` only when it retries recommendation
generation with no valid outfit displayed. With a saved valid outfit, the pull refreshes
weather and its derived insight lines, then evaluates the normal approved triggers; those
triggers retain their own `trigger_reason` values.
The recommendation provider's `refresh` callback is the remaining production source of
`explicit_request`; a later caller of that callback would also emit it. Confirmed re-asks
use `regenerate` instead.

`day_style_changed` is emitted once for each row written to the day's formality store, not
per render. `choice_source` is the stored `DressingDayChoiceSource` mapped one to one: the
day question and its dismissal write `morning`, a confirmed re-ask writes `chip`, and `plan`
and `random` are declared values no screen writes yet. A confirmed re-ask writes, and so
reports, when its formality differs from the one in force, when the day has no written
choice yet, or when its departure falls on another dressing day; a re-ask that only
confirms an already written choice for the current day writes nothing and reports nothing.
The styles chosen beside the day type are never reported. The answer onboarding writes at the end of setup is not reported, because
setup writes it without an event (section 5.2).

Manual edits on outfit detail are not generation triggers and produce no `trigger_reason`
value; the members-only compose row and its sign-in sheet add neither an event nor a
property. The edits and the compose they lead to are reported as the outfit events of
section 5.6.

**Product questions answered.**

- `recommendation_viewed`: how often do people see a fresh, stale, AI-assisted, or fallback
  recommendation, and does that differ by dress style or age bucket?
- `recommendation_regenerated`: which trigger actually drives regeneration, and how often
  does it fail?
- `day_style_changed`: which formality do people choose for the day, and through which
  control?

### 5.6 Outfit selection

| Event | Trigger | Properties |
| --- | --- | --- |
| `outfit_detail_opened` | The user opens one of the three outfits from Today. | `outfit_position` (`1`\|`2`\|`3`), `archetype` (one of the twelve closed archetype identifiers already defined in the AI selection contract; not restated here to avoid drift from that source of truth), `generation_mode` (`on_device_ai`\|`ai_assisted`\|`deterministic_fallback`), `dress_style` and `age_bucket` (section 3) |
| `outfit_worn_logged` | The user confirms "Wore this today" on outfit detail and the History write succeeds. | `worn_source` (`recommended`\|`edited`\|`composed`), `archetype` (as above), `dress_style` (the worn outfit's own formality), `generation_mode` (as above, omitted for a composed result and for an idea that is not one of the three) |
| `outfit_piece_changed` | The reader changes one piece of an outfit on detail. | `slot` (`primary_top`\|`bottom`\|`one_piece`\|`mid_layer`\|`outer_layer`\|`footwear`\|`head`\|`neck`\|`hands`\|`handheld`), `outfit_position` (`1`\|`2`\|`3`, omitted for a composed result and for an idea) |
| `outfit_composed` | The reader asks kuyara to build an outfit around chosen pieces and the attempt settles. | `piece_count` (`1`\|`2`\|`3`), `result` (`composed`\|`no_match`) |
| `outfit_rated` | The reader sets or switches like or dislike on one of the three outfits on detail. | `verdict` (`like`\|`dislike`), `outfit_position` (`1`\|`2`\|`3`), `archetype` (as above), `generation_mode` (as above) |
| `outfit_rating_reason_given` | The reader sets or switches what did not work about a disliked outfit. | `reason` (`too_warm`\|`too_light`\|`not_my_style`\|`not_for_today`), `outfit_position`, `archetype` and `generation_mode` (as on `outfit_rated`) |
| `tomorrow_preview_opened` | The user opens tomorrow's previewed outfit from the evening strip on Today. | `generation_mode` (as above) |

Opening detail is an impression of interest.

`worn_source` is mapped once from the worn record and the showing: a composed result is
`composed`, an outfit the reader changed from kuyara's pick, by a swapped piece or only a
painted colour, is `edited` (the stored source `manual`), and kuyara's pick as recommended is
`recommended`. The event is emitted after the write succeeds, once per confirmation. Pieces
the day already holds offer no confirmation unless they are drawn in colours other than the
recorded ones; then "Wore this today" is offered again, and confirming re-marks that
same record with the new colours and source and emits the event again. No screen undoes a worn
look, so nothing else is reported. `dress_style` is the worn
outfit's formality. `archetype` is kuyara's pick's for an edited outfit and the compose's
own for a composed one.

`outfit_piece_changed` is emitted once for each change to one slot: a swap (by tap, swipe,
arrows or the picker), a mid or outer layer added or taken off, an accessory added or taken
off. A choice that changes nothing, "back to kuyara's pick" and giving back every finishing
touch at once report nothing. It carries the slot and never the garment, its colour or its
name. The outfit's place is omitted when the showing is a composed result, which has none, and
for an idea from Today's More ideas. Tomorrow's preview is read-only for the day and reports
nothing.

`outfit_composed` is emitted when a compose attempt settles, with the number of chosen
pieces (one to three, the most a compose takes) and whether any outfit was built. `result`
is `composed` when at least one outfit came back and `no_match` otherwise, an unavailable
day included. Stepping to another option and "back to kuyara's pick" report nothing.

`outfit_rated` and `outfit_rating_reason_given` come from the row under "Wore this today",
which is drawn only while sharing is on and only for one of the three outfits as kuyara picked
it: tomorrow's preview, an idea, a composed result and an outfit the reader changed have none,
and going back to kuyara's pick shows the earlier choice again. Each is emitted when a verdict
or a reason is set or switched; tapping the chosen one again clears it and reports nothing, and
a choice shown again on a later opening reports nothing. The choice is kept by dressing day and
outfit only while the app runs. The reason is one of four closed words, offered only beside a
dislike and optional; the row takes no free text. `generation_mode` is the day's
recommendation's.

`tomorrow_preview_opened` is emitted once per focus of tomorrow's detail, when the strip's
outfit is showing. Tomorrow's detail still records no `screen_viewed` and no
`outfit_detail_opened`.

**Product questions answered.**

- `outfit_detail_opened`: which outfit position and archetype do people open, and does that
  vary by generation mode, dress style, or age bucket?
- `outfit_worn_logged`: how often is a look worn, from which source, and which archetype and
  formality do people wear?
- `outfit_piece_changed`: which slots do people change, and for which outfit position?
- `outfit_composed`: how many pieces do people build around, and how often does it find
  nothing?
- `outfit_rated` and `outfit_rating_reason_given`: which positions and archetypes are liked or
  disliked, under which generation mode, and what most often does not work?
- `tomorrow_preview_opened`: is the evening preview opened?

### 5.7 Refresh and retry behaviour

| Event | Trigger | Properties | Sampling / aggregation |
| --- | --- | --- | --- |
| `manual_refresh_triggered` | The user pulls to refresh, or taps a refresh control, on Today, Weather, or the Closet list. | `surface` (`today`\|`weather`\|`closet`), `result` (`success`\|`failure_kept_last_known`\|`failure_no_snapshot`) | none, this action is user-paced |
| `retry_after_failure_triggered` | The user retries after a shown failure state. | `surface` (`today`\|`weather`\|`closet`), `attempt_number` (`1`\|`2`\|`3`\|`4`\|`5+`), `result` (`success`\|`failure`) | See section 6 for the UI retry counter and cap. |

`closet` is a `surface` value because the Closet grid has its own
pull to refresh (`features/wardrobe/presentation/wardrobe-list-screen.tsx`). It is also the
one surface where the pull gesture and the failure-state retry button share a single
handler (`onRetry`), so the two events must be distinguished at the call site by which
control fired, not by the handler.

`attempt_number` counts consecutive user-visible UI retry actions for the same surface and
failure episode. The first retry is `1`; the counter resets after success or when the
surface loses focus. Attempts five and above collapse to `5+`. This is a client-side
analytics bound and is unrelated to the Worker's internal provider-attempt limit. There is
no `recommendation` surface value because the current product has no separate
recommendation retry control; Today's refresh control calls the weather application first,
then checks the recommendation state and approved triggers.
For Today, `retry_after_failure_triggered.result` is `success` only when the completed pull
leaves weather and recommendation without a failure and a valid outfit is displayed. A
remaining weather or recommendation failure reports `failure`.
For `manual_refresh_triggered`, `failure_no_snapshot` applies only to Today or Weather;
Closet refresh starts from an already loaded list and keeps that list on failure.

**Product questions answered.**

- `manual_refresh_triggered`: how often do people manually refresh, and does it work?
- `retry_after_failure_triggered`: do retries after a failure eventually succeed, and how
  many attempts does it take?

### 5.8 Closet adoption and create/update/delete actions

| Event | Trigger | Properties |
| --- | --- | --- |
| `closet_item_created` | A new Closet entry is saved. | `state` (`owned`\|`wanted`), `garment_type_id` (catalog identifier, closed vocabulary), `has_photo` (boolean), `entry_point` (`closet_list`\|`outfit_detail`), `dress_style`, `age_bucket` (section 3) |
| `closet_item_updated` | An existing entry is edited and saved, or its ownership is changed from outfit detail. | `fields_changed` (subset of the closed set below), `garment_type_id`, `entry_point` (`closet_list`\|`outfit_detail`) |
| `closet_item_deleted` | An entry is deleted. | `state` (`owned`\|`wanted`), `had_photo` (boolean) |

`fields_changed` covers `garment_type`, `name`, `color_family`,
`thermal_level_override`, `water_protection_override`, `wind_protection_override`,
`breathability_override`, `arm_coverage_override`, `leg_coverage_override`,
`traction_suitability_override`, `state`, and `photo`. The seven override fields come from
`WardrobeFormValues`
(`apps/mobile/src/features/wardrobe/application/wardrobe-form.ts:32-43`). The event reports
**which categories changed, never any value**: `name` is free text and its content may
never leave the device (section 4), and neither color nor override values are sent. Whether
the `name` and `color_family` flags are worth carrying at all is decided in section 8: both are kept.

`entry_point` is on `closet_item_updated` because ownership also changes outside the
Closet: outfit detail's ownership control creates or updates a Closet entry directly, so an
update event with no entry point would attribute Closet edits to a screen the user never
opened.

Closet screen views are covered by `screen_viewed` (5.3), not a separate event.
`garment_type_id` is the catalog's own identifier, never a free-form name.

**Product questions answered.**

- `closet_item_created`: do people adopt the Closet, and from which entry point?
- `closet_item_updated`: what do people change about an existing entry after creating it,
  and from where?
- `closet_item_deleted`: how often are Closet entries removed, and were they owned or
  wanted?

### 5.9 Settings usage

| Event | Trigger | Properties |
| --- | --- | --- |
| `setting_changed` | Any Settings value changes. | `setting_name` (`appearance_theme`\|`language`\|`temperature_unit`\|`wind_speed_unit`\|`notifications_enabled`\|`morning_briefing_enabled`\|`morning_sheet_enabled`\|`dress_style`\|`gender`\|`birth_date`\|`style_aesthetics`\|`display_name`), `new_value` (present only where the value is closed: `appearance_theme`: `system`\|`light`\|`dark`; `language`: `system`\|`tr`\|`en`; `temperature_unit`: `system`\|`celsius`\|`fahrenheit`; `wind_speed_unit`: `system`\|`kmh`\|`mph`; `notifications_enabled`, `morning_briefing_enabled` and `morning_sheet_enabled`: boolean; `dress_style`: section 3; absent for `gender`, `birth_date`, `style_aesthetics` and `display_name`, since none of those values is an allowed analytics property) |
| `ai_probe_triggered` | The user triggers the AI status probe on Settings > Service providers. | `result` (`ok`\|`unavailable`\|`rate_limited`\|`error`) |

`ai_probe_triggered` carries only `result`. There is no `probe_type` because there is
exactly one user-triggerable probe: Service providers' single check
action (`features/recommendation/application/use-ai-probe.ts`). Configuration readiness is
not a probe, it is a local boolean computed from whether a Worker base URL is configured,
and it fires no request and no event. There is no `cached` flag because the Worker's
probe response
body is `{ status, checkedAt }` (`apps/worker/src/ai/probe-handler.ts`); the cache is
server-side and the client cannot tell a cached answer from a fresh one, so the flag could
only ever have been guessed. `result` now carries the four states the UI actually reaches
(`features/recommendation/application/ai-probe-state.ts`), which keeps the rate-limited
case visible instead of collapsing it into a generic failure.

**Product questions answered.**

- `setting_changed`: which settings do people actually change?
- `ai_probe_triggered`: how often do people manually check AI status in Service providers, and what do they see?

### 5.10 Failure and recovery behaviour

| Event | Trigger | Properties | Sampling / aggregation |
| --- | --- | --- | --- |
| `error_shown` | A user-facing failure state renders on a surface, for the first time in this session for that `(surface, failure_category)` pair. | `surface` (`today`\|`weather`\|`recommendation`\|`closet`), `failure_category` (below), `occurrence_count` (`1`\|`2`\|`3`\|`4`\|`5+`, see the emission rule) | One event per `(surface, failure_category)` per session; see the rule below. |
| `error_recovered` | A success lands on a surface that emitted `error_shown` earlier in the same session. | `surface` (same enum), `failure_category` (the pair that recovered) | Once per `(surface, failure_category)` per session; a second failure and recovery in the same session does not emit again. |

**Emission rule.** Do not put a `recovered` flag on `error_shown`: a captured event is
immutable, so a flag describing something that happens later can never be set. Recovery
is its own event, joined to the failure by `(surface, failure_category)` within the
session. `occurrence_count` follows the same shape: the boundary counts repeats of a pair in memory and finalises the
count at the first of recovery, session end, or app backgrounding. The count uses the same
closed buckets as `attempt_number`: one through four, with five and above collapsed to
`5+`. Exactly one `error_shown` per pair per session reaches PostHog. A count that is still
open when the process is killed is lost, which is acceptable: this measures where friction
is, not how many times it occurred to the last unit.

**Ordering and timestamps.** On recovery, the boundary emits the buffered `error_shown`
before `error_recovered` for the same pair. On backgrounding or session end, it emits every
buffered `error_shown` before the backgrounded lifecycle event. The timestamp attached to
`error_shown` is the instant the first failure in the pair became visible, not the later
flush time; `error_recovered` uses the recovery instant, and the lifecycle event uses its
own transition time. This preserves causal ordering even when transport batches the
events. Once a pair is finalised by recovery, later failures for that pair in the same
session do not emit or change its count.

**`failure_category` is the `snake_case` form of the shared domain `FailureCategory`**
(`offline`, `unavailable`, `rate-limited`, `unknown`, in
`apps/mobile/src/domain/failure-category.ts`), mapped by the weather, recommendation and
Closet application layers. Widening it (a timeout, a validation failure, a storage error)
extends the domain type and this enum in the same change and bumps `schema_version`.

Never the provider name, model identity, raw error message, or stack trace, per the
existing "sanitized errors" and "never expose provider names" rules.

**Product questions answered.**

- `error_shown`: where and why do failures happen, and how widespread is each kind?
- `error_recovered`: do people get out of a failure state in the same session?

### 5.11 Feature adoption

One generic first-use event instead of a bespoke "first X" event per feature.

| Event | Trigger | Properties |
| --- | --- | --- |
| `feature_used_first_time` | The first time, per install, that a defined feature is used. | `feature_name` (`closet`\|`manual_refresh`\|`ai_status_probe`\|`location_override`\|`appearance_override`\|`language_override`\|`notifications`) |

**Where "first time, per install" is remembered.** The `ProductAnalytics` boundary owns a
small set of already-emitted feature names in its own storage, alongside the SDK's own
persisted state and never in the app's SQLite database, which section 2 puts off limits to
analytics. It is cleared when the analytics identity is severed on withdrawal, so a
re-consented install reports first use again on the new identity, which is the correct
behaviour: the old identity's events are unjoinable by design. The exact storage mechanism
is an implementation choice. If no such store is available without adding a
dependency, the event is dropped rather than approximated, and first use is derived in
PostHog from the earliest occurrence of the underlying event per identity.

**Product questions answered.**

- `feature_used_first_time`: which features get discovered at all, and how soon after
  install?

### 5.12 Account conversion

Optional accounts ([ADR 0041](adr/0041-optional-accounts.md)) are measured by what happened,
never by who it happened to. PostHog stays on its install identifier: `identify()` is never
called, and no account id, email, name, provider subject, token, timestamp or row count is an
event property, and neither `localProfileId` nor the Supabase user ID becomes an analytics
identifier ([ADR 0041](adr/0041-optional-accounts.md) section 12).

| Event | Trigger | Properties | Sampling / aggregation |
| --- | --- | --- | --- |
| `account_sign_in_finished` | A sign-in settles: the account session is adopted, the person cancels the provider sheet, or the exchange fails. A request the person closed or replaced reports nothing. | `provider` (`apple`\|`google`), `result` (`success`\|`cancelled`\|`failed`), `failure_category` (`offline`\|`unavailable`\|`failed`, present only when `result` is `failed`) | none, user-paced |
| `account_sync_finished` | A sync pass that ran settles. A pass that did not run (offline, waiting for the consent answer, an account being deleted) is not an outcome and reports nothing. | `trigger` (`sign_in`\|`consent_answered`\|`foreground`\|`local_write`\|`reconnected`\|`manual`\|`sign_out`), `result` (`success`\|`failed`), `failure_category` (`request`\|`response`\|`other`, present only when `result` is `failed`) | once per `(trigger, result, failure_category)` per process, see section 6 |
| `account_deleted` | An account deletion settles: it completes, the person cancels the re-authorization, or it fails. | `result` (`success`\|`cancelled`\|`failed`), `failure_category` (`invalid_request`\|`not_found`\|`method_not_allowed`\|`unauthorized`\|`rate_limited`\|`unavailable`\|`internal_error`\|`unknown`, present only when `result` is `failed`) | none, user-paced |
| `account_signed_out` | The person ends the session with the sign-out control. | none | none, user-paced |

`failure_category` takes a different closed vocabulary on each event, all of them existing
account failure types mapped by total functions in `analytics-mappers.ts`:

- Sign-in: `unavailable` is the provider code for a method this build cannot use (for
  example Google without its client id in the build), `offline` is the manager's own refusal
  while there is no connection, and `failed` is everything else. The person cancelling the
  provider sheet is `result: cancelled`, never a failure.
- Sync: the data layer's `AccountRemoteError` code (`request`, `response`), or `other` for
  anything else, such as a local database error. No message, row or count is read.
- Deletion: the Worker's closed error code list from `@kuyara/contracts`, plus `unknown` for
  a failure that carried none.

`account_signed_out` is emitted only for the explicit control. A session that ends because
Apple revoked the credential, or because the auth service reports the session gone, is not
an explicit sign-out and reports nothing. After a deletion the analytics consent is
unchanged (it never syncs, ADR 0041), so `account_deleted` goes out when consent is granted
and is dropped otherwise, like every other event.

These events add no data category. `provider` and the outcome words are Product Interaction;
`trigger` and `failure_category` are Other Usage Data. No User ID enters analytics: the
App Privacy answers in ADR 0033 section 1 do not change.

**Product questions answered.**

- `account_sign_in_finished`: how many people who start a sign-in finish it, with which
  provider, and why do the others fail?
- `account_sync_finished`: does sync work, from which trigger does it fail, and is the
  failure the network or the app?
- `account_deleted`: do deletions complete, and when they fail, is it the Worker or the
  re-authorization?
- `account_signed_out`: how often do people leave an account on purpose?

### 5.13 Notifications

Local notifications shipped under ADR 0032 and ADR 0004 after ADR 0023 was written, so this
area is not in its list. Permission resolution, how the one contextual offer was answered,
and a notification response are observable today; successful scheduling, deduplication, and
delivery are not.

| Event | Trigger | Properties | Sampling / aggregation |
| --- | --- | --- | --- |
| `notification_permission_resolved` | The user turns a notification setting on and the permission question resolves. | `outcome` (`enabled`\|`blocked`), `can_request_again` (boolean, present only when `outcome` is `blocked`) | none, user-paced |
| `notification_opened` | The app receives a response indicating that the user tapped a local notification. | `kind` (`weather_alert`\|`morning_briefing`) | none |
| `weather_alert_offer_resolved` | The user answers ADR 0004's one contextual offer on Today. | `outcome` (`accepted`\|`dismissed`), `kind` (`precipitation_onset`\|`temperature_swing`\|`morning_briefing`) | none, once per install |

`outcome` is the controller's own return value (`'enabled'` | `'blocked'` | `'disabled'`,
in `features/notifications/application/notification-application-controller.ts`).
`disabled`, the user turning a setting off, is already `setting_changed` with
`notifications_enabled` or `morning_briefing_enabled` (5.9) and is not duplicated here.

`notification_opened` names the kind and nothing else: it carries no rule, no time, no
weather and no content. The kind is read back off the notification's own identifier inside
the Expo adapter, which is the only thing a tapped response carries.

`weather_alert_offer_resolved.kind` is the reason the offer was made, which is the rule
that would have fired or `morning_briefing` when the briefing would have been scheduled.
It says why the person was asked, never what the weather was. The offer is made once for
the life of the install, so the event is emitted at most once per install.

**There is no scheduled event.** The Expo gateway catches and discards scheduling errors
(`apps/mobile/src/features/notifications/data/expo-notification-gateway.ts:79-106`), so the
caller cannot observe success. The scheduler also deletes pending ledger rows before it
plans replacements (`apps/mobile/src/features/notifications/application/weather-alert-scheduler.ts:88-102`),
so the current ledger cannot prove that a plan is new rather than rescheduled. No
`weather_alert_scheduled` event or deduplication property is specified until code exposes a
truthful result.

**There is no delivered event.** iOS delivers a scheduled local notification with the app
suspended or terminated, and no delivery receipt reaches the app. The delivery ledger's
fired-identifier inference (a plan whose fire time has passed) is a scheduling bookkeeping
device, not evidence that anything was displayed, and must not be emitted as one. Delivery
volume is not estimated from the app today.

**Product questions answered.**

- `notification_permission_resolved`: how many people who want notifications are blocked
  by the OS permission?
- `notification_opened`: do notifications bring people back into the app, and which kind
  does?
- `weather_alert_offer_resolved`: is the one contextual offer accepted or dismissed, and
  does the reason it names change the answer?

### 5.14 Consent

ADR 0033 section 3 makes a consent surface and an in-app withdrawal control part of
the analytics integration. Both are measurable, within a hard limit: **a decline
captures nothing at all.**

| Event | Trigger | Properties |
| --- | --- | --- |
| `analytics_consent_granted` | Immediately after `optIn()` succeeds. It is the first custom event on the identity; only the SDK's own lifecycle events (section 5.1), captured as the client is built just before it, come earlier. | `surface` (`onboarding`\|`today_sheet`\|`settings_privacy`) |
| `analytics_consent_withdrawn` | Immediately before `optOut()`, `reset()`, and the `$device_id` clear. It is the last event on the identity. | none |

`surface` has three values: `onboarding` covers the consent question on onboarding's last
step, `today_sheet` covers the sheet on Today that asks a profile that finished onboarding
with the question unanswered, and `settings_privacy` covers a grant made on the Privacy
screen, either a re-consent after a withdrawal or a first answer given there before the sheet
asked.

Declining, or never answering, is not an event and cannot be one: nothing leaves the
device before `optIn()`, an unanswered sheet records nothing, and guideline 5.1.1 (ii)
requires decline to be as easy as accept and to change nothing else. The decline rate is therefore not directly
measurable, and the correct proxy is grants against installs, using the SDK's
application-installed event, which is itself only captured after consent. This is a known
and accepted blind spot, not an oversight to be engineered around.

**Product questions answered.**

- `analytics_consent_granted`: how many people consent, and from which surface?
- `analytics_consent_withdrawn`: does anyone withdraw, and how often?

## 6. High-frequency signal handling

None of the events above fire on raw taps, scroll, or continuous gestures; all are gated by
a completed user action or a state transition, which already bounds their frequency to
normal usage. The exceptions requiring an explicit rule:

- `retry_after_failure_triggered`: `attempt_number` is the consecutive UI retry count for
  one surface and failure episode, reset on success or focus loss. Attempts five and above
  collapse to `5+`. It is not bounded by the Worker.
- `error_shown`: one event per `(surface, failure_category)` per session, with
  `occurrence_count` finalised at recovery, session end, or backgrounding and capped into
  the same `1` through `5+` buckets (section 5.10). Repeats never reach the network.
- `error_recovered`: once per `(surface, failure_category)` per session, so a flapping
  network cannot produce an alternating stream.
- `account_sync_finished`: passes run on every foreground and after every local write, so
  one event is sent per `(trigger, result, failure_category)` per process. A repeat of the
  same outcome adds volume and no information; a failure after successes is a new key and is
  reported. The bound is the seven triggers times at most four outcomes, in practice a
  handful per signed-in session.
- `screen_viewed`: fires on focus, so a tab-switching session can produce a dozen. It is
  left unsampled because it is the backbone of navigation analysis, and it is the first
  lever named in section 7 if volume ever becomes a constraint.

If a future need arises to measure genuinely high-frequency interaction (e.g. scroll depth
on a list), it must be added here with an explicit sampling rate before it is implemented,
not sent unsampled by default.

## 7. Event volume estimate

**This is an estimate, not a measurement.** ADR 0023 section 11 deliberately refuses to
freeze provider prices and quotas, so nothing here records PostHog's free-tier allowance as
a fact. What this section fixes is kuyara's side of the arithmetic, so the allowance can be
divided by it at implementation time.

Assuming an engaged user who opens the app around 20 times a month (a weather app is
checked most days), sees two or three screens per open, and edits the Closet occasionally:

| Source | Events per month per active user |
| --- | --- |
| Lifecycle autocapture (opened, became active, backgrounded, updated) | about 60 |
| `screen_viewed` | about 50 |
| `weather_refreshed` | about 30 |
| `recommendation_regenerated` | about 25 |
| `recommendation_viewed` | about 20 |
| `outfit_detail_opened` | about 10 |
| Day style and outfit events (`day_style_changed`, `outfit_worn_logged`, `outfit_piece_changed`, `outfit_composed`, `tomorrow_preview_opened`) | about 45 |
| Outfit ratings (`outfit_rated`, `outfit_rating_reason_given`) | about 5 |
| Everything else (manual refresh, retries, Closet, Settings, errors, notification responses, first use, consent) | about 25 |
| Account events, a signed-in user only (`account_sync_finished` about 5, sign-in, deletion and sign-out about 1 together) | about 6 |
| **Total** | **about 275, call it 275 to 375 with error and retry variance** |

So the monthly active user ceiling is roughly the plan's monthly event allowance divided by
375. Verify the current allowance, its overage behaviour, and whether a free plan drops
events or bills for them, from PostHog's own pricing page at implementation time; the first
release's expected audience is orders of magnitude below any plausible ceiling, which is
why no sampling is applied up front.

Two sources, lifecycle autocapture and `screen_viewed`, are about 40 percent of the total.
If the ceiling is ever approached, the levers in order are: sample `screen_viewed`, then turn off lifecycle autocapture and keep only the
opened event. Neither breaks the recommendation and outfit questions, or the
failure analysis, which are the reasons this taxonomy exists.

## 8. Decisions

No question remains open. Identity linking is decided by
[ADR 0041](adr/0041-optional-accounts.md) section 12: PostHog is never linked to an account,
`identify()` is never called, and analytics stays on its install identifier.

Decisions in force:

- **`name` and `color_family` edit flags: kept.** Section 5.8 keeps both as category flags
  on `fields_changed`, values never sent.
- **Profile-derived properties: kept, identifier declared linked.** `dress_style` and
  `age_bucket` stay on the three events section 3 names, and the install identifier is
  declared "linked to the user" in the App Privacy questionnaire; ADR 0033 section 5
  carries the same linkage rule.
- **Consent surface: onboarding's last step.** Everyone who finishes onboarding answers the
  question once, during setup, and either answer finishes onboarding. A profile that
  finished onboarding with the question unanswered is asked once on Today instead, from the
  second app session onwards, after the first recommendation of that session has rendered;
  a first session is never interrupted by that sheet. On both, accept is the primary action;
  decline is a same-size secondary action directly beneath it. Decline stays one tap and is never
  hidden, reduced, faded, coloured as a warning or delayed; accept is never pre-selected
  and what is collected is never obscured. Declining changes nothing else
  in the product, and the copy says what is collected and how to withdraw.

Answered elsewhere, kept here as pointers:

- **Consent behavior, revocation, and deletion.** Decided by ADR 0033 sections 3 and 4,
  placement decided above. See section 2 for the gate and section 5.14 for the events.
- **`age_bucket` under 18.** Decided: a distinct `under_18` bucket, section 3.
- **The `error_shown` window, cap, and ordering.** Decided: one event per
  `(surface, failure_category)` per session, `occurrence_count` capped at `5+`, and the
  buffered failure emitted before recovery or the background lifecycle event. Section 5.10.
- **Session replay and Error Tracking.** Held by ADR 0023 sections 8 and 9. This
  taxonomy covers neither, and both need their own privacy and sampling review before
  implementation.
