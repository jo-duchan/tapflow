---
title: AI Agent Flow Capture
description: Save a test that an AI agent ran on a device as a reusable flow. tapflow resets the device, replays the flow without an AI model, and returns it only if it passes.
---

# AI Agent Flow Capture

AI Agent Flow Capture lets you save a test that an AI agent, such as Claude Code, ran on a device as a reusable flow. A flow is a UI test written in tapflow's YAML format ([Flow reference](/automation/flows)). You can run it in CI as a regression test with `tapflow flow run` ([Run flows in CI](/automation/ci)).

tapflow verifies each flow before it returns it. It resets the device the same way as `tapflow flow run`, replays the flow without an AI model, and returns the flow only if the replay passes.

## What the replay checks {#what-the-replay-checks}

<a id="how-steps-are-named"></a>

The replay passes only when both of these hold:

- **Element-based steps find their element.** When the AI agent taps an element that the replay can find again, tapflow saves the tap with that element's selector. During the replay, the step waits for that element, up to 10 seconds by default (`--timeout` in `tapflow flow run`).
- **Each expectation appears.** An expectation is an element that the AI agent chose to check after a step, such as a "Welcome back" title after signing in. tapflow adds each one to the flow as an `assertVisible` step.

tapflow also adds checks of its own, the same way as [Flow Capture](/testing/flow-capture) in the dashboard. Verify replays the flow twice from a reset ([Verify](#verify)), and each tap and long press that changed the screen the same way in both replays gets an expected effect (`expect`): an element it brought, or one it took away, such as an alert closed by its OK button. Later runs fail when the tap no longer changes the screen that way ([Expected effects](/automation/flows#expected-effects)).

The replay does not check:

- **Which element a coordinate-based step touched.** A tap on an element that the replay cannot find again, and a swipe that tapflow cannot turn into a scroll, are saved as screen coordinates. The replay sends them without checking what they hit.
- **What the steps changed, when neither an expectation nor an expected effect shows it.** If a flow has neither, or every expectation was already on screen before its step, the replay does not confirm what the steps changed. The flow then carries a warning ([Read the header comment](#header-comment)).

## How to use {#how-to-use}

::: warning Verification resets the device
Before the replay, tapflow resets the device it verifies on, usually the device the test ran on. On iOS, the reset clears the keychain, privacy permissions, clipboard and simulated location of every app on the device, so other apps can be signed out. Have the AI agent use a device whose other apps do not need to stay signed in.
:::

Ask your AI agent to run the test and save it as a flow in the same request, and name what should be on screen when the test succeeds. For example:

> Test signing in, check that the Welcome back title appears, and save the test as a flow.

Asking in the same request matters because the MCP server records only what the AI agent does after it opens a capture. Naming the result lets the AI agent pick it as an expectation, which the flow then checks. The AI agent then works in this order and gives you the flow as YAML:

```text
connect_device (capture: true) → open a capture
install_app / launch_app       → install and launch the app (a launch is required once while capturing)
query_ui_tree, tap, type_text  → run the test (taps, typing and launches become steps)
list_captured_steps            → see the numbered steps and the expectations each step offers
capture_flow                   → reset the device, replay the chosen steps, get the YAML if it passes
```

### 1. Open a capture {#start}

The AI agent opens a capture by passing `capture: true` to `connect_device`. From then on, the MCP server records what the AI agent does on that device.

- Each MCP server holds only one capture at a time. When the AI agent opens a new capture, the MCP server discards the previous one, on any device.
- A flow launches the app before its first test step, so the AI agent must launch the app at least once while capturing, with `launch_app` or with a `run_flow` that launches a build by `buildId`. Installing the app is not enough.
- To run the test from the same state as Verify, the AI agent can add `reset: true` and a `buildId` to `capture: true`. tapflow then resets the device the same way as Verify, installs that build, and opens the capture. The AI agent still launches the app with `launch_app`. If the reset or the install fails, no capture opens, and a capture that was already open stays open. A device that is shut down must be booted with `boot_device` first. On iOS this reset clears the keychain and permission grants of every app on the device, other people's too, so the MCP server tells the AI agent to use it only for a flow you asked for.

### 2. Run the test {#walk-the-path}

The AI agent runs the test as it would without a capture. The MCP server records taps, swipes, typing, keys, buttons, app launches, network switches and the steps of each flow that the AI agent runs with `run_flow`, but not installs.

When the AI agent takes the device offline or online with `set_network`, the flow gets a [`setNetwork`](/automation/flows#going-offline) step. If the device was already offline where the chosen range starts, the flow takes it offline there too.

On the capture's device, the AI agent types text with `type_text`, after tapping the field. The MCP server refuses `press_key` with a key that types a character, and a whole `run_flow` that types text or presses such a key. Tapping the field first matters because typed text stays as plain text in the flow only when the focused field reports that it is not a secure text field ([Secrets](#secrets)).

A capture records what the AI agent did, so on its own it makes no check of a field's value (`assertField`) and no `assertNotVisible` step (for an element that should be gone, such as a spinner), and gives no step its own `timeout`. The MCP server's guidance tells the AI agent to add these while it captures. The AI agent reads the screen, then runs the step with `run_flow`. The capture records that step like any other, so Verify replays it. If the step fails in that `run_flow`, the guidance tells the AI agent to leave it out of the flow and say why.

### 3. Choose the steps {#choose-steps}

The AI agent chooses which recorded steps go into the flow. It lists them with `list_captured_steps`, picks a range, and leaves out the steps that the test does not need. It also picks expectations and names the secrets ([Secrets](#secrets)). `capture_flow` takes step and expectation numbers, not YAML, so the flow holds only actions that the AI agent ran on the device.

For each step, `list_captured_steps` offers the elements that appeared after the step as expectations. If no new element appeared after the step, it offers every element on screen, each marked `before`. Such an element was already there before the step, so it does not show that the step did anything ([What the replay checks](#what-the-replay-checks)).

### 4. Verify {#verify}

`capture_flow` makes the flow from the chosen steps and verifies it. It resets the device the same way as `tapflow flow run` ([Flow Capture's reset](/testing/flow-capture#range)), then replays the flow on the same engine as CI. If the replay passes, the AI agent gets the YAML. The YAML gives each tapped element a selector the same way as [Flow Capture](/testing/flow-capture) in the dashboard, on the screen of the reset device. If the AI agent tapped by `text`, that selector is usually the same one. If it tapped by an identifier or a label, the selector usually differs. tapflow then resets the device and replays the flow once more, with the new selectors when they differ, before it returns the YAML. Both replays watch what each tap and long press changes, and what both saw becomes that step's expected effect. If the second replay fails, the YAML keeps the AI agent's selectors, the expected effects of the touches from the failed step on come from the first replay alone, and the result says so. Watching adds several seconds to each touch in each replay, more on Android, where each screen read takes a few seconds. Steps of a `run_flow` that the AI agent ran keep the selectors it wrote. If the first replay fails, the AI agent gets the number of the failed step and the reason. The [watch page](/ai-agents/mcp-server#watch-the-device) of the device the replay runs on lists the reset and then each step of the replay as it starts, under a Verify row with the result. A passing Verify row also offers the YAML to copy or download while the page is open. If the replay runs on another device, the capture device's watch page shows the Verify row and its result too, without the steps.

A tap that turned a switch or checkbox on or off is written as `turnOn` or `turnOff` when the UI trees read just before and after the tap show the change and the switch is the element the AI agent chose, or is inside or around it ([Switches and checkboxes](/automation/flows#switches-and-checkboxes)). This needs a tapflow agent at 0.38 or later, and the `tapflow` your CI uses must support these steps.

The reset also brings a device back online if [network control](/testing/network-control) took it offline. On iOS, it also sets the keyboard back to its first language. If the tapflow agent that runs the device is too old for the full reset, tapflow clears only the app's data before the replay, and the result of `capture_flow` notes that only the app's data was cleared. Update the tapflow agent to get the full reset.

The verification runs on the device of the session that the AI agent passes to `capture_flow`, usually the capture's device. The AI agent can pass a session on another device of the same platform instead, and that device is the one reset. If both devices report their screen size and the sizes differ, a flow with coordinate-based steps is refused before its first step.

After a failure, the capture stays open, and the AI agent can try again in two ways:

- Leave the failed step out and verify again. The flow then no longer does what that step did, so this way suits a step that the test does not need, such as a stray tap. The header comment lists the step as left out after it failed.
- Run the steps again in the same capture, starting from launching the app, because the verification reset the device. Then choose the new steps.

### 5. Save the flow {#save}

Save the YAML in your app repository, under `.tapflow/flows/` ([File location convention](/automation/flows#file-location-convention)). You can ask the AI agent to write the file, or copy the YAML from its answer. Then add `tapflow flow run` to a CI job ([Run flows in CI](/automation/ci)). For a flow with a secret, pass the value with `--secret` when you run it ([Secrets](#secrets)).

The saved flow has already passed the replay. To change it, follow [Edit a captured flow](#edit-a-captured-flow), so that the edited flow is replayed again before you keep it.

The flow starts by clearing the app's data (`clearState`) and launching the app, so every run starts with an empty app data container. On iOS, `clearState` leaves the app's keychain items. `tapflow flow run` clears them too, with its device reset. `run_flow` does not. The flow also carries the build's bundle ID as `appId`. When you run the flow against a build with another bundle ID, `tapflow flow run` skips it and prints it as skipped, and `run_flow` with a `buildId` refuses it.

## Read the header comment {#header-comment}

The comment at the top of the YAML says how the flow was made and which steps were left out. A reviewer can read it in the file, without the AI agent's answer.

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
  - tapOn: Sign in
  - assertVisible:
      label: Welcome back
      exact: true
```

| Comment | Meaning |
|---|---|
| `Captured from an AI agent's session over MCP, verified on try N: M steps recorded.` | The verification passed on try N, and the capture recorded M steps |
| `Outside the range (a–b): ...` | Steps outside the chosen range |
| `Left out by the agent: ...` | Steps the AI agent left out |
| `Left out after they failed in an earlier Verify (dropped-after-verify-failure): ...` | Steps that the AI agent left out after an earlier verification failed on them |
| `Fragile: #N reason` | A tap or swipe that the capture saved as screen coordinates, and why it could not be saved with an element. `state-name` is a `turnOn` or `turnOff` on a switch that tapflow can find only by a name that says its state, so a run that starts in the other state does not find it. Coordinate-based steps that the AI agent wrote in a `run_flow` are not listed |
| `Not named by an element whose name holds a typed secret: ...` | A tap whose target tapflow found another way, because its element shows a secret's value |
| `Left out, a step holding a typed secret: ...` | A step that tapflow left out because it contains a secret's value |
| `The touch was seen to hit another element than the agent named: ...` | The device saw the touch hit another element than the one the AI agent targeted, and the UI tree read before the tap had found each of the two elements alone. The flow keeps the AI agent's target. A hidden overlay may cover it. |
| `Written by the agent (run_flow), not observed: N blocks` | The number of step blocks that the AI agent wrote itself and ran with `run_flow` |
| `Warning: no expectation — the flow checks only that each step could be done` | The flow has no expectation and no expected effect, or only expectations that were on screen before their step. The replay does not confirm what the steps changed |
| `Warning: N of M steps left out` | The AI agent left out N steps with `drop`. The warning appears when N is three or more, or at least half of the recorded actions. Steps outside the range are not counted |

The comment is for reviewers. `tapflow flow run` and `run_flow` ignore it.

## Secrets {#secrets}

tapflow does not write a secret's value in the flow file. The flow keeps only an `inputText: { secret: NAME }` step. You pass the value with `--secret NAME` when you run `tapflow flow run` ([Secrets in the flow reference](/automation/flows#secrets)).

- Typed text stays as plain text in the flow only when the focused field reports that it is not a secure text field. In every other case, including a field that reports nothing, the text is a secret. Text that contains a Tab, a Return, or a value typed as a secret elsewhere in the capture is also a secret.
- The AI agent names a secret with the `secrets` argument of `capture_flow`. A secret without a name is `PASSWORD` if it was typed into a secure text field, and `SECRET` otherwise. The second secret is `PASSWORD_2` or `SECRET_2`, and so on.
- A name starts with an English letter or `_` and contains only English letters, digits and `_`. One name holds one value. So `capture_flow` refuses the same name for two steps that typed different values.
- A secret's value is used only for the verification. It appears in neither the YAML nor the result that the AI agent gets.
- An element that shows a secret's value is never used as an expectation or to find the target of a tap. An example is a Copy button that shows the token that the AI agent just typed. tapflow finds such a tap's target another way, possibly by screen coordinates, or leaves the step out, and the header comment lists the step.

## Edit a captured flow {#edit-a-captured-flow}

Edit the YAML, yourself or through the AI agent, to repair a flow, for example one that failed in CI. A check that a capture does not make on its own, such as `assertField`, is added while capturing instead ([Run the test](#walk-the-path)).

After an edit, check the flow before you keep it. For a flow that types no secret, ask the AI agent to check the edited flow. The MCP server's guidance tells it to:

1. End the capture by passing `capture: false` to `connect_device`. While a capture is open, the MCP server refuses a `run_flow` that types text on the capture's device.
2. Replay the flow twice with `run_flow`, to catch a flaky step, and keep the flow only if both replays pass.

If the flow types a secret, the AI agent cannot check your edit, because it checks with `run_flow` and `run_flow` does not take secrets. Check the edited flow yourself with `tapflow flow run` and `--secret`, or capture the test again.

## Platform support {#platform-support}

Capture and verification work on iOS and Android. With the relay and the tapflow agents at 0.34 or later, the device also reports which element a tap by coordinates hit. tapflow then saves more taps as element-based steps and fewer as coordinate-based steps. With older versions, tapflow finds such a tap's element in the UI tree that the AI agent read just before the tap, or keeps the coordinates.

| | iOS | Android |
|---|---|---|
| Capture and verification | Supported | Supported |
| Which element a tap by coordinates hit (0.34 or later) | Reported in an app that started after the capture opened | Reported in the app that was last installed or launched on the emulator, for touches sent over the emulator's gRPC channel |

On iOS, the AI agent launches the app after it opens the capture. An iOS app reads its accessibility setting when it starts, so an app that was already running cannot report which element a tap hit. The AI agent can install the app again, or launch it again with `launch_app` and launch arguments. Without the report, tapflow finds the tap's element in the UI tree read before the tap, or keeps the coordinates.

## Limits {#limits}

- A capture exists only in the memory of the MCP server process. The MCP server never writes it to disk or to a log, and the relay does not store it.
- A capture stays while the AI agent is connected to the device. The MCP server discards the capture one hour after `disconnect_device`. If the AI agent connects to the same device again within that hour, the hour starts again at the next `disconnect_device`. The MCP server also discards the capture when a new capture opens, when `capture: false` ends it, or when the MCP server process ends.
- A capture does not make `assertField` or `assertNotVisible` steps or per-step timeouts on its own. The MCP server's guidance tells the AI agent to add them with `run_flow` while it captures ([Run the test](#walk-the-path)).
- If the AI agent launched the app with launch arguments, the flow's `launchApp` does not include them. `list_captured_steps` shows a note about this.

## Troubleshooting {#troubleshooting}

| Symptom | Cause and fix |
|---|---|
| `no capture is open — connect_device with capture: true, then use the device` | No capture is open. Either the AI agent did not open one, or the MCP server discarded it ([Limits](#limits)). Open a capture and run the test again. |
| `the flow launches the app, and no build was launched while capturing` | The AI agent did not launch the app while capturing. Launch it with `launch_app`, then verify again. |
| `cannot reset the app of build ... so it was not verified` | The relay could not find the build or its bundle ID, so tapflow could not reset the app. A flow that passes without a reset can fail in CI, so tapflow does not verify it. Check with `list_builds` that the launched build is still on the relay, then verify again. |
| `the device's reset failed for ..., so the flow was not verified` | Part of the reset failed. Try again, or reboot the device. |
| `verified: false` with `refused: [...]` | One of the AI agent's choices is invalid. Each code is listed below the table. Change that choice and call `capture_flow` again. |
| `run_flow` refuses with `while a capture is open, type with type_text` | Type with `type_text` while capturing. To replay an edited flow, end the capture first with `capture: false`. |
| `press_key` or `run_flow` refuses with `while a capture is open, only keys that type no character are pressed` | Type characters with `type_text`. |

Refusal codes:

- `bad-range`: the range is outside the list of steps, or `from` is after `to`.
- `out-of-range`: no step has that number.
- `failed-block`: the step is at or after the point where its `run_flow` failed.
- `no-candidate`: the step's list of expectations has no such number, or the step was left out.
- `not-secret`: a name for a step that is not a secret, or for a number outside the list.
- `bad-secret-name`: the name breaks the naming rule ([Secrets](#secrets)).
- `secret-name-taken`: one name for two different values.
- `nothing-done`: the flow does nothing but launch the app.

## Related {#related}

- [MCP server](/ai-agents/mcp-server): installing it, connecting an AI agent, and the tools
- [Flow Capture](/testing/flow-capture): how a teammate saves their own steps as a flow in the dashboard
- [Flow reference](/automation/flows): the flow file structure, running flows, and secrets
- [Flow Runs](/automation/runs): the results and statuses of flow runs, and the run records
