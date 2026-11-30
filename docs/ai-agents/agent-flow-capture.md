---
title: AI Agent Flow Capture
description: Save a test an AI agent ran on a device over MCP as a flow. The MCP server records the AI agent's taps and typing, and capture_flow resets the device as CI does, replays the flow, and returns it only if it passes.
status: experimental
---

# AI Agent Flow Capture

With AI Agent Flow Capture, an AI agent such as Claude Code can save the test it ran on a device as a flow, and CI can then run that flow as a regression test.

Before it returns the flow, tapflow resets the device the way `tapflow flow run` does and replays the flow without an AI model. Only a flow whose replay passes is returned. A pass shows that every step could be done and that the elements the AI agent chose to check appeared. A flow with no expectation checks only that each step could be done, and its header comment says so.

It extends [Flow Capture](/testing/flow-capture), which teammates use in the dashboard, to AI agents working through the [MCP server](/ai-agents/mcp-server).

## How to use {#how-to-use}

Ask your AI agent something like "test the login screen and save that test as a flow". You make the request; the AI agent calls the tools, in the order it learns from `get_testing_guide`. Below is what it does, in order, so you can follow its work and tell it what to change when a call is refused:

```text
connect_device (capture: true) → open a capture
install_app / launch_app       → install and launch the app (a launch is required once while capturing)
query_ui_tree, tap, type_text  → run the test (all recorded)
list_captured_steps            → see the numbered steps and what each may expect
capture_flow                   → reset the device, replay the chosen steps, get the YAML if it passes
```

