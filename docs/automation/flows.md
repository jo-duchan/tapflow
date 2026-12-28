---
title: Flow Reference
description: "The YAML flow format that tapflow flow run replays with no AI model: file structure, step types, selectors, running flows and their exit codes, converting Maestro flows with tapflow flow import, and the link for watching a run."
---

# Flow Reference

A flow is a UI test scenario written in YAML, which `tapflow flow run` replays with no AI model. Most flows are saved rather than written from scratch, with [Flow Capture](/testing/flow-capture) or [AI Agent Flow Capture](/ai-agents/agent-flow-capture) ([Automation QA](/automation)). This page describes the format for reading, editing or writing a flow by hand, and how to run one.

## Flow file structure

A flow is made of these top-level keys.

```yaml
name: login-smoke
appId: com.example.app
steps:
  - clearState
  - launchApp
  - assertVisible: "Sign in"
  - tapOn: { id: "com.example.app:id/email" }
  - inputText: "user@example.com"
  - pressKey: Enter
  - tapOn: "Sign in"
  - assertVisible: { label: "Orders", timeout: 15 }
```

| Key | Required | Description |
|-----|----------|-------------|
| `name` | No | Name shown in reports. Defaults to the file name. |
| `appId` | Conditional | Bundle id of the app under test. Required when `clearState` is used without an argument. With `--build`, it is compared with that build's bundle id ([Choosing flows](#choosing-flows)). |
| `tags` | No | A list of tags. Use them to pick flows with `--include-tags` and `--exclude-tags`. A tag cannot contain a comma. |
| `viewport` | No | The screen size the flow's points were made on, `{ width, height }` (iOS in points, Android in pixels). A flow with a point step is refused before its first step on a device that reports another screen size. See [Tapping a point](#tapping-a-point). |
| `steps` | Yes | The list of steps, run top to bottom. |

Coordinates are normalized 0–1 everywhere. Selectors point at screen elements directly, so you will rarely write coordinates into a flow. Coordinates are measured on the screen as the app draws it. When the app is drawn in landscape, `[0.5, 0.1]` is the top center of the landscape screen.

A key, a step or a form of a value added in a later release is refused by an older `tapflow` or MCP server before anything runs. The error names the step or key it cannot read, or says that key's value has the wrong type (an older version reads `inputText: { secret: PASSWORD }` as a value that should be a string). Before you use one, update `tapflow` wherever your flows run, CI included, and the MCP server if an AI agent runs them.

## Steps

These steps cover most scenarios.

