// What an agent is told about using tapflow, and how to test with it. Two texts with two costs:
//
// - `INSTRUCTIONS` is the MCP server `instructions` field. Clients that honour it put it in the system prompt of
//   every session, whether or not the session tests anything, so it is short and holds only what goes wrong
//   when an agent does not know it. Claude Code cuts it at 4,096 characters and Codex reads the first 512 as the
//   namespace's description, so the rules that matter most come first. It does not repeat the tool
//   descriptions (the spec asks servers not to).
// - `TESTING_GUIDE` is returned by the `get_testing_guide` tool, so it costs nothing until an agent asks for it.
//   It recommends only what these tools can do: an untestable case is reported as untested, never described.
// - `FLOWS_GUIDE` is returned with `topic: "flows"`: capturing, editing and replaying a flow, and the steps a flow
//   has. A session asked for no flow never needs it, and the testing guide, at its size bound, keeps only the rule that
//   must be known before (a capture resets the device) and where to look (2026-12-19).
// - `MIGRATION_GUIDE` is returned by `get_testing_guide` with `topic: "migration"`. Moving another tool's tests into
//   flows is a different task from testing a feature, so a session that tests pays nothing for it, and the testing
//   guide, at its size bound, has no room for it. It comes from two agents migrating real suites on 2026-12-18
//   (#1095): the language and the restart are where they went wrong, the rest is what they did right unprompted.
//
// All four are held to a size in `__tests__/guide.test.ts`, and every tool they name must be registered.

export const INSTRUCTIONS = `tapflow drives iOS simulators and Android emulators on your team's Macs, which people also use by hand.
- Before testing a feature or screen, call get_testing_guide once: what to cover, what these tools cannot test, and how to report.
- When you are done, call disconnect_device. A session you keep holds the device away from everyone else.
- Read the screen with query_ui_tree, not screenshot. It is far cheaper and gives ids, labels, enabled state and frames. Take a screenshot only for something visual (keyboard covering a field, clipped text, a system dialog missing from the tree), as evidence, or once per device to learn the pixel size swipe and a point tap need. Tap a listed element with tap's element, not its frame centre, which a tab bar or sheet can cover.

Session: list_devices, connect_device (give the person the watchUrl), boot_device if the device is off, install_app, launch_app. After launch_app or any navigation, read the tree again until the screen you expect is there; never tap a screen you have not just read.

When something refuses or is unsure:
- boot_device refused because the Mac is busy (another boot, low memory, at capacity): people's sessions come first. Wait as the message says and retry; it is not a broken device.
- An input reported as "could not confirm" may still have landed. Read the tree before repeating it, or it may happen twice.
- A failure caused by the device, the session or the relay is an environment problem, not an app bug. Report it as blocked.

Video, if asked: start_recording, do the steps, stop_recording for an MP4 link (iOS needs boot_device with acceptH264: true first).

Flows, if asked: capture a verified path (connect_device with capture: true, then capture_flow, which returns it once a replay from a reset passes). Add a check capture cannot record with run_flow while capturing; edit YAML only to repair a flow, and keep it only if run_flow passes it twice. run_flow resets nothing beyond the flow's own clearState.

Report only what you ran and observed. A case you did not run is untested, not passed.`

