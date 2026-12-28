---
title: Flow Capture
description: "Save a test you ran in a QA Session as a reusable flow. tapflow verifies it in two stages, Match and Verify, without an AI model, and gives you the YAML."
---

# Flow Capture

Flow Capture lets you save a test you ran in a [QA Session](/testing/qa-session) as a reusable flow. A flow is a UI test written in tapflow's YAML format ([Flow reference](/automation/flows)). You can run it in CI as a regression test with `tapflow flow run` ([Run flows in CI](/automation/ci)). Capturing your steps is on by default, and each teammate can turn it off.

tapflow verifies each flow before you export it, in two stages: **Match** and **Verify**. Each stage resets the device the same way as `tapflow flow run` and replays your steps without an AI model.

## What the replay checks {#what-the-replay-checks}

The replay passes only when both of these hold:

- **Element-based steps find their element.** When you tap an element that the replay can find again, tapflow saves the tap with that element's selector. During the replay, the step waits for that element, up to 10 seconds by default (`--timeout` in `tapflow flow run`).
- **Each expectation appears.** An expectation is an element you chose to check after a tap, such as a total that appears after you add an item ([Add expectations](#edit)). tapflow adds each one to the flow as an `assertVisible` step.

The replay does not check:

- **Which element a coordinate-based step touched.** A tap on an element that the replay cannot find again, and a swipe that tapflow cannot turn into a scroll, are saved as screen coordinates. The replay sends them without checking what they hit.
- **What the steps changed, when no expectation shows it.** If a flow has no expectation, or every expectation was already on screen before its tap, the replay does not confirm what the steps changed.

A flow that fails Verify can still be exported with **Export anyway**.

## How to use {#how-to-use}

::: warning The dialog resets the device
Before Match and Verify replay your steps, tapflow resets the device the same way `tapflow flow run` does. On iOS, the reset clears the keychain, privacy permissions, clipboard and simulated location of every app on the device, so other apps can be signed out too. Capture on a device whose other apps do not need to stay signed in.
:::

### 1. Turn on step capturing {#turn-on}

Check that **Capture my steps** is on in the **Flow Capture** card in **Settings → Default**. Open **Settings** from your name at the bottom of the sidebar. While it is on, the info card in a session shows **Steps · On**, and tapflow keeps each tap, swipe and key press you make, with a small picture of the screen as the step began.

Some steps are kept without a picture, because their screen could show what you typed:

- A key pressed on the on-screen keyboard.
- A step that started within 2 seconds of typing into a field that may be a secure text field, such as a password field.

On iOS, a step taken while the app under test was not in front, such as on the home screen, keeps its picture, the same as a screen recording would.

Your captured steps are cleared as soon as anyone else uses the device, including your own AI agent or `tapflow flow run`. Export the flow you want before that. [Limits](#limits) lists every case that clears them.

Then test as usual. The range of steps for the flow starts at the first launch after the app was installed or cleared, so launch the app with the toolbar's **Launch app** button when you start the test you want to keep. If you plan to take the device offline during the test, first read [Going offline](#switching-the-network) for when to do it.

### 2. Open Capture flow {#open}

Click **Capture flow** in the toolbar. The dialog goes through five stages: **Range**, **Match**, **Edit**, **Verify** and **Export**. While nothing is replaying, you can go back to an earlier stage, except Match, from the progress bar at the top.

### 3. Range: choose the steps {#range}

Range shows your steps as a strip of small pictures and marks the range of steps that become the flow. The range starts at the first launch after the app was last installed or cleared, and ends at your last step.

- Drag the handles at either end of the range to move the start and the end. With a handle focused, the arrow keys move it one step.
- To look at steps with the keyboard, press Tab past the handles and use the left and right arrow keys, or **Home** and **End**.
- **drop first** and **drop last** remove one step from either end.
- A step without a picture shows an icon instead: **On-screen keyboard** for a key on it, a download icon for an install. Hover over any other icon to see why there is no picture.

Fill in **Name**, and **Tags** if you want them (comma-separated). The file name comes from the name, as in `Sign in smoke` → `flows/sign-in-smoke.yaml`. A name with no English letters or digits, such as one written only in Korean, becomes `flows/captured-flow.yaml`.

If you typed into a secure text field on the on-screen keyboard, Range asks for the value, in a field such as **Password for step 7**, because tapflow cannot read a secure text field. **Continue** stays off until you fill it in. Text you typed on your computer's keyboard is filled in for you. The value is used only for the replays in this dialog and is never saved.

**Home-screen and system-screen steps are left out.** If you opened the app from its icon, the range starts at your first step in the app. Taps and swipes on the home screen, on a screen beside it (the Google feed on Android, Spotlight on iOS), and on system screens such as Control Center or the notification shade stay outside the range. A permission dialog the app showed stays in, and so does another app's sheet that the app opened at start, such as a sign-in. tapflow cannot always tell where a touch went down, so check where the range starts before you continue.

If the first step in the range is not a launch and tapflow cannot tell whether it was in the app, the flow launches the app itself, and Range tells you to remove any home-screen tap before it. If nothing cleared the app before that launch, Range also warns that your steps ran on data an earlier test left behind.

**Continue** resets the device and starts Match. The reset is the same one `tapflow flow run` does before a run:

- iOS: the app is reinstalled, the keychain, privacy permissions, clipboard and simulated location are reset for every app on the device, the keyboard goes back to its first language, and the device is turned upright.
- Android: the app's data is cleared. On an emulator with gRPC (the usual case), the clipboard is also emptied and the device turned upright.
- Both: a device you took offline goes back online.

### 4. Match: replay and find selectors {#match}

Match replays the steps in the range on the reset device, one by one, and finds a selector for what each step touched, such as the element's id or label. Progress shows as **Step 3 of 12**, and the device on the left draws each touch in blue: a tap as a press, a swipe as a line.

Match also shows what the reset did and anything it could not reset, and it sets the keyboard language you recorded with.

Before each step, Match compares the screen with the picture taken when you recorded the step. If they still differ after 3 seconds, the replay stops at that step and shows the recorded picture beside the current screen, with the differences boxed in yellow. [How Match compares screens and taps](#how-match-compares) covers what is compared and how typing and taps replay.

Choose how to go on:

- **Continue anyway**: run the step and keep replaying. Use it when the screen is the same but has parts that change every time, such as an animation or fresh data. A mostly different screen usually means the app made different data this time, or the flow started from a different screen. If the start is wrong, use **Back to Range** instead.
- **Put back and match again**: appears when tapflow left out a tap before this step ([Taps that are not replayed](#taps-not-replayed)). It puts the tap back and replays again.
- **Edit what matched**: go on to Edit with the steps that matched so far. It appears only when at least one step matched.
- **Back to Range**: go back and change the range. Once a step has matched, it may not appear. Then use **Edit what matched** and return to Range from the progress bar.
- **Stop**: halt the replay while it runs. Then **Start again** replays from the first step, and **Edit what matched** goes on with what matched.

Verify does not compare the screen with your recording. It finds each element by its selector, so after **Continue anyway**, a step whose element is missing fails in Verify.

At the end of Match, a line such as **1 tap the app didn’t respond to will be left out** lists taps the app did not respond to when you recorded. Open it and check the taps you want to keep. Hovering over one shows the screen where you tapped it. **Continue to Edit** goes on without the unchecked taps. [Taps that are not replayed](#taps-not-replayed) explains which taps tapflow leaves out.

### 5. Edit: review the steps {#edit}

Edit lists the steps of the flow. Select a step to see its picture and where it touched. To remove a step you do not want, such as a mistaken tap, click its trash button.

Badges flag steps that need a look:

| Badge | Meaning |
|---|---|
| **fragile** | The step may not replay the same way on another screen size or layout. This includes a tap with no selector, which taps its recorded point, and a swipe, which replays its two ends at the recorded speed. It also includes a tap that may have been a key on the on-screen keyboard, typing whose field could not be read back, a quick second tap that tapflow could not judge, a tap on a switch that was in the other state when you tapped it, if Match could not repeat the tap from that state, a `turnOn` or `turnOff` on a switch that tapflow can find only by a name that changed with its state, such as **Sound is off**, and a tap on text you made a secret, which is replayed at its point to keep the text out of the file. |
| **auto** | A swipe turned into "scroll until the element the next step taps appears" (`scroll: { until }`). |
| **not in the flow** | Something a captured flow leaves out, such as cut, showing or hiding the on-screen keyboard, or a long press of more than 60 seconds. The card says why. |
| **by position** | The step finds its element by its place among similar elements. |

On Android, tapflow reads what a tap touched before you lift your finger. The read can fail, or come too late on a quick tap or a busy Mac, and the card then says **tapflow could not read what this tap touched. Check the step.** Make sure the step names the element you tapped. The step is also marked **fragile** when it taps a recorded point, finds its element by its place, or taps a switch or checkbox.

Keys tapped on the on-screen keyboard become one typing step for the field. A Done or Search key that closed the keyboard becomes an `imeAction` step.

A typing step into a secure text field keeps only a secret's name. Check the other typing steps for values that must not go into the file ([Secrets](#secrets)).

**Add expectations.** A recording keeps your taps, but not the result you looked at after each one. Without an expectation, Verify does not check what a step changed ([What the replay checks](#what-the-replay-checks)). To add one, select a tap step and switch to **After this tap**, which shows the screen right after the tap. Click an element on it, such as a total or a count, and choose **Add**. The element appears under **Expected** on the card and goes into the file as an `assertVisible` step right after the tap, matching its whole label (`exact: true`). An input field, the on-screen keyboard, an element without text, and text that holds a secret's value cannot be added. An element that was already on screen before the tap, or a time or date, can be added with a warning. Click a chip to see its element on the screen, or × to remove it.

**Checks tapflow adds.** Beside the elements you expect, a selected tap shows in blue what it changed when Match replayed it: an element that appeared, such as `"Delivered"`, or one that went away, drawn as an outline and marked `gone`. Click a `gone` chip to see its element on **At this tap**, the screen before the tap. The ones Verify also sees go into the file as the tap's expected effect ([Export](#export)). If one is text that changes by itself, such as an "Online" status, remove it with ×, or a later run can fail at that step. If only its number changes, such as a cart count kept on a server, click the number instead: it shows as `#`, and the check passes when one reading of that text, such as `Cart 5`, is on more elements after the tap than before. Otherwise, a check whose number differs between Match and Verify is left out of the file. The [Verify](#verify) screen can offer to keep it. The button with a count after **+ Add** puts the removed checks back. If Match could not read the screen after a tap, the tap shows no checks here, and Verify adds its own to the file; remove one from the YAML if it changes by itself. A tap with no checks and nothing expected shows **Nothing is checked after this tap**.

**Show YAML** previews the flow. **Verify and export** moves on.

### 6. Verify: check the flow {#verify}

Verify runs the edited flow from the start on the same device, after the same reset, on the same engine as `tapflow flow run` in CI. Each step shows as passed or failed, with how long it took. Open a step to see the expected effect a later run will check.

- A touch that changed nothing on the screen opens with **Nothing on the screen changed after this touch**. If it should have changed something, an overlay you cannot see may be covering the element.
- A touch that changed the screen but has no check in the file, and none you can keep, shows **A run does not check what this touch changes**. Match did not see the same change, its number changed by itself, you removed its checks in Edit, or each check would have shown a secret's value.
- A touch left with no check because a number differed from Match opens with both values, such as `Cart 5` and `Cart 6`. If the touch is what changes that number, as adding an item changes a cart count, click **Keep with any number**. The check goes into the file as if you had clicked the number in Edit, and you do not need to verify again. Otherwise leave it, and a run does not check it. When the touch still has another check, the step does not open by itself, but the button is there when you open it. A number that Verify saw change by itself is not offered.
- A step where the device could not judge where the touch landed also opens, with the reason ([Where a touch lands](/automation/flows#where-a-touch-lands)).
- If the flow passes, click **Continue**.
- If a step fails, it opens to show why. When a tap found nothing, Verify also suggests selectors that would have found the element on that screen. Click **Back to Edit** to fix the flow, or **Export anyway** to export it as it is.

### 7. Export: save the file {#export}

Export shows the file name (`flows/<name>.yaml`) and the YAML.

- **Download** saves the file, and **Copy YAML** copies it. Copying works only when the dashboard is opened over HTTPS or on localhost. At any other HTTP address, the button selects the YAML so you can copy it with the keyboard.
- If the flow has secrets, Export shows the `--secret` options to pass when it runs.
- To run the flow on every build, add the file to your app's repository, where CI runs it with `tapflow flow run`. The CI examples keep flows under `.tapflow/flows/`, not under the `flows/` of the file name. If someone else sets up CI, pass the file to them. See [Run flows in CI](/automation/ci).

What the file contains:

- The flow starts by clearing the app's data (`clearState`) and launching it (`launchApp`), and runs only against builds of this app (its bundle ID or package name). If the range started with the device sideways, a `setOrientation: landscape` step follows the launch. If the build's bundle ID could not be read, Range shows a warning, and the flow neither clears the app's data nor is tied to one app. Verify then did not start from cleared app data either, so a later run can fail where Verify passed.
- After a Verify, each tap and long press that changed the screen in Match and Verify carries an expected effect (`expect`), built from what it changed. Text that tapflow can tell changes by itself, such as a time or a count, is left out. Other text, a status for example, can get in, so look over the checks in Edit. Later runs fail when a tap no longer changes the screen that way ([Expected effects](/automation/flows#expected-effects)). Checks you removed in Edit are left out ([Edit](#edit)). So are those of your last tap or long press before going offline, if you took the device offline within 3 seconds of it ([Going offline](#switching-the-network)). Editing a step drops the Verify result, so verify again to have them written.
- A tap that turned a switch or checkbox on or off is written as `turnOn` or `turnOff`, so a later run ends with the switch as you left it, even if it starts the other way ([Switches and checkboxes](/automation/flows#switches-and-checkboxes)). The `tapflow` your CI uses must support these steps. The exception is a switch that tapflow can find only by a name that changes with its state, such as **Sound is off**: a run that starts in the other state does not find it, and the step fails. Give such a switch an identifier in the app, or start each run in the same state. A tap stays a tap in these cases:
  - It did not change the state in Match, as with a list item that was already selected or a switch that asks for confirmation first. If the item was selected when you tapped it but not after the reset, Match adds a `turnOn` before the tap. Keep that step, so the tap starts from the same state.
  - The switch has no label, identifier or row title that finds it alone on the screen.
  - On Android, the app reported the switch with no name and no row title, and the list stopped at another place in Match, so tapflow cannot tell which row's switch it was. The tap is then replayed at its recorded point, after Match compares the screen.
  - You tapped the text of a row whose switch is a separate control, as in the Android Settings app.
  - The app does not report the control's state for the tap. On iOS, only standard switches report it, so a custom checkbox does not. On both platforms, a control in a web page or a Flutter app does not. On Android, the state can also be missing when the Mac was too busy to read it before you lifted your finger.
  - The tapflow agent on the Mac is older than 0.38.
- A tap that stays a tap, or a long press, on a control with no label or identifier of its own, such as an icon button at the end of a row, is written as a touch on the smallest named button, cell or row around it, with `at` placing the touch on the control inside, so the flow taps the button rather than the row's center. With no such element around it, the tap stays a coordinate-based step ([Tapping inside an element](/automation/flows#tapping-inside-an-element)).
- A character you cannot see is written as an escape in double quotes, such as an icon font's glyph as `"\U000F01F0"` or a zero-width space as `"\u200B"`. The flow reads it back as the same character. A zero-width joiner or non-joiner inside text, as in an emoji or a Persian word, is part of the text and stays as it is.

**Done** closes the dialog, and a flow you did not export is lost. Closing the dialog does not clear your captured steps, so you can open it again and export another flow.

## How Match compares screens and replays taps {#how-match-compares}

**What is compared**

Match does not compare the status bar or the area the on-screen keyboard covered when you recorded. The pictures mark these areas with a light grey tint and a dashed edge (**Not compared**). A step without a picture is not compared. A fling and the tap after it are not compared.

- Differences are boxed in yellow (**Differs**), and nearby differences share one box. The title says how many places differ, as in **Step 4 of 8 looks different in 2 places**.
- When more than half of what was compared differs, the whole picture is outlined instead, with **Step 4 of 8 is mostly different**.

**After Continue anyway**

After **Continue anyway**, the boxed areas are not compared at that step or at later steps that show the same screen. If the rest differs, Match stops again and says where the skipped areas came from, as in **2 areas on this screen aren’t compared, from step 3.** If you continue past a mostly different screen, Match does not compare that step again, and Edit marks it **fragile**. These exceptions last until you close the dialog or move the start of the range.

<a id="taps-not-replayed"></a>

**Taps that are not replayed**

Some taps are not replayed as you made them, because replaying them would not do what you saw:

- A tap made while a list was still scrolling only stopped the list.
- A tap the app did not respond to, when you tapped the same element again right away on a screen that had not changed.

Range shows these taps dimmed, and Edit lists them as not in the flow. If tapflow got one wrong, click **Put back** under the step in Range, or **Put back and match again** where Match stopped. **Leave out** removes it again.

A quick second tap, such as the second half of a double tap, is replayed unless tapflow knows the app did not respond to it. When tapflow is unsure, the tap is sent, and Edit marks it **fragile** if the screen in Match differed from the recording at that tap. On Android tapflow cannot tell, so such a tap is always sent, and marked **fragile** under the same condition. Before leaving any tap out, Match asks at its end, except that a tap just before typing, or one that changed the screen in Match, is kept without asking.

**Typing**

A typing step replaces the field's contents with the text the field held when you finished typing, so the result of Korean input, Caps Lock, the on-screen keyboard and Backspace is kept. If you typed into a field that was focused before the range started, the replay taps that field first, and that tap goes into the flow.

<a id="switching-the-network"></a>

**Going offline**

When you press **Take device offline** or **Bring device online** in the toolbar, the flow gets a [`setNetwork`](/automation/flows#going-offline) step, and Match and Verify switch the device at the same point. If the device was already offline where the range starts, the flow takes it offline there too.

When to press **Take device offline** depends on what you are testing:

- **A screen while offline**: after your last tap, swipe or key press, wait more than 3 seconds. If you press it sooner, the replay can go offline while the screen is still loading, and a later step can fail.
- **Something cut off partway, such as an upload**: press it within 3 seconds of the tap that starts it. The replay then switches the network at the same moment instead of waiting for the screen, and the tap gets no expected effect in the file.

When a replay passes, fails or is stopped, tapflow puts the network back as it was when you opened **Capture flow**. If it could not, the dialog says so. If the dashboard lost its connection to tapflow during the replay, check the network button in the toolbar and press it if the device is in the wrong state.

A flow that switches the network on iOS needs the [network extension](/operate/network-extension) on every Mac that runs it, CI Macs included. Ask your operator whether it is installed.

## Secrets {#secrets}

tapflow does not write text typed into a secure text field into the flow file. Such a typing step keeps only a name, as in `inputText: { secret: PASSWORD, replace: true }`. The name is `SECRET` when tapflow could not tell whether the field was a secure text field. Match and Verify type the recorded value on the device, and when the flow runs later, you pass the value with `--secret NAME` ([Secrets in the flow reference](/automation/flows#secrets)).

- A field tapflow cannot read, such as one in a web page, is treated the same way ([What tapflow reads on the device](#what-tapflow-reads)).
- To rename a secret, open its card in Edit. A name starts with an English letter or `_` and contains only English letters, digits and `_`.
- Giving two secrets the same name joins them only when their values are the same, such as a password and its confirmation. With different values, the rename is refused.
- A tap on text that shows a secret's value is replayed at its recorded point, or left out of the flow when it has none, so the text stays out of the file.

::: warning Text in other fields is written to the file
Text typed into any other field goes into the file as plain text. This includes a card number, an API key, or a password shown as plain text after you tapped a show-password button. In Edit, open that typing step's card and click **Make secret** to keep only a name such as `SECRET` in its place. **Keep as text** undoes it. Before you commit the file, check that the YAML holds no secret value.
:::

## Platform support {#platform-support}

| | iOS | Android |
|---|---|---|
| Step capturing | Supported | Supported |
| Capture flow dialog | Supported | Supported |
| Finding a selector for a tap | Supported | Emulator with gRPC (the usual case) |

Where no selector can be found, a tap replays at its recorded point and is marked **fragile**.

## Limits {#limits}

- Every role can use Flow Capture, Viewer included.
- Captured steps are kept only in the relay's memory (the relay is the tapflow server that serves the dashboard), never on disk or in a log. Only you can read yours, from your own browser.
- Captured steps last only while you hold the device. They are cleared when the device shuts down or restarts, when you leave the session and the device shuts down, when the time the device [waits for you](/testing/qa-session#return-to-a-session) runs out, when you turn off **Capture my steps**, when you are removed from the team, and when anyone else uses the device: a teammate who takes it over, an AI agent, or a `tapflow flow run`, including your own.
- A very long session keeps only its most recent steps. Past about 20,000 entries the oldest steps are dropped, but app launches, installs and clears are always kept. When many people capture at once, the largest set is trimmed first.
- Only the last few hundred steps keep their pictures. Older steps lose theirs, and Match does not compare a step without one.
- On Android, from a boot while your steps are captured until the emulator shuts down or boots without capturing, other tools such as `uiautomator dump` or Appium cannot connect to the emulator. Turning off **Capture my steps** does not lift this. See [What tapflow reads on the device](#what-tapflow-reads).
- Replaying a typing step by replacing the field's contents needs Android 13 or later, and `imeAction` needs Android 11 or later. See [Flows](/automation/flows).

## What tapflow reads on the device {#what-tapflow-reads}

To capture your steps, tapflow needs to know where each touch landed and what each field held. This is what it reads, and where it keeps it.

- **iOS, field values.** tapflow reads the value of the field you type into and the on-screen keyboard's position from the app under test. A field it cannot read, such as one in a web page (WebView), a Flutter field, or a system sign-in sheet over the app, is treated as a secret, and what you type there is not written to the file. The value passes through a file in the Mac's temporary folder that only the macOS account running tapflow can read, and tapflow deletes the file within seconds.
- **iOS, which app received a touch.** While your steps are captured, tapflow reads which app and window received each touch: the path of the app's program and the class name of the window, and nothing the app shows or holds. This stays in memory for about 10 seconds and is dropped when capturing stops. Only where the touch went down (the app, the home screen, a system screen, a prompt, or another app's identifier) is sent on to the relay.
- **iOS, what a tap touched.** When you boot a device while your steps are captured, tapflow turns on the simulator's app accessibility setting (`ApplicationAccessibilityEnabled`) so the app can report what each tap touched. The name and identifier of what a tap touched, and whether a switch was on, but never what a field holds, pass through a temporary file that only the macOS account running tapflow can read. The file is deleted once read, and the name, identifier and switch state are kept with the step. `tapflow flow run`, an AI agent's boot over MCP and an AI agent's capture over MCP turn the setting on too, so the app's UI tree is read from inside the app. tapflow puts the setting back at the device's next boot by a person who is not capturing. A simulator that already had it on is left alone. An app already running at boot is covered from its next launch. Turning off **Capture my steps** during a session leaves the setting on until that next boot. While the setting is on, the app uses more memory: 13–21 MB more on the apps we measured.
- **Android, what a tap touched.** When you boot a device while your steps are captured, tapflow records the name and identifier of what each tap touched, whether a switch or checkbox was on, and the title of its row when it has no name of its own, with no field contents and no password. Other tools cannot connect to the emulator until it boots without capturing ([Limits](#limits)).

## Troubleshooting {#troubleshooting}

| Symptom | Cause and fix |
|---|---|
| There is no **Capture flow** button in the toolbar. | **Capture my steps** is off, or the session was opened without a build. If the info card shows **Steps · Off**, turn it on in the **Flow Capture** card in **Settings → Default**. Otherwise, start the session from **Start QA** on a build in App Center. |
| **No steps have been captured on this device yet.** | Nothing was captured on this device, or someone else used it since and cleared your steps (your own `tapflow flow run` or AI agent included). Check that **Capture my steps** is on, then test again. |
| **Your captured steps are gone: the device was released or restarted.** | The device was shut down or restarted, or someone else used it. [Limits](#limits) lists every case. Test again. |
| **The connection to the relay was lost. Start again once it is back.** | The dashboard lost its connection to the relay. Click **Start again** once it is back. |
| **Capturing could not be paused, so the replay stopped — its steps may now be mixed into your capture.** | The replayed steps may have joined your captured steps. Check the range in Range again. |
| **This device’s tapflow agent cannot reset it the way a run does.** | The tapflow agent that runs the device is too old for the full reset, so tapflow cleared only the app's data before the replay. The result may differ from CI. Ask your operator to update the tapflow agent. |

## Related {#related}

- [Flows](/automation/flows): the flow file format, `tapflow flow run` and secrets
- [AI Agent Flow Capture](/ai-agents/agent-flow-capture): how an AI agent saves the test it ran as a flow
- [QA Session](/testing/qa-session): what a session offers and its info card
- [Device controls](/testing/device-controls): how to tap, swipe and type in a session
