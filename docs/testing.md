---
title: Manual QA
description: "Test a build of your app from a browser, on an iOS simulator or Android emulator your team runs: pick the build in App Center, use it in a QA Session, share what you find, and save your steps as a flow."
---

<a id="dashboard-overview"></a>

# Manual QA {#test-apps}

With Manual QA, anyone on your team can test a build of your app from a browser, not only developers. The app runs on an iOS simulator or Android emulator on a Mac your team set up for tapflow, and you use it with your mouse and keyboard. You install no development tools and need no test device of your own.

## Sign in {#sign-in}

<a id="testing-flow"></a>

To use the dashboard, you need an account. An Admin on your team invites you, and you set up your account from the invite link. [For teammates](/get-started/teammates) walks through it, including the extra step when your team reaches the dashboard through Tailscale.

## Pick a build {#pick-a-build}

[App Center](/testing/app-center) lists your team's builds by app and version, and it is the first page you see after signing in. Find the build you want to test and start a session on it with **Start QA**. Builds can arrive from CI ([Build Distribution](/operate/ci-distribution)), and teammates with the QA, Developer or Admin role can also upload them in App Center.

## Test on a device {#test-on-a-device}

**Start QA** opens a [QA Session](/testing/qa-session). You pick a Mac, then a device, and tapflow installs the build on that device fresh, clearing the app's data. Once the install finishes, you launch the app and use it with your mouse and keyboard ([Device controls](/testing/device-controls)). The toolbar beside the device screen also opens a screen of the app from a URL ([Deep links](/testing/deep-links)), and takes the device offline ([Network control](/testing/network-control)). You also hear the device's sound in your browser ([Audio](/testing/audio)).

One person uses a device at a time. When you leave the session, the device shuts down, so a teammate can use it.

## Share what you find {#share}

When you find a problem, you can leave a [comment](/testing/comments) on the build. Everyone who opens the build sees it, and a comment can carry an image, such as a screenshot. You can also [record the screen](/testing/screenshots-and-recordings). A recording stays on the build for 72 hours, and any teammate can download it.

When testing is done, you can set the build's [review status](/testing/app-center#review-status) so the team knows where the build stands. A teammate with the QA, Developer or Admin role can change it, and a Viewer cannot.

## Save your steps as a flow {#save-as-flow}

With [Flow Capture](/testing/flow-capture), you can save a test you ran in a session as a flow, a UI test in tapflow's YAML format. Before you export it, tapflow verifies the flow in two stages, Match and Verify ([What the replay checks](/testing/flow-capture#what-the-replay-checks)). A flow that fails Verify can still be exported. CI can then replay the flow on every build without an AI model. See [Automation QA](/automation).

## Related {#related}

<a id="pages"></a>

- [App Center](/testing/app-center): finding, uploading and editing builds, merging and splitting apps, review status, and scheduled deletion.
- [QA Session](/testing/qa-session): picking a Mac and a device, leaving and returning to a session, and everything a session offers.
- [Flow Capture](/testing/flow-capture): saving a test you ran in a session as a flow, and what the replay checks.
- [For teammates](/get-started/teammates): accepting an invite, and what each role can do.
- [Automation QA](/automation): replaying flows in CI and reading their results.
- [AI Agent QA](/ai-agents): how an AI agent tests the app by driving a device over MCP.

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="app-center" data-moved-to="/testing/app-center#app-center"></a>
<a id="qa-session" data-moved-to="/testing/qa-session#qa-session"></a>
<a id="mac-resources" data-moved-to="/operate/scaling#mac-resources"></a>
<a id="settings" data-moved-to="/operate/team-and-roles"></a>
<a id="team" data-moved-to="/operate/team-and-roles#team"></a>
<a id="tokens" data-moved-to="/operate/team-and-roles#tokens"></a>
<a id="default" data-moved-to="/get-started/teammates#default"></a>
</div>