export const TESTING_GUIDE = `# Testing a mobile screen with tapflow

Goal: find real defects in the requested feature and prove each with evidence. Leave a replayable flow only when the person asks for one. Report only what you observed.

## 1. Before tapping
- Map the screen from query_ui_tree: its inputs, buttons and text. Plan the cases below, then run them.
- After every action, read the tree again. Never tap by coordinates on a screen you have not just read.

## 2. Cases, in this order
**Happy path**
- Complete the main task with valid input. Check the outcome screen, and that the data shows where it should (list, detail, after leaving and returning).
- Try the other trigger: press_key Enter instead of the button.

**Inputs** (each field)
- Empty, spaces only, leading/trailing spaces.
- Too long, too short, exactly at a visible limit.
- Wrong format (bad email, letters in a number field), 0, negative, decimal.
- Special characters (' " < > &), accented, CJK and emoji.
- A required field missing; fields that disagree (password and confirmation).
- Expect: an error that names the problem, near the field, gone once fixed. Submit stays disabled (enabled: false) or is rejected, never accepted.

**States**
- First run: run_flow with clearState then launchApp.
- Returning: press_button home, then launch_app. The screen and typed input should survive.
- Empty list or no data. A loading state must resolve: read the tree a few times; a spinner that never ends or a blank screen is a finding.
- Submit twice quickly: look for a duplicate result or two navigations.

**Navigation**
- Back from every screen: press_button back on Android; the on-screen back button or a swipe from the left edge on iOS. Back after a successful submit must not reopen a stale form.
- Scroll to the end of long content. Open each modal and dismiss it.
- Deep link to the screen, signed in and out, with run_flow openUrl.

**Lifecycle**
- Leave mid-input (press_button home or lock) and return.
- Android: press_button recent_apps and come back.
- A permission dialog: try allow, and deny where you can. clearState resets permissions on Android but not on iOS, so on iOS an already answered dialog will not come back; report deny as untested there. The app must keep working or say what is missing. Confirm the dialog with a screenshot; it may not be in the tree.

**Layout and accessibility**
- With the keyboard up, are the focused field and the submit button visible? Screenshot.
- Every button and input has a meaningful label or placeholder. An icon button with an empty or file-name label is a finding. Key controls without an identifier make flows fragile: note them.
- Overlapping or clipped text: report only when clearly visible.

## 3. Not testable here: list, never attempt
Rotation, dark mode, font size, locale and RTL, network throttling, push notifications, calls, location, paste and autofill, long-press, multi-touch, granting or revoking permissions outside the app, performance, contrast, screen-reader order. If the feature depends on one, write "untested: <item> (no tool)". Never describe how it behaves.

Network loss is testable: set_network with offline: true, check, then put it back as connect_device found it. On iOS a WebView already open keeps its connections: go offline, then run_flow clearState and launchApp, since launch_app only brings a running app forward. To cut a request off midway, run_flow the tap and setNetwork: offline together: between two calls it may finish. A flow undoes its own switch unless the result says networkNotRestored.

## 4. Before calling something a bug
- Read the tree again after the action. A missing element may still be loading: check a few times first.
- Reproduce it once more from a clean state (clearState, launchApp). Seen once is "intermittent", not confirmed.
- Did your tap land? If the screen did not change, the miss may be yours, not the app's.
- Device, session, relay, a build not installed, missing test data: that is "blocked", not a bug.
- Without a spec, judge by the app's own consistency and platform conventions, and say so. Design opinions are suggestions, not defects.

## 5. Flows, when asked
- Only if the person asked for a flow. capture_flow resets the device, and on iOS that clears the keychain and permissions of every app on it, including apps other people use. Before you open a capture (connect_device with capture: true) or edit a flow, call get_testing_guide with topic flows: how to capture, what to edit, and the steps.
- For a failed CI run, list_runs then get_run: it separates app failures from environment ones and suggests selectors. A high load.hostCpuPercent on the failed step means its machine may have been too busy: replay the flow before editing it. A low one with a slow read (slowestReadMs) can be the app hanging. A flaky flow failed, then passed on a retry: its steps and screenshot are the failed attempt's.

## 6. Report
One block per finding:

[BUG|A11Y|INTERMITTENT] <title> (severity: high|medium|low)
Steps: 1. ... 2. ... (from launch, with the exact text typed)
Expected: ...
Actual: ... (quote labels from the tree)
Evidence: tree excerpt, or the screenshot at step N
Reproduced: 2/2 from a clean state

Then: Passed (only cases you ran and checked, one line each), Untested (and why), Blocked (environment), Flows (each flow with its replay result: "verified by capture_flow", or "passed 2/2" for one you edited, and the secrets it needs).

Topics (get_testing_guide topic): flows, to capture, edit and replay a flow; migration, to move another tool's tests into flows.`



