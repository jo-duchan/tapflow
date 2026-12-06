---
title: iOS simulator
description: "An iOS simulator that fails with spawn unknown error on an Intel Mac, the CoreSimulator service version mismatch after an Xcode update, a simulator that cannot be located on disk, and Korean input that splits on iOS 17 and earlier."
---

# iOS simulator

Fixes for an iOS simulator that will not open or boot, and for Korean input that splits into letters.

## Opening a device fails with `spawn unknown error` {#spawn-unknown-error}

Opening an iOS device fails with `spawn unknown error` (Node reports it as `Unknown system error -86`) when macOS refuses to start the programs the iOS agent uses to drive the simulator. They are built for Apple Silicon only, so this happens on an Intel Mac. Check the Mac in a terminal:

```bash
uname -m
sysctl -n sysctl.proc_translated
```

- `uname -m` prints `x86_64` and `sysctl` prints `0`, nothing or an error: this is an Intel Mac, and the iOS agent cannot run on it. Run the agent on an Apple Silicon Mac. The relay and the dashboard can stay where they are. Intel support is tracked in [#464](https://github.com/jo-duchan/tapflow/issues/464) and is not scheduled. See also [Requirements](/operate/requirements#ios).
- `uname -m` prints `arm64`: this is an Apple Silicon Mac.
- `sysctl` prints `1`: this is an Apple Silicon Mac, and the terminal runs under Rosetta, which is why `uname -m` printed `x86_64`.

On an Apple Silicon Mac, the Intel limit does not explain the error. [Open an issue](https://github.com/jo-duchan/tapflow/issues) with the agent's output.

## CoreSimulator service version mismatch {#ios-simulator-service-version-mismatch}

After an Xcode update, the simulator service from the previous Xcode can still be running. Simulator commands then fail with `Service version (X) does not match expected service version (Y)` or `CoreSimulator.framework was changed`.

The agent restarts the service and runs the failed command once more. If that also fails, the device shows **Boot failed:** with a message that starts with `CoreSimulatorService version mismatch`. Stop the service yourself, as the macOS account that runs the agent, then open the device again. This stops that account's simulator service, so every simulator the agent runs, teammates' sessions included, can stop too:

```sh
killall -9 com.apple.CoreSimulator.CoreSimulatorService
```

## The simulator "cannot be located on disk" {#simulator-data-missing}

When an Xcode or macOS update removes an old iOS runtime, a simulator can stay in the device list while its data is gone. Booting it then fails with `Unable to boot device because it cannot be located on disk`.

The agent recovers from this when someone opens the device: it erases that simulator and boots it once more. Erasing recreates the simulator's data, so the apps that were installed on it are gone. To recover, the agent erases a simulator only after this error or `data is no longer present`.

If the device still fails to open, delete every simulator whose runtime is gone. This command removes all of them, not only the one that failed:

```sh
xcrun simctl delete unavailable
```

If one simulator still fails, delete it by its UDID and create a new one in Xcode. Replace the UDID below with the one `tapflow devices` shows:

```sh
xcrun simctl delete 822F00B0-D9CF-4B78-8EDD-6322974E4079
```

## Korean input splits into letters on iOS 17 and earlier {#ios-17-and-earlier-—-korean-text-splits-into-individual-characters}

On iOS 17 and earlier simulators, Korean letters do not combine into syllables: "안녕" comes out as "ㅇㅏㄴㄴㅕㅇ". This is a bug in the simulator's own keyboard input on those iOS versions, not in tapflow, and it happens in system apps such as Messages too. Use a simulator on iOS 18 or later, installed from Xcode → Settings → Components.

::: details References
- [React Native #41494](https://github.com/facebook/react-native/issues/41494)
- [Flutter #135825](https://github.com/flutter/flutter/issues/135825)
:::
