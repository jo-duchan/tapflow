---
title: iOS network extension
description: "Install and approve the network extension iOS network control needs on the Mac that runs the simulators, check it with tapflow doctor, see what it can see, remove it, and recover when it stops."
---

# iOS network extension

To take an iOS simulator offline, tapflow needs its network extension installed on the Mac that runs the simulators. This page covers installing and approving it, checking it, what it can see, removing it, and what to do when it stops.

## Install the network extension {#network-not-set-up}

The extension comes with tapflow, and one command installs it. Before you run it:

- **Be at the Mac.** macOS asks for approval on the Mac itself, with an administrator password, and no browser can do it instead. Switching the filter on can also briefly drop connections the Mac already has open, SSH sessions included.
- **Stop the devices and the relay.** The install is refused while a simulator is booted, an emulator is attached or a relay is serving on port 4000, because switching the filter on drops their connections too. The command names what it found (**DEVICES ARE IN USE**). To go ahead anyway, run `tapflow migrate net-filter --ignore-running-devices`.

### 1. Install it

On a Mac you are setting up for the first time, the iOS setup includes the extension. It asks before installing, and installs only when run in a terminal.

```sh
tapflow setup ios
```

On a Mac that was set up before this feature existed, or to install it later, run:

```sh
tapflow migrate net-filter
```

When this Mac has no approved tapflow extension, the command first asks whether to open the approval screen for you when macOS asks for approval. Answering no still installs; Ctrl+C or Esc cancels the install.

### 2. Approve it

macOS shows an approval prompt. Choose **Open System Settings**; the highlighted **OK** only closes the prompt. In **System Settings → General → Login Items & Extensions → Network Extensions**, switch the tapflow entry on. If macOS then asks whether to allow tapflow to filter network content, allow it.

If you said yes to opening the approval screen, it opens by itself once macOS is waiting for you. The command cannot tell whether the window opened, so it also prints the path above. macOS does not show its prompt again for an extension that is already waiting, so on a second run this screen is the quickest way there.

The command waits up to 2 minutes for approval, counted from when macOS asks for it. Approve in that time, and the filter switches on and the install finishes.

If you have not approved by then, what happens next depends on where the command runs:

- **In a terminal**, if the command did not offer to open the approval screen before the install, it offers now. Unless you decline that offer, before the install or now, it waits 2 more minutes and switches the filter on once you approve. If a device comes into use during those 2 minutes, it stops without switching the filter on and names the device. The extension is approved, but this command does not switch the filter on. If its output says the filter is switched OFF, iOS network control is unavailable until you stop the device and run the command again. With `--ignore-running-devices`, it does not check for devices and switches the filter on anyway.
- **Otherwise**, or when the 2 extra minutes run out, it ends with **APPROVAL NEEDED**. Approve the extension, then run `tapflow migrate net-filter` again to switch the filter on.

### 3. When a restart is needed

Replacing an extension that is already installed usually finishes only after the Mac restarts, and the command ends with **RESTART TO FINISH**. **Until then the previous version keeps running**: the new files are in place, but macOS still runs the old extension, so the dashboard goes on saying the Mac is not set up.

### Checking what the Mac has

```sh
tapflow doctor ios
```

Two lines cover the extension, and both are warnings that do not make doctor fail:

- **Network filter**: whether the extension is installed, approved and switched on. A filter switched off still looks installed and approved everywhere else, so this line is where you see it.
- **Network filter version**: shown once the extension is installed and approved. It compares the versions on this Mac with the ones this tapflow carries.

**Two things carry a version**: the app in `/Applications` and the system extension inside it. A release that changes only the app does not make macOS replace a running filter, so the two can differ. The version line names whichever is behind.

| What it says is behind | What to do |
|---|---|
| The app in `/Applications` | `tapflow migrate net-filter`. It copies the new app without replacing the extension, but it still switches the filter off and on and needs the devices stopped. The agent runs that app, which is why an old one matters |
| The extension, with a restart mentioned | Restart the Mac. The replacement is installed and finishes then |
| The extension, with no restart mentioned | `tapflow migrate net-filter` |
| This Mac is set up for a newer tapflow | Upgrade tapflow on this Mac instead. Migrate refuses to go back, because replacing a newer filter breaks the agent that depends on it |

**If the app is gone but the extension is still running, tapflow refuses to reinstall.** The extension's version does not say which tapflow installed it, so tapflow cannot tell whether a newer one did, and installing over it could replace a filter that is in use. Every tapflow version refuses while the extension runs, so remove the extension and install again. `tapflow doctor ios` and the command that refused print the steps:

1. Switch the filter off. The app is gone, so this uses the program inside the package; the command prints the exact command to run.
2. In System Settings → General → Login Items & Extensions → Network Extensions, click the ⋯ button beside TapflowNetFilter and choose **Delete Extension**. This works with the app already gone from `/Applications`.
3. Restart the Mac. The removal finishes then.

### If it still does not work

When the install fails, the command prints **The filter install did not finish (exit N).** and exits with `1`. The number is usually the exit code of the filter's own program:

| Code | Meaning |
|---|---|
| 1 | Activation failed |
| 2 | Could not read the network filter configuration |
| 3 | Could not save the configuration, also when filtering was declined in System Settings |
| 6 | The system extension manager gave no answer within 45 seconds |
| 8 | The filter program did not understand an argument |

`-1` means the program timed out or did not run. Approval still pending and a restart still pending are not failures: they end with **APPROVAL NEEDED** or **RESTART TO FINISH** and exit `0`.

**INSTALLED, BUT NOTHING IS FILTERING YET** means the install was accepted but the filter did not report running within 30 seconds. If the Mac has stopped making new connections, follow the command's advice to switch the filter off ([below](#network-lost-on-replace)).