export const FLOWS_GUIDE = `# Flows: capture, edit, replay

A flow replays the same steps and checks with no model, in CI (tapflow flow run) or with run_flow. Make one only when the person asks: capture_flow resets the device, and on iOS that clears the keychain and permissions of every app on it, including apps other people use.
- Capture it: connect_device with capture: true before you walk the path, launch_app, do it with tap (by element text) and type_text, then list_captured_steps and capture_flow. Choose the range, leave out stray steps, and expect what a step brought (each step lists only that; when it brought nothing new, all are listed warned "before", and they prove nothing). Name each password with capture_flow secrets. capture_flow resets the device as CI does and returns the YAML only after it replays passing: keep it as returned. If it refuses or a step fails, leave that step out or capture the path again; never write the flow instead. A password typed there stays a secret; type_text answers only the field and the length.
- One flow per scenario: the happy path, and one per important negative case.
- Add a check a capture cannot record (assertField, assertNotVisible for what should be gone, an assertVisible with a timeout after a slow step) while capturing: read the screen, then run it with run_flow, without buildId so the app is not reinstalled. It is recorded there and capture_flow replays it; if it failed, drop it and say why. Edit YAML only to repair a flow (a failed CI run). A flow is one mapping: name, appId, steps (a list) — not Maestro's appId, ---, list. Selectors: id, then exact label, then { role, index }; never coordinates. { text, timeout } is the bare string: an id first, then a label, then part of one; a value takes { label, exact: true }; keep a tapOn's at (where in it to touch). Wait with assertVisible, never a pause. End the capture first (connect_device with capture: false), then replay an edited flow twice with run_flow and keep it only if both pass; run_flow takes no secrets, so capture a flow that types one again rather than edit it. If it fails, fix the selector or the wait, or report the instability. Never loosen an assertion to make it pass.

## Steps
clearState, launchApp (the build the run names; { restart: true } stops it first, keeping its data), tapOn, turnOn/turnOff, longPressOn, inputText, pressKey, imeAction (the field's action key), swipe, scroll (or scroll: { until: <selector> }), openUrl, pressButton, pinch, setOrientation, setPosture, setNetwork: offline|online. Checks: assertVisible (checked: true or false for a switch), assertNotVisible (a selector can carry a timeout, in seconds; Maestro's is ms), and assertField.
- assertField checks the focused field's value: assertField: "text", or { value, exact: false, id }. It proves something where the app changes or fills a field (formatting, autocapitalization, a default). A value you just typed proves only that typing worked. A password field cannot be checked: it fails.`

export const MIGRATION_GUIDE = `# Migrating tests from another tool

For a \`tapflow flow import\` report with gaps, or tests written for Appium, Espresso or XCUITest. Read get_testing_guide topic flows first.
- Walk each test on the device and capture it. Never write a flow from the source alone: only capture_flow proves it.
- Labels follow the device's language: capture in the language CI runs, and say which.
- A flow has no branches or loops. For something the source does only if it appears (a popup, optional, when): if it does not appear after a reset, leave it out and tell the person the flow fails if it ever does. A loop becomes the steps it took on this device, each followed by a check of the screen it led to.
- To start a test, or start one over: connect_device with capture: true, reset: true and buildId, which drops the open capture, resets the device as Verify will (on iOS every app's keychain and permission grants too, which clearState keeps) and installs the build, then launch_app. launch_app alone does not restart a running app.
- Carry a source check of a text field's value over as assertField, and one that something is gone as assertNotVisible: run_flow it while capturing. Add none only because you typed. A password field cannot be checked: say so.
- Name a password's secret (letters, digits, _) after the environment variable the source reads it from; otherwise pick a name and tell the person to set it.
- Report every source test and assertion you could not carry over, and why.`