::: warning Verify resets the device
Before it replays, `capture_flow` resets the device it verifies on. On iOS that resets the keychain, privacy permissions, clipboard and location of every app on the device, which signs other apps out. Have the AI agent use a device whose other apps need not stay signed in ([Limits](#limits)).
:::

### 1. Open a capture {#start}

A capture opens only when the AI agent passes `capture: true` to `connect_device`, and it records that session. The result's `capture.observing` says whether the device reports what a tap by coordinates hit. When it does, such a tap can be saved as a tap on that element rather than on a position ([How steps are named](#how-steps-are-named)); when it does not, `capture.note` says why.

- One MCP server holds one capture. Opening a new one drops the one before, on whatever device it was.
- The AI agent must launch the app at least once while capturing. `launch_app` counts, and so does a `run_flow` whose `launchApp` step ran a `buildId` it was given. Installing alone does not count. Every flow begins by launching the app, so `capture_flow` refuses when no build was launched.

### 2. Run the test {#walk-the-path}

While the capture is open, the MCP server records what the AI agent does on that session:

- A `tap` with `element` is recorded with the selector the AI agent named.
- A `tap` by coordinates is recorded with its point and what the device reported it hit. A `swipe` is recorded with its start and end points.
- Text typed with `type_text`, screens read with `query_ui_tree`, keys, buttons and app launches are recorded. Installs are not.
- The steps of a `run_flow` are recorded as one block of steps the AI agent wrote itself.

While a capture is open, the tools that type work differently on the capture's session, because what is typed may be a password:

- `type_text` does not return the text. It returns three things instead: its length, the field it went into (`into`), and whether that field hides its text (`secure`). `into` is the field's identifier, `(no id)` when the field has none, or `null` when no single field was focused. `type_text` reads the screen itself just before it types to find the field; when that read fails, the result has no `into`.
- `run_flow` does not run a flow with an `inputText` step. Text must be typed with `type_text` so the capture can tell a password from plain text.
- `press_key` and a `run_flow` `pressKey` take only keys that type no character: `Enter`, `Return`, `Backspace`, `Delete`, `Escape`, `Tab`, the arrow keys, `Home`, `End`, `PageUp` and `PageDown`.

### 3. Choose the steps {#choose-steps}

`list_captured_steps` shows the recorded steps numbered from 1. For each step it gives:

- `step`: the form the step takes in the flow
- `origin`: where its name came from
- `fragile`: why it would replay by position rather than by an element
- `expect`: the elements that can be checked after it

An expectation is an element that must be on screen after a step. The replay checks it, which is how the flow proves the step did something. So `expect` offers the elements the step brought on screen, and gives only the number of those already there before it, as `alreadyShown`. When a step brought nothing new, `expect` offers every element on screen instead, each marked `before`. They can still be chosen, but an element that was there before the step proves nothing: a flow whose only expectations are marked `before` counts as having none, and the [header comment](#header-comment) warns about it.

The AI agent then calls `capture_flow` with its choices among those steps and expectations. No argument takes YAML, so every step in the flow is one the AI agent did or the device saw.

| Argument | Meaning |
|---|---|
| `sessionId` | The session to verify on: the capture's, or another device's session of the same platform |
| `name` | The flow's name |
| `from`, `to` | The range of steps to include, by number. All of them when omitted |
| `drop` | Step numbers to leave out |
| `expect` | An element to check after a step: `{ step, candidate }`, a candidate `list_captured_steps` showed |
| `secrets` | A name for a step treated as a secret: `{ step, name }`, such as `APP_PASSWORD` |

### 4. Verify {#verify}

Verify is the replay `capture_flow` runs: it makes the flow from the chosen steps, resets the device the way `tapflow flow run` does before a run ([Flow Capture's reset](/testing/flow-capture#range)), and replays the flow on the same engine as CI. Each call that gets as far as the replay is one try, counted in the header comment. A call refused before the replay, for any reason, is not.

- If the replay passes, the result is `verified: true` with the YAML (`yaml`) and the contents of its header comment (`notes`).
- If it fails, there is no YAML. The result is `verified: false` with:
  - `failedStep`: the failed step's number in `list_captured_steps`. It is absent when the `clearState` or `launchApp` added at the start failed.
  - the failure message and its kind (`failureKind`)
  - `suggestions`, when a tap found nothing: selectors that would have found the element on that screen
- Inputs sent to the device while verifying are not recorded in the capture.
- If the device's tapflow agent is too old to reset the way a run does, only the app's data is cleared before the replay, and the result's `resetNote` says so.

The capture stays after a failure, so the AI agent can try again in one of two ways. It can leave the failed step out and verify again; leaving a step out also drops what it did, so this suits a step the test does not need, such as a stray tap. Or it can run the steps again from launching the app (Verify reset the device), and choose the new steps with `from` and `to`, since the new steps are numbered after the old ones. The header comment records the step as left out after it failed, so whoever reviews the flow sees it.

### 5. Save the flow {#save}

A flow is a UI test written in tapflow's YAML format; the [Flow reference](/automation/flows) describes the format. Save the YAML in your app repository: ask the AI agent to write it, or copy it from its answer. For example, save it as `.tapflow/flows/<name>.yaml`, and add `tapflow flow run` to a CI job ([Run flows in CI](/automation/ci)). The YAML has already passed its replay; to change it, follow [Edit a captured flow](#edit-a-captured-flow) so it is checked again. For a flow with a secret, pass the value with `--secret` when it runs ([Secrets](#secrets)).

## Read the header comment {#header-comment}

The YAML `capture_flow` returns says where it came from and what was left out in a comment at the top, so whoever reviews the file sees that without the AI agent's answer.

```yaml
# Captured from an AI agent's session over MCP, verified on try 1: 8 steps recorded.
# Left out by the agent: #2, #3

name: sign-in
appId: com.example.app
steps:
  - clearState
  - launchApp
  - tapOn:
      id: email
  - inputText: qa@example.com
  - tapOn:
      id: password
  - inputText:
      secret: APP_PASSWORD
  - tapOn:
      id: sign_in
  - assertVisible:
      label: Welcome back
      exact: true
```

| Comment | Meaning |
|---|---|
| `Captured from an AI agent's session over MCP, verified on try N: M steps recorded.` | Which Verify passed, and how many steps were recorded |
| `Outside the range (a–b): ...` | Steps outside the chosen range |
| `Left out by the agent: ...` | Steps the AI agent left out |
| `Left out after they failed in an earlier Verify (dropped-after-verify-failure): ...` | Steps left out after an earlier Verify failed on them |
| `Fragile: #N reason` | A step replayed by its position on the screen rather than an element, and why |
| `Not named by an element whose name holds a typed secret: ...` | A step named another way than by an element showing a secret's value |
| `Left out, a step holding a typed secret: ...` | A step left out because it held a secret's value |
| `The touch was seen to hit another element than the agent named: ...` | The device saw the touch hit another element than the one the AI agent named, and the screen read before it found each of the two alone. An overlay you cannot see may be covering it |
| `Written by the agent (run_flow), not observed: N blocks` | How many blocks of steps the AI agent wrote itself with `run_flow` |
| `Warning: no expectation — the flow checks only that each step could be done` | No expectation: the flow checks only that each step could be done |
| `Warning: N of M steps left out` | Three or more steps, or at least half of the steps that act, were left out |

The comment is for the review. Running the flow ignores it.

The flow starts with a `clearState` of the app. A `launchApp` follows it, added when the chosen steps do not begin with one. The `clearState` makes the flow start from the same state however it is run, since `run_flow` and `tapflow flow run --no-reset` reset nothing. The flow carries the build's bundle ID as `appId`, so a build with another bundle ID skips the flow rather than clearing the wrong app.

## Secrets {#secrets}

Text treated as a secret is not written in the flow file. The flow keeps only an `inputText: { secret: NAME }` step, and you pass the value with `--secret NAME` when you run `tapflow flow run` ([Secrets in the flow reference](/automation/flows#secrets)).

- Name it with `capture_flow`'s `secrets`. Unnamed, it is `PASSWORD` when the field said it hides its text and `SECRET` otherwise. A second one is `PASSWORD_2` or `SECRET_2`, and so on.
- A name starts with a letter or `_` and holds only letters, digits and `_`. One name holds one value, so giving the same name to two steps that typed different values is refused.
- A secret's value is used only for Verify, and is in neither the YAML nor the result the AI agent gets.
- An element that shows a secret's value on screen (a Copy button showing the token just typed, say) is not offered as an expectation and does not name a tap. Such a step is named another way or left out, and the header comment says so.

## Edit a captured flow {#edit-a-captured-flow}

To add what the capture cannot make from taps and typing (`assertNotVisible` for a spinner or error that should be gone, a `timeout` for a slow step), or to repair a flow that failed in CI, the YAML is edited by hand, by you or the AI agent. The AI agent then checks it:

1. The AI agent ends the capture with `connect_device` and `capture: false`. While a capture is open, `run_flow` on the capture's session does not run a step that types text.
2. You or the AI agent edit the YAML.
3. The AI agent replays it twice with `run_flow`. The flow is kept only if both replays pass.

`run_flow` cannot be given secrets, so a flow that types a secret cannot be replayed this way. Capture such a flow again instead of editing it.

## How steps are named {#how-steps-are-named}

A step's name is what the replay finds it by: an element's selector, or a position on the screen. Each step is named by what was known when it was done. Nothing is replayed beforehand to find the names.

1. **A tap on an element** uses the selector the AI agent named. If the device reports the touch hit another element, and the screen read before it finds each of the two exactly once, the selector stays and the header comment says so.
2. **A tap by coordinates** uses the element the device reported it hit, when the screen read just before the tap finds that element exactly once and a tap at its centre would hit it. When no screen was read before the tap, it uses that element without the check.
3. Otherwise, the step uses the element at that point on the screen read just before the tap, unless the device reported the touch on the soft keyboard, a web view or a Flutter view.
4. Failing that, it stays a position on the screen, marked `fragile`. A flow with position steps carries the size of the capture's screen as `viewport` when the device reported it, and a device of another size is refused before the run.

A swipe becomes `scroll { until }`, which replays whatever the distance, when it was straight across the middle of the screen, the screen scrolled with it, and the next tapped element was not on screen before it. A swipe across the list it began in (sideways in a vertical list) and any other swipe stay position steps.

Typed text is written into the flow as it is only when `type_text`'s own read just before typing found one focused field that does not hide its text (`secure: false`). If that read failed, no single field was focused, the field hides its text, the text holds a Tab or a Return, or it holds a value typed as a secret elsewhere in the capture, it is treated as a secret. When the AI agent taps the field before typing, that read finds the focused field, which is what lets plain text stay plain.

## Platform support {#platform-support}

The device reporting what a tap by coordinates hit (observation) needs the relay and the tapflow agents from 0.34. Without it, `connect_device`'s `capture.observing` is `false`, and a tap by coordinates is named by the screen read just before it, or kept as a position.

| | iOS | Android |
|---|---|---|
| Capture and Verify | Supported | Supported |
| Observing taps by coordinates | From when the capture opens. What a tap hit is named only in an app process started after that | Taps sent over the emulator's gRPC path, in the app last installed or launched on that emulator. A touch sent through the adb fallback is not observed |

An iOS app reads its accessibility setting when it starts, so in an app already running before the capture opened, a tap is reported without what it hit. To have those taps named, the AI agent installs the app again, or launches it again with `launch_app` and launch arguments, after opening the capture. A tap that was not observed can still be named by the screen read before it, and Verify starts from a reset device either way.

## Limits {#limits}

- A capture lives only in the MCP server process's memory and is never written to disk or a log. The relay stores none of it either.
- A capture stays while the AI agent holds the device. An hour after `disconnect_device` lets the device go, it is dropped; if the AI agent connects to the same device again within that hour, the hour starts over from the next `disconnect_device`. It is also dropped when a new capture opens, when `capture: false` ends it, or when the MCP server process ends.
- Verify resets the device the way a run does. [Flow Capture's reset](/testing/flow-capture#range) lists what that clears on each platform, and the warning under [How to use](#how-to-use) says what it means for other apps on iOS. It also brings a device taken offline back online and, on iOS, sets the keyboard back to its first language.
- On Android, while observing, an AI agent's tap is lifted only once the device knows what it touched, at most a quarter of a second later. A person's taps, drags and flings are not delayed.
- The steps the capture makes from taps and typing have no `assertNotVisible` and no `timeout`. Steps from a `run_flow` are kept as written, so one the AI agent wrote with them keeps them. Add them elsewhere as in [Edit a captured flow](#edit-a-captured-flow).
- If the app was launched with launch arguments, the flow's `launchApp` does not carry them. `list_captured_steps` says so.

## Troubleshooting {#troubleshooting}

| Symptom | Cause and fix |
|---|---|
| `no capture is open — connect_device with capture: true, then use the device` | No capture is open. None was opened, an hour passed after the device was let go, a new capture or `capture: false` dropped it, or the MCP server restarted. Open a capture and run the test again. |
| `the flow launches the app, and no build was launched while capturing` | The app was not launched while capturing. Launch it with `launch_app`, then verify again. |
| `cannot reset the app of build ... so it was not verified` | The relay could not give the build's bundle ID, so the app could not be reset. A flow that passes without a reset can fail in CI, so it is not verified. Check with `list_builds` that the launched build is still on the relay, then verify again. |
| `the device's reset failed for ..., so the flow was not verified` | Part of the reset failed. Try again, or reboot the device. |
| `verified: false` with `refused: [...]` | A choice does not hold: `bad-range` (the range is outside the list), `out-of-range` (no such step), `failed-block` (a step past where its `run_flow` failed), `no-candidate` (an expectation not offered, or on a step left out), `not-secret` (a name for a step not treated as a secret), `bad-secret-name` (a name that breaks the naming rule), `secret-name-taken` (one name for two values), `nothing-done` (nothing but launching the app). Change that choice and call `capture_flow` again. |
| `run_flow` refuses with `while a capture is open, type with type_text` | Type with `type_text` while capturing. To replay an edited flow, end the capture first with `capture: false`. |
| `press_key` refuses with `while a capture is open, only keys that type no character are pressed` | Type characters with `type_text`. |

## Related {#related}

- [MCP server](/ai-agents/mcp-server): installing it, connecting an AI agent, and the tools
- [Flow Capture](/testing/flow-capture): how a teammate saves their own steps as a flow in the dashboard
- [Flow reference](/automation/flows): the flow file format, `tapflow flow run` and secrets
- [Flow Runs](/automation/runs): the results of flows run in CI
