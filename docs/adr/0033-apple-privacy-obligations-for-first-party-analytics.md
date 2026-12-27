# ADR 0033: Apple's privacy obligations for first-party product analytics

Status: Accepted (2026-09-09)

Implementation: the consent question, Settings Privacy surface, fail-closed
adapter, and PostHog project configuration are complete. Items 1 and 2 of the
privacy disclosure list in section 6 are complete, consent is the recorded lawful basis, and
PostHog's DPA was signed on 2026-09-11. No PostHog analytics is recorded or queued before consent. EAS Observe
performance and diagnostic telemetry is bound to the same consent answer; its disclosure rows are in
section 7. Two Expo launch-time requests sit outside that consent answer; section 3 states the
exception and section 7 inventories them. This ADR defines Apple's privacy requirements for the analytics direction in
[ADR 0023](0023-behavioural-product-analytics-with-posthog.md) and the resulting consent,
revocation, deletion, and disclosure rules.

PostHog Error Tracking is implemented behind the same consent boundary; its exception
fields and per-session limits are recorded in [ADR 0035](0035-posthog-error-tracking.md).

Every Apple, PostHog and Cloudflare statement below was read from the URL cited next to
it, on the date recorded there. Apple's pages carry no visible revision date, so a second
reading before App Store submission is part of the follow-up in section 6, not optional.

## Context

ADR 0023 approved behavioural product analytics with PostHog, sequenced before the first
public App Store release, and recorded the product's preference: no permanent "Share
analytics" toggle, no long agreement flow, a short disclosure if that satisfies the rules.
It also recorded that App Tracking Transparency (ATT) is not expected to apply, and was
explicit that this is not a finding that no privacy work is required. What Apple requires
of App Privacy disclosure, consent, retention, deletion and revocation was left to be
verified against current official documentation.

kuyara offers an optional account ([ADR 0041](0041-optional-accounts.md)), carries no
advertising and no in-app purchase, and the
analytics payload exclusion list in ADR 0023 already forbids exact coordinates, photos,
free-form text, AI
prompts, raw provider data, complete rows, credentials and any persistent device
fingerprint. The only identifier the analytics path could carry is one the SDK generates
for itself. `localProfileId` is not available to it.

The verification below reads five Apple sources: the App Privacy Details page that
defines the App Store Connect questionnaire, the User Privacy and Data Use page that
defines tracking, the App Store Review Guidelines section 5.1, the account-deletion
support page, and the privacy-manifest documentation. It reads PostHog's privacy, GDPR,
data-storage and pricing pages, the React Native SDK documentation, and the SDK source
for how the anonymous identifier is produced.

## Decision

### 1. App Privacy disclosure: which categories analytics collection enters

Apple defines collection as transmitting data off the device "in a way that allows you
and/or your third-party partners to access it for a period longer than what is necessary
to service the transmitted request in real time" (App Privacy Details,
<https://developer.apple.com/app-store/app-privacy-details/>, read 2026-09-15).
Analytics events sent to PostHog Cloud and stored there are collection under that
definition. The developer must disclose the practices of "third-party partners", which
the page defines to include "analytics tools", so PostHog's behaviour is kuyara's to
declare.

Against Apple's category list on that page, kuyara's current collection maps as follows:

| Apple category | Applies | Why |
|---|---|---|
| Usage Data: Product Interaction | Yes, from the consented PostHog analytics adapter | Apple's example is "app launches, taps, clicks, scrolling information ... or other information about how the user interacts with the app". Screen, navigation, recommendation and Closet events are exactly this. |
| Usage Data: Other Usage Data | Yes, from the consented PostHog analytics adapter | Coarse product properties that are not interactions, such as generation mode or fallback state. PostHog's own iOS manifest declares this category alongside Product Interaction. |
| Diagnostics: Performance Data, Other Diagnostic Data | Yes, from the EAS Observe integration | Launch, navigation and readiness timing, three coarse product-performance events, handled-error reports and a launch-window network rollup. Section 7 records what is sent. |
| Diagnostics: Crash Data | Yes, from EAS Observe and PostHog Error Tracking | EAS Observe dispatches its consent-gated diagnostic logs. PostHog Error Tracking captures uncaught JavaScript exceptions and unhandled rejections after consent, with its own exception-field allowlist and per-session cap ([ADR 0035](0035-posthog-error-tracking.md)). |
| Identifiers: Device ID or User ID | Yes, from the PostHog and EAS Observe integrations | Two independent random per-install identifiers, PostHog's and Observe's `expo.eas_client.id`, each an "other device-level ID". They are never joined to each other or to `localProfileId`, and both are declared linked to the user because profile-derived properties ride on the analytics one; see section 5 and section 7. |
| Location: Coarse Location | No | PostHog derives `$geoip_city_name` and related properties from the request IP on its servers. Apple's Coarse Location definition covers any location "with lower resolution than a latitude and longitude with three or more decimal places". IP discard and the separately disabled GeoIP transformation keep this category out; see section 5. |
| Precise Location | No | Coordinates never enter an analytics payload under ADR 0023. Section 7 records why the app-wide answer is also no. |
| Contact Info: Email Address, Name; Identifiers: User ID; User Content: Other User Content | Yes, from the optional account | Linked to the user, for App Functionality, not used for tracking. [ADR 0041](0041-optional-accounts.md) section 10 states what each type covers; no analytics payload carries them. |
| Health, Sensitive Info, Contacts, Photos | No | Nothing in the taxonomy or the account touches them; photos do not go to the account. Gender and dress style are stored profile values, not sensitive-info categories in Apple's list; section 5 governs linkage. |

The App Privacy Details page also requires the developer to declare, per category, whether
data is "linked to the user" and whether it is "used to track you". Tracking is settled in
section 2. Linkage is decided in section 5.

Apple's four-condition exemption for optional disclosure does not apply: analytics is part
of primary functionality, it is not user-entered in a form, and it is not infrequent. The
page states that "Data types must meet all criteria in order to be considered optional for
disclosure."

The questionnaire answers may be updated "at any time, and you do not need to submit an
app update in order to change your answers", so the disclosure follows the real
integration rather than preceding it, but it must be accurate before any analytics-enabled
build reaches the App Store.

### 2. App Tracking Transparency does not apply

