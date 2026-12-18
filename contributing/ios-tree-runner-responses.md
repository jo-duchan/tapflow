---
type: reference
topics: [ios, ui-tree, xctest, measurement]
status: stable
updated: 2026-12-18
related: [simkit-internals, ios-orientation-sources]
---

# What the iOS tree runner returns, per app state

> Read this before changing `validateTreeBody` (`packages/ios-agent/src/xcuiTree.ts`) or the frame check after
> it in `XCUITreeReader.ts`, or before treating a
> `/tree` body shape as one that "cannot happen" or "does happen". The bodies themselves are committed as
> fixtures in `packages/ios-agent/src/__fixtures__/xcui-tree/`, and both test files fail if one is added
> without being classified.

The tree runner answers `GET /tree?bundleId=<id>` with `XCUIApplication.debugDescription` for that app.
That text is not a stable API, and #432 assumed it could describe the wrong app, or a stub with `pid: 0`,
in a way that parses to an empty screen. #1440 added a guard against that. Before it was merged, every app
state the agent meets was captured on two Xcode versions, to see which of those shapes actually occur.

## How the captures were made

- Xcode 26.6 with iOS 26.5, and Xcode 27.1 with iOS 27.0, both on an iPhone 17 Pro simulator.
- Each body is the raw response, unedited, including the `TAPFLOW_INTERFACE_ORIENTATION` line the runner
  puts first.
- The apps:
  - `dev.tapflow.does-not-exist` for not installed;
  - `org.wdiodemoapp` (the WebdriverIO demo app, 2.2.0) for not running, background, the two launch
    moments and running;
  - `dev.tapflow.empty`, an app with one view and nothing in it, for the empty screen.

## What each state returns

| State | File suffix | Body | Guard verdict |
|---|---|---|---|
| Not installed | `not-installed` | `Query chain:` and one `Find:` line, nothing else | `not-running` |
| Not running | `not-running` | same | `not-running` |
| In the background | `background` | same, character for character | `not-running` |
| First read after `simctl launch` | `launching-not-found` | same | `not-running` |
| Launching, splash only | `launching-splash` | `Element subtree:` with a positive `pid`, a `Window`, the splash `Image`; `Output:` names the same app | accepted |
| Running, empty screen | `empty-screen` | subtree with a `Window` and three empty `Other` nodes | accepted |
| Running | `running` | full subtree | accepted |

Every rejected state comes out as the same message to the caller: the screen is "not readable yet". That
error is also what flow-runner's `launchApp` waits on while an app starts, through the `launching-not-found`
row. If the rejected rows parsed to an empty tree instead, every launch would read as ready at once.

## What never appeared

None of these came up in any state on either version:

- a root `Application` with `pid: 0`;
- an `Output:` block that is empty or has `pid: 0`;
- a `Find:` line naming a bundle other than the one asked for;
- a `Window` with zero size, or a subtree with no frames.

So #432's premise does not reproduce on Xcode 26.6 or 27.1. The guard still rejects each of these, but
only on that evidence. The first three are `validateTreeBody`'s. The last is `XCUITreeReader`'s, which refuses
a tree whose `Window` nodes are all zero-size, or that has no positive frame to take a screen size from. A
zero-size `Window` beside a positive one is accepted. The guard defends against shapes nobody has seen, and
a test built from a synthetic body is the only thing that exercises them.

## Why an unrecognized format is accepted with a warning

A body that matches none of the expected lines (a missing `Query chain:`, a root line in an unfamiliar
form, a `Find:` or `Output:` worded differently) is logged and accepted, unless another section is evidence
of an invalid response, such as a root `Application` with `pid: 0`. When there is no `Window` node at
all, the largest frame becomes the screen size. Rejecting instead would mean that a wording change in the
next Xcode breaks every iOS tree read and every `launchApp` readiness poll at once. A warning in the agent
log is the cheaper failure.

## Other things the captures show

- **Background and not running cannot be told apart.** The bodies are identical, so no rule in the guard
  can separate them. A message that says which of the two happened would need another source.
- **A read during launch can return frames that have not settled.** On Xcode 26.6 the splash `Window`
  read `{{1.6, 2.0}, {400.2, 870.1}}` rather than `{{0.0, 0.0}, {402.0, 874.0}}`, and the nodes under it
  were offset the same way, most likely mid launch animation. The guard accepts it, because the size is
  positive. Xcode 27.1 gave the full size. Only one read was captured, so how long such frames last is
  not measured.
- **The two versions differ in two places only.** Besides that splash frame, two nodes of the running app
  that 26.6 reports as `Other` come back as `Toolbar` (with identifier and label `Toolbar`) on 27.1.

## Capturing a new Xcode

1. Boot a simulator on the new Xcode and let the agent start the runner. The runner prints
   `TAPFLOW_TREE_READY port=<n>` when it is up.
2. For each state above, save `curl -s "http://localhost:<n>/tree?bundleId=<id>"` unedited as
   `<prefix>-<state>.txt` in `packages/ios-agent/src/__fixtures__/xcui-tree/`, with the same apps. The
   existing prefixes are `xcode26.6` and `xcode27` (for 27.1).
3. Add the prefix to `XCODE_VERSIONS` in `xcuiTree.test.ts` and `XCUITreeReader.test.ts`. The
   "covers every captured fixture" tests fail until every file is listed as rejected or accepted.
4. If a body takes a shape this page does not describe, update the table, and put the conditions of the
   capture in the commit message.