| Step | Form | Behavior |
|------|------|----------|
| `clearState` | keyword or `clearState: <bundleId>` | Resets the app data. The keyword form uses the top-level `appId`. |
| `launchApp` | keyword or `launchApp: { restart, arguments, env }` | Launches the build under test and waits for its screen to settle: the role, label and id of every UI tree element unchanged for a second, so a splash screen is not taken for the first screen. A screen with no UI tree elements, such as a game, moves on after that second too. A screen whose labels keep changing moves on 3 seconds after it was first read, and one that cannot be read at all after the default per-selector wait. The wait never fails the step. A splash that stays unchanged for longer than a second can still be taken for the first screen. A running app is only brought forward, unless you add `restart: true` or pass launch arguments ([Resetting state](#resetting-state)). To pass launch arguments, see [Launch arguments](#launch-arguments). |
| `tapOn` | selector or `[x, y]` | Taps the matched element where the device says a touch reaches it ([Where a touch lands](#where-a-touch-lands)), or a point. See [Tapping a point](#tapping-a-point). To tap a spot inside the element, such as the switch at the end of a row, add `at` ([Tapping inside an element](#tapping-inside-an-element)). With an `expect` beside it, checks that the screen changes as it says after the tap ([Expected effects](#expected-effects)). |
| `turnOn` / `turnOff` | selector | Leaves a switch or checkbox on, or off. Presses it only when it is not in that state yet, and fails if it does not change. Takes an `expect`, as `tapOn` does. See [Switches and checkboxes](#switches-and-checkboxes). |
| `inputText` | string, `{ text, replace: true }` or `{ secret: NAME }` | Types text into the focused input field. With `replace: true` the text replaces what the field holds instead of being added to it; on Android that needs Android 13 or later, and an older device fails the step. On iOS the text is put into a native text field from inside the app, and the app's own input rules apply as they do to a paste: text a field refuses, such as more characters than it takes, fails the step with nothing typed. Other fields, such as one in a web view, are typed by pasting. A field in an app tapflow did not start, such as one opened from the home screen, may be typed by pasting too. To avoid that, start the flow with `clearState` before `launchApp`, since `launchApp` alone does not restart an app that is already running ([Resetting state](#resetting-state)). If a field refuses the paste, text of digits only is typed one key at a time, and any other text, or a step with `replace: true`, fails. For a value that must not be written in the flow file, such as a password, see [Secrets](#secrets). |
| `pressKey` | key name or `{ code, modifiers }` | Presses a keyboard key (`Enter`, `Backspace`, `Escape`, …). For a key combination, list the keys to hold from `shift`, `ctrl`, `alt` and `meta`, as in `{ code: ArrowLeft, modifiers: [shift] }`. On Android, holding keys together needs Android 13 or later; so does `CapsLock`, which switches the keyboard's language. On an older device copy, paste and cut (`ctrl` or `meta` with C, V or X) still work, and `shift` on a key it does not change, such as `Space` or `Enter`, is left out; any other combination fails as the device's limit, not the app's. |
| `imeAction` | keyword | Presses the focused field's own action, the key at the corner of the on-screen keyboard: Done, Next, Search or Go. Use it rather than `pressKey: Enter` when the app acts on that key, since an Android app that checks which action it received ignores Enter. Android 11 or later. |
| `swipe` | `{ from, to, durationMs? }` | Swipes between two points. Coordinates are 0–1. `durationMs` is milliseconds as a number, default 300, max 2147483647. Fractional values (e.g. 250.5) are accepted. |
| `scroll` | keyword, `scroll: <direction>` or `{ direction, until }` | Scrolls the screen. The bare keyword scrolls down. With `until`, it scrolls until that element is on screen. See [Scrolling to an element](#scrolling-to-an-element). |
| `openUrl` | URL string | Opens a deep link or URL. |
| `assertVisible` | selector | Waits until the element appears; fails if it does not. With `checked`, waits until a switch or checkbox is on or off. See [Checking a switch](#checking-a-switch). |
| `assertNotVisible` | selector | Waits until the element disappears; fails if it does not. |
| `assertField` | string or `{ value, exact, id, timeout }` | Checks the value of the input field that has focus. See [Checking a field's value](#checking-a-field). |
| `pressButton` | button name | Presses a hardware button. See [Hardware buttons](#hardware-buttons). |
| `longPressOn` | selector, `[x, y]` or `{ on, durationMs? }` | Presses the matched element where a touch reaches it, or a point, and holds it, 1000 ms by default, at most 60000. To change the time, put the selector or point under `on`. Takes `at` beside `on`, and an `expect`, as `tapOn` does. |
| `pinch` | `{ on, scale, durationMs? }` | Two fingers about the center of an element or a point. See [Pinch](#pinch). |
| `setOrientation` | `portrait` or `landscape` | Turns the device upright or sideways. See [Orientation and posture](#orientation-and-posture). |
| `setPosture` | `folded` or `unfolded` | Folds or unfolds a foldable device. See [Orientation and posture](#orientation-and-posture). |
| `setNetwork` | `offline` or `online` | Takes the device offline or brings it back online. See [Going offline](#going-offline). |

There is no fixed `sleep` step. Waiting is always condition-based. To wait for a transition, give `assertVisible` a `timeout`.

### Selectors

`tapOn`, `turnOn`, `turnOff`, `assertVisible`, `assertNotVisible`, `longPressOn` and the `on` of `pinch` target an element with a selector, which takes the forms below.

```yaml
# a single string — resolved in the order below
- tapOn: "Sign in"

# the same string with a wait time (seconds), in Maestro's shape but not its matching
- assertVisible: { text: "Welcome", timeout: 20 }

# explicit identifier
- tapOn: { id: "com.example.app:id/login" }

# explicit label + wait time (seconds)
- tapOn: { label: "Sign in", timeout: 20 }

# narrow a shared label by element kind
- tapOn: { label: "New Orders", role: button }

# a label-less row: pick the Nth of its kind (0-based)
- tapOn: { role: cell, index: 2 }

# check a value: the whole label must match, never one that contains it
- assertVisible: { label: "Total $32.00", exact: true }
```

A bare-string selector resolves in the order **exact identifier → exact label → partial label → exact placeholder**. Once a stage matches, later stages are not tried.

A placeholder is the hint text an empty input field shows. An input field with neither a label nor an identifier can be found by its placeholder. Because the placeholder is the last stage, an element whose label is the same text matches first. A placeholder never matches in part. On iOS the field can still be found by its placeholder after a value is typed into it. Android's UI tree carries no placeholder, so on Android this stage never matches. A `label:` selector looks at labels only. When no label is exactly the same, `label:` falls back to a label that contains the text; add `exact: true` to match only an element whose whole label is the same. Use it to check a value such as a total or a count: without it, "Total $32.00" also passes on "Total $32.001". `exact` takes a `label` and nothing else.

If the selector of a `tapOn`, a `longPressOn` or a `pinch` matches more than one element, or that of a `turnOn` or `turnOff` more than one switch or checkbox, the step fails immediately and lists the candidates. It never picks the first one implicitly, so an ambiguous selector fails visibly instead of quietly tapping the wrong place. Without `checked`, `assertVisible` checks presence only, so it passes when at least one element matches. With [`checked`](#checking-a-switch), it needs exactly one switch or checkbox.

When one of these steps fails because its selector matched nothing or more than one element, the runner prints up to three lines to try instead, taken from the screen at the moment it failed: `try: tapOn: "Sign in"`. The line is written as a `tapOn` for a `longPressOn` or `pinch` too, so use its selector in your own step. Each one is a selector checked to tap exactly that one element on that screen, and it is kept in the [run record](#run-records) too. An input field is suggested by its `id` or its placeholder, never its label, so what was typed into it is not shown. An image is suggested only when its name matches the selector's, ignoring case, spacing and punctuation, because an image's name is usually an asset name rather than text on the screen. A failed `assertVisible` gets no suggestions: the expected text being missing can mean the app changed, and swapping in similar text would hide the regression.

To resolve an ambiguous match, add a disambiguator to the object form:

- `role` — narrow by element kind (`button`, `text`, `cell`, `input`, …), e.g. when a button and its inner text share a label.
- `index` — 0-based; pick the Nth remaining match. Useful for label-less, id-less rows where `role` alone still matches several.

The object form needs at least one of `id`, `label`, or `role`; `role`/`index` refine that set. `{ text }` is the single string with room for a `timeout` and takes no other key. It resolves like the single string, partial label included, so check a value with `{ label, exact: true }`.

`timeout` is in seconds and defaults to 10 (max 2147483.647, about 24.8 days). You can set it per selector. Values that round to 0ms (e.g. 0.0004s) are rejected.

A system alert over the app, such as a permission prompt or a sign-in, is part of the UI tree, so a selector finds its buttons by their label, as in `tapOn: "Don't Allow"`. While it is up, an app element under it counts as covered ([Where a touch lands](#where-a-touch-lands)). On iOS, an alert over an app drawn in landscape is not in the tree, so its buttons cannot be selected, while app elements under it still count as covered. On Android, the tree shows a dialog in front of the app.

### Scrolling to an element {#scrolling-to-an-element}

How far one swipe scrolls differs from run to run: a list travels further or less depending on the speed at release and on the platform. When you need a row further down a list, name the element to reach with `until` instead of counting swipes.

```yaml
- scroll: { until: "Row 16" }
- tapOn: "Row 16"
```

To search upward, add `direction: up`, as in `scroll: { direction: up, until: { id: "header" } }`.

- The screen is read first, and nothing is scrolled when the element is already in view.
- A text or `{ label }` `until` also matches a label that contains it when no label on the screen equals it, so `until: "Row 2"` stops at Row 20. For a label that is part of others, write `until: { label: "Row 2", exact: true }`. Flow Capture writes `until` this way when the exact label finds the element it taps.
- An element cut by the edge the list scrolls in from has not arrived yet: the bottom edge when you scroll down. A tap on its center can land on a tab bar drawn over it, so the step scrolls once more.
- An element inside the screen has not arrived either while the device says a touch at its center would not reach it, as with a row that slid under a tab bar and still reads whole in the UI tree. The step scrolls once more. A device that cannot judge leaves it to the screen's edges, as before.
- While it searches, the step drags and holds still for a moment before lifting. The list then does not glide on: each scroll moves it as far as the finger moved (40% of the screen up or down), so a search step does not glide on past the element. A list seen through a region shorter than that step can still be stepped past. A long list takes longer than flinging would. When two scrolls in a row move nothing (a pager snaps a held drag back to its page), the next scroll is a fling. On Android, when the emulator's touch channel is down and touches go through adb, every scroll is a fling.
- The wait is the `until` selector's `timeout`. Without one it is 60 seconds or the run's default wait (`--timeout`), whichever is longer. An emulator takes over 2 seconds to read the screen once, so the default selector wait would allow only a few scrolls.
- When three scrolls in a row move nothing, the step takes it as the end of the list. Text that changes by itself, such as a clock or a countdown, does not count as movement: when a scroll changed the screen and nothing on it moved, the step keeps reading without scrolling, and counts a part of the screen as changing on its own only when it changes in two of those readings in a row. A "Loading…" placeholder replaced by rows changes once and stops, so it counts as the scroll's doing. At the end, the step passes if the element is on screen, even cut, and the device can reach its center, and fails if it is not there or is covered. A cut element that stays put for two scrolls, such as a button fixed to the bottom, also counts as arrived when the device can reach its center; if nothing else on the screen moved either, the step first tries a fling, since a pager may have snapped the drags back.
- A screen that scrolls one long text filling the screen, with nothing else moving, reads as unchanged and can be taken for the end of the list. A list that loads more items at its end must show them within two reads of the screen (2–5 seconds).

### Holding an element {#holding-an-element}

A bare `longPressOn` holds for 1000 ms, which is past the point where both platforms read a press as a long press. To hold for a different time, put the selector under `on`:

```yaml
- longPressOn: "Message"
- longPressOn: { on: "Message", durationMs: 2500 }
- longPressOn: { on: { id: "row-3" }, durationMs: 2500 }
```

On an Android device streaming over the adb fallback, a hold needs android-agent from the same release. An older agent delivers it as a tap and still reports success, so follow `longPressOn` with an assertion on what the hold opens.

`durationMs` goes beside the selector, never inside it. `{ label: "Message", durationMs: 2500 }` is refused, because turning a bare string into `label:` would also change how it matches: `label:` does not look at identifiers.

### Tapping inside an element {#tapping-inside-an-element}

Some controls have no label or identifier of their own. A SwiftUI Toggle is a row with a label whose center does nothing, and the switch that acts sits at the row's end with neither. Select the row, and say where inside it to touch with `at`. In `tapOn`, `at` goes in the selector's object form, beside `id`, `label`, `role` or `text`. In `longPressOn`, it goes beside `on`. To leave a switch on or off rather than flip it, use [`turnOn` or `turnOff`](#switches-and-checkboxes), which need no `at`.

```yaml
- tapOn: { label: "Airplane Mode", at: { role: switch } }
- tapOn: { label: "Volume", at: [0.9, 0.5] }
- longPressOn: { on: "Message", at: [0.1, 0.5], durationMs: 1500 }
```

- `at: { role }` touches the center of the one element of that role inside the selected element. It is found again on every run, so it follows the layout in a right-to-left language, on a wider screen and after a rotation.
- `at: [x, y]` is a fraction of the selected element's frame, 0–1, for a spot that no element inside it marks. The fraction stays the same when the layout changes, so the control you meant can move away from it. Use `at: { role }` when a role reaches the control.
- The step checks again until the selector's `timeout`, then fails saying why, when the element has no element of that role inside it or more than one (it never picks one), when the element is off the screen, or when the point lies under a control outside the element that takes touches.
- A point `on` cannot take `at`, and `pinch` has no `at`.
- Flow Capture writes `at`, in the dashboard and through MCP alike, when the element tapped has no label or identifier and sits inside a control that has one. A tap that turned a switch or checkbox on or off is written as [`turnOn` or `turnOff`](#switches-and-checkboxes) instead.
- A `tapflow` CLI or MCP server older than this feature refuses a flow that uses `at`. Update the `tapflow` your CI uses as well.

### Switches and checkboxes {#switches-and-checkboxes}

A `tapOn` flips a switch whatever state it is in, so a flow written to turn it on turns it off when it starts out on. `turnOn` and `turnOff` name the state you want instead, and the step passes only when the switch or checkbox is in it.

```yaml
- turnOn: "Wi-Fi"
- turnOff: { id: "settings.notifications" }
- turnOn: { role: switch, index: 1 }
```

- One that is already in that state is not pressed. The step's name in the results then ends with `already on` or `already off`.
- Otherwise it is pressed once, and the screen is read until the state changes or the selector's `timeout` runs out. It is never pressed twice, because on a slow app the second press would undo the first.
- When the selector matches an element with one switch or checkbox inside it, such as the row of a SwiftUI Toggle, that one is pressed, so `at` is not needed. With more than one inside, the step fails and asks you to select one.
- When a name matches both a switch and the text beside it, the switch is used. On Android, often only the text has the name. In a row that a tap anywhere on turns on or off, such as those in the Settings app, the switch is found by the row's title, so `turnOn: "Bold text"` works there, as long as the screen reports the row's title. Where the text only sits beside a switch that takes its own tap, several switches share a row, or the same text is also elsewhere on the screen, the step fails without pressing. Select the switch by its `id`, or by `role` and `index`.
- An element that does not report on or off fails without being pressed. An iOS or Android agent from before this feature does not report off, so with one `turnOff` fails even after it has turned the switch off. Update the agent on the Mac.
- An older `tapflow` or MCP server refuses a flow with these steps. Update the `tapflow` your CI uses as well.
- To check what else the press changes, such as the settings a switch reveals, put an [`expect`](#expected-effects) beside the step. It waits for the run's default selector wait, or for the selector's `timeout` when that is longer.
- When the switch is already in that state, nothing is pressed, so `expect` is not checked. The step's name then ends with `expect not checked`, after `already on` or `already off`. For something that must be on the screen either way, add an `assertVisible` after the step.

```yaml
- turnOn: { id: "wifi" }
  expect:
    appear: [{ text: "Available networks" }]
```

### Checking a switch {#checking-a-switch}

To check a switch or checkbox without pressing it, add `checked` to `assertVisible`: `true` for on, `false` for off.

```yaml
- assertVisible: { id: "wifi", checked: true }
- assertVisible: { text: "Notifications", checked: false }
```

- The step finds the switch or checkbox the same way as `turnOn`, and fails if it is not in that state before the selector's `timeout` runs out. If the selector matches several, the step keeps reading until the `timeout` for only one to remain.
- Right after the screen changes, a switch can show its default before the app loads the saved value. So after a change, the step keeps reading the screen for 0.6 seconds before it passes, or for 1.2 seconds on a screen that never stops moving.
- An element that does not report on or off fails, with `checked: false` too. A partly selected checkbox reads as off on Android and has no known state on iOS.
- `assertNotVisible` does not take `checked`. To check that a switch is off, use `assertVisible` with `checked: false`.
- An older `tapflow` or MCP server refuses a flow that uses `checked` here. An iOS or Android agent from before `turnOn` was added does not report off, so with one `checked: false` always fails. Update the agent on the Mac.

The `checked` in an [`expect`](#expected-effects) checks the state a touch left, as part of that touch's step.

### Tapping a point {#tapping-a-point}

A place the UI tree has no name for (a game, a map, a canvas) cannot be reached with a selector. Give a point instead. Points are 0–1 on the screen as the app draws it, so on a landscape screen they are landscape.

```yaml
- tapOn: [0.42, 0.61]
- longPressOn: { on: [0.5, 0.5], durationMs: 1500 }
```

A point is the last resort. It does not wait for anything to appear, only for the elements on the screen to stop moving as the UI tree reports them (at most 3 seconds; motion drawn inside one element, such as a game's, is not seen), and a different screen size or layout puts it somewhere else. The same wait comes before every `swipe`, a plain `scroll`, and a `longPressOn` or `pinch` on a point. A tap meant to stop a moving list therefore lands after the list has stopped. Use a selector wherever one reaches the element, and put an `assertVisible` before a point tap to check the screen is the one you expect.

Nothing can check what is under a point, so its step is recorded as `delivered`. With a top-level `viewport`, a flow that has a point step (a `tapOn`, `longPressOn` or `pinch` on a point, or a `swipe`) is refused on a device of another size before the first step, as an environment failure (exit code `2`). A device held either way counts as the same size, and a device that cannot report its size is not refused. Flow Capture writes the size of the device Verify ran on into a flow that has point steps.

```yaml
viewport: { width: 402, height: 874 }
steps:
  - launchApp
  - tapOn: [0.42, 0.61]
```

### Where a touch lands {#where-a-touch-lands}

`tapOn`, `turnOn`, `turnOff`, `longPressOn` and a `pinch` on a selector do not press the center of the element's frame. They first ask the device where on the element a touch reaches it, and press there. When a tab bar, a floating button or a translucent scrim covers part of the element, the visible part is pressed. The same point has to come back twice in a row, so a list still settling from a scroll is waited for.

- An element wholly covered by another that takes touches is checked again until the selector's `timeout`, then the step fails with `is covered by …: a touch on it would land on that instead`.
- An element off the screen, or one that keeps moving, fails the step saying so.
- An app element under a system alert counts as covered by the alert until the alert is dismissed.
- iOS uses XCUITest's judgement and Android the drawing order of the accessibility tree. On Android, an element covered only by elements not marked as taking touches cannot be judged.
- When the device cannot judge (older agents and relays included), the center is pressed as before and the step is recorded `unchecked`. `tapflow flow run` says so even under a flow that passed, on a line that starts `! 1 touch not checked to land on its element`, and [Flow Runs](/automation/runs) and Verify show the same.

An overlay with no accessibility information is invisible to this judgement on both platforms, such as a translucent scrim built from a UIView that is not an accessibility element. A tap it takes still counts as reaching the element. [Expected effects](#expected-effects) below can catch such a tap, because the screen does not change as the step expects. Give an overlay that blocks touches an accessibility identifier, and the device can then judge what it covers.

A touch on an element also waits until 0.6 seconds after the screen last changed, as far as the runner's reads of the screen show, so a flow needs no wait of its own after a transition. This holds on both platforms. While a new screen slides in, iOS ignores touches, but the UI tree already shows the new screen's final positions. Without the wait, the touch would be sent, reported as reaching its element, and do nothing.

- The screen counts as changed after a step that sent the device an action and the screen then differed, after a step whose result is not read (`pressButton: back`, a key or `openUrl`), and after a read that found things still moving.
- A touch on a screen that has not changed does not wait. Neither does the first touch of a run, unless a read in the run saw the screen move. An MCP `tap` or `run_flow` counts from the AI agent's previous action on the device: a `tap`, a `run_flow`, or any input or launch.
- On an Android emulator, a tap after a screen change with no animation takes about a third of a second longer. A new activity costs nothing, because the tree shows it only after its transition.
- A touch on a point does not take this wait. It waits for the screen to hold still instead ([Tapping a point](#tapping-a-point)).

### Expected effects {#expected-effects}

A tap that landed elsewhere, or one a hidden overlay took, was sent but changed nothing. With `expect` beside `tapOn`, `turnOn`, `turnOff` or `longPressOn`, the run checks that the screen changes as it says after the touch.

```yaml
- tapOn: "Save"
  expect:
    appear:
      - { text: "Saved", role: text }
    gone:
      - { id: "save.button" }
- tapOn: { id: "wifi" }
  expect:
    appear: [{ id: "wifi", checked: true }]
```

- Every element under `appear` must be shown, and none under `gone` may remain. The screen is read again for the run's default selector wait (`--timeout`, 10 seconds by default; for `turnOn` and `turnOff`, the selector's `timeout` when that is longer), then the step fails as a product failure, naming what was missing. If no read of the screen succeeds in that time, the step fails as an environment failure instead. A run's page lists everything that was missing, with the lines to remove when an element changes by itself, or to change when only its number does ([A run's page](/automation/runs#run-detail)).
- A screen that already looked that way before the touch fails the step, because nothing shows the touch did anything. That keeps data left by an earlier run from passing it.
- An element is named by `id` or `text`, narrowed by `role`, `checked` (a switch or checkbox that is on) and `selected`. `text` must equal the label exactly.
- With `ignoreNumbers: true`, an element under `appear` that has a `text` matches that text with any numbers in place of its own. The touch must then show one such text, as it reads, on more elements than the screen before it did: `Cart 4` becoming `Cart 5` passes, and `Cart 4` left as it was fails. Use it for a number that differs from run to run, such as a count kept on a server. An element without an `id` can also be met by another text of the same shape changing by itself in that time, such as a carousel's `Step 2 of 5`. When the screen before a touch on a point could not be read, the step fails as an environment failure.
- Flow Capture writes `expect` from what both Match's replay and Verify's run saw a touch do. Seen twice minutes apart, a number that changes by itself usually reads differently. A touch Match did not watch keeps what Verify saw: a tap the dialog added, or any tap after a Match that was stopped partway.
- It leaves out input fields, password fields, the on-screen keyboard, whatever it covers entirely and sometimes an element right above it, and labels holding a secret's value, and text that changes by itself: a time, a date, a number of four digits or more, a time such as "5 min ago" or "250ms", a label that is only a number and has no identifier, a count such as "41 items" whose number the touch moved, and text whose number changed in the 1.5 seconds after the screen settled. Text that shows nothing is left out too, such as an icon drawn by an icon font (a box in any other font) or a zero-width space; such an element is named by its identifier if it has one. It picks elements with an identifier and near the top of the screen first, up to 4 of each.
- Without `expect`, the runner does not check how the screen changed after the touch. A flow you write by hand can go on checking results with `assertVisible`.
- A flow with `expect` cannot be read by a `tapflow` from before this feature, nor one with `ignoreNumbers` by a `tapflow` from before that key. Update the `tapflow` your CI uses as well.

### Checking a field's value {#checking-a-field}

`assertField` checks what the input field that has focus holds. The UI tree hides or truncates a field's text, so the value is read from the field itself, on both iOS and Android. Use it after `inputText`, or where the app fills in or reformats a value, such as a phone number it formats as you type.

```yaml
- tapOn: { id: "phone" }
- inputText: "5551234567"
- assertField: "(555) 123-4567"
- assertField: { value: "123", exact: false, id: "phone", timeout: 5 }
```

- By default the field must hold exactly the value, capitals included. With `exact: false`, it passes when it contains the value, which then cannot be empty.
- With `id`, the field that has focus must have that identifier.
- The field is read again until it holds the value or the run's default selector wait (`--timeout`) runs out, because a typed key reaches the field a moment after it is sent. `timeout`, in seconds, sets that wait for one step.
- A secure text field fails the step at once, because its value never leaves the device. Check what the field leads to instead.
- A field the device does not report as a focused text input, as can happen in a web view or a custom input, reads as no field having focus, and the step fails when the wait runs out.
- A failure never prints the field's value, because the field can hold text the flow did not type, and the failure goes into the run record and CI's log. It says how the value compares instead: the field is empty, holds only the start of the value, differs only in capitals, has extra characters, or only how long the value is. A field with another identifier, no field with focus, or an app that is not in front is named as such.
- When the `tapflow` CLI, the relay or the device's agent is too old to read fields, the step fails as an environment failure, not the app's ([Exit codes](#exit-codes)).

### Secrets {#secrets}

Type a value that must not be written in the flow file, such as a password, by name:

```yaml
- tapOn: { id: "password" }
- inputText: { secret: PASSWORD }
```

Pass the value with `--secret` when you run `tapflow flow run`. It is read from the environment variable of the same name.

```sh
PASSWORD=hunter2 tapflow flow run .tapflow/flows/login.yaml --secret PASSWORD
```

- Only the names given with `--secret` are read. The environment holds other secrets too, such as the relay token, so changing a flow file alone cannot type one of them into the app.
- The value appears in no run record, JUnit report or step name. The step is named `inputText(secret PASSWORD)`.
- A flow that uses a secret the run was not given stops the run with an environment error before a device is chosen. So does a `--secret` whose environment variable is not set or is empty, since CI passes a secret it does not have as an empty value.
- `run_flow` over MCP is given no secrets, so it does not run a flow with this step.

### Pinch {#pinch}

`pinch` puts two fingers on either side of a center and changes the space between them by `scale`. A `scale` above 1 spreads them apart, which zooms in. Below 1 brings them together, which zooms out. It takes any value from 0.1 to 10 except 1.

```yaml
- pinch: { on: "Map", scale: 2 }               # zoom in on the element's center
- pinch: { on: [0.5, 0.4], scale: 0.5 }        # zoom out about a point (0–1)
- pinch: { on: "Photo", scale: 3, durationMs: 800 }
```

`on` is a selector or a point. A point is for a screen with nothing in the UI tree to name, such as a map or a canvas. The gesture takes 500 ms by default, at most 60000.

The `scale` is kept exactly and the space between the fingers is what adapts. The fingers spread along whichever axis has more room, and they stay inside the screen. When the center is so close to a corner that even the narrowest spacing does not fit, the step fails and says so.

An Android device streaming over the adb fallback, without a gRPC or scrcpy pointer channel, cannot pinch. The step then fails as an environment failure, not as a failure of the app: the run exits with code 2 unless another flow failed in the app, which makes it 1.

### Hardware buttons {#hardware-buttons}

`pressButton` takes a button name.

| Name | iOS | Android |
|------|-----|---------|
| `home` | Yes | Yes |
| `lock`, `power` | When the device has a power button | Yes (the power key) |
| `volume_up`, `volume_down` | When the device has volume buttons | Yes |
| `back`, `recent_apps` | No | Yes |

On iOS, any other button the device's frame declares can be pressed by its name as well, such as `action`.

A flow that presses a button the device lacks fails before its first step, instead of running on to fail one step later at an assertion that would not explain why. When `flow run` knows the platform before it picks a device, from the build in `--build` or from `--platform` with `--parallel`, the flow fails without a device being booted for it, and the other flows still run. A button that depends on the device, such as `lock` on iOS, is checked against the device before the first step. Either way the failure is an environment failure, since the app was never tested: the run exits with code 2 unless another flow failed in the app, which makes it 1. On iOS, use the app's own back control with `tapOn` instead of `back`, or tag the flow and run it only where the button exists.

### Orientation and posture {#orientation-and-posture}

`setOrientation` turns the device to `portrait` or `landscape`. `setPosture` folds a foldable device (`folded`) or opens it (`unfolded`).

```yaml
- setOrientation: landscape
- assertVisible: "Landscape layout"
- setOrientation: portrait
- setPosture: folded
- setPosture: unfolded
```

Both steps wait until the device reports that it is in the requested state. When it already is, they send nothing. If the report does not arrive within the default per-selector wait (`--timeout`, 10 seconds by default), the step ends as an environment failure.

With `landscape`, the device turns to whichever of its two sideways directions it picks. An app locked to portrait is still drawn upright after the device turns, so check the screen after a turn with `assertVisible`. Selectors and coordinates after a turn are measured on the screen as the app draws it. A step that takes only coordinates (`swipe`, `scroll`, `pinch` on a point) reads the app's orientation from the last UI tree it read. If someone turns the device from the dashboard while a flow runs, those steps are placed by the previous orientation until the next tree read.

A foldable on Android 15 or later puts up a "Swipe up to continue" lock screen when it folds. The agent takes it down, so the steps after a fold see the app. A device that was locked before the fold, or one with a PIN, pattern or password, is left locked, so do not set a secure lock on a device you run flows on.

A step the device cannot do ends as an environment failure. `setPosture` fails this way on a device that does not fold. `setOrientation` fails this way on a device that does not report which way it is held: an iOS device with more than one panel, or an Android device streaming over scrcpy without gRPC. With `--parallel`, the worker does not leave the device over this failure, because other flows still run fine on it.

### Going offline {#going-offline}

`setNetwork` takes the device offline (`offline`) and brings it back (`online`), so a flow can check offline banners, failed requests and retries.

```yaml
- tapOn: "Upload"
- setNetwork: offline
- assertVisible: "Upload failed"
- setNetwork: online
- tapOn: "Try again"
- assertVisible: { text: "Uploaded", timeout: 20 }
```

The step waits until the device reports the change. A request the app has in progress fails within about a second, so a small upload can finish before it is cut. Use a file large enough to still be uploading.

To check how the app starts with no connection, go offline first, then clear the app and launch it. `clearState` also stops the app: without it, `launchApp` only brings a running app forward ([Resetting state](#resetting-state)).

```yaml
- setNetwork: offline
- clearState
- launchApp
- assertVisible: "No connection"
```

Check a screen in a WebView on iOS this way too. A WebView that is already open keeps its connections, and its requests can still succeed ([Network control limits](/testing/network-control#limits)).

**`tapflow flow run` brings the device back online when a flow ends**, passed or failed, so the next flow does not start offline. If it cannot, the flow's own result stands, but no more flows run on that device. Flows left with no device to run them are counted as not run, and the run exits with code 2, or 1 if a flow failed in the app. When you cancel a run, tapflow asks the device to go back online and exits without waiting for the answer. The MCP server's `run_flow` puts the network back as it was before the flow.

On iOS, `setNetwork: offline` has two requirements:

- The [network extension](/operate/network-extension) is installed on every Mac that runs the flows, CI Macs included.
- The flow launches the app with `launchApp`, before this step or right after it. Only `clearState`, `setOrientation` and `setPosture` can come between. tapflow can take an app offline only if tapflow launched it.

The step ends as an environment failure when one of these is missing, or when the device does not confirm the change on either platform. On iOS, a flow also ends this way when the device comes back online by itself, because what it checked while offline can no longer be trusted.

### Resetting state

`clearState` wipes the app data so every run starts from the same state. It uses `pm clear` on Android and empties the app data container on iOS. The installed binary survives either way, so you can follow `clearState` with `launchApp`.

`tapflow flow run` also resets the device once, before its first flow, unless you pass `--no-reset`, to clear what an earlier run left in the app. Flows after the first are not reset between them. On iOS the reset also covers the keychain and privacy permissions of every app on the simulator. A reset that fails, or an agent or relay too old to reset, is reported, and the run goes on. What each platform resets, and when the build is included, is listed under [`tapflow flow run`](/reference/cli#tapflow-flow-run). `clearState` is still how a flow resets its app between its own steps.

If the app is already running, `launchApp` does not restart it: it brings the app forward on whatever screen it was last on. A flow can then start from a screen an earlier run or a manual test left behind, so a flow that must start from the app's first screen puts `clearState` before `launchApp`. `clearState` stops the app before wiping its data.

To start the app again in the middle of a flow and keep its data, for example to check that a sign-in survives a restart, use `launchApp: { restart: true }`. A `launchApp` with [launch arguments](#launch-arguments) also stops the app and starts it again. `restart` needs a relay and an agent that support it. With an older one the step ends as an environment failure.

```yaml
# uses the top-level appId
- clearState

# names a different bundle
- clearState: com.other.app

# restarts the app, keeping its data
- launchApp: { restart: true }
```

### Launch arguments {#launch-arguments}

`launchApp` can pass arguments to the app it launches. You can turn on a debug option that only a launch argument enables, such as Firebase DebugView, or change an app flag such as a staging server address, without a new build.

```yaml
- launchApp:
    arguments:
      FIRDebugEnabled: true
      apiHost: staging.example.com
      AppleLanguages: [en]
    env:
      API_TOKEN: secret-value
```

| Key | Values | iOS | Android |
|-----|--------|-----|---------|
| `arguments` | string, whole number, `true`/`false`, list of strings | Passed after the bundle id as `-key value`. The app reads them with `UserDefaults` and `ProcessInfo.arguments` | Passed as intent extras. The app has to read them with `getIntent().getExtras()` |
| `env` | string | Set in the app process's environment | Not supported. The step fails if you pass it |

- With arguments or env, the app is stopped and started again even if it is already running, because a running app does not read its launch arguments again.
- On Android a value's type decides the extra's type: a whole number is an int (a long when it does not fit), `true`/`false` a boolean, a list a string array. Quote a number the app reads as a string, as in `port: "8080"`. On iOS every value arrives as a string.
- Fractions are refused, because older Android images have no double extra. Quote a fraction to pass it as a string.
- Write a key without the `-` that iOS adds. A key such as `-FIRDebugEnabled` is refused when the flow loads.
- Run records and failure messages show argument values as they are, and `env` values as `***`. On iOS, pass a value you do not want in those, such as a token, through `env`. The flow file still holds it as written.
- Environment names tapflow depends on are refused: names starting with `DYLD_`, `TAPFLOW_` or `SIMULATOR_`, `HOME`, `TMPDIR` and a few more.
- Third-party SDKs turn on their debug options differently on each platform. Firebase DebugView, for example, turns on with `FIRDebugEnabled: true` on iOS, but on Android no intent extra turns it on: run `adb shell setprop debug.firebase.analytics.app <package>` on the device instead.
- The relay and the agent running the device both need a version that supports launch arguments. If either is older, the step fails rather than launching without them.
- The relay can add [launch defaults](/reference/configuration#launch-defaults) for the app from `tapflow.config.json`. When the step and the defaults set the same key, the step's value is used. In the run record, the keys of the defaults a launch applied follow the step's own options, without their values: `launchApp(apiHost="staging.example.com"; config: FIRDebugEnabled, env API_TOKEN)`.

## Running flows

```sh
tapflow flow run .tapflow/flows/login-smoke.yaml --build 42
```

`--build` takes the ID of a build uploaded to the relay. [`tapflow build upload`](/reference/cli#tapflow-build-upload) uploads one and prints its ID, and [`tapflow build latest`](/reference/cli#tapflow-build-latest) finds the newest one already there. For a CI job that uploads a build and runs flows on it, see [Run flows in CI](/automation/ci). A flow with a `launchApp` step needs a build ID. You can pass several files at once.

```sh
tapflow flow run .tapflow/flows/login.yaml .tapflow/flows/checkout.yaml --build 42
```

Point the run at a device with `--device`, and write a JUnit report with `--junit`. Every option, with its default, is in the [CLI reference](/reference/cli#tapflow-flow-run).

The `launchApp` step names no build and launches the one passed via `--build`. That keeps the build id out of the flow file, so the same flow runs against a fresh build on every CI run.

When the run starts, the runner prints a dashboard link on a `watch this run:` line. Open it to watch, live, the flow driving the device; the watch ends when the run does. In CI the line is not printed (detected from the `CI` environment variable, Jenkins's `JENKINS_URL` or Azure Pipelines' `TF_BUILD`), because the link shows the relay's address and would stay in a public repository's log. A `--parallel` run prints one `watch <device name>:` line per device instead. How the address is chosen, and who can watch, are the same as for the [MCP server](/ai-agents/mcp-server#watch-the-device), with the `--relay` address in place of `TAPFLOW_RELAY_URL`.

### Choosing flows {#choosing-flows}

A flow that does not fit this run is skipped rather than run. There are two cases.

- **A flow for another app**: with `--build` and an API-type token (`view, builds:write`), each flow's `appId` is compared with that build's bundle id. When they differ, the runner prints both ids, as in `– login (skipped: flow is for com.example.app, build 42 is com.example.app.debug)`, and skips the flow. You can pass a directory that mixes several apps' flows, and only the ones for the build run. A flow with no `appId` runs against any build.
- **A flow the tags filter out**: `--include-tags smoke,login` runs only flows that carry at least one of the two. `--exclude-tags flaky` skips flows that carry it, and when the two overlap, `--exclude-tags` wins.

A skipped flow does not count as a failure. The last line counts it separately, as in `1/1 flows passed, 1 skipped`. When no flow runs at all, the run stops with exit code `2` before choosing a device, so a run that tested nothing cannot read as a pass. With an API-type token (`view, builds:write`), a build id the relay does not have stops the run the same way. With another token or none, the relay cannot say whether it has the build, and the run goes on until the install fails. With `--no-install` nothing is installed, so the first `launchApp` step fails instead. A flow with no `launchApp` step then runs against whatever app is on the device, and nothing checks that the build exists.

With no token, or a `view` token, the relay cannot say which app the build is. The runner then skips no flow for its `appId`, and prints an `app check skipped` line when a flow has one. The tags still apply. If you run a flow against a build whose bundle id carries a suffix, such as a debug build (`com.example.app.debug`), set `appId` to that build's bundle id (`com.example.app.debug`). Removing `appId` instead turns off this check for the flow, and a flow with a bare `clearState` needs it.

### Run records {#run-records}

With a token that can write records, the runner records the run on the relay: each flow's pass, fail or skip, why a flow was skipped, its steps, a screenshot of the screen each flow failed on or ended on, the device it ran on and what was reset on it, and the build passed with `--build`. In CI it also records the provider, branch, commit and a link to the CI run. When the relay created the record, the runner prints its id on a `recorded as run` line at the end of the run. Outside CI, or with [`--dashboard-url`](/automation/ci#run-link), a link to the run's dashboard page follows it. The records are on the dashboard's [Flow Runs](/automation/runs) page.

- Recording never changes the result or the exit code. If the relay does not answer or refuses the record, the runner prints one warning line and records nothing more for that run. A screenshot the relay cannot take (for example, one over 5 MB) gets its own warning, and the rest of the run is still recorded. At the end of a run it waits at most 10 seconds for the record to finish sending. Capturing a passed flow's last screen takes one screenshot before the next flow starts, at most 5 seconds.
- While recording, the runner also sends each flow's video. It cuts the device stream it already receives, so a flow never waits on the video being sent. On iOS it asks the agent for an H.264 stream for this, and when the agent is set to send JPEG (`TAPFLOW_IOS_CODEC=jpeg`) no video is kept. If video cannot be sent, the runner prints one warning line and the record carries on. At the end of a run the record is sent first, and video gets what is left of the 10 seconds.
- Recording needs a token with the `builds:write` scope whose owner is not a Viewer. An API-type token works.
- A run without a token, which only a relay on the same machine accepts, is not recorded, and one line says so.
- How long records and videos are kept is in [Recording runs](/automation/runs#recording) on the Flow Runs page.

### Exit codes {#exit-codes}

The exit codes are a contract so CI can tell what happened.

| Code | Meaning |
|------|---------|
| `0` | At least one flow ran, and every flow that ran passed, on a [retry](#retries) or not |
| `1` | At least one product failure, including a run with both product and environment failures. With `--fail-on-flaky`, also a run where a flow passed only on a retry, whatever else failed. |
| `2` | Environment/config error before execution, every failed flow was environmental, or a run with no product failure left flows that no device ran |
| `130` | Cancelled by `SIGINT` (Ctrl+C, or a cancelled GitHub Actions job) |
| `143` | Cancelled by `SIGTERM` (what `kill` sends by default) |

Distinguishing `1` from `2` matters: a product failure (`1`) and an infrastructure problem (`2`) should be handled differently on a CI dashboard. A run with both kinds stays at `1` so an infrastructure blip cannot hide a regression.

A run cancelled while its flows are running leaves its session and, when it is being recorded, marks the record cancelled before it exits. A second signal exits at once.

### When a step fails {#failed-steps}

A failed flow leaves a screenshot from the point of failure in `.tapflow/artifacts/` (`--artifacts` changes it), and with `--junit` each flow is recorded as one `testcase`. A skipped flow is a `testcase` with `<skipped>`.

Under a failed step's message, the runner prints how busy the machine was, as in `host CPU 96% · screen read 4 times, slowest 3.4 s`. The first part is the CPU use of the machine the device runs on, as its agent last reported it (every 5 seconds). The second is how many times that step read the screen, and the slowest read. High CPU use means the machine may have been too busy for the step to finish in time, so run the flow again before looking for a bug in the app. When CPU use is low and a read was slow, the app itself may have stopped responding, because reading the screen waits for the app to answer. The line never changes a flow's result or the exit code. A part that is not known is left out. The [run record](#run-records) keeps the line too.

### Retrying a failed flow {#retries}

A flaky flow fails on one run and passes on the next, with no change to the app. `--retries` runs a failed flow again, so a flaky flow does not fail the CI job and is still reported.

```sh
tapflow flow run .tapflow/flows/*.yaml --build 42 --retries 2
```

```text
▶ Checkout ✗
  tapOn("Pay"): no element matched "Pay" within 10s
  host CPU 96% · screen read 4 times, slowest 3.4 s
  screenshot: .tapflow/artifacts/03-Checkout-failure.jpg
  retry 1 of 2 ✓ flaky (8.2s)

12/12 flows passed, 1 flaky
```

- A flow is retried right after it fails, on the same device, up to the number you give (3 at most), and stops at the first pass. Only a product failure is retried. An environment failure is not, because the device or the relay is likely to fail the next attempt too.
- A flow that passes on a retry counts as passed, and the exit code stays `0`. Add `--fail-on-flaky` to exit with `1` instead, for example on a nightly run where you want to find flaky flows.
- The device is not reset and the build is not installed again before a retry, so the retry starts from the state the failed attempt left. Start the flow with `clearState`, so that every attempt starts with empty app data, and set the orientation with `setOrientation` if the flow turns the device. On iOS, `clearState` leaves keychain items in place, so an app that keeps its sign-in there may still be signed in on the retry.
- When a flow that does not start with `clearState` passes on a retry, the runner prints a warning. Check such a flow before you treat it as flaky: the app may fail only on its first launch after an install, and a retry is no longer a first launch.
- The [run record](#run-records) keeps the steps, the screenshot and the video of the first attempt, because that is the failure to look into. Of each retry it keeps only the result, the duration and the failure message. The run's page in **Flow Runs** lists every attempt, and [`GET /api/v1/runs/:id`](/reference/api#get-api-v1-runs-id) and the `get_run` MCP tool return them.
- In the JUnit report, a flaky flow is a passing `testcase` with a `<flakyFailure>` for each failed attempt. When every attempt failed, the retries follow `<failure>` as `<rerunFailure>`, or `<rerunError>` for one that failed on the environment. These are the elements Maven Surefire writes.

## File location convention

Keep flow files in your app repository under `.tapflow/flows/`. The runner accepts any path, so this is not enforced, but the CI examples and docs default to it.

```text
your-app/
├── .tapflow/
│   ├── flows/
│   │   ├── login-smoke.yaml
│   │   └── checkout.yaml
│   └── import/           ← reports from tapflow flow import
└── ...
```

A JSON Schema for editor autocomplete ships with the `@tapflowio/flow-runner` package at `schema/tapflow-flow.schema.json`.

## Importing Maestro flows {#importing-maestro-flows}

A suite written for Maestro can be converted with [`tapflow flow import`](/reference/cli#tapflow-flow-import) and then kept as tapflow flows. Each Maestro flow gets a report, and a flow file only when every command in it converted.

```sh
tapflow flow import --from maestro .maestro/
```

### What converts {#what-converts}

| Maestro | Becomes |
|---------|---------|
| `launchApp` (with `clearState: true`, `stopApp`, `arguments`) | `launchApp: { restart: true }`, since Maestro stops a running app before it launches it. Right after a `clearState` in the source, which already stops the app, and with `stopApp: false`, it is `launchApp` without `restart`. `clearState: true` becomes a `clearState` before it, and a flow without one [can get one at its start](#import-clear-state). `arguments` are kept. Maestro allows every permission when it launches, and tapflow does not. After `flow run`'s device reset the app asks again on every run, so add a `tapOn` on the prompt's button where the prompt appears, with the button's whole label, such as `tapOn: { label: "Allow While Using App", exact: true }` ([Selectors](#selectors)). On iOS with `--no-reset`, a permission granted in an earlier run is not asked for again. On Android, `clearState` also takes back the permissions. On iOS, a prompt over an app drawn in landscape cannot be selected, so tap its button by a point there ([Tapping a point](#tapping-a-point)). |
| `clearState`, `tapOn`, `longPressOn`, `assertVisible`, `scroll`, `setOrientation: PORTRAIT` | The step of the same name. `longPressOn` holds for 3000 ms, as Maestro does. |
| `inputText` | `inputText`. Text that is a whole `${NAME}` becomes `inputText: { secret: NAME }`, so its value is in neither the flow nor the report. See [Secrets](#secrets). The secret is named after where the value comes from: `--env` or a variable never set keeps its own name, and a value written in an `env` keeps the name it was set under. |
| `openLink` | `openUrl` |
| `setAirplaneMode` | `setNetwork`: `enabled` becomes `offline`, `disabled` becomes `online`. Maestro's command does nothing on iOS, while `setNetwork` takes the simulator offline and needs [the setup for it](#going-offline). A flow that relied on an earlier one to go offline needs its own `setNetwork: offline`, since tapflow goes back online after each flow. |
| `back` | `pressButton: back` |
| `extendedWaitUntil` with `visible` | `assertVisible` with the same `timeout` |
| `scrollUntilVisible` | `scroll` with `until`. The search ends when Maestro's `timeout` (20 s when it is not given) runs out, or sooner, at the end of the list, when three swipes move nothing. tapflow stops at an element whose center it can reach, even when part of it is cut off, where Maestro keeps scrolling until the whole of it is in view. |
| `eraseText` | `pressKey: Backspace`, once per character (50 when no count is given, as in Maestro) |
| `pressKey` | `Enter`, `Backspace` and `Tab` only |
| `swipe` with `direction`, or with `start` and `end` in percentages | `swipe` between the same points |
| `runFlow` with `file`, `env` or `commands` | The subflow's steps, inlined |
| `repeat` with `times` | Its commands, written out that many times (at most 100) |

Other `${NAME}` values are filled in from the flow's `env` or from `--env`. The one expression read is Maestro's default, `${NAME || 'value'}` in an `env` value.

The conversion aims never to let a step pass where Maestro's command would have failed, so some selectors are made stricter and some are not converted. The known exceptions are the timing below, `scrollUntilVisible` stopping at an element that is partly cut off, and `checked: true` on the title or id of a row, which tapflow checks on the switch in that row and Maestro on the title or row itself:

- Every selector waits 17 s, as long as Maestro looks for an element, unless the command gives its own `timeout`, whatever `flow run --timeout` says. Maestro counts that time from the last command that changed the screen, so assertions in a row share it there, while each converted assertion gets its own.
- `text` becomes `label` with `exact: true`. Maestro's text also matches hint text and ignores case, so an element found by its hint or in another case fails on replay. The step's report item says so.
- `id` is copied as written. On Android, tapflow matches an element's full resource ID, such as `com.example.app:id/login`, where Maestro also matches `login`. A converted tap with such an ID fails on replay until the package is added.
- `text` and `id` are read as regular expressions in Maestro, so a pattern converts only when it is literal text. An escaped character such as `\(` is read as the character, and `.` as a dot. Maestro also matches `text` as written, so text with `?`, `(`, `)` or `+` in it and no `\` is matched as written.

### What becomes a gap {#what-becomes-a-gap}

A command that cannot be converted is a gap in the report, with its file, line and source text. A flow with a gap gets no flow file. These are gaps:

- A flow file with no config section, or with one that names neither `appId` nor `url`, subflows included. Maestro refuses to run such a file.
- Commands with no tapflow step, such as `takeScreenshot`, `hideKeyboard`, `toggleAirplaneMode`, `copyTextFrom`, `doubleTapOn` and `retry`, and scripts: `evalScript`, `runScript` and `assertTrue`.
- `repeat` with `while`, `runFlow` with `when`, and `onFlowStart` / `onFlowComplete` hooks.
- `optional: true`, since a tapflow step either runs or fails the flow.
- Selector options with no counterpart: relative position (`below`, `above`, `leftOf`, `rightOf`), hierarchy (`childOf`, `containsChild`, `containsDescendants`), state (`enabled`, `selected`, `focused`, and `checked` anywhere but in `assertVisible` and the `visible` of `extendedWaitUntil`), size (`width`, `height`, `tolerance`), `traits`, `css` and `point`.
- `index`, because Maestro counts matches by screen position and tapflow in tree order, so the same index could tap another element.
- `assertNotVisible`, and `extendedWaitUntil` with `notVisible`. Maestro matches `text` and `id` ignoring case, and text also against hint text, so a narrower match could make these assertions pass while the element is on screen.
- `launchApp` with `clearKeychain` or `permissions`, with `stopApp: false` and `arguments` together, or for another app. `setOrientation` other than `PORTRAIT`. `scrollUntilVisible` with `visibilityPercentage` other than 100, or `centerElement: true`.
- `${...}` that is a JavaScript expression, a variable that is not set, or an `env` key with no value. A `runFlow` file path with `${...}`, which Maestro does not fill either. Typed text that mixes a variable with other text, which cannot be a secret, and one secret name standing for two different values in a flow.
- A flow that would be over 10,000 steps once its `repeat`s are written out.

Options that only change how Maestro waits for or retries something, such as `waitForAnimationToEnd`, `retryTapIfNoChange` and `scrollUntilVisible`'s `speed`, are left out and listed as removed. tapflow reads the screen again until a selector matches, and a tap waits for its element to stop moving. So are options written as their default, such as `optional: false`, a subflow's `name` and `tags`, `jsEngine`, and config keys Maestro keeps without acting on them. A web flow's `url` is a gap.

### Where a converted flow starts {#import-clear-state}

Maestro keeps the app's data between flows unless a flow clears it. When the source does not clear the data before it opens the app, the converted flow gets a `clearState` at its start, so it does not pass or fail on the app data the flow before it left. The report marks that step as added, and the output counts the flows that got one. On iOS, `clearState` leaves keychain items in place, so an app that keeps its sign-in there may still start signed in.

- If a flow builds on what another flow left, such as a sign-in, the converted flow can fail when you run it. Put the sign-in steps in the flow itself, or remove the added `clearState` and pass the flow after the one that signs in, in one `flow run`. Keep `restart: true` on its `launchApp`, so the app still starts again as it does in Maestro.
- No `clearState` is added when the source's first `launchApp` says `clearState: false` or `stopApp: false`, when the flow touches the app before it launches it, or when it never opens the app. The output lists these flows, because what an earlier flow left can change their result.

### The import report {#import-report}

The report is written to `.tapflow/import/`, at the flow file's path with `.report.json` in place of `.yaml` (see [`tapflow flow import`](/reference/cli#tapflow-flow-import)). It lists the source's commands in order: each converted step, each removed command and each gap.

```json
{
  "version": 1,
  "source": { "format": "maestro", "files": ["flows/login.yaml", "flows/common/auth.yaml"] },
  "complete": false,
  "assertions": { "source": 5, "converted": 3 },
  "items": [
    { "kind": "step", "step": { "tapOn": { "id": "login" } },
      "origin": { "file": "flows/login.yaml", "line": 3 } },
    { "kind": "removed", "command": "waitForAnimationToEnd", "reason": "implicit",
      "detail": "tapflow reads the screen again until a selector matches, and a tap waits for its element to stop moving", "origin": { "file": "flows/login.yaml", "line": 5 } },
    { "kind": "gap", "command": "repeat", "reason": "conditional",
      "text": "- repeat:\n    while: …", "detail": "tapflow flows have no loops, so a \"repeat\" with \"while\" cannot be converted",
      "origin": { "file": "flows/common/auth.yaml", "line": 12,
                  "via": [{ "file": "flows/login.yaml", "line": 8 }] } }
  ]
}
```

| Field | Meaning |
|-------|---------|
| `complete` | `true` when no item is a gap. Only then is the flow file written. |
| `clearState` | Where the `clearState` at the start of a complete flow came from: `source` when the source clears the data before it opens the app, `added` when the conversion added it, or `none` when the flow has none. Left out when the report has a gap. |
| `assertions` | `source` is how many assertion commands the source runs, those inside a gap included, counted as the flow would run: once per subflow call and per `repeat` pass, and a conditional body once. `converted` is how many assertion steps the conversion wrote. A conditional body is a gap, so its assertions count in `source` and not in `converted`, and the difference shows what was lost. |
| `items[].kind` | `step` (a converted step, in the flow file's form), `removed` or `gap` |
| `items[].reason` | For a gap: `no-step`, `unsupported-option`, `selector`, `script`, `conditional`, `unresolved-variable` or `unreadable`. For a removed command: `implicit`. |
| `items[].text` | A gap's source, as written |
| `items[].origin` | The file and line. `via` lists the `runFlow` calls that inlined it, outermost first. |

When a report has other gaps, a secret is listed as a gap too (`unresolved-variable`). An AI agent finishes such a flow and replays it with `run_flow`, which takes no secrets, so the AI agent types that value with `type_text`.

When a flow has a gap but an earlier import wrote its flow file, that file is left in place, and the output says `flow run` still replays it.

### Finishing a flow with an AI agent {#import-with-agent}

A flow with gaps can be finished by your own AI agent. With `--agent`, `flow import` runs your AI agent CLI, such as `claude -p`, once for each flow it could not convert. With `--from appium`, `espresso` or `xcuitest`, it runs the AI agent once for each test file instead, with nothing converted first. The AI agent runs the test on a device through the tapflow MCP server and captures it as a flow. tapflow then replays each flow from a reset, with no AI model, and keeps only the flows that pass.

`--device` and `--build` are required, and the AI agent CLI needs the tapflow MCP server configured. The import asks before it starts the runs (`--yes` skips the question), and works on macOS and Linux only. For every option, see [`tapflow flow import`](/reference/cli#tapflow-flow-import).

## Relationship to run_flow

An AI agent can replay a flow with the MCP `run_flow` tool, which uses the same engine as `tapflow flow run`. The steps, selectors and waits behave the same. What differs is the run around them:

| | `tapflow flow run` | `run_flow` |
|---|---|---|
| Device reset before the flow | Yes, unless `--no-reset` | No. Only the flow's own `clearState` |
| Secrets (`inputText: { secret: NAME }`) | Passed with `--secret` | Not taken: a flow that types a secret is refused before its first step |
| Run record on [Flow Runs](/automation/runs) | With a token that can write records ([Recording runs](/automation/runs#recording)) | None |
| Flow file | Any path | A `path` inside the MCP server's working directory, or the YAML inline |

So a flow that passes with `run_flow` can still fail in CI, which starts from a reset device. To run flows in CI, see [Run flows in CI](/automation/ci).

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="running-in-ci" data-moved-to="/automation/ci#running-in-ci"></a>
</div>