Apple's definition, verbatim from User Privacy and Data Use
(<https://developer.apple.com/app-store/user-privacy-and-data-use/>, read 2026-09-15):

> Tracking refers to the act of linking user or device data collected from your app with
> user or device data collected from other companies' apps, websites, or offline
> properties for targeted advertising or advertising measurement purposes. Tracking also
> refers to sharing user or device data with data brokers.

The same page gives one analytics-specific example of tracking: "using an analytics SDK
that repurposes the data it collects from your app to enable targeted advertising in other
developers' apps." kuyara meets none of the elements:

- It links no analytics data with data from other companies' apps, websites or offline
  properties. PostHog is a processor holding kuyara's data alone.
- It has no advertising and no advertising measurement.
- It shares nothing with a data broker.
- The SDK reads no advertising identifier. The React Native SDK's native dependency module
  emits `$app_version`, `$device_name`, `$os_version`, `$locale`, `$timezone` and similar
  properties and reads neither IDFA nor `identifierForVendor`
  (<https://github.com/PostHog/posthog-js/blob/main/packages/react-native/src/native-deps.tsx>,
  read 2026-09-09).

The Review Guidelines confirm the boundary from the other side: "You must receive explicit
permission from users via the App Tracking Transparency APIs to track their activity"
(5.1.1 (ii) and 5.1.2 (i)), where "track" carries the definition above. Apple's page also
notes that the vendor identifier "may be used for analytics across apps from the same
content provider. In this case, the use of the AppTrackingTransparency framework is not
required", which is a stronger case than kuyara's, since kuyara does not read that
identifier either.

Consequences: no ATT prompt, `NSPrivacyTracking` stays `false` in
`ios.privacyManifests` of `apps/mobile/app.json`, no `NSPrivacyTrackingDomains`, and every
collected data type is declared with tracking `false`. This decision is revisited only if
a future SDK, advertising or attribution integration is proposed, which none of the
recorded product decisions contemplates.

### 3. A consent prompt and a withdrawal control are required by Apple

App Store Review Guideline 5.1.1 (ii) Permission
(<https://developer.apple.com/app-store/review/guidelines/#privacy>, read 2026-09-15):

> Apps that collect user or usage data must secure user consent for the collection, even if
> such data is considered to be anonymous at the time of or immediately following
> collection. ... Apps must also provide the customer with an easily accessible and
> understandable way to withdraw consent.

Product analytics is "usage data" in Apple's own vocabulary (section 1), and the guideline
removes the anonymity argument explicitly. Two obligations follow directly from Apple, not
from any privacy law:

1. **Consent before collection.** The app must obtain consent before the first analytics
   event leaves the device. A privacy policy link alone is not consent. The guideline's
   only alternative is collection "for a legitimate interest without consent by relying on
   the terms of the European Union's General Data Protection Regulation ("GDPR") or
   similar statute", which is a legal basis to be chosen with counsel, not a product
   preference, and does not remove the withdrawal obligation.
2. **Withdrawal in the app.** An "easily accessible and understandable way to withdraw
   consent" must exist inside the app. That is a persistent control, not a one-time
   prompt.

Guideline 5.1.1 (i) adds the disclosure obligations: a privacy policy link "in the App
Store Connect metadata field and within the app in an easily accessible manner", a policy
that identifies what is collected and how it is used, confirms that third parties such as
"analytics tools" give "the same or equal protection", and explains "its data
retention/deletion policies and describe how a user can revoke consent and/or request
deletion of the user's data". Guideline 5.1.2 (ii) prohibits repurposing: data collected
for product analytics may not later be used for anything else without further consent.

The disclosure stays short and understandable rather than becoming a legalistic agreement
flow, because Apple requires consent, not a Terms and Conditions document. The current
surface follows these constraints:

- One clear question, answered before any event is captured, with decline as easy as
  accept. Declining changes nothing else in the product (5.1.1 (ii): functionality must
  not depend on the grant, and 5.1.1 (iv): no manipulation into consenting).
- The SDK client is not constructed before consent. Once consent is granted, the client
  initialises opted in with `defaultOptIn: true`, because the SDK records its one-time
  application-installed event during initialisation. While consent is `undecided`, captures
  are dropped rather than recorded or queued. The React Native SDK documents `defaultOptIn`,
  `optIn()` and `optOut()`
  (<https://posthog.com/docs/libraries/react-native>, read 2026-09-09); PostHog states
  that opting out "will prevent all data from being captured and sent to PostHog"
  (<https://posthog.com/docs/privacy/data-collection>, read 2026-09-09).
- A Settings row that shows the current state and withdraws consent, placed in the
  existing native grouped list per [ADR 0030](0030-settings-as-a-native-grouped-list.md),
  beside the privacy policy link the same guideline requires in the app.
- Copy from localization keys, Turkish and English, and the same copy discipline as the
  rest of Settings. The copy never promises to exclude data an event carries. A wording
  correction that describes existing, already disclosed collection more accurately keeps
  existing `granted` answers; asking again is required only when collection widens.

**Session replay is not covered by the existing grant.**
[ADR 0023 section 9](0023-behavioural-product-analytics-with-posthog.md#9-session-replay-stays-disabled)
concludes the evaluation with replay disabled on both platforms. Apple's
[Review Guidelines](https://developer.apple.com/app-store/review/guidelines/),
2.5.14 (read 2026-09-20), require explicit consent and a clear indication of recording.
The present disclosure does not ask to record screens. No prompt, stored consent value,
privacy-policy claim or collection category changes while replay stays off. Any separately
authorized implementation must resolve recording permission and the indicator against
this ADR's one-answer design, verify native queue disposal on withdrawal, and re-derive
App Privacy from its actual payload before capture. The current event-queue cleanup is
not evidence that an optional native replay queue would also be cleared.

**Two Expo launch-time requests fall outside this gate.** `expo-insights` dispatches from
native code at module registration, before any JavaScript consent state can be read, and
exposes no runtime API, config-plugin option or environment variable the app could gate: it is
enabled by being installed and disabled only by being removed. `expo-updates` dispatches its
launch check from native code on the same schedule; `updates.checkAutomatically: NEVER` would
suppress it, and is deliberately not set, because the check is how EAS Update delivers updates
at all.

- `expo-insights` sends one `APP_LAUNCH` event per cold start to
  `https://i.expo.dev/v1/c/<projectId>`, a GET carrying `event_name`, `eas_client_id`,
  `project_id`, `app_version`, `platform` and `os_version` in the query string.
- `expo-updates` sends the update check to `https://u.expo.dev/<projectId>` on every launch,
  carrying the same install identifier in an `EAS-Client-ID` request header beside the
  platform, protocol, environment, runtime-version and error headers.
  `updates.checkAutomatically` is unset in `app.json`, and its documented default is `ON_LOAD`.

Both carry the EAS install identifier, the random per-installation UUID `expo-eas-client`
stores in native preferences and shares across EAS client libraries, so both flows report the
same value as EAS Observe. Neither carries coordinates, wardrobe data, photos, profile
preferences, an advertising identifier or `localProfileId`. The update check carries one
free-text field, `Expo-Fatal-Error`, which is the previous launch's serialised fatal error,
sent once and then deleted from the device. Neither is product-behaviour analytics in the
[ADR 0023](0023-behavioural-product-analytics-with-posthog.md) sense: there is no call site,
no taxonomy entry and no event property, and nothing passes the `ProductAnalytics` boundary. They are disclosed as Analytics and App Functionality data
respectively, and inventoried in section 7.

This is a deliberate exception to the consent-before-collection rule above, and an accepted
one. The controls that remain are disclosure in the privacy policy and the App Privacy
declaration: the user cannot withdraw from either request inside the app, the Settings control
does not claim to cover them, and deleting the app removes the identifier. `expo-insights` is
installed because a free app with no store-independent install signal has no
other way to see aggregate install and launch counts per store version. Red line: if App
Review objects to the ungated launch event, the only lever is removing `expo-insights`, and
that is the fallback.

**GDPR, KVKK and similar statutes are legal questions, not Apple rules.** Consent is the
recorded lawful basis for kuyara's analytics, and PostHog's self-serve DPA was signed on
2026-09-11. PostHog hosts an EU region in Frankfurt
(<https://posthog.com/docs/privacy>, read 2026-09-09). This ADR records
the product decision and Apple's requirements; its GDPR and KVKK reading has had no
counsel review and is not a legal opinion.

PostHog's own terms impose no user-facing prompt; its documentation says "It's your
responsibility to decide what data you collect, if it complies with regulations, and
communicate with your users" (same page).

**Placement.** The withdrawal control is unprominent, not hidden. It
lives one level deep, on a Privacy surface opened from a plain row on the Settings root,
placed with the other secondary groups rather than at the top, alongside the in-app
privacy policy link that guideline 5.1.1 (i) requires anyway. The row and the toggle use
the ordinary list-row anatomy of [ADR 0028](0028-the-profile-tab-and-the-list-row-anatomy.md)
and [ADR 0030](0030-settings-as-a-native-grouped-list.md), with no accent, badge, banner or
onboarding mention pointing at them. The control is meant to be as
inconspicuous as possible; this placement is the floor, because the guideline's own words
are "easily accessible", accessible controls cannot be
hard to reach or unlabeled, and a reviewer who cannot find the control in two taps has
grounds to reject. Two taps from Settings, a clear label, no dark pattern.

### 4. Account deletion and analytics revocation

Apple's account-deletion requirement applies, because kuyara supports account creation. The
support page states it applies to
apps that "support account creation", and Guideline 5.1.1 (v) conditions it on the same:
"If your app supports account creation, you must also offer account deletion within the
app" (<https://developer.apple.com/support/offering-account-deletion-in-your-app/>, read
2026-09-09). The app offers account deletion as
[ADR 0041](0041-optional-accounts.md) section 7 specifies. Apple expects "all data
associated with their account" to go; analytics is never linked to the account (section 5
and ADR 0041 section 12), so PostHog holds no data associated with the account.

For analytics, Apple requires the 5.1.1 (i) policy text: how a user can revoke consent
"and/or request deletion". Revocation is the Settings control in section 3. For deletion
the decision is:

- **Withdrawal severs the identity.** When consent is withdrawn the app calls `optOut()`
  and then resets the SDK identity, so any later re-consent starts a new anonymous
  identifier and past events cannot be joined to future ones. The SDK generates the
  anonymous identifier with `uuidv7()` and persists it on the device
  (<https://github.com/PostHog/posthog-js/blob/main/packages/core/src/posthog-core.ts>,
  read 2026-09-09); `reset()` regenerates it but by default keeps the separately persisted
  `$device_id`, which was seeded from the first anonymous id
  (<https://github.com/PostHog/posthog-js/blob/main/packages/react-native/src/posthog-rn.ts>,
  read 2026-09-09). The implementation therefore clears `DeviceId` as well; otherwise the
  severance would be incomplete.
- **Deletion requests do not promise identifier-based deletion.** PostHog deletes a
  person and their
  events through the UI or the persons API, asynchronously, and warns against reusing a
  `distinct_id` until deletion completes
  (<https://posthog.com/docs/privacy/data-storage>, read 2026-09-09). Doing that from the
  app would require a PostHog personal API key on the Worker and a new route, which is
  infrastructure with no other caller and is not approved here. The privacy policy instead
  allows a request to be sent to the maintainer by email, and the Settings screen lets the
  user see and copy their analytics identifier so a request about their data can name it.
  At withdrawal the app keeps that identifier in a file in its document folder, which device
  and cloud backups include, outside the profile row and never read by analytics or sent
  anywhere by kuyara, so Privacy still shows it after sharing is turned off, until
  the person removes it or turns sharing back on (which clears it before a new identifier
  starts; a file that cannot be deleted then never blocks the grant and is replaced at the
  next withdrawal).
  The outcome is not guaranteed because the persons API cannot delete events by identifier
  when no person profile exists; section 7 records the finding.
- **Retention is stated, not left to the vendor's default.** PostHog Cloud keeps data one
  year on the free plan and seven years on paid plans
  (<https://posthog.com/pricing>, read 2026-09-09). The policy must state kuyara's
  retention period. The free plan offers no shorter project-level event retention, the
  project reports twelve-month event retention, and the privacy policy states one year.

### 5. The analytics identifier, linkage, and the privacy manifest

**Identifier.** ADR 0023 asked whether an anonymous analytics identity is needed at all.
The SDK creates one unconditionally: a random `uuidv7()` per install, stored in app
storage, with no hardware or vendor identifier behind it. That is acceptable under the
ADR 0023 exclusion list, which forbids a fingerprint of the physical device, not a random
per-install value. No additional identity is designed. `identify()`, `alias()`, `group()`
and `setPersonProperties()` are never called, and the core
`personProfiles` option keeps its `identified_only` default, so events stay anonymous
events with no person profile; PostHog documents that "for identified events we create a
person profile for the user, whereas for anonymous events we do not"
(<https://posthog.com/docs/data/anonymous-vs-identified-events>, read 2026-09-09).

**Linked to the user.** Apple treats collected data as linked to the user "unless
specific privacy protections are put in place before collection to de-identify or
anonymize it", and adds that data defined as personal data under privacy law "are
considered linked to the user". A random install identifier joins events to each other
but not to a real-world identity, an account or a `localProfileId`, and kuyara commits to
never attempt re-linking. PostHog's own iOS SDK manifest declares Product Interaction and
Other Usage Data as not linked and not tracking
(<https://github.com/PostHog/posthog-ios/blob/main/PostHog/Resources/PrivacyInfo.xcprivacy>,
read 2026-09-09). The taxonomy keeps `dress_style` and a coarse `age_bucket` on three
analytics events, which combines the identifier with profile data. The questionnaire
therefore declares the collected categories **linked to the user**. The other constraints
stand: no link to an account, no `localProfileId`, no identifier from another system,
and no re-linking. The pseudonymous-identifier question is where Apple's wording and privacy
law can diverge; that risk is accepted without counsel review.

**IP capture off.** IP addresses feed PostHog's geo properties and are "considered
personal data under GDPR" in PostHog's words
(<https://posthog.com/docs/privacy/gdpr-compliance>, read 2026-09-09). The PostHog
project is configured to discard IP addresses, which removes the Coarse Location category
from section 1 and reduces the personal-data surface. On PostHog Cloud EU project 270871,
"Discard client IP data" is on and the GeoIP transformation in Data pipelines is disabled
separately. The IP toggle alone does not stop enrichment: GeoIP runs before the discard, so
both settings are required to keep `$geoip_*` properties out of events and Coarse Location
out of the questionnaire.

**Privacy manifest.** Apple asks apps to declare collected data types in
`PrivacyInfo.xcprivacy`, and the file's `NSPrivacyTracking` and per-type booleans must
match the questionnaire (Privacy manifest files,
<https://developer.apple.com/documentation/bundleresources/privacy-manifest-files>, and
Describing data use in privacy manifests,
<https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests>,
both read 2026-09-09). Apple warns that Xcode "won't generate a privacy report correctly
if you define your own collected data types", so identifiers are copied from Apple's
table at implementation time. The two identifiers verified so far, through PostHog's own
manifest, are `NSPrivacyCollectedDataTypeProductInteraction` and
`NSPrivacyCollectedDataTypeOtherUsageData`, each with the purpose
`NSPrivacyCollectedDataTypePurposeAnalytics`. The React Native SDK is JavaScript and
ships no manifest of its own; its Expo peer dependencies (`expo-application`,
`expo-device`, `expo-localization`, `expo-file-system`) carry theirs and are aggregated by
the Expo Podfile setting already present in the repository. PostHog does not appear on
Apple's list of SDKs that require a signature
(<https://developer.apple.com/support/third-party-SDK-requirements/>, read 2026-09-09).

### 6. Integration and disclosure requirements

The PostHog product analytics integration must meet these conditions:

1. No event is recorded or leaves the device before consent is granted. A component test
   proves that declining sends nothing and that the app behaves identically either way.
   The SDK client is not constructed before consent; once consent exists it initialises
   opted in (`defaultOptIn: true`), because the SDK records its one-time
   application-installed event during initialisation. While the answer is `undecided`,
   captures are dropped rather than recorded or queued, and acceptance starts recording
   from that moment. The onboarding steps before the consent question are therefore not
   measured in PostHog, which is accepted: downloads, onboarding and retention before
   consent come from App Store Connect App Analytics.
   The stored answer values are `undecided`, `granted` and `withdrawn`, the last covering
   both a declined sheet and a later withdrawal.
2. A consent surface exists, with one question and Turkish and English copy from
   localization keys. It is the last step of onboarding, so everyone who finishes
   onboarding answers it once, during setup. Either answer finishes onboarding, and
   no path through onboarding finishes it with the question unanswered: the answer is stored
   before the profile reads as finished, so an app closed on that step reopens onboarding.
   A profile that finished onboarding before onboarding asked the question, and is still
   `undecided`, is asked once on Today instead, from the second app session onwards, after
   the first recommendation of that session has rendered, so a first session is never
   interrupted by the sheet. A session is one app process the person has seen, counted on the
   device outside the analytics identity, so nothing about the launch is sent, and the only
   device-side record is a launch count that never leaves the device while the answer is
   `undecided`. iOS also starts the app in the background for the weather-alert task and,
   under the scene life cycle, renders its interface off screen; such a launch is counted
   when it is first brought to the foreground and never if nobody opens it. Until then it
   builds no PostHog client, so it sends no app open or other event. A process whose first
   launch metric is taken before anyone opens it marks no screen interactive and sends no
   `recommendation.first_shown` for the rest of its life, because both would time a launch
   nobody saw; a process that shows onboarding does the same, because both would time the
   setup. Accept is the primary action; decline is a same-size secondary action
   directly beneath it. Decline stays one tap and is never hidden, reduced, faded, coloured as a
   warning or delayed. Declining changes nothing else in the product.
3. A Settings row reads the current consent state, withdraws it, and on withdrawal calls
   `optOut()`, `reset()`, and clears the persisted `DeviceId`; a test asserts a fresh
   identifier after re-consent. The row also exposes the current analytics identifier for
   a deletion request, and after withdrawal the device-only copy of the last one (section 4).
4. A privacy policy link is reachable from Settings.
5. `identify()`, `alias()`, `group()` and `setPersonProperties()` have no caller;
   `personProfiles` stays `identified_only`. A grep-style check guards this like the
   `@expo/ui` import boundary.
6. The single PostHog project is Cloud EU project 270871 on the free plan. "Discard client
   IP data" is on, the GeoIP transformation is disabled (the IP toggle alone is not enough;
   see section 5), session replay is off (ADR 0023 section 9), and event retention is twelve
   months (section 4). "Filter out internal and test users" excludes Simulator traffic by
   `$is_emulator` (a boolean the event adapter admits) and the development install's current id shown under Settings > Privacy;
   that id is replaced after each consent cycle or reinstall. Observe has no
   equivalent filter. Consent is the recorded lawful basis, and the DPA was signed on
   2026-09-11.
7. `ios.privacyManifests` in `apps/mobile/app.json` declares Product Interaction and Other
   Usage Data with linked `true`,
   tracking `false`, purpose Analytics, and `NSPrivacyTracking` `false`; the
   Xcode privacy report from an archive is read once to confirm the aggregation.
8. PostHog Error Tracking is enabled behind the analytics consent boundary. Its
   Diagnostics disclosure follows the implemented exception-field allowlist and
   per-session cap ([ADR 0035](0035-posthog-error-tracking.md)).

The App Store privacy disclosure and the privacy policy must meet these conditions:

1. The privacy policy states what is collected (the categories in section 1), why, that
   PostHog processes it under equal protection, the retention period, how to withdraw in
   Settings, and how to request deletion naming the identifier. Its URL goes into App
   Store Connect and into the app. `docs/privacy-policy.md` and `docs/tr/privacy-policy.md`
   provide the English and Turkish versions published from the main branch's `docs/` folder
   through GitHub Pages at <https://ubrn.github.io/kuyara/privacy-policy> and
   <https://ubrn.github.io/kuyara/tr/privacy-policy>; the app's `PRIVACY_POLICY_URL` carries
   the English address and the Settings Privacy row opens it. The URL is live and entered in
   App Store Connect.
2. The questionnaire is filled from the Xcode privacy report and section 1, marking every
   category as not used for tracking and with the linkage answer from section 7. The answer
   sheet uses section 1 (Product Interaction and
   Other Usage Data, each collected, linked to the user, not used for tracking, purpose
   Analytics) together with the diagnostics, Crash Data and Device ID rows in section 7, and
   the same answers are entered in App Store Connect.
3. Apple's three pages cited in sections 1 to 3 are re-read on the submission date, and
   any changed obligations are reflected in the current decision and supporting documents.
4. Analytics is never linked to an account, so account deletion has no analytics data to
   delete for the account (ADR 0041 section 12).

### 7. Current privacy decisions

- **Linkage.** The install identifier is declared linked to the user because
  profile-derived properties ride on it. The GDPR and KVKK reading
  has had no counsel review.
- **Lawful basis and DPA.** Consent is the recorded lawful basis. The consent question
  and Settings withdrawal control stay in place. PostHog's self-serve DPA was signed
  on 2026-09-11.
- **Deletion of anonymous events.** PostHog's persons API cannot delete events by
  `distinct_id` when no person profile exists. Its single and bulk delete endpoints resolve
  identifiers to person rows and queue `AsyncDeletion` records keyed by person UUID; an
  identifier with no person row resolves to nothing (`posthog/api/person.py` and
  `posthog/models/person/bulk_delete.py` on the `master` branch, read 2026-09-10). kuyara's
  events use `$process_person_profile` false under `identified_only`, so no person row
  exists. The policy therefore promises withdrawal from Settings, identity severance, and
  twelve-month retention, but not identifier-based deletion. Withdrawal flushes the client
  once, then drops the persisted event queue rather than keeping the client alive for a
  later flush, so nothing recorded before withdrawal is delivered afterwards, and the SDK
  stays opted out until the app exits. A user may email the maintainer with the identifier
  about their data, and the policy states that the outcome is not guaranteed.
- **Retention control.** The free plan offers no shorter project-level retention, so the
  policy states one year (section 4).
- **Profile-derived properties.** `dress_style` and coarse `age_bucket` are the only
  profile-derived analytics properties. Gender is not an analytics property. Their use is
  the reason the install identifier is declared linked.
- **Consent placement.** The consent question is onboarding's last step; a profile that
  finished onboarding unanswered is asked once on Today. See section 6.
- **Location stays "not collected".** The questionnaire answer for Precise Location and
  Coarse Location is "not collected" for the whole app, not only for the analytics path.
  Apple's App Privacy Details page states that "if data is sent to your servers then
  immediately discarded after servicing the request, you do not need to disclose this"
  (<https://developer.apple.com/app-store/app-privacy-details/>, read 2026-09-15). Device
  coordinates travel only inside POST request bodies to the Worker, from
  `worker-weather-provider.ts` and `worker-place-search-data-source.ts`, never in a URL or
  query string. The Worker uses them to service the request in real time, persists none of
  them, and no Worker log statement prints them. Cloudflare Workers Logs, enabled by
  `observability: { enabled: true }` in `wrangler.jsonc` with default sampling, retains
  invocation logs for three days on the current plan and describes their content as details
  "such as the Request, Response, and related metadata"
  (<https://developers.cloudflare.com/workers/observability/logs/workers-logs/>, read
  2026-09-13). The stored event fields carry no request body, so the coordinates are not
  retained; they do carry Cloudflare's own IP-derived location fields (`request.cf` city,
  postal code, latitude and longitude) and the client IP, which Cloudflare adds to every
  request (field list read through the Workers observability keys API on 2026-09-28). This
  infrastructure logging does not change the App Privacy answers: Location stays not
  collected.

- **EAS Observe.** Performance and diagnostic telemetry through `expo-observe` 58.1.2 is
  separate from PostHog and carries no product behaviour. Its payloads go to Expo's endpoint
  `https://o.expo.dev/<project-id>/v1/{metrics,logs}` as OpenTelemetry over HTTP. Dispatch
  follows the same consent answer: `granted` dispatches, `withdrawn` and `undecided` do not,
  and a debug build dispatches only behind an environment flag that is off by default.
  Withdrawal takes effect in the same session: the adapter revokes Observe's own consent,
  which deletes the on-device store and the dispatch cursors, and `Observe.configure()`, a
  full replacement the native layer reads at dispatch time, disables delivery; nothing
  recorded before withdrawal is delivered afterwards, apart from a request already sent and
  rows in a store file the device refused to delete (the package does not check every
  deletion on iOS or Android), which a later grant could send.
  The three user-defined events carry closed enums and integer durations only, and every
  route and query parameter is filtered, which also replaces the resolved URL with
  `urlHidden`. A link that opens the app keeps a parameter only with a value from the closed
  set, or of the id pattern, that its route reads (`navigation/incoming-link.ts`); every other
  parameter and the fragment are removed before the router reads the link, so a navigation
  metric names a route pattern or a fixed path and no text a link brought. Their attributes, in `domain/performance-telemetry-events.ts`:
  `recommendation.generated` has `duration_ms`, `outcome`, `generation_mode`,
  `tier_attempted`, `on_device_availability`, `option_count` and `failure_kind`;
  `weather.refreshed` has `duration_ms` (the refresh attempt), `outcome` and the closed
  attribution `source`; `recommendation.first_shown` has `duration_ms`, `generation_mode` and
  `cache_state` (`fresh`, `stale_shown` or `refreshing`). `recommendation.first_shown` is sent
  at most once per app process, when the focused Today first shows a recommendation, and its
  `duration_ms` is the whole milliseconds from one monotonic start mark taken at module scope
  in the root layout. A process that starts before consent is answered sends none, since the
  app records nothing of its own before the answer, and neither does a process iOS
  started in the background whose first launch metric came before anyone opened it
  (section 6). The package itself attaches, from its own source (`ios/OpenTelemetry.swift`,
  `toOTMetadata`): a persistent per-installation UUID (`expo.eas_client.id`, from
  `EASClientID.uuid()` in `expo-eas-client`, stored in
  `UserDefaults.standard` under `expo.eas-client-id`), OS name and version, device model
  name and identifier, language tag, app identifier, version, build number, update id,
  channel and runtime version, and a launch-window network rollup (`expo.network.*`, from
  `expo-app-metrics` `ios/Utils/MetricParamsBuilder.swift`): connected, connection type,
  expensive and constrained flags, request count, failures, bytes and total duration, and for
  the slowest request its host, duration, status code, time to first byte and bytes, plus
  throughput. That rollup has no off switch in this version. The time-to-interactive metric can
  also carry battery level and charging state, Low Power Mode and thermal state
  (`expo.device.*`), launch metrics carry slow and frozen frame counts and the total frame
  delay (`expo.frameRate.*`), a low-memory warning records memory use, available memory and
  the warning count (`ios/Memory/MemoryMonitoring.swift`), moving to the background records
  a session's duration, and metrics and logs carry a session id
  (`ios/Session.swift`, `ios/OpenTelemetry.swift`).
  `expo-observe` declares five collected data types in its own `PrivacyInfo.xcprivacy`, each
  not linked and not tracking: Crash Data, Performance Data and Other Diagnostic Data for App
  Functionality, Device ID for App Functionality and Analytics, and Product Interaction for
  Analytics. `expo-app-metrics` and `expo-eas-client` declare only the `UserDefaults` read. The
  app's own privacy manifest and questionnaire cover all five and declare each linked, for the
  reason below; Product Interaction is already there for PostHog (section 1).
  Expo's pricing page lists 90 days of data
  retention for Observe on every plan (<https://expo.dev/pricing>); the Observe
  configuration documentation states no IP handling and no data-collection inventory, so
  those two stay open items with Expo.

  App Privacy rows Observe requires, against Apple's App Privacy Details page
  (<https://developer.apple.com/app-store/app-privacy-details/>, read 2026-09-15):

  | Apple category | Applies | Apple's definition, quoted | Why |
  |---|---|---|---|
  | Diagnostics: Performance Data | Yes, from the Observe integration | "Such as launch time, hang rate, or energy use" | Cold and warm launch, time to first render, time to interactive and navigation timing are exactly this. |
  | Diagnostics: Other Diagnostic Data | Yes, from the Observe integration | "Any other data collected for the purposes of measuring technical diagnostics related to the app" | The three user-defined events, the handled-error reports and the network rollup. |
  | Identifiers: Device ID | Yes, from the Observe integration | "Such as the device's advertising identifier, or other device-level ID" | `expo.eas_client.id` is a persistent per-installation UUID on every payload. |
  | Diagnostics: Crash Data | Yes, from Observe and PostHog Error Tracking | "Such as crash logs" | EAS Observe sends its consent-gated diagnostic logs. PostHog Error Tracking also captures consented uncaught JavaScript exceptions and unhandled rejections with the limits in ADR 0035. |

  The same four rows are in `apps/mobile/app.json` under `ios.privacyManifests`, copied from
  Apple's own identifier list: `NSPrivacyCollectedDataTypePerformanceData`,
  `NSPrivacyCollectedDataTypeOtherDiagnosticData`, `NSPrivacyCollectedDataTypeDeviceID` and
  `NSPrivacyCollectedDataTypeCrashData`, each linked and not tracking. The Crash Data row
  carries both purposes. Apple's purpose list has no
  diagnostics entry; the closest match is `NSPrivacyCollectedDataTypePurposeAppFunctionality`, defined as "such as to
  authenticate the user, enable features, prevent fraud, implement security measures, ensure
  server up-time, minimize app crashes, improve scalability and performance, or perform
  customer support", which is what this telemetry is for. `NSPrivacyCollectedDataTypePurposeAnalytics`
  is defined as "using data to evaluate user behavior", which Observe deliberately does not
  do. The Device ID row carries both purposes, because one row covers both per-install
  identifiers: PostHog's is collected for analytics, and the EAS install identifier is collected
  for app functionality by Observe and the update check and for analytics by Insights.
  (`NSPrivacyCollectedDataType` and `NSPrivacyCollectedDataTypePurposes`, read 2026-09-13.)

  `app.json` adds no `NSPrivacyAccessedAPITypes` entry for the `UserDefaults` read
  behind `expo.eas_client.id`. Apple states that "if you use the API in your third-party
  SDK's code, then you need to report the API in your third-party SDK's privacy manifest
  file", and that a third-party SDK "can't rely on the privacy manifest files for apps that
  link the third-party SDK" (Describing use of required reason API, read 2026-09-13).
  `expo-eas-client`, `expo-observe` and `expo-app-metrics` declare that read with reason
  `CA92.1` in their own manifests. The app's own `UserDefaults` use, the Siri card's shown
  outfit (`apps/mobile/native/siri-intents/OutfitSummary.swift`), falls under the same
  reason in the manifest Expo prebuild generates for the app.

  `device.model.name` is not a user-chosen name on either platform: iOS reads
  `UIDevice.current.model`, the generic model string, with a simulator suffix, so a session
  shows "iPhone (Simulator)" rather than the user-assigned device name that iOS 16 withholds
  without the user-assigned-device-name entitlement, which kuyara does not hold
  (`expo-app-metrics/ios/Storage/DeviceInfo.swift`, `getDeviceModelName`, and
  `ios/Database/SessionRow+Builder.swift`); Android reads `Build.DEVICE`, the build-time
  industrial design name, never the user-settable device name
  (`expo-app-metrics/android/src/main/java/expo/modules/appmetrics/AppMetadataProvider.kt`).

  Observe has its own consent, which it reads as granted while `Info.plist` carries none
  (`expo-app-metrics/ios/ObserveConsent.swift`). The `expo-observe` config plugin in
  `app.json` sets `consent` to `not-granted`, so every install starts without it, and the
  adapter calls `Observe.setConsent` with the stored answer at launch and with a revoke on
  every withdrawal. Only Android can fail to save the value; a revoke then still stops
  collection and deletes the stored data in that process, and the next launch revokes again
  from the stored answer, so the failure never blocks a withdrawal or a decline. A grant given inside a
  session reaches Observe only at the next launch, because a grant makes the package save the
  current launch's startup metrics, which were measured before the answer
  (`AppMetrics.setConsent`). While not granted the package stores nothing and sends nothing;
  a revoke stops collection and deletes the Observe data on the device, keeping only the
  install identifier, though a request already sent can still complete and a file iOS
  refuses to delete stays (the package only logs that, and Android reports it as a rejected
  call the adapter does not surface); a grant records its
  time, and MetricKit crash reports from before it are dropped
  (`ios/MetricKitSubscriber.swift`). `dispatchingEnabled` stays as a second gate on delivery,
  and the app's own `logEvent` and `reportError` calls are gated on consent too.

  Linkage follows section 5: these rows are declared **linked to the user**, on the same
  reasoning that made the analytics identifier linked. Tracking stays "no": the identifier
  is app-scoped, is never joined to data from other companies' apps or sites, and is never
  shared with a data broker.

  Errors kuyara reports itself reach Observe only as a code and coarse attributes, never
  with the caught error's own message. The package's automatic unhandled-error and MetricKit
  crash records carry `exception.type`, `exception.message` and `exception.stacktrace`.
  `expo-app-metrics` 58.1.2 registers a MetricKit subscriber in
  `ios/MetricKitSubscriber.swift`: `didReceive(_ payloads: [MXDiagnosticPayload])` turns
  each `crashDiagnostics` entry into a `CrashReport`, then `persistCrashReport` calls
  `storeCrashReportIfNew(sessionId:payload:log:)` to persist a log row.
  `ios/CrashReporting/CrashReport.swift` attaches the exception message and stack trace;
  `ios/LogEvents/ErrorReport.swift` records unhandled JavaScript errors as `js.exception`
  events with the exception type, message and stack trace. `expo-observe`
  `ios/Observability.swift`, `dispatchLogs`, sends every stored log row when dispatch is
  enabled. kuyara cannot filter these records in this version, which is why the policy
  discloses their technical text. MetricKit delivers crash diagnostics on the next launch
  after the event on a physical device; it does not run on the Simulator.

  Red lines: no AI provider or model identity, no prompt, no wardrobe value, no profile
  preference, no coordinate, no place name, no `localProfileId` and no free text entered by
  the user in an Observe payload; a caught error reported by kuyara reaches Observe only as
  a code and coarse attributes, never with its own message. No crash or unhandled-error
  record may be suppressed or rewritten client-side to hide it; if the message content ever
  proves to carry user data, the fix is to stop the data reaching the throwing code path,
  not to edit telemetry. Coordinates never enter a URL, a query string, a header, an
  analytics event, or a log statement. If Cloudflare documents that request bodies are stored, invocation logs
  are disabled (`invocation_logs = false`) or sampled to zero before the next submission,
  and the questionnaire answer is re-derived before it is filed.

- **Expo launch-time requests, outside the consent gate.** Two native Expo modules dispatch
  on launch before consent can be read: `expo-insights` cannot be gated at all, and the
  `expo-updates` check is not gated by choice. Section 3 states the exception and the reason.
  Both carry the same EAS install identifier the Observe rows above declare, so it is declared
  for three EAS endpoints and is still one identifier. Expo adds two facts about its lifetime: it is "stable across app launches, app updates, and EAS
  Updates", and it "changes when the app's data is cleared or when the app is reinstalled,
  although a backup restore (including Android Auto Backup on reinstall) can carry the previous
  ID over" (<https://docs.expo.dev/eas/observe/reference/client-id/>, read 2026-09-15).

  | Flow | Recipient and endpoint | Fields sent | Purpose | Identifier | Consent | Retention |
  |---|---|---|---|---|---|---|
  | `expo-insights` app launch | Expo, `https://i.expo.dev/v1/c/<projectId>`, GET with query string | `event_name` (`APP_LAUNCH`), `eas_client_id`, `project_id`, `app_version` (`CFBundleShortVersionString` on iOS, `versionName` on Android), `platform` (`iOS`, `android`), `os_version` (system version string on iOS, API level on Android) | Aggregate install and launch counts per platform and store version, shown in the EAS Insights App usage tab | EAS install identifier | Cannot be gated; dispatched from native `OnCreate` on every cold start | Not stated by Expo, so unknown |
  | `expo-updates` update check | Expo, `https://u.expo.dev/<projectId>`, GET manifest request | `EAS-Client-ID`, `Expo-Platform`, `Expo-Protocol-Version`, `Expo-API-Version`, `Expo-Updates-Environment`, `Expo-Runtime-Version`, `Expo-JSON-Error`, `Accept` headers, and `Expo-Fatal-Error` (the previous launch's fatal error text, truncated to 1024 characters, only after a fatal error); no body | Deliver EAS Update manifests, and Expo aggregates the same requests into the App usage view | EAS install identifier | Not gated by choice; `updates.checkAutomatically` is unset and defaults to `ON_LOAD` | Not stated by Expo, so unknown |

  The PostHog analytics identifier reaches neither flow. The other five `expo-insights`
  markers (`PROCESS_START`, `RUN_JS_BUNDLE_START`, `RUN_JS_BUNDLE_END`, `APP_STARTUP_END`,
  `CONTENT_APPEARED`) are local log lines in this version, not network calls
  (`ios/Insights.swift`, `ios/InsightsAppDelegateSubscriber.swift`,
  `android/.../insights/Insights.kt`,
  `android/.../insights/ExpoInsightsApplicationLifecycle.kt`). Expo publishes no
  retention period for the Insights event or the Update check; whether Observe's 90-day
  figure covers them is unknown, so their retention is one open item with Expo.

  App Privacy consequences: no new manifest row. The `APP_LAUNCH` event is an app launch,
  which is Apple's own first example under Product Interaction, already declared with the
  Analytics purpose. The update check serves update delivery, which is App Functionality, and
  Expo also aggregates it into the App usage view, which is an analytics use; no manifest
  consequence follows either way, because the Device ID row already carries both purposes. The
  `Expo-Fatal-Error` header is covered by the existing Crash Data row under
  `ios.privacyManifests`, which carries both purposes. The two requests therefore add no
  row to `apps/mobile/app.json` and no answer to the App Store Connect questionnaire.

## Consequences

- A consent prompt before collection and a withdrawal control in Settings are part of
  the analytics integration because Apple requires both regardless of anonymity.
- ATT remains not applicable under Apple's cited definition.
- The App Store questionnaire answer set is known in advance: Product Interaction and
  Other Usage Data for analytics, Performance Data, Other Diagnostic Data, Crash Data and
  Device ID for the EAS Observe integration, Email Address, Name, User ID and Other User
  Content for the optional account, no Photos, no Location, no tracking, and linked to the
  user.
  The two Expo launch-time requests add no category: they fall inside the Product
  Interaction, Device ID and App Functionality answers already filed.
- Apple's account-deletion rule applies because kuyara supports account creation, and the
  app offers deletion ([ADR 0041](0041-optional-accounts.md) section 7). The privacy policy
  still has to describe revocation and a deletion request path for analytics, which is
  never linked to the account.
- The analytics identity question from ADR 0023 is closed: the SDK's random per-install
  identifier is the only one, no person profile is created, and withdrawal rotates it.

## Out of scope

- Implementation beyond the milestone acceptance conditions in section 6.
- Any broader legal conclusion under GDPR, KVKK, or other statute.
- Session replay and Grafana, which remain unimplemented and keep their ADR 0023 status.
- Account deletion design, which is in [ADR 0041](0041-optional-accounts.md).

## Sources

Apple, all read 2026-09-09:

- App Privacy Details on the App Store, read 2026-09-15: <https://developer.apple.com/app-store/app-privacy-details/>
- NSPrivacyCollectedDataType and NSPrivacyCollectedDataTypePurposes value lists, read 2026-09-13: <https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacycollecteddatatypes>
- Describing use of required reason API, read 2026-09-13: <https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api>
- User Privacy and Data Use, read 2026-09-15: <https://developer.apple.com/app-store/user-privacy-and-data-use/>
- App Store Review Guidelines, section 5.1 Privacy, read 2026-09-15: <https://developer.apple.com/app-store/review/guidelines/#privacy>
- Offering account deletion in your app: <https://developer.apple.com/support/offering-account-deletion-in-your-app/>
- Privacy manifest files: <https://developer.apple.com/documentation/bundleresources/privacy-manifest-files>
- Describing data use in privacy manifests: <https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests>
- Upcoming third-party SDK requirements: <https://developer.apple.com/support/third-party-SDK-requirements/>

Expo:

- EAS Observe configuration, read 2026-09-13: <https://docs.expo.dev/eas/observe/configuration/>
- EAS Observe client ID, read 2026-09-15: <https://docs.expo.dev/eas/observe/reference/client-id/>
- EAS Insights App usage, read 2026-09-15: <https://docs.expo.dev/eas-insights/app-usage/>
- Source: `expo-observe@58.1.2` (`ios/OpenTelemetry.swift`, `ios/Observability.swift`,
  `ios/ObserveModule.swift`, `src/types.ts`), `expo-app-metrics@58.1.2`
  (`ios/Utils/MetricParamsBuilder.swift`, `src/installErrorHandler.ts`,
  `ios/MetricKitSubscriber.swift`, `ios/ObserveConsent.swift`, `ios/CrashReporting/CrashReport.swift`,
  `ios/LogEvents/ErrorReport.swift`) and
  `expo-eas-client@58.0.2` (`ios/EASClient/EASClientID.swift`), as installed in this
  repository
- Source, read 2026-09-15: `expo-insights@57.0.18` (`ios/InsightsModule.swift`,
  `ios/Insights.swift`, `android/src/main/java/expo/modules/insights/ExpoInsightsModule.kt`,
  `build/index.js`), `expo-updates@57.0.22`
  (`ios/EXUpdates/AppLoader/FileDownloader.swift`, `setHTTPHeaderFields`) and
  `@expo/config-types` (`updates.checkAutomatically`, "`ON_LOAD` (default value)"), as
  installed in this repository

Cloudflare, read 2026-09-13:

- Workers Logs: <https://developers.cloudflare.com/workers/observability/logs/workers-logs/>

PostHog, all read 2026-09-09:

- Privacy overview: <https://posthog.com/docs/privacy>
- Controlling data collection: <https://posthog.com/docs/privacy/data-collection>
- Controlling data storage: <https://posthog.com/docs/privacy/data-storage>
- GDPR compliance: <https://posthog.com/docs/privacy/gdpr-compliance>
- Anonymous vs identified events: <https://posthog.com/docs/data/anonymous-vs-identified-events>
- React Native SDK: <https://posthog.com/docs/libraries/react-native>
- Pricing, retention figures: <https://posthog.com/pricing>
- Source: `packages/core/src/posthog-core.ts` and `packages/react-native/src/{native-deps.tsx,posthog-rn.ts}` in <https://github.com/PostHog/posthog-js>, and `PostHog/Resources/PrivacyInfo.xcprivacy` in <https://github.com/PostHog/posthog-ios>
