---
type: rules
topics: [performance, agent-core, ios, android, relay, measurement]
status: living
related: [agent-event-loop-blocking, measurement]
---

# Periodic work: the ledger and its budget

> Read this before adding a timer, a poll or a recursive `setTimeout` loop to a Node package, or another call to
> something that already runs on one.

## Why there is a ledger

Every repeating task an agent runs came in the same way: it only runs every few seconds, so it is cheap. Each
claim was usually true on its own. None of those changes had to look at the total, and nothing showed it. On
2026-12-11 there were 18 `setInterval` calls in the agents alone (agent-core 2, iOS 9, Android 7), and adding one more `pgrep` to the 30 s device-list
read (#1410) raised the question nobody could answer: how much does all of it cost together?

So the tasks are listed in one file, [`periodic-work.json`](./periodic-work.json), with what one run starts, and a
budget at the top: the always-on processes per minute each agent starts. `scripts/__tests__/periodicWorkLedger.test.mjs`
holds the file to the code. **The budget is the line meant to move in a diff**: a change that adds a process to
something always running cannot pass without editing it, so the reviewer sees the new total and decides on it.

## What the check enforces

- **Every `setInterval(` in `packages/*/src` carries `// periodic: <id>`** on one of the two lines above it, and every
  marker names an entry. Every entry is named by a marker. `dashboard` is left out: its timers run in a tester's
  browser, not on the Mac.
- **An always-on entry that starts processes** names its interval as a constant (`const NAME = <number>`), which the
  check reads from the source, and a `countTest` that reads its expected count from the JSON. So the number lives in
  one place, and a shorter interval moves the budget the same way a new process does.
- **The budget equals the sum**: for each platform, Σ spawns × 60 000 / interval over always-on entries, kept per term
  (`base`, `per booted emulator`, `multi-panel device listed`), because a term that grows with emulators is a
  different cost from a fixed one.

The count tests are `periodicSpawns.test.ts` in agent-core (one resource report), ios-agent and android-agent (one
device-list re-read).

## What it does not

This is a floor, not a fence ([test-and-guard-coverage.md](./test-and-guard-coverage.md) §3).

- **A recursive `setTimeout` loop is not found.** It cannot be told from a one-off by reading the code. The ones that
  exist carry the marker by hand (the iOS panel poll, relay reconnects, stream and app-log restarts); a new one is
  only as listed as its author makes it.
- **A process started by an entry the ledger says starts none is caught only where a count test exists**, which is the
  always-on entries that start any. A `0` elsewhere is a claim nothing checks.
- **Work that starts no process is not counted**: a file read, a parse, an in-process loop. A `spawnSync` is also a
  stall on the event loop, which is its own rule: [agent-event-loop-blocking.md](./agent-event-loop-blocking.md).
- **Per-device and per-session work is listed, not budgeted.** It grows with what people are doing. The iOS panel
  poll (two `devicectl` reads every 2 s on a multi-panel device in use) is the largest of these and the next
  candidate for a count test.
- **An entry's id and scope are its author's word.** A new timer marked with an existing id, or an always-on one
  written as `conditional`, is not budgeted. Review is what catches that; the diff shows the marker.
- **The resource report's count is taken from the sampler**, not from `reportResources` itself, which needs a connected
  agent. Today it calls the two reads and nothing else; a third would pass the count test.
- **`null` means not counted.** It is written that way on purpose rather than guessed.

## Adding or changing one

1. Add the marker and the entry. Say what one run starts, and how it was measured if it was.
2. If it is always on and starts a process, name its interval constant, give it a count test that reads the JSON, and
   move `alwaysOnBudgetPerMin`. Say in the PR why the new total is worth it.
3. Lowering a cost is the same edit in the other direction.

## The numbers on 2026-12-11

| platform | always on, per minute | of which |
|---|---|---|
| iOS | 26, +2 while a multi-panel device is listed | device list 2, resource report 24 |
| Android | 30 + 4 per booted emulator | device list 6 + 4N, resource report 24 |

The resource report (`vm_stat` and `sysctl` every 5 s) is most of it. Lowering it is a separate decision; the ledger
is what makes it visible.

One cost was a bug, found while writing the ledger: an iOS device type with no form factor (watchOS, tvOS) made every
re-read look the device types up again, one more `simctl list devicetypes` every 30 s for as long as such a simulator
was on the Mac. The iOS count test holds that it no longer does.
