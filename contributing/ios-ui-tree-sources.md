---
type: reference
topics: [ios, ui-tree, accessibility, xctest, measurement]
status: stable
related: [ios-tree-runner-responses, capture-lag-attached-runner]
---

# Where the iOS UI tree can come from

Every route measured for reading an iOS app's UI tree, the ones rejected included, and why the agent reads it the way it
does (#1505). The rules for the code that does it are in
[packages/ios-agent/AGENTS.md](../packages/ios-agent/AGENTS.md), "XCUITest tree runner" and "The UI tree from inside
the app". This page is for the question those sections assume answered: why not another way.

Measured on a MacBook (iOS 26.5, Xcode 26.6) and a Mac mini (iOS 27.0, Xcode 27.1), December 2026, unless a line says
otherwise. "Sample" is `playground/sample-apps/ios`; Ice Cubes is a Mastodon client used as a heavy screen (about 270
accessibility nodes).

## The requirement that decides it

**The tree must be the one XCUITest sees.** Flows, Flow Capture's `expect` and MCP clients compare one read with the
next, and a flow written against one view of the screen fails against another. Two views of the same screen differ in
ways that change a verdict:

- **A sheet.** XCUITest lists what is behind a modal sheet (Ice Cubes' timeline under its add-account sheet, 81
  elements); VoiceOver's view lists the sheet alone. `assertVisible` on the text behind would flip.
- **A control's inner parts.** XCUITest lists a SwiftUI Toggle's inner switch as its own element; VoiceOver's view
  folds it into the row. `tapOn: { …, at: { role: switch } }` depends on it.
- **The element type.** XCUITest's `Button`, `StaticText`, `Switch` are not a function of a class and its traits: a rule
  fitted to 11 screens of the samples missed 10 of 743 elements on Apple's own apps.

So "faster" was only ever worth having at the same tree. Every route below is judged on that first.

## The routes

| route | where it runs | sample | Ice Cubes | XCUITest's tree? | status |
|---|---|---|---|---|---|
| XCUITest runner (`/tree`) | a test runner in the simulator, through testmanagerd | ~230 ms | ~720 ms | is it | **fallback** |
| 1. walk `accessibilityElements` | inside the app | 5 ms | 13 ms | no (VoiceOver's) | rejected |
| 2. accessibility client, node by node | a process in the simulator (`simctl spawn`, AXRuntime) | 20 ms (27.0: 50–76) | ~330 ms | yes | rejected for the tree |
| **1b. XCTest's snapshot, asked in the app** | inside the app | **4–40 ms** | **~100 ms** | **yes, element for element** | **used** |
| 3. host `AccessibilityPlatformTranslation` | on the Mac | — | — | — | not measured |

### The XCUITest runner

`XCUIApplication.debugDescription`, served over HTTP by a resident UI-test runner (AGENTS.md has the protocol). It is
the reference: whatever it lists is the tree. Its costs:

- **Time.** 0.2–0.7 s a read, and 2.7–6 s for the first read after it starts. Most of it is not the snapshot: with a
  spy in testmanagerd, the snapshot the runner's read asks the app for took 10–30 ms on the sample, of a 229 ms read.
  The rest is XCTest building its element objects and printing them.
- **The app, while attached.** An attached runner slowed Food Truck visibly with no query running
  ([capture-lag-attached-runner.md](capture-lag-attached-runner.md)).
- **Memory.** 66–269 MB for the runner and 46–92 MB for its `xcodebuild`, per device.

### Route 1: walking the app's accessibility elements

An injected library walks `accessibilityElements` from the key window. Fastest, and the wrong tree: it is VoiceOver's
view (the sheet and Toggle cases above), with structural differences besides (tab-bar icons, the `Tab Bar` container,
placeholder label nodes). `_accessibilityUserTestingChildren` returned nothing from the window, and turning automation
on did not change it. **The probe also crashed Ice Cubes**: a NaN frame thrown on by `NSJSONSerialization` on the main
thread. Every value the app hands over is now made JSON-safe before it leaves the main queue.

### Route 2: an accessibility client inside the simulator

A process started with `simctl spawn` asks AXRuntime for the app (`AXUIElement uiApplicationWithPid:`) and walks
`children`, reading label, identifier, value, traits and frame per node. **It sees XCUITest's tree**: the named elements
matched the runner's exactly on the samples and Ice Cubes. Two things ruled it out for the tree:

- **It is a round trip per node.** Walking `children` alone, with no attributes, cost 290 ms on Ice Cubes. The batch
  calls that exist (`childrenIncludingPrefetchedAttributesWithCount:` and its siblings) return VoiceOver's next
  targets, not children.
- **It gets no element types.** The one batch request that carries them (below) is refused to it.

It can see SpringBoard, which the app cannot (an alert's title, message and buttons, 61–71 ms). That is why a design
kept it to detect alerts; an app under a SpringBoard alert turned out to be inactive, which the in-app read already
declines (below), so no such helper exists yet.

### Route 1b: XCTest's own snapshot, asked inside the app

How XCUITest gets its tree, found by logging what testmanagerd sends: **one** parameterized accessibility request
(attribute 95006) to the app element, with a list of attributes and `maxDepth`, `maxChildren` and `maxArrayCount` at
`INT_MAX`. Inside the app it lands on `-[UIApplication _accessibilityUserTestingSnapshotWithOptions:]`, which builds the
whole tree on the main thread and returns it. The app observer calls that same method with the same options. Three
measurements made it the tree:

- **Client 2.** The call is wrapped in AXRuntime's `_AXSetRequestingClient(2)`, the value XCTest's requests arrive
  with (read inside the method while the runner read). Without it the snapshot is VoiceOver's: Contacts' avatar buttons
  are missing and labels carry U+2060 the runner's do not. With it, 2,199 of 2,199 labels matched byte for byte.
- **Attribute 5058 is the element type**, numbered as `XCUIElementType`, except 1 (application) and 2 (window), and a
  label, key or pop-up with the button trait, which XCTest reports as a button. 2,008 of 2,008 elements on 19 screens of
  11 apps. Attribute 5003, which looked like the type, is the backing class name.
- **The same list, after four fixes** the parity script found: the application is not an element (the runner prints
  it without a frame), frames are rounded to the tenth of a point the runner prints (ties to even, as printf), and CRLF
  becomes LF. Then the same code that parses the runner's elements keeps, clips and dedupes both.

**It adds no work to the app's main thread that the runner does not already cause**: testmanagerd has the app run the
same method, with the same options, on the same thread. What 1b removes is the runner's own work around it, and the
runner being attached.

What 1b cannot see, and so is read by the runner:

- **Content in another process.** A web view's page lives in WebKit's process; the snapshot leaves an
  `AXRemoteElement` node where it is. One in view sends the read to the runner, which lists the page. One out of view (a
  tab not shown) does not: the runner does not list that page either.
- **A SpringBoard alert.** The app under it is inactive, and an inactive app's read is declined.
- **An app launched with app accessibility off.** The method does not exist in that process (measured: absent, not
  empty).

### Route 3: the Mac's accessibility translation

`AccessibilityPlatformTranslation` on the host, which Simulator.app uses to expose a device to macOS accessibility.
Proposed in #1136 and never measured: 1b met the requirement first. It would need the Simulator window that tapflow does
not open, the reason an earlier macOS AXUIElement helper was replaced by the runner.

## Rejected, with the reason

- **Asking for 95006 from outside the app.** Route 2's client gets -25212 or -25215 within 0.1 ms, with
  `IgnoreAXServerEntitlements` on and with automation enabled; the request never reaches the app.
- **Turning automation mode on without testmanagerd.** `_AXSSetAutomationEnabled(1)` from a client crashed the sample
  app and SpringBoard in `-[XCTAutomationSession initWithAccessibilityFramework:dataSource:]`. The batch path assumes a
  test session, which is the attached-runner state.
- **A faster runner** (take the same snapshot, skip `debugDescription`). Still the runner attached, which is the cost
  that slowed the app.
- **Injecting into processes from the global launchd environment.** `launchctl setenv DYLD_INSERT_LIBRARIES` aborted
  every process started meanwhile; a spy is put on one service with `launchctl debug <service> --environment`.

## How other tools read it

Recorded from their public code and documentation, so a design here can be compared without guessing:

- **XCUITest-runner tools** (WebDriverAgent, Maestro's iOS driver) read through a runner as tapflow's fallback does,
  with its time per read and its attached state.
- **Argent** (open-source TypeScript; its `ax-service` binary was not examined) runs a resident accessibility service
  in the simulator, the shape of route 2: it reads SpringBoard first when an alert is up and supplements subtrees
  `children` misses. Whether an element is covered is answered by a library injected in the app, with UIKit
  `hitTest:withEvent:` at each element's centre, front window first, about 0.15 ms a point. Its public code gives no
  tree read times.

## App accessibility, which 1b depends on

`ApplicationAccessibilityEnabled` in the simulator's `com.apple.Accessibility` defaults. **A process keeps the value it
launched with**: one launched with it off has no snapshot method, and SwiftUI and React Native build no accessibility
nodes for anything (route 1, 2 and the runner read nothing named either). It costs 13–21 MB per app.

- tapflow turns it on for a person Flow Capture records, a device an automation client booted, and a device an MCP
  client armed, and puts back the value it replaced (AGENTS.md, "App observer").
- **The XCUITest runner turns it on while it is up, and its test session writes it off whenever it ends, whatever it
  was before**: 0.35–0.4 s after any end, the in-simulator runner killed alone included (measured on iOS 26.5). Nothing
  in the runner can prevent it, so the agent writes it back about a second after a runner ends and checks it before
  every launch, wherever tapflow wants it on (AGENTS.md, "The UI tree from inside the app").

## Checking a new Xcode or iOS

`scripts/ios-tree-parity.mjs --udid <udid> --bundle <id> [--launch]` reads observer, runner, observer on the screen in
front and prints every element that differs; it compares a round only when the two observer reads agree, so a screen
still moving is skipped rather than reported. `--launch` relaunches the app with the observer and app accessibility on
and restores the setting after. The agent reads in-app only on the iOS versions it has been run on
(`treeInAppSupported`: 17.4, 18.5, 26.5, 27.0 checked); a new version is added once it passes. The fixtures in
`packages/ios-agent/src/__fixtures__/observer-tree/` were taken the same way and hold the mapping in unit tests.

Not measured yet: an app drawn in landscape (read by the runner), an iPad, Food Truck.
