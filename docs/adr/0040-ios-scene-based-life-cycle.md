# ADR 0040: iOS scene-based life cycle

Status: Accepted (2026-09-23)

## Context

Apps built with the iOS 27 SDK must adopt the UIKit scene-based life cycle; UIKit asserts at launch
otherwise, before any JavaScript runs. Apple requires uploads built with the iOS 27 SDK from April
2027, and the only Xcode installed on the maintainer's machine is Xcode 27. Expo SDK 58's prebuild
template adopts the life cycle itself: it writes `SceneDelegate.swift` and the scene manifest, and
its `AppDelegate.swift` creates the React Native factory without creating a window.

## Decision

kuyara takes the scene-based life cycle from Expo's own prebuild template and adds nothing to it. The
generated Info.plist declares a single window scene whose delegate is the generated `SceneDelegate`,
a subclass of Expo's `ExpoAppSceneDelegate`; it creates the window and starts React Native when the
scene connects. The generated iOS project stays out of Git (continuous native generation). Cold-start
and running-app links reach JavaScript through Expo's scene delegate.

## Red lines

- Never start React Native from both the app delegate and the scene delegate; one window, one start.
- Never commit the generated `ios/` project or hand-edit it; every native change goes through a
  config plugin or `app.json`.
- Never declare multiple scenes; kuyara is a single-window app on every platform.
- Android is untouched by this decision.

## Consequences

No kuyara code owns the life cycle, so an Expo upgrade carries it. A change to the template is native
configuration shipped in a binary: it needs one Simulator launch on the iOS 27 runtime and a new app
version before the next production build.
