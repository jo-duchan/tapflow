# Tree measurement sample apps

Small apps whose screens are known in advance, so the UI tree can be measured against them: does each
element appear in the tree (recall), and does a tap on what the tree reported actually land (round trip).
Each app sets a `status` label to `tapped:<key>` when an element is used, which is how a landed tap is
proven without looking at the screen.

| | |
|---|---|
| `ios/` | One xcodegen project, two targets with the same screens: `SampleUIKit` and `SampleSwiftUI` |
| `android/` | One Jetpack Compose app with the same screens and ids (`testTag`s, exposed as `resource-id`) |
| `expected/` | What each app's screens should expose, per screen and group |
| `build.sh` | Builds the iOS targets and the Android app into `playground/test-builds/` (gitignored); `ios` or `android` builds one |
| `measure.ts` | Uploads a build, drives it through the relay, prints recall and round trip per group |
| `flows/` | Flows for every app: `gestures.yaml` (long press, pinch, the home button), `orientation.yaml`, `form.yaml` (typing), `switches.yaml` (`turnOn`, `turnOff`, their `expect`, and `assertVisible` with `checked`) and `network.yaml` (`setNetwork`), plus `android-back.yaml` on Android and `posture.yaml` on a foldable |
| `flows/must-fail/` | Flows that have to exit `1`. One that passes is a false pass |
| `check-flows.mjs` | Replays the flows through a running relay and compares each exit code with the one it has to give |
| `ci-stack.sh` | Starts a relay and one agent in a directory of their own, for `check-flows.mjs` in CI |

Only source is committed. Nothing built here is, for the same reasons as `packages/ios-agent/netprobe`. The one
binary is `android/gradle/wrapper/gradle-wrapper.jar`, which every Gradle project commits so it builds without a
Gradle install; it matches the checksum Gradle publishes for 8.8.

## Run it

iOS needs Xcode and `xcodegen` (`brew install xcodegen`); `build.sh` generates the project with it. Android needs
JDK 17 and the Android SDK (`ANDROID_HOME`); Gradle comes through the wrapper.

```sh
playground/sample-apps/build.sh                      # → test-builds/sample-uikit.app.zip, sample-swiftui.app.zip, sample-compose.apk
cp playground/sample-apps/.env.example playground/sample-apps/.env   # then add a token for the local relay
pnpm dev:relay & pnpm dev:ios &                      # from the repo root (pnpm dev:android for Android)
pnpm --filter @tapflowio/playground measure-tree \
  --expected sample-apps/expected/ios-uikit.json \
  --zip test-builds/sample-uikit.app.zip --device <udid> --out <file.json>
# Android: --expected sample-apps/expected/android-compose.json --zip test-builds/sample-compose.apk --device <avd name>
```

`--device` takes a name or the device id. A name repeats once per installed runtime, so the id is the safe
choice. `--dump` prints each screen's tree, which is how a miss in the tree is told apart from a miss in the
matching.

## Fields that refuse or reshape text (UIKit only)

The UIKit target's Form tab has four more fields than the others, for how iOS types:

- **Code** refuses `paste:` only, as an OTP field often does.
- **No menu** refuses every edit-menu action, as React Native's `contextMenuHidden` does.
- **Max 4** takes at most four characters, refused in its delegate through iOS 26's plural
  `shouldChangeCharactersInRanges:` only.
- **Phone** keeps digits and groups them 3-4-4, setting its own text and refusing the change, as formatters do.

The agent types from inside the app and asks the delegate first, as a paste does (#1404): Code and No menu take any
text, Max 4 refuses more than four characters whole, and Phone shows its own grouping. Where the agent pastes instead
(an app tapflow did not start, such as one opened from the home screen, or a field holding an unfinished composition,
such as a Korean syllable still being typed), Code and No menu refuse the paste and a
flow's digits are typed one key at a time; other text, or a step with `replace: true`, fails. They are UIKit only because the case is iOS's own: Android types without the pasteboard, and SwiftUI has no
modifier for it.

## The Gestures tab

The tab the flow input steps are checked on, outside the tree measurement (`expected/` does not list it). A short
tap and a long press on **Hold me** set different statuses (`gesture.hold.short`, `gesture.hold.long`), so a long
press that arrived as a tap fails the flow rather than passing it. A pinch on the green area sets
`gesture.zoom.in` or `gesture.zoom.out` by which way the scale went. Going to the background sets
`app.background`, which is what `pressButton: home` leaves for the next `launchApp` to show, and Android's back
button on this tab sets `app.back` instead of closing the app.

**Fetch** sends one request to a connection-check page of Apple's or Google's, and sets `net.sending`, then `net.ok` or
`net.failed`. It is what `network.yaml` takes offline, so that flow needs the internet and, on iOS, tapflow's
[network extension](https://www.tapflow.dev/operate/network-extension) on the Mac.

```sh
tapflow flow run playground/sample-apps/flows/gestures.yaml --build <id>
```

## Check every flow

After `pnpm build` and `build.sh`, with a simulator or emulator nobody is using (the run resets it):

```sh
if TAPFLOW_TOKEN=$(playground/sample-apps/ci-stack.sh /tmp/flows-stack ios "<device>" 4100); then
  export TAPFLOW_TOKEN
  node playground/sample-apps/check-flows.mjs --platform ios --device "<device>" --relay ws://localhost:4100
  kill $(cat /tmp/flows-stack/pids)
fi
```

The block is for a terminal: read the last line, since its exit code says nothing about the flows. In CI, give the start,
the check and the `kill` a step each, and run the last one whenever the start succeeded, even if the check failed. A start
that was refused leaves the pids of the stack already there, which is not yours to stop.
[`flows-ios.yml`](../../.github/workflows/flows-ios.yml) has no such step because its runner is thrown away.

On a Mac without the network extension, pass `--no-network` to leave out the flows that go offline.

`check-flows.mjs` prints the flows it skips and why, and refuses to start when a file under `flows/` is not in its lists.

## Reading a result

Groups are scored apart. `basic` is what a tester expects to work; `hard` and `web` are there to fail
sometimes, and folding them into `basic` would make every number meaningless. `offscreen` holds a list row
below the fold: it is never tapped, and `0/1` there records that the tree does not report rows that are not
on screen, not a defect.

Elements are used the way a person would use them (`gesture` in `expected/`): a tap by default, a swipe for
a slider. `hold`, a 150ms press, is there for measuring how often a zero-length tap fails on a control.

A failure is sorted into one of two kinds before anything is changed:

- **Our input or parsing differs from the platform's** — fix it once, for every widget. An identifier with
  the placeholder glued on was this kind (#1035). A `UISwitch` that sometimes ignores our tap may be too —
  the zero-length tap is the suspect, and `hold` is how its failure rate gets measured before anything changes.
- **A widget reports itself oddly** — record it, do not add a per-widget rule. A SwiftUI `Toggle` reported
  as one row-wide switch is this kind.

If a WebView renders blank, reboot the simulator before reading anything into it. A simulator was seen to
get into a state where WebKit drew nothing at all, in this app and in Safari alike, and a reboot cleared it.