Each run of the filter's program is logged to `/tmp/tapflow-netfilter-host.log`, which macOS clears at restart.

## What the extension can see {#what-you-are-trusting}

The extension is handed **every new connection the Mac makes**, except over loopback (`localhost`), before its traffic leaves the Mac, and decides whether it goes through. It is the largest trust tapflow asks for.

- **What it sees**: which process opened a connection, so it can tell a simulator's from the Mac's own, and the port the connection goes to. It does not read what the connection carries.
- **What it blocks**: new connections from a simulator that is offline, except DNS lookups over UDP port 53, which still go through; DNS over TCP from that simulator is blocked. The Mac's own connections, and any it cannot attribute to a simulator, always go through.
- **Inside the app**: separately from the extension, tapflow loads a library into the app it launches on the simulator. The library tells the app the device is offline and closes the app's open connections.
- **What it sends off the Mac**: nothing. The extension decides on the Mac, and the state file it writes stays on the Mac.
- **Who signs it**: tapflow's Developer ID, notarized by Apple.

**What a signature proves, and what it does not.** These two commands confirm that the app is signed with a Developer ID, notarized, and has not been changed since it was signed:

```sh
codesign -dv --verbose=4 /Applications/TapflowNetFilter.app
spctl -a -vv /Applications/TapflowNetFilter.app
```

Check two lines of the output. `spctl` should print `accepted` and `source=Notarized Developer ID`. And because it accepts an app signed with any Developer ID, confirm the signer is tapflow by checking that `TeamIdentifier` in the `codesign` output is `6FBS3QP893`, tapflow's Team ID.

They do **not** prove that this binary was built from the Swift source in the repository. The app is built and signed on a maintainer's Mac and committed to the repository, so the build cannot be reproduced from the source alone. If you want a binary built from source you have read, read the source and build it yourself, which needs a paid Apple Developer account.

## Switch it off or remove it {#remove-the-extension}

**Switching it off and removing it are different things.** Switching the entry off in System Settings → General → Login Items & Extensions → Network Extensions leaves the extension installed. To remove it:

1. Stop any tapflow you started on this Mac with `tapflow start` or `tapflow agent start`. A running iOS agent switches the filter back on.
2. Switch the filter off, then delete the app. The `&&` deletes the app only if switching off succeeded. If `--off` fails, do not delete the app: it is what switches the filter off.

   ```sh
   /Applications/TapflowNetFilter.app/Contents/MacOS/TapflowNetFilter --off && rm -rf /Applications/TapflowNetFilter.app
   ```

3. On that same System Settings screen, click the ⋯ button beside TapflowNetFilter and choose **Delete Extension**. It stays in the list after the app is gone, so it can still be deleted there.
4. Restart the Mac. The removal finishes then. Until the restart, `systemextensionsctl list` shows it as `terminated waiting to uninstall on reboot`.

`systemextensionsctl uninstall` is not an option: macOS refuses it on any Mac with System Integrity Protection (SIP) on. Deleting `/Applications/TapflowNetFilter.app` alone does not remove the extension either. macOS keeps running an extension whose app is gone, and `tapflow doctor ios` reports that state separately ([Checking what the Mac has](#checking-what-the-mac-has)).

## Troubleshooting

### The Mac lost its network while the filter was being replaced {#network-lost-on-replace}

New connections fail at once with **`No route to host`**, while connections that were already open keep working, so some things carry on while a browser stops. The network comes back without a restart:

```sh
/Applications/TapflowNetFilter.app/Contents/MacOS/TapflowNetFilter --off
```

That switches the filter off. iOS network control is unavailable until the filter is on again, which running the migration again does:

```sh
tapflow migrate net-filter
```

Why it happens: the filter decides on every new connection the Mac makes, not only the simulators'. When the filter stops while it is still switched on, macOS blocks all new connections rather than let them through unchecked. Replacing the extension stops the filter for a moment, so this happens during a replacement.

`tapflow migrate net-filter` tries to switch the filter off before it copies the new app in, and carries on if that fails. Before it replaces the extension, it switches the filter off again, and if that fails it stops without replacing and says so. When it stops, it also says whether the filter was left switched off; in that state your network works and only iOS network control is missing. Because the first attempt can fail, this can still happen during a migration, so run it at the Mac rather than over SSH.

### A device that was offline came back on the network by itself {#network-stopped}

A notice saying the device went back on the network while you were checking means **the offline behaviour you have checked so far needs checking again.** Requests may have been succeeding between the moment traffic started passing and the moment the notice appeared.

What stopped is the filter on the Mac that was blocking the traffic. Either it was switched off, or the filter's process exited and macOS is starting it again. Starting it again usually takes about six seconds (once in five measured runs it took 21), and in that time the simulator's traffic goes through.

**Check**

```sh
tapflow doctor ios
```

If the **Network filter** line says the filter is not installed, not approved or switched off, go back to [installing and approving it](#network-not-set-up). A filter that is switched off still shows as `[activated enabled]` in `systemextensionsctl list`, so that list cannot tell you this.

If doctor finds nothing wrong and this keeps happening, the filter's process is dying repeatedly. Its log is under the `dev.tapflow.netfilter` subsystem:

```sh
log show --last 10m --predicate 'subsystem == "dev.tapflow.netfilter"' --info --debug --style compact
```

**What to do**

Take the device offline again and redo the check from the start. If the same notice keeps appearing, offline checks on that Mac cannot be trusted until the cause is found, so use another Mac in the meantime.

For the feature itself, see [Network Control](/testing/network-control).
