# kuyara testing conventions

The iOS Simulator is the default for mobile verification. Run the relevant screens and
capture screenshots and debug logs in it. Use a physical iPhone only for a specific
question the Simulator cannot answer, such as actual `BGTaskScheduler` execution. State the unverified behavior when the device is
unavailable; it does not block routine Simulator checks. Simulator AI latency is not a
measurement of physical-iPhone latency.

## Apple Developer Program

The [Apple Developer Program](product-decisions.md#apple-developer-program) release policy governs release-facing validation; weather integration tests use deterministic providers and fixed raw-response fixtures rather than live external weather calls.

## Repository and configuration checks

Run commands from the repository root unless a different directory is stated. The aggregate check covers lint, TypeScript, every workspace Node test suite, and the Worker bundle:

```bash
pnpm check
```

Run focused repository checks with `pnpm run lint`, `pnpm run typecheck`, or `pnpm test`. Lint covers
all three packages: the mobile app through its own Expo config, and `apps/worker/src` and
`packages/contracts/src` through the workspace root `eslint.config.js`, which reuses the same rule set.
The Worker and contracts tests are `*.test.ts` files that their packages' `typecheck` covers with the sources.
The mobile typecheck depends on the git-ignored `expo-env.d.ts` and `.expo/types/router.d.ts`, so its
`typecheck` script first runs `expo customize tsconfig.json`, which writes both without a dev server and
leaves `tsconfig.json` unchanged; a fresh checkout or worktree needs no setup step. The mobile Jest
component suite is separate from `pnpm check`:

```bash
pnpm --filter @kuyara/mobile test:components
```

Inspect the resolved public Expo configuration from the repository root:

```bash
pnpm --filter @kuyara/mobile exec expo config --type public --json
```

Run Expo Doctor from `apps/mobile`:

```bash
pnpm dlx expo-doctor@latest
```

CI runs Expo Doctor, pinned to an exact version in `ci.yml`, on every push to `main` and every pull request.

CI also guards the dependency and secret surface. `.github/dependabot.yml` proposes weekly
npm updates for the whole pnpm workspace (configured at the root only), grouped into one development and one
patch-and-minor pull request after a seven-day cooldown (fourteen for majors), and monthly
GitHub Actions updates; the Expo SDK packages (`expo`, `expo-*`, `@expo/*`, `react-native`,
`react-native-*`, `@react-native/*`, `jest-expo`, `eslint-config-expo`, `babel-preset-expo`)
and React majors are excluded because `npx expo install --check` owns those versions. A
`dependency-review` job in `ci.yml` fails a pull request that adds a dependency with a
known high or critical vulnerability. On the repository itself Dependabot alerts,
Dependabot security updates, secret scanning with push protection and CodeQL default setup
(JavaScript and TypeScript, weekly) are switched on; all four are free for a public
repository and none can deploy or spend. A branch ruleset blocks deleting or force-pushing `main`.

`.github/workflows/secret-scan.yml` runs gitleaks 8.30.1 over the pushed or proposed
commits on every push to `main` and every pull request, and over the whole history when
dispatched by hand. It reads `.gitleaks.toml`, the same configuration the local pre-commit
hook uses, so a commit made with `--no-verify` or without gitleaks installed is still
scanned. That configuration extends the default rules and allowlists two known false
positives: the PEM header lines in `apps/worker/src/weather/weatherkit-token.test.ts`,
which belong to a throwaway P-256 key the test generates at runtime, and the PostHog
`phc_` project token, a public write-only client key that ships inside the app bundle.
Every third-party action in every workflow is pinned to a full commit SHA with its release
tag in a trailing comment, so Dependabot's `github-actions` ecosystem bumps both together.

No workflow deploys the Worker. It is deployed from the maintainer's machine, from the
repository root, once `pnpm --filter @kuyara/worker typecheck`,
`pnpm --filter @kuyara/worker test`, `pnpm --filter @kuyara/contracts test` and the bundle
below pass. `--env=""` selects the top-level (production) Wrangler configuration; the
local-only `e2e` environment is never deployed:

```bash
pnpm --filter @kuyara/worker exec wrangler deploy --env=""
```

Verify the Worker bundle without deployment:

```bash
pnpm --filter @kuyara/worker bundle
```

Turn the Siri outfit card off or on for every device, or print the stored value, from the
repository root ([ADR 0042](adr/0042-siri-outfit-card-and-closet-add-by-phrase.md) section 7).
It writes the production `APP_CONFIG` KV namespace and needs a logged-in Wrangler, no deploy.
The Worker reads the key on every request, and a device applies the change at its next check,
at most every four hours while the app is opened:

```bash
pnpm --filter @kuyara/worker app-config siri-card off
pnpm --filter @kuyara/worker app-config siri-card on
pnpm --filter @kuyara/worker app-config siri-card status
```

To try the switch against the local Worker instead, write the local key with
`pnpm --filter @kuyara/worker exec wrangler kv key put --binding APP_CONFIG --local siri-card off`
(the script above always writes production) and start Metro with
`EXPO_PUBLIC_KUYARA_WORKER_BASE_URL=http://127.0.0.1:8788`, because `apps/mobile/.env` points the
development build at the deployed Worker.

Start the local Worker when runtime verification is needed, then stop it after the check:

```bash
pnpm --filter @kuyara/worker dev --port 8788
```

`wrangler dev` reads the git-ignored `apps/worker/.dev.vars`; the secret names are listed in
`apps/worker/.dev.vars.example`. Without the four `WEATHERKIT_*` entries the local chain
starts at Open-Meteo, so a local run proves nothing about the WeatherKit adapter or its
signer; add them when the weather head or `weatherkit-token.ts` changed.

Start the mobile development server from the repository root with:

```bash
pnpm --filter @kuyara/mobile start
```

For a local iOS Simulator smoke test, start Metro and stop it with Ctrl+C after verification:

```bash
pnpm --filter @kuyara/mobile exec expo start --ios --port 8081
```

### Simulator debugging

Select an iOS Simulator UDID explicitly. Reuse the existing debug build and Metro when their
configuration matches the test, and preserve Simulator data. A tap acknowledged by an input
tool is not proof of navigation: verify the destination screen after each action.

Native system logs are separate from JavaScript logs:
`xcrun simctl spawn <UDID> log show --last 5m --style compact --predicate 'process == "kuyara"'`.
Use `log stream` for a live capture. Native logs may redact private fields.

For local debugging with no cloud AI inference, use the existing `e2e` Worker from
[AI tiers in E2E](#ai-tiers-in-e2e) on port 8788 and start Metro:

```bash
EXPO_PUBLIC_KUYARA_WORKER_BASE_URL=http://127.0.0.1:8788 \
  pnpm --filter @kuyara/mobile exec expo start --port 8081 --localhost
```

Weather and place search still use real providers. A debug build without `expo-dev-client`
uses `RCTBundleURLProvider`; an `expo-development-client` URL does not switch its Metro
port. After replacing a mismatched Metro session, wait until its port is free, start the
correct server and relaunch the app.

### Local development build

Build and install the app on an iOS Simulator or a connected iPhone from the repository root:

```bash
pnpm --filter @kuyara/mobile exec expo run:ios
```

After changing an `app.json` config plugin, run this from `apps/mobile` before building:

```bash
expo prebuild --platform ios
```

Local builds read `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from
`apps/mobile/.env`; the variable names are in `apps/mobile/.env.example`, and the publishable
key is never committed.

On a phone, the default Worker address `http://127.0.0.1:8788` is the phone itself. To reach a
Worker running on the Mac, set `EXPO_PUBLIC_KUYARA_WORKER_BASE_URL` in `apps/mobile/.env` to the
Mac's LAN origin (origin only, no path, query or fragment; a development build accepts `http`),
restart Metro so the new value is bundled, and bind Wrangler to every interface:

```bash
pnpm --filter @kuyara/worker dev --ip 0.0.0.0 --port 8788
```

A build pointed at the deployed Worker spends the shared AI quota and cache of store users. The
switches in [AI tiers in E2E](#ai-tiers-in-e2e) avoid it.

## Shared contract and Worker tests

The weather v1 schemas and invariant checks use Node 24's built-in test runner. Run them from the repository root with:

```bash
pnpm --filter @kuyara/contracts test
```

The Worker suite calls the production request handler directly with Web-standard `Request` and `Response` objects and injected providers:

```bash
pnpm --filter @kuyara/worker test
```

The focused coverage includes strict normalized-coordinate and IANA-time-zone requests, weather invariants, stable error shapes, route/method handling, and privacy-safe responses. Real-provider suites cover WeatherKit, Open-Meteo, and OpenWeather raw validation, unit/condition mapping, eligible ordered fallback, bounded timeouts, attribution, rate limiting, and the best-effort OpenWeather daily cap; the deterministic provider remains an injected test double. WeatherKit's suite also covers the raw-response condition-code mapping, asserting all 34 codes resolve in both Apple's PascalCase REST spelling and the camelCase Swift `WeatherCondition` case names. Local Wrangler smoke testing covers the actual development runtime.

The AI v1 contract suite covers strict privacy-safe request fields, candidate and payload bounds, exactly three structurally complete outfits, and health, readiness, probe, rate-limit, and stable error schemas. Worker coverage verifies ordered provider fallback, bounded attempts and timeouts, structural and closed-candidate-set validation, sanitized exhaustion, active-probe method handling and caching, per-IP limits, and the Durable Object daily counters. Composition tests require Workers AI before OpenRouter and exclude the deterministic stub from production.

## Mobile unit and boundary tests

The mobile workspace uses Node's built-in test runner with Node's TypeScript stripping and the checked-in path resolver. Run every current mobile test from the repository root with:

```bash
pnpm --filter @kuyara/mobile test
```

The Node test loader pins the device time zone to UTC unless `TZ` is set, so a run reads the same on every machine; `TZ=Asia/Tokyo pnpm --filter @kuyara/mobile test` checks another zone.

React Native component tests use Jest, `jest-expo`, React Native Testing Library 14, and the React 19-compatible `test-renderer` package. They remain separate from the Node suites and run with:

```bash
pnpm --filter @kuyara/mobile test:components
```

The component suite covers the production tab bar and stack anchors, Profile navigation and onboarding, Closet list and form routes, localized Weather and Today states, recommendation and AI status surfaces, notification Settings, consent controls, and shared native-control wrappers. Expo Router 57's `renderRouter` helper assumes an older synchronous renderer, so tests exercise production controls and navigation intents directly while mocking native navigation state. The Jest setup (`apps/mobile/test/jest-setup.ts`) mocks `expo-symbols` and `@expo/ui` for every suite; a test that asserts on its own double declares its own `jest.mock` for that module. Device-level transitions, gestures, notification delivery, and platform visuals remain Simulator or device verification concerns; manual accessibility checks are reserved for direct accessibility changes.

Run the focused local-profile persistence suite with:

```bash
pnpm --filter @kuyara/mobile test:profile
```

Run the focused wardrobe application, persistence, catalog, and migration suite with:

```bash
pnpm --filter @kuyara/mobile test:wardrobe
```

Run the focused location, weather persistence, provider, and controller suite with:

```bash
pnpm --filter @kuyara/mobile test:weather
```

The profile migration and data-source tests use Node 24's built-in in-memory SQLite implementation through a test-only adapter for the small project-owned executor contract. This executes the production migration SQL, constraints, parameterized writes, transaction rollback, and repository mappings without mocking SQL statements or importing the Expo native module into Node.

Production still opens Expo SQLite on device. The Node adapter is test infrastructure only and must not become an application persistence implementation.

Migration tests verify that an empty database applies every migration, upgrades from frozen build 14 schema 16, re-entry and schema equality against frozen build 15 schema 19 and build 16 schema 22, an upgrade from frozen build 17 schema 23, an upgrade from frozen build 18 schema 25 and from frozen build 19 schema 27, each with a row in every table (the build 19 one also with over-long Closet names that migration 29 shortens, as does the upgrade from version 28 and its rollback test), an upgrade from frozen build 20 schema 29, a hash lock on every released migration's source, an optional replay of a copied device database (`KUYARA_DEVICE_DB_FIXTURE`, any user version from 19 up to the one before the latest), row preservation across existing tables, constraints, and rollback without data deletion or version advancement. Profile tests cover notification and analytics defaults, persistence, mapping, and preference propagation alongside the profile lifecycle.

Wardrobe persistence tests execute the production migrations through the current schema while covering the version 3 wardrobe contract: foreign-key/category/enum constraints, version 2 row preservation, rollback, UUID creation, profile isolation, explicit domain-record mapping, active list/get behavior, taxonomy and nullable-override round trips, lifecycle preservation, atomic soft deletion, missing/deleted write behavior, relative photo-path validation, bound parameters, and sanitized repository errors. Deleted rows must disappear from default reads while remaining available only through the explicit include-deleted operation.

The same focused suite validates taxonomy enums and Zod schemas, all 54 shipped garment types, duplicate and category-shape rejection, deprecation cycles, Turkish/English localization completeness, and approved clothing-preference applicability.

Wardrobe application tests additionally cover form-value mapping, catalog-derived property applicability, hidden legacy-field preservation, type-change reset behavior, UUID route validation, list loading/retry state, duplicate mutation coalescing, and confirmed-write fallback when a follow-up list read fails. RNTL tests cover localized empty/list/error states, catalog labels, create/edit validation, selected semantics, busy state, retryable save/delete failures, type-change and delete confirmation boundaries, dirty-state reporting to the route guard, not-found recovery, and semantic light/dark rendering. A Node source check verifies that the dirty-exit listener prevents removal and dispatches the original action after confirmation; it does not simulate native navigation.

Weather tests execute migration version 4 and its rollback, validate location/snapshot persistence, exact 30-minute freshness, bounded future-clock tolerance, and invalid stored data. Provider and controller tests cover failure classification, cache preservation, retries, permissions, refresh coalescing, location races, contract mapping, and source attribution. RNTL covers English and Turkish failure states, retry intent, live-region announcements, manual selection, source disclosure, permissions, stale notices, and hourly accessibility output.

Recommendation suites cover deterministic requirements, garment evaluation, composition, diversity, approved refresh triggers, coalescing, AI validation/fallback, and migration version 5 snapshot persistence. Today tests cover real domain-shaped recommendations and the coarse generation-mode indicator; Settings tests cover sanitized probe states and motion behavior. Notification tests cover the adapter/application boundary, permission and opt-in behavior, and localized accessible Settings states.

Presentation tests should focus on pure onboarding/route decisions, localization completeness, accessibility contracts, navigation intents, and source boundaries. Simulator verification remains required for genuine persistence across termination/relaunch, complete navigation behavior, native accessibility output, Dynamic Type up to the largest standard text size, appearances, and visual regressions.

## Local iOS end-to-end flows

The repository contains three critical local Maestro flows in `.maestro/flows`:

- fresh-install onboarding;
- fresh-install onboarding followed by updating and relaunch-verifying clothing, language, and theme preferences;
- fresh-install onboarding followed by a deterministic recommendation without an AI badge.

These flows clear the application state at the start, run independently, and use the app's stable accessibility identifiers. They intentionally exclude Android, cloud execution, CI, screenshots, system permission permutations, and broad regression coverage. Today can offer the day-type sheet while it is still loading, so every launch or relaunch that lands on Today without a location runs `.maestro/subflows/close-day-type-sheet.yaml`, which closes the sheet when it is visible. Shared subflows live outside `flows/`, so the default run does not execute them as flows of their own.

A separate `onboarding-location-permission.yaml` flow covers the iOS location alert and denied city-search path on an English-language Simulator. It gives the Simulator a simulated location (Istanbul) and sets the location permission on each of its launches (`unset`, then `never`), because Maestro's `launchApp` otherwise grants every permission and the system alert never appears. Run it explicitly with `maestro test .maestro/flows/onboarding-location-permission.yaml`; it is tagged outside the default set because it changes the Simulator's location permission and simulated location.

### Prerequisites

- Install the current official Maestro CLI on macOS:

  ```bash
  brew tap mobile-dev-inc/tap
  brew install mobile-dev-inc/tap/maestro
  ```

- Start an iPhone Simulator containing the local `com.ubrn.kuyara` development build.
- Start Metro if the installed development build is not already connected to a running bundler:

  ```bash
  pnpm --filter @kuyara/mobile exec expo start
  ```

### Run

From the repository root:

```bash
pnpm e2e:ios
```

Maestro reads `.maestro/config.yaml` and executes the local flows tagged for the default set (onboarding, settings, and the deterministic-fallback flow). The fallback flow needs the standing setup from [AI tiers in E2E](#ai-tiers-in-e2e) to be running first: the `e2e` Worker on port 8788 and Metro with `EXPO_PUBLIC_KUYARA_WORKER_BASE_URL` empty. Each run removes Kuyara's Simulator data because the flows launch with `clearState: true`; do not use a Simulator whose local app data must be preserved.

## AI tiers in E2E

The recommendation chain is two tiers (the Worker AI chain, then the deterministic fallback), and an automated run has to be able to reach the fallback deliberately. The no-AI Worker does that without a branch in production code.

The **no-AI Worker** is the named `e2e` environment in `apps/worker/wrangler.jsonc`. It serves real weather and real place search with all three provider model lists empty, so `/v1/ai/recommend` answers `503 ai_unavailable` at once and the app falls to the deterministic three. Wrangler does not inherit bindings into a named environment, so that environment repeats the AI, Durable Object and rate-limit bindings; the empty model lists are the only difference from the deployed configuration. Run it on the port the mobile default expects:

```bash
pnpm --filter @kuyara/worker exec wrangler dev --env e2e --port 8788
```

The **chain measurement** script sends the same grid the AI-selection suite uses (`apps/mobile/test/recommendation-grid.mjs`: clothing preference x dress style x weather profile, built by the functions the application itself calls), so a catalog or threshold change moves what is measured too. It sends at most `--max-calls` of them (default 10, hard cap 30) and prints status, latency, whether the shared response schema and the mobile validation gate accept each reply, and a summary. `--base-url` is required so nothing reaches the deployed Worker by accident, and `--max-calls 0` builds the grid without sending anything. `--route v2` sends the app's own v2 route with an English locale and counts a reply only when the v2 response schema accepts it too; the default is v1. With `OPENROUTER_API_KEY` in the environment it ends with the remaining free-model quota, never printing the key. The recommend contract carries no provider identifier; which model answered is readable only from `wrangler tail`, in the `ai_provider_attempt_succeeded` line. The probe route checks the first Workers AI model, so it never names Haiku, which answers most requests.

```bash
pnpm --filter @kuyara/mobile measure:ai-chain --base-url http://127.0.0.1:8788 --max-calls 5
```

The **free-model ranking** script lists the OpenRouter candidates for that measurement: the `:free` models with zero prompt and completion price whose parameters include `response_format` or `structured_outputs`, in the order of OpenRouter's documented `sort=top-weekly` (all users' tokens of the last week, so it measures volume rather than quality and moves weekly). It reads the public model list without a key and sends no completion request.

```bash
pnpm --filter @kuyara/mobile rank:free-ai-models
```

Two Maestro flows choose the tier by the Worker they reach:

- `.maestro/flows/today-standard-suggestions.yaml`: against the `e2e` Worker, Today settles on an outfit and shows no generation-mode badge, which is what the deterministic fallback looks like at rest. It is part of the default `pnpm e2e:ios` set and passes in about 45 seconds.
- `.maestro/flows/today-ai-recommendation.yaml`: against the real Worker, Today reaches an AI badge within 38 seconds. It is tagged `ai-network`, excluded from the default set because each run spends the shared free AI quota, and run explicitly with `maestro test .maestro/flows/today-ai-recommendation.yaml`. While that quota is spent (it resets at 00:00 UTC) the flow fails at the badge, and the measurement script shows 503 `ai_unavailable` on every call.

## Building the Pages site locally

The site under `docs/` is built by GitHub Pages with the `github-pages` gem (versions at
https://pages.github.com/versions.json). To build it locally, keep a scratch directory outside
the repository holding a `Gemfile` with `gem "github-pages", group: :jekyll_plugins` (on Ruby 4
add `csv`, `base64`, `bigdecimal`, `logger`, `ostruct` and `webrick`, and pass `RUBYOPT=-r<shim>`
where the shim stubs `tainted?`, `taint` and `untaint`), run `bundle install`, then build a copy
of `docs/` with the scratch directory as the working directory:

```bash
cd <scratch> && LC_ALL=en_US.UTF-8 PAGES_REPO_NWO=ubrn/kuyara bundle exec jekyll build --source <copy-of-docs> --destination <out>
```

Jekyll loads the `github-pages` plugins only when a `Gemfile` exists in the working directory;
started elsewhere it renders pages without layouts. Append `url: https://ubrn.github.io` and
`baseurl: /kuyara` to the copied `_config.yml` to reproduce live URLs. Ruby 4 resolves
`github-pages` 223, so the local `<head>` lags Pages (no `og:type`, older generator and SEO-tag
lines); page bodies match.
