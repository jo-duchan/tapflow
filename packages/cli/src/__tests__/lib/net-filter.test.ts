import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('node:child_process')
vi.mock('node:fs')
vi.mock('node:net')
vi.mock('@clack/prompts', () => ({ confirm: vi.fn(), text: vi.fn(), isCancel: vi.fn(() => false) }))
// Off, so the audio step neither prompts nor fires a real macOS permission request from a test run.
vi.mock('@tapflowio/ios-agent', () => ({ isAudioSupported: vi.fn(() => false), requestAudioPermission: vi.fn() }))

import { execFileSync, execSync, spawn, spawnSync } from 'node:child_process'
import { accessSync, chmodSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { confirm, isCancel } from '@clack/prompts'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import {
  installNetFilter, readNetFilterState, extensionBundle, isFilterEnforcing, NET_FILTER_APP,
  INSTALL_STAGE_MESSAGE, type InstallStage,
  followThroughApproval, APPROVAL_SHEET_URL, APPROVAL_MESSAGE, APPROVAL_WAIT_MS,
  type ApprovalDeps, type NeedsApproval, removalSteps, shellQuote,
  offerApprovalUpFront, SHEET_OPENER_SCRIPT, SHEET_OPENER_LOOKS,
} from '../../lib/net-filter.js'
import { runDoctorChecks } from '../../lib/doctor.js'
import { runSetupIos } from '../../lib/setup.js'

const mockExecFileSync = vi.mocked(execFileSync)
const mockSpawnSync = vi.mocked(spawnSync)
const mockSpawn = vi.mocked(spawn)
/** The detached process that opens the approval sheet once macOS is waiting. */
const openerRuns = () => mockSpawn.mock.calls.filter((c) => String(c[0]) === '/bin/sh')
const mockExistsSync = vi.mocked(existsSync)
const mockChmodSync = vi.mocked(chmodSync)
const mockReaddirSync = vi.mocked(readdirSync)
const mockStatSync = vi.mocked(statSync)
const mockReadFileSync = vi.mocked(readFileSync)
const mockAccessSync = vi.mocked(accessSync)
const mockConfirm = vi.mocked(confirm)

/** `setup` gates every install on an interactive terminal; under vitest `isTTY` is neither. */
const filterPrompts = () =>
  mockConfirm.mock.calls.filter((c) => /network filter/i.test(String((c[0] as { message?: string })?.message ?? '')))

/** A whole terminal: the approval offer needs stdin to be one as well — see `terminalApprovalDeps`. */
function setTTY(v: boolean | undefined) {
  Object.defineProperty(process.stdout, 'isTTY', { value: v, configurable: true })
  Object.defineProperty(process.stdin, 'isTTY', { value: v, configurable: true })
}

/**
 * Where `shippedAppPath()` lands, resolved the way the module resolves it.
 *
 * Not mocked and not hardcoded: `node:fs` is mocked here but module resolution is not, so this is the
 * same answer `installNetFilter` gets. It matters because the disable that runs *before* the copy asks
 * this binary, and a fixture that only knew about `/Applications` could not observe anything about it.
 */
const SHIPPED_APP = join(
  dirname(createRequire(import.meta.url).resolve('@tapflowio/ios-agent/package.json')), 'bin', 'TapflowNetFilter.app',
)

/** A bundle shaped like the real one: an executable under `Contents/MacOS`, and one more inside the
 *  nested system extension. */
function bundleTree(root: string): Record<string, string[]> {
  const ext = `${root}/Contents/Library/SystemExtensions/dev.tapflow.netfilter.ext.systemextension`
  return {
    [root]: ['Contents'],
    [`${root}/Contents`]: ['MacOS', 'Library', 'Info.plist'],
    [`${root}/Contents/MacOS`]: ['TapflowNetFilter'],
    [`${root}/Contents/Library`]: ['SystemExtensions'],
    [`${root}/Contents/Library/SystemExtensions`]: ['dev.tapflow.netfilter.ext.systemextension'],
    [ext]: ['Contents'],
    [`${ext}/Contents`]: ['MacOS'],
    [`${ext}/Contents/MacOS`]: ['dev.tapflow.netfilter.ext'],
  }
}

/** **Both bundles, because both are executed.** The copy's destination has always been walked; the
 *  package's own copy is walked too since the disable before the copy runs from it. */
function bundleOnDisk() {
  const tree: Record<string, string[]> = { ...bundleTree(NET_FILTER_APP), ...bundleTree(SHIPPED_APP) }
  mockReaddirSync.mockImplementation((d) => (tree[String(d)] ?? []) as never)
  mockStatSync.mockImplementation((p) => ({ isDirectory: () => String(p) in tree }) as never)
}
const mockCreateServer = vi.mocked(createServer)

/** `runDoctorChecks` also probes port 4000; that is not this file's subject. */
function portIsFree() {
  mockCreateServer.mockReturnValue({
    once(ev: string, cb: () => void) { if (ev === 'listening') setImmediate(cb); return this },
    listen() { return this },
    close(cb?: () => void) { cb?.(); return this },
  } as never)
}

const netFilterChecks = async () => {
  portIsFree()
  const r = await runDoctorChecks('ios')
  return (r.ios ?? []).filter((c) => c.label.startsWith('Network filter'))
}

// **All three sit above `FIRST_SHIPPED_HOST_VERSION` (1787677954) on purpose.** Every released build
// is above that line, so a fixture below it would put every test on the path taken by a hand build
// and leave the disable-before-replace step — the reason this module changed — unexercised. The one
// test that wants the other side names its own version.
const SHIPPED = '1787800000'
const OLDER = '1787700000'
const NEWER = '1787999999'
/** Where the provider publishes its heartbeat. Its freshness is how `installNetFilter` tells a filter
 *  that is running from one that was switched off and never turned back on. */
const FILTER_STATE_FILE = '/Library/Application Support/tapflow/tapflow-netfilter-state.json'
/** Where it writes instead when the first directory cannot be written. */
const FILTER_STATE_FALLBACK = '/tmp/tapflow-netfilter-state.json'
/** Deliberately shorter. Same-length numeric strings compare identically as strings and as numbers,
 *  so a fixture set that is all the same width cannot tell `Number(a) > Number(b)` from `a > b`. */
const SHORT_BUT_NEWER = '9999999999'

/**
 * **Both the install routine and the doctor's iOS section are gated on `process.platform`, and CI runs
 * on Linux.** Without this every assertion in this file passes on the author's Mac and fourteen of
 * them fail the moment they run anywhere else — which is the only place they were going to run.
 */
function onMac() {
  const real = process.platform
  beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true }) })
  afterEach(() => { Object.defineProperty(process, 'platform', { value: real, configurable: true }) })
}

/** What `systemextensionsctl list` prints. The `[activated enabled]` marker is the whole signal — a
 *  replaced extension sits in the same list as `terminated waiting to uninstall on reboot`. */
const listing = (version: string | null, state = '[activated enabled]') =>
  version === null
    ? '1 extension(s)\n--- com.apple.system_extension.network_extension\n'
    : `1 extension(s)\n--- com.apple.system_extension.network_extension\n`
      + `enabled\tactive\tteamID\tbundleID (version)\tname\t[state]\n`
      + `*\t*\t6FBS3QP893\tdev.tapflow.netfilter.ext (1.0/${version})\tdev.tapflow.netfilter.ext\t${state}\n`

/**
 * A Mac in a named state. `shipped` is the version the package carries; pass `null` for "the package
 * has no app at all".
 */
function machine(opts: {
  shipped?: string | null; installed?: string | null; activated?: string | null; activatedState?: string
  /** The **extension** version the package carries. Defaults to the host version, which is what every
   *  build produced before the two were allowed to differ — so a test only names it when that is the
   *  thing under test. */
  shippedExt?: string | null
  /** Is a provider pulsing? Defaults to yes — a Mac whose versions all match is normally enforcing,
   *  and the interesting case is the one that is not. */
  filterRunning?: boolean
  /** Simulators `simctl` reports as `Booted`. */
  booted?: string[]
  /** Something holding :4000. */
  relayUp?: boolean
  /** How old the heartbeat is, in seconds. **The reason this is expressible at all**: a provider
   *  killed by an activation leaves a file that is still inside the freshness window, and a
   *  confirmation that only looks at freshness reads it as success. */
  heartbeatAgeSeconds?: number
  /** Someone switching tapflow on partway through a run: the extension reads as `activated` until
   *  `systemextensionsctl` has been asked this many times, and as this build's version after. Counted
   *  across the whole test, so every probe before the wait moves the moment — callers say which. */
  approvedAfterLooks?: number
  /** `booted` shows up only once `systemextensionsctl` has been asked more than this many times — a
   *  simulator started *during* the approval wait rather than before the command ran. */
  bootedAfterListLooks?: number
}) {
  const {
    shipped = SHIPPED, installed = SHIPPED, activated = SHIPPED, activatedState,
    shippedExt = shipped,
    filterRunning = true, booted = [], relayUp = false, heartbeatAgeSeconds = 0, approvedAfterLooks,
    bootedAfterListLooks,
  } = opts
  mockReadFileSync.mockImplementation((p) => {
    if (String(p) === FILTER_STATE_FILE) {
      return JSON.stringify({
        at: Math.floor(Date.now() / 1000) - heartbeatAgeSeconds, pulseSeconds: 5, rule: [],
      }) as never
    }
    // `hostLogTail` reads a log that need not exist.
    return '' as never
  })
  mockExistsSync.mockImplementation((p) => {
    const s = String(p)
    if (s === FILTER_STATE_FILE) return filterRunning
    if (s.startsWith(NET_FILTER_APP)) return installed !== null
    if (s.includes('TapflowNetFilter.app')) return shipped !== null
    // Xcode present, so the doctor's **normal** path runs. Without it every doctor assertion below
    // exercised the no-Xcode early return instead, and the splice on the main path was never reached.
    if (s === '/Applications/Xcode.app') return true
    return false
  })
  let listLooks = 0
  mockExecFileSync.mockImplementation((cmd, args) => {
    if (String(cmd).endsWith('/systemextensionsctl')) {
      listLooks++
      const approved = approvedAfterLooks !== undefined && listLooks > approvedAfterLooks
      return listing(approved ? shippedExt : activated, activatedState) as never
    }
    if (String(cmd) === '/usr/bin/xcrun') {
      const up = bootedAfterListLooks === undefined || listLooks > bootedAfterListLooks ? booted : []
      return JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-0': up.map((name) => ({ name, state: 'Booted' })) } }) as never
    }
    if (String(cmd) === '/usr/sbin/lsof') {
      // `lsof` exits non-zero when nothing holds the port, and `execFileSync` turns that into a throw.
      if (!relayUp) throw new Error('lsof: no process')
      return '4321\n' as never
    }
    if (String(cmd).endsWith('/defaults')) {
      const path = String((args as string[])[1] ?? '')
      // Three plists now, and which one is being asked for is in the path: the app in
      // `/Applications`, the app in the package, and the system extension nested inside that.
      const v = path.startsWith(NET_FILTER_APP) ? installed
        : path.includes('SystemExtensions') ? shippedExt
          : shipped
      if (v === null) throw new Error('no such plist')
      return `${v}\n` as never
    }
    return '' as never
  })
}

/** The host binary answering `--install`. */
const hostExits = (code: number) => {
  mockSpawnSync.mockImplementation((cmd, args) => {
    if (String(cmd) === '/usr/bin/ditto') return { status: 0, stdout: '', stderr: '' } as never
    // The disable succeeds unless a test says otherwise. `code` is what `--install` answers, and
    // letting it answer for `--off` too would turn every exit-code case into a disable failure.
    if ((args as string[] | undefined)?.includes('--off')) return { status: 0, stdout: '', stderr: '' } as never
    return { status: code, stdout: '', stderr: '' } as never
  })
}

const dittoCalls = () =>
  mockSpawnSync.mock.calls.filter((c) => String(c[0]) === '/usr/bin/ditto')
const hostCalls = (flag: string) =>
  mockSpawnSync.mock.calls.filter((c) => (c[1] as string[] | undefined)?.includes(flag))
/** Index into the spawn log, so ordering can be asserted rather than assumed. */
const spawnOrder = () =>
  mockSpawnSync.mock.calls.map((c) => (String(c[0]) === '/usr/bin/ditto' ? 'ditto' : String((c[1] as string[] | undefined)?.[0])))

describe('net filter — reading what the Mac has', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  it('reads the activated version, not the app on disk', () => {
    // **The distinction this module exists for.** On the ordinary upgrade path the two disagree:
    // `--install` answers "needs a reboot" and leaves the new app in /Applications while the kernel
    // keeps running the old provider. Comparing files would call that healthy.
    machine({ installed: SHIPPED, activated: OLDER })
    expect(readNetFilterState()).toEqual({
      shippedHost: SHIPPED, installedHost: SHIPPED, shippedExt: SHIPPED, activatedExt: OLDER,
    })
  })

  it('does not count an extension that is listed but not activated', () => {
    // A replaced extension stays in the list as `terminated waiting to uninstall on reboot`, which is
    // exactly the state a check that only grepped for the bundle id would read as healthy.
    machine({ activated: OLDER, activatedState: '[terminated waiting to uninstall on reboot]' })
    expect(readNetFilterState().activatedExt).toBeNull()
  })

  it('says nothing rather than guessing when the command cannot run', () => {
    machine({})
    // `endsWith`, not `===`: the code calls `/usr/bin/systemextensionsctl`, so an equality check on the
    // bare name never matched. The test passed anyway — the mock's fallback returned a version string,
    // `activatedVersion` found no bundle id in it and returned null from the loop exit. Green, and the
    // `catch` this test is named after was never entered.
    mockExecFileSync.mockImplementation((cmd) => {
      if (String(cmd).endsWith('/systemextensionsctl')) throw new Error('not found')
      return `${SHIPPED}\n` as never
    })
    expect(readNetFilterState().activatedExt).toBeNull()
    expect(mockExecFileSync.mock.calls.some((c) => String(c[0]).endsWith('/systemextensionsctl'))).toBe(true)
  })

  it('gives each probe a deadline, so a wedged Mac cannot hang the doctor', () => {
    // **A shape check, and it says so.** That the process is actually killed is node's contract, not
    // ours; what this discriminates is the deletion — a probe going back to no deadline at all, which
    // is what both of these were.
    machine({})
    readNetFilterState()
    const probes = mockExecFileSync.mock.calls.filter((c) =>
      /systemextensionsctl|defaults/.test(String(c[0])))
    expect(probes.length).toBeGreaterThan(1)
    for (const [cmd, , opts] of probes) {
      expect((opts as { timeout?: number })?.timeout, `${String(cmd)} can hang forever`).toBeGreaterThan(0)
    }
  })
})

describe('net filter — installing', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks(); hostExits(0) })
  afterEach(() => { vi.restoreAllMocks() })

  it('puts the executable bit back on what the tarball flattened', () => {
    // **Measured, not hypothetical.** The app arrives from a pnpm-packed tarball at `rw-r--r--`, and
    // `ditto` copies that faithfully into /Applications, where `--install` cannot then run. The
    // package's `postinstall` chmods `bin/` one level deep, which for a bundle sets the mode of the
    // directory and never reaches `Contents/MacOS`.
    machine({ installed: null, activated: null })
    bundleOnDisk()
    installNetFilter()
    const chmodded = mockChmodSync.mock.calls.map((c) => String(c[0]))
    // **The mode, not only the path.** Asserting the call alone leaves `chmodSync(p, 0o400)` green —
    // which reintroduces exactly the unrunnable binary this function exists to prevent.
    for (const call of mockChmodSync.mock.calls) expect(call[1]).toBe(0o755)
    expect(chmodded).toContain(`${NET_FILTER_APP}/Contents/MacOS/TapflowNetFilter`)
    expect(chmodded, 'the nested system extension is an executable too').toContain(
      `${NET_FILTER_APP}/Contents/Library/SystemExtensions/dev.tapflow.netfilter.ext.systemextension/Contents/MacOS/dev.tapflow.netfilter.ext`,
    )
    expect(chmodded, 'files outside Contents/MacOS are not executables').not.toContain(`${NET_FILTER_APP}/Contents/Info.plist`)
  })

  it('copies and activates when nothing is installed', () => {
    machine({ installed: null, activated: null })
    expect(installNetFilter()).toEqual({ status: 'installed' })
    // The positive control the "does not touch /Applications" assertions below need: this is what the
    // same spy sees when the work does happen.
    expect(dittoCalls()).toHaveLength(1)
    expect(String(dittoCalls()[0][1]?.[1])).toBe(NET_FILTER_APP)
  })

  it('does nothing when the activated version is already the shipped one', () => {
    machine({})
    expect(installNetFilter()).toEqual({ status: 'already-current' })
    expect(dittoCalls(), 'it reinstalled something that was already current').toHaveLength(0)
  })

  it('installs when the files match but the activated version is behind', () => {
    // The reboot-pending Mac. Files agree, so a file comparison would skip the work; the kernel is
    // still running the old provider and the dashboard still says the Mac is not set up.
    machine({ installed: SHIPPED, activated: OLDER })
    expect(installNetFilter()).toEqual({ status: 'installed' })
    expect(dittoCalls()).toHaveLength(1)
  })

  it('compares versions as numbers, not as strings', () => {
    // `'9999999999' > '1787675754'` is true either way; a *shorter* newer version is what separates
    // them. Every other fixture here is the same width, so without this a string comparison passes.
    machine({ installed: SHORT_BUT_NEWER, activated: SHORT_BUT_NEWER })
    expect(installNetFilter()).toMatchObject({ status: 'refused-downgrade' })

    machine({ shipped: SHORT_BUT_NEWER, installed: OLDER, activated: OLDER })
    expect(installNetFilter(), 'a genuinely newer package was refused').toMatchObject({ status: 'installed' })
  })

  it('protects what the Mac is running even when the app is gone from /Applications', () => {
    // macOS keeps an activated extension when its container app is deleted. Reading the app alone
    // skipped the guard entirely there, and an older checkout would walk in and replace a filter that
    // was working.
    machine({ installed: null, activated: NEWER })
    expect(installNetFilter()).toMatchObject({ status: 'refused-downgrade', installed: NEWER })
    expect(dittoCalls()).toHaveLength(0)
  })

  it('refuses to replace a newer filter, and does not touch /Applications', () => {
    // `/Applications` holds one copy for the whole Mac while each checkout judges it by its own
    // node_modules — so an older checkout running this would break the newer agent.
    machine({ installed: NEWER, activated: NEWER })
    expect(installNetFilter()).toEqual({ status: 'refused-downgrade', installed: NEWER, shipped: SHIPPED })
    expect(dittoCalls()).toHaveLength(0)
  })

  it('reports a package with no filter app, and does not touch /Applications', () => {
    machine({ shipped: null, installed: null, activated: null })
    expect(installNetFilter()).toEqual({ status: 'no-artifact' })
    expect(dittoCalls()).toHaveLength(0)
  })

  // ── taking the filter out of the flow path before replacing it ──────────────────────────────
  //
  // A content filter is `filterSockets`: every new flow on the Mac waits for a verdict from the
  // provider. Replacing the extension kills that provider while the configuration stays enabled, and
  // measured on 2026-09-02 the Mac's own traffic then timed out until a restart. Disabling first
  // means that state never exists.

  it('switches the filter off before the copy and again before the activation', () => {
    machine({ installed: OLDER, activated: OLDER })
    expect(installNetFilter()).toEqual({ status: 'installed' })
    // **Order, not presence.** All four spawns exist whichever way round they go, so counting them
    // cannot tell the working sequence from the broken one.
    //
    // **Two disables, because two different things restart the filter session.** The copy itself does:
    // `ditto` into `/Applications` makes macOS post an installed-apps change and `nesessionmanager`
    // restarts every filter session on it, on its own timing — measured 2026-09-03, 69ms after the
    // disable that used to follow the copy, and on 2026-09-02 that same notification landed on an
    // enabled session and took the Mac's network down for 2m34s. So one disable has to be earlier than
    // an event nothing here controls. The activation restarts it too, and that one is ours, so the
    // second disable sits immediately before it and is the gate.
    expect(spawnOrder()).toEqual(['--off', 'ditto', '--off', '--install'])
  })

  it('asks the shipped binary for the disable that runs before the copy', () => {
    // **Which binary, not just which order** — and this is the whole reason the earlier disable is
    // safe now when the same idea was rejected before. Asking `/Applications` means asking whatever
    // happened to be installed, and a build older than the flag does not refuse it: every
    // unrecognised argument fell through to `.configure`, which writes `isEnabled = true`, so the
    // request to switch the filter off switched it on and answered 0. The binary this package ships
    // always understands it.
    //
    // Measured 2026-09-03: run from the package directory it disabled the **existing** configuration
    // — same `NEFilterManager` UUID, session `disconnected — Configuration was disabled` — rather
    // than creating a second one. `/Applications` is required for system-extension activation, not
    // for `NEFilterManager`.
    machine({ installed: OLDER, activated: OLDER })
    bundleOnDisk()
    expect(installNetFilter()).toEqual({ status: 'installed' })

    const offs = hostCalls('--off').map((c) => String(c[0]))
    expect(offs).toHaveLength(2)
    // **Executable, not just named.** A tarball need not carry file modes and pnpm's does not — which
    // is the whole reason `restoreExecutableBits` exists — so the package's own binary arrives at
    // `rw-r--r--` and `spawnSync` answers `status: null` for it. This call is best-effort by design, so
    // nothing downstream would report that: the disable would silently not happen and the ordering the
    // rest of this test asserts would be decoration.
    expect(mockChmodSync.mock.calls.map((c) => String(c[0])),
      'the binary the pre-copy disable runs was never made executable').toContain(offs[0])
    expect(offs[0], 'the pre-copy disable named a path that is not the host binary')
      .toBe(`${SHIPPED_APP}/Contents/MacOS/TapflowNetFilter`)
    expect(offs[0], 'the pre-copy disable asked the installed binary, which may not know the flag')
      .not.toMatch(new RegExp(`^${NET_FILTER_APP}`))
    expect(offs[0], 'the pre-copy disable did not ask a TapflowNetFilter at all').toContain('TapflowNetFilter.app')
    expect(offs[1], 'the pre-activation disable must ask the binary the copy just landed')
      .toMatch(new RegExp(`^${NET_FILTER_APP}`))
  })

  it('does not claim the network is unaffected when the copy fails after the filter went off', () => {
    // `filterLeftDisabled` is what `migrate` and `setup` print "your network is unaffected" from. The
    // earlier disable may already have taken by the time `ditto` fails, and answering a flat `false`
    // here would tell someone their filter is up while it is switched off — the same false
    // reassurance #732 removed from the unconfirmed banner, reintroduced one branch over.
    machine({ installed: OLDER, activated: OLDER })
    mockSpawnSync.mockImplementation((cmd, args) => {
      if (String(cmd) === '/usr/bin/ditto') return { status: 1, stdout: '', stderr: 'ditto: no space' } as never
      if ((args as string[] | undefined)?.includes('--off')) return { status: 0, stdout: '', stderr: '' } as never
      return { status: 0, stdout: '', stderr: '' } as never
    })

    expect(installNetFilter()).toEqual({
      status: 'failed', code: 1, detail: 'ditto: no space', filterLeftDisabled: true,
    })
  })

  it('says the filter is off when the pre-copy disable took and the second one did not', () => {
    // **The twin of the `ditto` case above, and the one that was left unobserved.** The existing
    // failure test makes *every* `--off` fail, so `false` and `preOffTook` are the same value in it —
    // the branch reads as covered while nothing distinguishes them. Here the package's own binary
    // succeeds (it always understands the flag) and the copied one does not, which is the ordinary
    // shape of a save that gets refused.
    machine({ installed: OLDER, activated: OLDER })
    mockSpawnSync.mockImplementation((cmd, args) => {
      if (String(cmd) === '/usr/bin/ditto') return { status: 0, stdout: '', stderr: '' } as never
      if ((args as string[] | undefined)?.includes('--off')) {
        return String(cmd).startsWith(NET_FILTER_APP)
          ? { status: 3, stdout: '', stderr: 'save refused' } as never
          : { status: 0, stdout: '', stderr: '' } as never
      }
      return { status: 0, stdout: '', stderr: '' } as never
    })

    expect(installNetFilter()).toMatchObject({ status: 'failed', code: 3, filterLeftDisabled: true })
  })

  it('does not say a filter was switched off when there was none to switch off', () => {
    // `--off` treats an absent configuration as a success on purpose, so its exit code alone answers
    // "yes" on a Mac that never had a filter. `filterLeftDisabled` is what both commands print *"the
    // filter is switched off"* from, and saying that to someone whose first install failed is a wrong
    // diagnosis dressed as a remedy.
    machine({ installed: null, activated: null, filterRunning: false })
    mockSpawnSync.mockImplementation((cmd) => (String(cmd) === '/usr/bin/ditto'
      ? { status: 1, stdout: '', stderr: 'ditto: no space' } as never
      : { status: 0, stdout: '', stderr: '' } as never))

    expect(installNetFilter()).toEqual({
      status: 'failed', code: 1, detail: 'ditto: no space', filterLeftDisabled: false,
    })
  })

  it('does not explain a failed disable with a line the earlier one wrote', () => {
    // The host appends to a single log, so once two runs share it "the last line" stops meaning "this
    // run". With the pre-copy disable now always writing one, a second disable that dies before
    // logging anything would otherwise be reported to the operator as `filter disabled` — a success
    // line offered as the cause of a failure.
    machine({ installed: OLDER, activated: OLDER })
    mockReadFileSync.mockImplementation((p) => (String(p) === FILTER_STATE_FILE
      ? JSON.stringify({ at: Math.floor(Date.now() / 1000), pulseSeconds: 5, rule: [] }) as never
      : 'host launched\nfilter disabled' as never))
    mockSpawnSync.mockImplementation((cmd, args) => {
      if (String(cmd) === '/usr/bin/ditto') return { status: 0, stdout: '', stderr: '' } as never
      if ((args as string[] | undefined)?.includes('--off') && String(cmd).startsWith(NET_FILTER_APP)) {
        return { status: 3, stdout: '', stderr: '' } as never
      }
      return { status: 0, stdout: '', stderr: '' } as never
    })

    const outcome = installNetFilter()
    expect(outcome).toMatchObject({ status: 'failed', code: 3 })
    expect((outcome as { detail: string }).detail, 'a success line was offered as the failure reason')
      .toBe('could not switch the filter off before replacing it')
  })

  it('refuses when the app is gone and an extension is still enforcing', () => {
    // macOS keeps an extension activated when its container app is deleted, and the agent's whole
    // layer-1 path is that binary. The extension version used to stand in for the host's; now it only
    // gives a lower bound, because a host-only build moves one and not the other. So this Mac may be
    // running a newer host than this checkout carries and nothing here can tell.
    machine({ installed: null, activated: OLDER })
    expect(installNetFilter()).toEqual({ status: 'refused-host-unknown', activated: OLDER })
    expect(mockSpawnSync, 'it replaced an install it could not judge').not.toHaveBeenCalled()
  })

  it('still installs on a Mac with no filter at all', () => {
    // The other side of the refusal above, and the reason it is conditioned on an activated extension
    // rather than on the missing app: a clean Mac has neither, and must not be refused.
    machine({ installed: null, activated: null })
    expect(installNetFilter()).toEqual({ status: 'installed' })
  })

  it('stops before activating when the disable did not take', () => {
    machine({ installed: OLDER, activated: OLDER })
    mockSpawnSync.mockImplementation((cmd, args) => {
      if ((args as string[] | undefined)?.includes('--off')) return { status: 3, stdout: '', stderr: 'save failed' } as never
      return { status: 0, stdout: '', stderr: '' } as never
    })
    // The copy has landed but nothing is activated, so the Mac is still running what it was running.
    // Stopping costs an upgrade; continuing costs the Mac's network.
    expect(installNetFilter()).toMatchObject({ status: 'failed', filterLeftDisabled: false })
    expect(hostCalls('--install')).toHaveLength(0)
  })

  it('reports the filter left off when the activation fails after a disable', () => {
    machine({ installed: OLDER, activated: OLDER })
    hostExits(2)
    // The state matters more than the failure: a filter left off is a working Mac with no iOS
    // network control, and every version on it still reads as correct.
    expect(installNetFilter()).toMatchObject({ status: 'failed', code: 2, filterLeftDisabled: true })
  })

  it('does not claim the filter is off after the reboot path, which turns it back on', () => {
    // `willCompleteAfterReboot` still runs `configureFilter` — deliberately, since the host is the
    // only way a device is put back online — so the filter is on and the old provider enforces it
    // until the restart. Approval is the opposite: it dies before `configureFilter`.
    machine({ installed: OLDER, activated: OLDER })
    hostExits(5)
    expect(installNetFilter()).toEqual({ status: 'needs-reboot' })

    vi.resetAllMocks()
    machine({ installed: OLDER, activated: OLDER })
    hostExits(4)
    expect(installNetFilter()).toEqual({ status: 'needs-approval', filterLeftDisabled: true })
  })

  it('gives every process it starts a deadline', () => {
    // **The lock-in this routine can create is what makes this load-bearing.** It switches the filter
    // off first, so a spawn that never returns leaves the Mac with no filter, no message, and — until
    // the currency check learned to read the heartbeat — nothing that would repair it on a later run.
    // `--install` can legitimately sit on a macOS approval dialog; none of the three may sit forever.
    machine({ installed: OLDER, activated: OLDER })
    expect(installNetFilter()).toMatchObject({ status: 'installed' })
    expect(spawnOrder()).toEqual(['--off', 'ditto', '--off', '--install'])
    for (const [cmd, args, opts] of mockSpawnSync.mock.calls) {
      const what = String((args as string[] | undefined)?.[0] ?? cmd)
      expect((opts as { timeout?: number } | undefined)?.timeout, `${what} can hang forever`)
        .toBeGreaterThan(0)
    }
  })

  // ── did the filter actually come back? (#725) ───────────────────────────────────────────────
  //
  // The host's exit 0 means the preference save was not refused, which is smaller than "it works" —
  // `Host/main.swift` says so itself. The framework hands the configuration to the provider
  // afterwards with nothing coming back, and by then this routine has switched the filter off on the
  // strength of that report.

  it('reports installed when a filter reports itself running', () => {
    // The fixture rewrites the heartbeat on every read, so it crosses the baseline second on its own
    // — which is what a provider coming up actually does, and why this one is allowed to wait.
    machine({ installed: OLDER, activated: OLDER })
    expect(installNetFilter({ confirmDeadlineMs: 4_000 })).toEqual({ status: 'installed' })
  })

  it('does not accept a heartbeat written before the install', () => {
    // **The false success this whole step exists to prevent, and freshness alone cannot see it.** The
    // previous provider pulses every five seconds and its file survives the activation that killed it
    // — removal is asynchronous, two hops after `--off` returns — so twelve seconds old is still
    // inside the fifteen-second window `isFilterEnforcing` calls alive. Reading it would report
    // "available now" over a Mac where nothing came back.
    machine({ installed: OLDER, activated: OLDER, heartbeatAgeSeconds: 12 })
    expect(installNetFilter({ confirmDeadlineMs: 0 }),
      'a dead provider\'s last pulse was read as the new one starting').toEqual({ status: 'installed-unconfirmed' })
  })

  it('does not accept a heartbeat from the same second as the install', () => {
    // **The boundary, and it is exclusive on purpose.** The file carries whole seconds, so a pulse
    // written in the second the activation returned could be either provider. One more second of
    // waiting is cheaper than resolving that ambiguity in favour of success.
    machine({ installed: OLDER, activated: OLDER, heartbeatAgeSeconds: 0 })
    expect(installNetFilter({ confirmDeadlineMs: 0 })).toEqual({ status: 'installed-unconfirmed' })
  })

  it('still reads a merely-fresh heartbeat as running for doctor', () => {
    // The other half: `doctor` asks whether anything is filtering *now* and passes no baseline, so the
    // same twelve-second-old file is a running filter to it. Tightening the shared function for the
    // installer's question must not tighten that one.
    machine({ heartbeatAgeSeconds: 12 })
    expect(isFilterEnforcing()).toBe(true)
    expect(isFilterEnforcing(Date.now(), Math.floor(Date.now() / 1000)),
      'a baseline was ignored').toBe(false)
  })

  it('reports it could not confirm when nothing starts enforcing', () => {
    // **Not a failure.** The app is in place and the extension is activated; what is unknown is
    // whether anything is filtering. Reporting `installed` here is the claim this check exists to
    // stop making, and it is the claim the banner turns into "available now".
    machine({ installed: OLDER, activated: OLDER, filterRunning: false })
    expect(installNetFilter({ confirmDeadlineMs: 0 })).toEqual({ status: 'installed-unconfirmed' })
  })

  it('waits rather than deciding on the first look', () => {
    // A provider launched fresh takes seconds to apply its settings — 5.8 measured, one run in five
    // 21.3 — so asking once and answering would report failure on almost every real replace.
    // **The heartbeat is dated after the baseline**, so the only thing gating this is the file
    // appearing. Left at the current second it would also be waiting for the clock to tick, and the
    // elapsed assertion below would be measuring that rather than the sleep.
    machine({ installed: OLDER, activated: OLDER, heartbeatAgeSeconds: -2 })
    // **One look happens before the loop.** The disable that runs before the copy asks whether a filter
    // was running at all, so the heartbeat is read once outside the confirmation — and this threshold
    // has to skip it or the loop gets credited with a look it did not make and sleeps one time fewer.
    // Coupled to that count on purpose: another read added ahead of the loop should fail here rather
    // than quietly shorten what this test measures.
    const BEFORE_LOOP = 1
    let looks = 0
    mockExistsSync.mockImplementation((p) => {
      const q = String(p)
      if (q === FILTER_STATE_FILE) return ++looks > BEFORE_LOOP + 2
      if (q.startsWith(NET_FILTER_APP) || q.includes('TapflowNetFilter.app')) return true
      return q === '/Applications/Xcode.app'
    })
    const began = Date.now()
    expect(installNetFilter({ confirmDeadlineMs: 8_000 })).toEqual({ status: 'installed' })
    expect(looks, 'it answered on the first look').toBeGreaterThan(BEFORE_LOOP + 2)
    // **Elapsed, not just the count.** Counting alone passes with `CONFIRM_POLL_MS` at zero or the
    // sleep deleted, which turns a thirty-second wait into millions of `existsSync` calls.
    expect(Date.now() - began, 'it spun instead of sleeping between looks').toBeGreaterThanOrEqual(2 * 400)
  })

  it('does not wait on the paths where there is nothing to confirm', () => {
    // Approval dies before the filter is re-enabled, and the reboot path leaves the previous provider
    // enforcing until the restart. Neither banner claims the filter is working, and spending the
    // deadline before telling someone to reboot is a cost with no answer at the end of it.
    for (const [code, status] of [[4, 'needs-approval'], [5, 'needs-reboot']] as const) {
      vi.resetAllMocks()
      machine({ installed: OLDER, activated: OLDER, filterRunning: false })
      hostExits(code)
      const began = Date.now()
      expect(installNetFilter({ confirmDeadlineMs: 5_000 }), `exit ${code}`).toMatchObject({ status })
      expect(Date.now() - began, `exit ${code} spent the confirmation deadline`).toBeLessThan(2_000)
    }
  })

  // ── a filter that was switched off and never turned back on ─────────────────────────────────

  it('reinstalls when the versions all match but nothing is enforcing', () => {
    // The state the sequence above creates when it is interrupted between `--off` and `--install`:
    // right app, right activated extension, no filter. `systemextensionsctl` still says
    // `[activated enabled]` — that is the system extension, not `NEFilterManager.isEnabled` — so a
    // version-only check calls this Mac current and the condition becomes permanent.
    machine({ filterRunning: false })
    // `installed-unconfirmed` rather than `installed`: nothing was enforcing before the run and the
    // fixture keeps it that way, so the confirmation at the end correctly finds nothing. The zero
    // deadline asks once — a real run would spend thirty seconds proving the same thing.
    expect(installNetFilter({ confirmDeadlineMs: 0 })).toEqual({ status: 'installed-unconfirmed' })
    expect(dittoCalls(), 'it declined to restore a filter that was switched off').toHaveLength(1)
  })

  it('finds the heartbeat at the fallback path when the first one is stale', () => {
    // The provider writes to `/tmp` when it cannot write `/Library`, which leaves an old file at the
    // first path and a live one at the second. Answering from the first alone read that Mac as
    // stopped and made every run pay the disable/enable cycle.
    machine({})
    mockExistsSync.mockImplementation((p) => {
      const q = String(p)
      if (q === FILTER_STATE_FILE || q === FILTER_STATE_FALLBACK) return true
      if (q.startsWith(NET_FILTER_APP)) return true
      if (q.includes('TapflowNetFilter.app')) return true
      return q === '/Applications/Xcode.app'
    })
    mockReadFileSync.mockImplementation((p) => {
      const now = Math.floor(Date.now() / 1000)
      if (String(p) === FILTER_STATE_FILE) return JSON.stringify({ at: now - 3600, pulseSeconds: 5 }) as never
      if (String(p) === FILTER_STATE_FALLBACK) return JSON.stringify({ at: now, pulseSeconds: 5 }) as never
      return '' as never
    })
    expect(installNetFilter()).toEqual({ status: 'already-current' })
    expect(dittoCalls(), 'a live filter was replaced because the first state file was old').toHaveLength(0)
  })

  it('treats a heartbeat older than three pulses as stopped', () => {
    machine({})
    mockReadFileSync.mockImplementation((p) => (String(p) === FILTER_STATE_FILE
      ? JSON.stringify({ at: Math.floor(Date.now() / 1000) - 16, pulseSeconds: 5 }) as never
      : '' as never))
    // A provider that died leaves its last file behind; only the clock says so.
    expect(installNetFilter({ confirmDeadlineMs: 0 })).toMatchObject({ status: 'installed-unconfirmed' })
  })

  // ── the host and the extension are two versions now (#724) ──────────────────────────────────
  //
  // `build.sh` stamped one number into both, so comparing a host version against an extension one was
  // invisible rather than harmless. Once a host-only rebuild leaves them different, every comparison
  // that crosses has to be found.

  it('points at a plist that is actually in the committed bundle', async () => {
    // **Against the real filesystem, because the mocks cannot see this.** They match paths by
    // substring, so a path with `Contents/Contents` in it satisfies every one of them — and the first
    // version of this shipped exactly that, reading `null` on every real Mac. Null there means "this
    // package carries no filter", so both commands refused with *reinstall tapflow*, which could not
    // fix it, and 328 tests stayed green.
    const { existsSync: realExists } = await vi.importActual<typeof import('node:fs')>('node:fs')
    const app = join(process.cwd(), 'node_modules', '@tapflowio', 'ios-agent', 'bin', 'TapflowNetFilter.app')
    const root = realExists(app)
      ? app
      : join(process.cwd(), '..', 'ios-agent', 'bin', 'TapflowNetFilter.app')
    expect(realExists(root), `no shipped app to check against at ${root}`).toBe(true)
    // The exact thing `bundleVersion` will `defaults read`.
    expect(
      realExists(join(extensionBundle(root), 'Contents', 'Info.plist')),
      'the extension bundle path does not resolve to a plist in the shipped app',
    ).toBe(true)
  })

  it('is not current when only the app in /Applications is behind', () => {
    // The shape a host-only release produces, and the one the split exists to make ordinary. The
    // extension macOS runs is already ours; the binary the agent executes is not.
    machine({ installed: OLDER, activated: SHIPPED, shippedExt: SHIPPED })
    expect(installNetFilter()).toEqual({ status: 'installed' })
    expect(dittoCalls(), 'a stale host binary was left in place').toHaveLength(1)
  })

  it('is not current when only the extension is behind', () => {
    machine({ installed: SHIPPED, activated: OLDER, shippedExt: SHIPPED })
    expect(installNetFilter()).toEqual({ status: 'installed' })
  })

  it('is current only when both agree', () => {
    machine({ installed: SHIPPED, activated: SHIPPED, shippedExt: SHIPPED })
    expect(installNetFilter()).toEqual({ status: 'already-current' })
    expect(dittoCalls()).toHaveLength(0)
  })

  it('does not read a host version as if it were an extension version', () => {
    // **The crossing this whole change is about.** Host `NEWER`, extension `OLDER`: comparing the
    // host against `shippedExt` would call the Mac newer and refuse, and comparing the extension
    // against `shippedHost` would call it older and install over a newer host. Neither is a judgement
    // anyone made — they are two different measurements put on one scale.
    machine({ installed: NEWER, activated: OLDER, shippedExt: SHIPPED })
    expect(installNetFilter()).toEqual({ status: 'refused-downgrade', installed: NEWER, shipped: SHIPPED })

    vi.resetAllMocks(); hostExits(0)
    machine({ installed: OLDER, activated: NEWER, shippedExt: SHIPPED })
    expect(installNetFilter()).toEqual({ status: 'refused-downgrade', installed: NEWER, shipped: SHIPPED })
  })

  it('judges the Mac\'s extension against the extension this package carries', () => {
    // **The fixture that had to exist for any of this to be testable.** Every case above happens to
    // ship a host and an extension at the same version, which is what every build produced before the
    // split — and on that fixture a guard comparing the Mac's extension against our *host* version is
    // indistinguishable from a correct one.
    //
    // A host-only release is the first thing to carry two different numbers: host `NEWER`, extension
    // `SHIPPED`. A Mac running extension `NEWER` is then newer than us and must be refused, and only
    // the extension-against-extension comparison can say so.
    machine({ shipped: NEWER, shippedExt: SHIPPED, installed: NEWER, activated: NEWER })
    expect(installNetFilter()).toEqual({ status: 'refused-downgrade', installed: NEWER, shipped: SHIPPED })
    expect(dittoCalls(), 'it installed over an extension newer than its own').toHaveLength(0)
  })

  it('judges the app on disk against the app this package carries', () => {
    // The mirror. Package host `SHIPPED`, extension `OLDER`; the Mac's app is `NEWER`. Comparing the
    // installed host against our *extension* version would read the Mac as older and replace a newer
    // binary the agent on this Mac depends on.
    machine({ shipped: SHIPPED, shippedExt: OLDER, installed: NEWER, activated: OLDER })
    expect(installNetFilter()).toEqual({ status: 'refused-downgrade', installed: NEWER, shipped: SHIPPED })
    expect(dittoCalls()).toHaveLength(0)
  })

  // ── devices in use ──────────────────────────────────────────────────────────────────────────

  it('refuses while a simulator is booted, and touches nothing', () => {
    machine({ installed: OLDER, activated: OLDER, booted: ['iPhone 17'] })
    expect(installNetFilter()).toEqual({ status: 'refused-devices-busy', busy: ['simulator iPhone 17'] })
    // **Before the disable, not only before the copy.** A refusal that has already switched the
    // filter off has interrupted the thing it refused in order to avoid.
    expect(mockSpawnSync).not.toHaveBeenCalled()
  })

  it('counts a relay on :4000 as in use, because no device list can show a browser', () => {
    machine({ installed: OLDER, activated: OLDER, relayUp: true })
    expect(installNetFilter()).toEqual({ status: 'refused-devices-busy', busy: ['a relay serving on :4000'] })
  })

  it('replaces anyway when the caller says to', () => {
    machine({ installed: OLDER, activated: OLDER, booted: ['iPhone 17'], relayUp: true })
    expect(installNetFilter({ ignoreRunningDevices: true })).toEqual({ status: 'installed' })
    expect(spawnOrder()).toEqual(['--off', 'ditto', '--off', '--install'])
  })

  it('does not refuse for a device that is present but not booted', () => {
    machine({ installed: OLDER, activated: OLDER })
    mockExecFileSync.mockImplementation((cmd, args) => {
      if (String(cmd) === '/usr/bin/xcrun') {
        return JSON.stringify({ devices: { r: [{ name: 'iPhone 17', state: 'Shutdown' }] } }) as never
      }
      if (String(cmd) === '/usr/sbin/lsof') throw new Error('lsof: no process')
      if (String(cmd).endsWith('/systemextensionsctl')) return listing(OLDER) as never
      if (String(cmd).endsWith('/defaults')) {
        return `${String((args as string[])[1] ?? '').startsWith(NET_FILTER_APP) ? OLDER : SHIPPED}\n` as never
      }
      return '' as never
    })
    expect(installNetFilter()).toMatchObject({ status: 'installed' })
  })

  it('separates approval and reboot from failure', () => {
    for (const [code, status] of [[4, 'needs-approval'], [5, 'needs-reboot']] as const) {
      vi.resetAllMocks()
      machine({ installed: null, activated: null })
      hostExits(code)
      expect(installNetFilter(), `exit ${code}`).toMatchObject({ status })
    }
  })

  it('reports every other exit code as a failure, carrying the code', () => {
    for (const code of [1, 2, 3, 6, 7]) {
      vi.resetAllMocks()
      machine({ installed: null, activated: null })
      hostExits(code)
      expect(installNetFilter(), `exit ${code}`).toMatchObject({ status: 'failed', code })
    }
  })
})

describe('net filter — saying what the install is waiting on', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  /**
   * **Each stage is stamped with how many spawns had run when it was reported**, and that stamp is
   * the whole point.
   *
   * A list of stages on its own cannot tell a report made *before* a call from one made after it —
   * both leave the stages in the same order, and the second names a wait the person has already sat
   * through, which is the defect (#799). Pairing each stage with the spawn count pins the
   * interleaving without wrapping the spawn mock, which would mean reimplementing `hostExits`'s
   * three branches here to keep them in step.
   */
  function traced(code: number) {
    hostExits(code)
    const events: string[] = []
    /**
     * **The spawn count alone is blind to the two longest waits here**, which is why every mark
     * carries three counters. `readNetFilterState` is `execFileSync` (four probes, 10s each) and
     * `waitForEnforcing` is `Atomics.wait` plus `existsSync`/`readFileSync` — neither moves
     * `spawnSync`, so `checking` and `confirming` could each be reported *after* the wait they name
     * and the stamp would not change by one character.
     */
    const marks: { stage: InstallStage; spawns: number; reads: number; stats: number }[] = []
    return {
      events,
      marks,
      onProgress: (s: InstallStage) => {
        marks.push({
          stage: s,
          spawns: mockSpawnSync.mock.calls.length,
          reads: mockExecFileSync.mock.calls.length,
          stats: mockExistsSync.mock.calls.length,
        })
        events.push(`${s}@${mockSpawnSync.mock.calls.length}`)
      },
    }
  }

  /** A Mac with no filter at all, which is the path a first install takes. */
  function freshMac() {
    machine({ installed: null, activated: null })
    bundleOnDisk()
  }

  it('reports every stage before the call it describes, not after', () => {
    // The mutation: move any `onProgress` call below its `spawnSync`. The stage list alone would
    // still be in order; this ordering is what fails.
    freshMac()
    const { events, marks, onProgress } = traced(0)
    installNetFilter({ confirmDeadlineMs: 0, onProgress })
    // Both sequences, because either alone can be right while they interleave wrongly.
    expect(spawnOrder()).toEqual(['--off', 'ditto', '--off', '--install'])
    expect(events).toEqual([
      'checking@0',    // before `readNetFilterState`, which spawns nothing but is not free
      'disabling@0',   // before the pre-copy `--off`
      'copying@1',     // after that `--off`, before `ditto`
      'activating@2',  // after `ditto`, before the gate `--off` and `--install`
      'confirming@4',  // after both, before `waitForEnforcing`
    ])

    // **The two stages the spawn count cannot speak for.** Order is pinned above; these pin that the
    // wait each one names had not happened yet. Without them, moving either report below its wait
    // leaves all 386 tests green — the same defect as moving `copying` below `ditto`, which the
    // sequence above does catch, only invisible because the wait is not a spawn.
    expect(marks[0].stage).toBe('checking')
    expect(marks[0].reads, '`checking` was reported after the probe it names').toBe(0)
    expect(mockExecFileSync.mock.calls.length, 'the probe never ran, so the mark proves nothing')
      .toBeGreaterThan(0)

    expect(marks[4].stage).toBe('confirming')
    expect(mockExistsSync.mock.calls.length, '`confirming` was reported after the wait it names')
      .toBeGreaterThan(marks[4].stats)
  })

  it('says nothing extra, and nothing different, when no callback is given', () => {
    // Optional by design — two commands and ~50 call sites in this file predate it. The outcome must
    // not depend on whether anyone is listening.
    freshMac()
    hostExits(0)
    const withoutCb = installNetFilter({ confirmDeadlineMs: 0 })
    const orderWithout = spawnOrder()
    vi.resetAllMocks()
    freshMac()
    hostExits(0)
    const withCb = installNetFilter({ confirmDeadlineMs: 0, onProgress: () => {} })
    expect(withCb).toEqual(withoutCb)
    expect(withCb).toEqual({ status: 'installed-unconfirmed' })
    // **Not only the outcome.** A reporter that also changed what the install *did* would leave the
    // returned object identical and still be a different install.
    expect(spawnOrder()).toEqual(orderWithout)
  })

  it('does not say it is confirming on a path that never waits', () => {
    // Exit 4 dies before `configureFilter`, so there is no provider to come back and nothing to
    // watch for. The mutation: hoist `onProgress('confirming')` out of the `case 0` block.
    freshMac()
    // `4` as a literal, the way the exit-code cases above name theirs — the constant is private to
    // `net-filter.ts`, and exporting it to spell it here would widen that module's surface for a test.
    const { events, onProgress } = traced(4)
    expect(installNetFilter({ onProgress })).toEqual({ status: 'needs-approval', filterLeftDisabled: true })
    expect(events.some((e) => e.startsWith('confirming@'))).toBe(false)
    expect(events.some((e) => e.startsWith('activating@'))).toBe(true)
  })

  it('reports the check before the refusals, so a Mac that declines still says why it paused', () => {
    // `readNetFilterState` is `systemextensionsctl` plus three `defaults`, each bounded at 10s. A
    // refusal decided from that reading is the one case where the whole visible runtime is the
    // probe. The mutation: move `onProgress('checking')` below the guards.
    machine({ installed: NEWER, activated: NEWER })
    const { events, onProgress } = traced(0)
    expect(installNetFilter({ onProgress })).toMatchObject({ status: 'refused-downgrade' })
    // `@0` — the refusal is decided from the probe alone, so nothing was spawned before it.
    expect(events).toEqual(['checking@0'])
    expect(spawnOrder()).toEqual([])
  })

  it('front-loads the approval warning, because nothing later can say it', () => {
    // The host logs "needs user approval" to its own file and exits 4 only once its 120s deadline
    // has passed; a blocking `spawnSync` cannot read that in between. So this sentence is the only
    // warning the person gets. The mutation: drop it from the message.
    //
    // **And it names the button.** macOS 27's dialog highlights OK, which only dismisses it and leaves the
    // extension unapproved (measured 2026-09-17), so "approve it" alone sends people to the wrong one.
    expect(INSTALL_STAGE_MESSAGE.activating).toMatch(/Open System Settings/)
    expect(INSTALL_STAGE_MESSAGE.activating).toMatch(/not OK/)
    expect(INSTALL_STAGE_MESSAGE.activating).toContain('Network Extensions')
  })

  it('says the screen is coming when it was accepted up front, and keeps the path for when it does not', () => {
    // Nothing can check that the window appeared, so the line never says it did.
    const line = INSTALL_STAGE_MESSAGE['activating-with-sheet']
    expect(line).toMatch(/approval screen opens/i)
    expect(line).toContain('Network Extensions')
    expect(line).not.toMatch(/\bopened\b|\bis open\b/i)
  })

  it('carries a non-empty message for every stage and no stage it does not have', () => {
    // `Record<InstallStage, string>` already makes a *missing* key a type error. What it does not
    // catch is an empty string or a leftover key, and both print nothing useful to somebody waiting.
    // Same shape as `knownFlags` against `parseMode` in the filter's own Swift: two things that have
    // to agree, where only a test can say so.
    const stages: InstallStage[] = [
      'checking', 'disabling', 'copying', 'activating', 'activating-with-sheet', 'confirming',
    ]
    for (const s of stages) expect(INSTALL_STAGE_MESSAGE[s].trim(), s).not.toEqual('')
    expect(Object.keys(INSTALL_STAGE_MESSAGE).sort()).toEqual([...stages].sort())

    // **Anchored on the words, not only on the key.** Every other assertion in this file reads a
    // message *through* the map, so swapping two of its values satisfies all of them while the
    // install announces a copy as it disables. These read the content instead.
    expect(INSTALL_STAGE_MESSAGE.copying).toContain(NET_FILTER_APP)
    expect(INSTALL_STAGE_MESSAGE.checking).toMatch(/check/i)
    expect(INSTALL_STAGE_MESSAGE.disabling).toMatch(/out of the path/i)
    expect(INSTALL_STAGE_MESSAGE.confirming).toMatch(/running/i)
  })

  it('does not let a throwing reporter abandon the install', () => {
    // **Raised by two independent reviews, neither of which found a reaching path** — both callers
    // pass `step`, which is a `console.log`, and node's console swallows write errors. Guarded on
    // cost rather than likelihood: an exception escaping after `disabling` leaves the Mac with its
    // filter off, no outcome, and no banner. The mutation is deleting the `try` in `reportProgress`,
    // which turns this into a thrown `reporter exploded` instead of an outcome.
    freshMac()
    hostExits(0)
    expect(installNetFilter({
      confirmDeadlineMs: 0,
      onProgress: () => { throw new Error('reporter exploded') },
    })).toEqual({ status: 'installed-unconfirmed' })
    // And the install really ran rather than being skipped into a quiet no-op.
    expect(spawnOrder()).toEqual(['--off', 'ditto', '--off', '--install'])
  })

  it('reports activating even when the step it gates fails, and stops there', () => {
    // **A `failed` path, which nothing else here covers.** The gate `--off` refuses, so `--install`
    // never runs: no activation, no approval prompt, no two-minute wait — yet `activating` has been
    // printed. That is deliberate rather than overlooked. The line names the disable-then-activate
    // pair as one step, and moving it below the disable would bury a 15-second wait under the
    // `copying` label. What must hold is that nothing further is claimed: no `confirming`.
    freshMac()
    const events: InstallStage[] = []
    mockSpawnSync.mockImplementation(((cmd: unknown, args: unknown) => {
      if (String(cmd) === '/usr/bin/ditto') return { status: 0, stdout: '', stderr: '' }
      // The pre-copy disable runs from the package; the gate disable runs from /Applications.
      const isGateOff = (args as string[] | undefined)?.includes('--off')
        && String(cmd).startsWith(NET_FILTER_APP)
      return isGateOff
        ? { status: 3, stdout: '', stderr: 'save refused' }
        : { status: 0, stdout: '', stderr: '' }
    }) as never)

    expect(installNetFilter({ onProgress: (s) => events.push(s) }))
      .toMatchObject({ status: 'failed', code: 3 })
    expect(events).toEqual(['checking', 'disabling', 'copying', 'activating'])
  })
})

describe('net filter — following an approval through', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks(); hostExits(0) })
  afterEach(() => { vi.restoreAllMocks() })

  const HOST = `${NET_FILTER_APP}/Contents/MacOS/TapflowNetFilter`
  const LOG = '/tmp/tapflow-netfilter-host.log'
  /**
   * What the early ways out must hand back. **A value `installNetFilter` does not produce today** —
   * it always says the filter was left off — so an answer made up inside the flow cannot pass for it.
   */
  const HANDED: NeedsApproval = { status: 'needs-approval', filterLeftDisabled: false }
  /** After a wait in which nothing turned the filter on: observed off. */
  const OBSERVED_OFF = { status: 'needs-approval', filterLeftDisabled: true }

  /** The host run with no arguments — the configure mode that switches the filter on. */
  const switchOnRuns = () => mockSpawnSync.mock.calls.filter(
    (c) => String(c[0]) === HOST && ((c[1] as string[] | undefined) ?? []).length === 0)
  const openRuns = () => mockSpawnSync.mock.calls.filter((c) => String(c[0]) === '/usr/bin/open')

  /**
   * Somebody at a terminal. Every line they are shown is stamped with how many processes had been
   * spawned when it was said, so "before the window" and "before the switch" can be asserted rather
   * than read off the order of two separate logs.
   */
  function person(o: { answer?: boolean | 'cancelled'; interactive?: boolean; waitMs?: number } = {}) {
    const said: string[] = []
    const asked: string[] = []
    const deps: ApprovalDeps = {
      interactive: o.interactive ?? true,
      confirm: async (m) => { asked.push(m); return o.answer ?? true },
      say: (l) => { said.push(`${mockSpawnSync.mock.calls.length}|${l}`) },
      approvalWaitMs: o.waitMs ?? 0,
    }
    return { deps, said, asked }
  }

  /** Nothing installed, and a bundle on disk for the copy to restore modes on. */
  function freshMac() {
    machine({ installed: null, activated: null })
    bundleOnDisk()
  }

  /** The switch-on run answers with `result`; every other process succeeds. */
  function switchOnAnswers(result: { status: number | null; stderr?: string; error?: { code: string; message: string } }) {
    mockSpawnSync.mockImplementation(((cmd: unknown, args: unknown) => (
      String(cmd) === HOST && ((args as string[] | undefined) ?? []).length === 0
        ? { stdout: '', stderr: result.stderr ?? '', status: result.status, error: result.error }
        : { status: 0, stdout: '', stderr: '' }
    )) as never)
  }

  // **`approvedAfterLooks: 0` in the refusals below is deliberate.** It makes approval available at
  // once, so deleting the guard under test does not stall quietly — it carries on to switch the filter
  // on, and `confirmDeadlineMs: 0` makes that answer immediately rather than on a 30-second timeout.

  it('does not ask, open or wait when nobody is at a terminal', async () => {
    // Non-interactive runs print guidance instead (cli/AGENTS.md). The mutation is the `interactive`
    // guard: without it a CI log gets a prompt nobody will answer.
    machine({ activated: null, approvedAfterLooks: 0 })
    const { deps, asked } = person({ interactive: false })
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 })).toEqual(HANDED)
    expect(asked).toEqual([])
    expect(openRuns()).toHaveLength(0)
    expect(switchOnRuns()).toHaveLength(0)
  })

  it('leaves the Mac as it was when the offer is declined, and hands back what it was given', async () => {
    machine({ activated: null, approvedAfterLooks: 0 })
    const { deps, asked } = person({ answer: false })
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 })).toEqual(HANDED)
    expect(asked).toEqual([APPROVAL_MESSAGE.prompt])
    expect(openRuns()).toHaveLength(0)
    expect(switchOnRuns()).toHaveLength(0)
  })

  it('does not ask again after a no up front, and leaves the Mac as it was', async () => {
    // The person already said they would approve it their own way. The mutation is dropping `declined`
    // from the first guard: the same question then comes back two minutes later.
    machine({ activated: null, approvedAfterLooks: 0 })
    const { deps, asked } = person()
    for (const offer of ['declined', 'cancelled'] as const) {
      expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 }, offer)).toEqual(HANDED)
    }
    expect(asked).toEqual([])
    expect(openRuns()).toHaveLength(0)
    expect(switchOnRuns()).toHaveLength(0)
  })

  it('goes straight to the screen after a yes up front, without asking twice', async () => {
    // The mutation is asking regardless of `offer`: a second consent prompt for the same switch.
    machine({ activated: null, approvedAfterLooks: 0, heartbeatAgeSeconds: -2 })
    const { deps, asked } = person({ answer: false })
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 2_000 }, 'accepted'))
      .toEqual({ status: 'installed' })
    expect(asked).toEqual([])
    expect(openRuns().map((c) => c[1])).toEqual([[APPROVAL_SHEET_URL]])
    expect(switchOnRuns()).toHaveLength(1)
  })

  it('asks up front only when macOS is going to ask, and says what a yes costs', async () => {
    // Nothing `[activated enabled]` is the prediction: a first install, a rerun over a waiting request,
    // a reinstall after a removal. The question carries the same warning as the later one.
    machine({ activated: null })
    const yes = person()
    expect(await offerApprovalUpFront(yes.deps)).toBe('accepted')
    expect(yes.asked).toEqual([APPROVAL_MESSAGE.upfront])
    expect(APPROVAL_MESSAGE.upfront).toMatch(/drop/i)
    expect(APPROVAL_MESSAGE.upfront).toMatch(/SSH/)

    const no = person({ answer: false })
    expect(await offerApprovalUpFront(no.deps)).toBe('declined')

    // Backing out is not a no: a no still installs.
    const out = person({ answer: 'cancelled' })
    expect(await offerApprovalUpFront(out.deps)).toBe('cancelled')
  })

  it('reads a cancel at the later question as a no, since the install has already run', async () => {
    // The mutation is testing the answer for truthiness: the string `'cancelled'` is truthy, so the
    // screen would open and the filter go on for someone who pressed Escape.
    machine({ activated: null, approvedAfterLooks: 0 })
    const { deps, asked } = person({ answer: 'cancelled' })
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 })).toEqual(HANDED)
    expect(asked).toEqual([APPROVAL_MESSAGE.prompt])
    expect(openRuns()).toHaveLength(0)
    expect(switchOnRuns()).toHaveLength(0)
  })

  it('does not ask up front where macOS will not ask, or where nobody can answer', async () => {
    // An activated extension is replaced without an approval, so the question would be noise; the
    // mutation is dropping that half of the prediction. The others are the usual guards.
    machine({ activated: OLDER })
    const replaced = person()
    expect(await offerApprovalUpFront(replaced.deps)).toBe('not-asked')
    expect(replaced.asked).toEqual([])

    machine({ activated: null })
    const script = person({ interactive: false })
    expect(await offerApprovalUpFront(script.deps)).toBe('not-asked')
    expect(script.asked).toEqual([])

    machine({ shipped: null, activated: null })
    const noArtifact = person()
    expect(await offerApprovalUpFront(noArtifact.deps)).toBe('not-asked')
    expect(noArtifact.asked).toEqual([])
  })

  it('does not ask up front off macOS', async () => {
    const real = process.platform
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    try {
      machine({ activated: null })
      const p = person()
      expect(await offerApprovalUpFront(p.deps)).toBe('not-asked')
      expect(p.asked).toEqual([])
    } finally {
      Object.defineProperty(process, 'platform', { value: real, configurable: true })
    }
  })

  it('starts the sheet opener after the gate disable and before the host waits, only when asked to', () => {
    // **The whole point of asking up front.** The host blocks this process for up to two minutes, so
    // only something already running can open the sheet during that wait. The mutations: never
    // starting it, starting it after `--install` (which is after the wait), and starting it without
    // being asked — a window nobody agreed to.
    freshMac()
    hostExits(4)
    const stages: InstallStage[] = []
    expect(installNetFilter({ openApprovalSheet: true, onProgress: (s) => stages.push(s) }))
      .toMatchObject({ status: 'needs-approval' })
    expect(openerRuns()).toHaveLength(1)
    const [cmd, args, options] = openerRuns()[0]!
    expect(cmd).toBe('/bin/sh')
    // Positional, so nothing is parsed as shell: script, $0, then list, bundle, open, url, looks, gap.
    expect(args).toEqual([
      '-c', SHEET_OPENER_SCRIPT, 'tapflow-sheet-opener',
      '/usr/bin/systemextensionsctl', 'dev.tapflow.netfilter.ext', '/usr/bin/open', APPROVAL_SHEET_URL,
      String(SHEET_OPENER_LOOKS), '0.5',
    ])
    // Detached, so it neither holds the command open nor dies with it.
    expect(options).toMatchObject({ detached: true, stdio: 'ignore' })
    const openerAt = mockSpawn.mock.invocationCallOrder[0]!
    const install = mockSpawnSync.mock.calls.findIndex((c) => (c[1] as string[] | undefined)?.includes('--install'))
    const gateOff = mockSpawnSync.mock.calls.findIndex(
      (c) => String(c[0]).startsWith(NET_FILTER_APP) && (c[1] as string[] | undefined)?.includes('--off'))
    expect(openerAt).toBeGreaterThan(mockSpawnSync.mock.invocationCallOrder[gateOff]!)
    expect(openerAt).toBeLessThan(mockSpawnSync.mock.invocationCallOrder[install]!)
    expect(stages).toContain('activating-with-sheet')
    expect(stages).not.toContain('activating')

    vi.clearAllMocks()
    freshMac()
    hostExits(4)
    installNetFilter({})
    expect(openerRuns(), 'a window nobody agreed to').toHaveLength(0)
  })

  it('opens nothing for an install that was refused', () => {
    freshMac()
    machine({ installed: null, activated: null, booted: ['iPhone 17'] })
    hostExits(4)
    expect(installNetFilter({ openApprovalSheet: true })).toMatchObject({ status: 'refused-devices-busy' })
    expect(openerRuns()).toHaveLength(0)
  })

  it('lets the opener go, and installs anyway when it cannot start', () => {
    // `unref` is what keeps a finished command from waiting 45 seconds on the opener's loop.
    freshMac()
    hostExits(0)
    const child = { unref: vi.fn(), on: vi.fn() }
    mockSpawn.mockReturnValue(child as never)
    installNetFilter({ openApprovalSheet: true, confirmDeadlineMs: 0 })
    expect(child.unref).toHaveBeenCalledTimes(1)
    // An `error` event with no listener is thrown by the emitter; one that cannot start must not be.
    expect(child.on).toHaveBeenCalledWith('error', expect.any(Function))

    vi.clearAllMocks()
    freshMac()
    hostExits(0)
    mockSpawn.mockImplementation(() => { throw new Error('EAGAIN') })
    expect(installNetFilter({ openApprovalSheet: true, confirmDeadlineMs: 0 }))
      .toEqual({ status: 'installed-unconfirmed' })
    expect(mockSpawnSync.mock.calls.some((c) => (c[1] as string[] | undefined)?.includes('--install'))).toBe(true)
  })

  it('does not offer the screen when there is no version to recognise the approval by', async () => {
    // `bundleVersion` answers null when `defaults read` times out, so this is reachable. Two mutations:
    // moving the check after the prompt asks a question the flow cannot follow through on, and dropping
    // it compares the extension list against null — which reads "nothing activated" as approved.
    machine({ shippedExt: null, activated: null, approvedAfterLooks: 0 })
    const { deps, asked } = person()
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 })).toEqual(HANDED)
    expect(asked).toEqual([])
    expect(openRuns()).toHaveLength(0)
    expect(switchOnRuns()).toHaveLength(0)
  })

  it('asks for consent to the switch, not only to the screen', () => {
    // A yes is carried through to switching the filter on, which drops connections. By the time the
    // `switching` line prints, System Settings has focus — and over SSH the switch closes the session.
    // The mutation is taking the warning back out of the question.
    expect(APPROVAL_MESSAGE.prompt).toMatch(/drop/i)
    expect(APPROVAL_MESSAGE.prompt).toMatch(/SSH/)
  })

  it('opens the measured URL exactly once, and says where it is going before it does', async () => {
    // The URL is the one `contributing/macos-settings-deep-link-diagnosis.md` measured; three others that
    // look right land on the wrong screen. The stamp `0|` means the line was on screen before `open`.
    machine({ activated: null, approvedAfterLooks: 0, heartbeatAgeSeconds: -2 })
    const { deps, said } = person()
    await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 2_000 })
    expect(openRuns().map((c) => c[1])).toEqual([[APPROVAL_SHEET_URL]])
    expect(said[0]).toBe(`0|${APPROVAL_MESSAGE.opening}`)
  })

  it('never says the sheet opened, because nothing can know that', () => {
    // `open` answers 0 for a pane id that does not exist, so "it is open" would be a claim with no
    // evidence. The path stays in the line for when it did not.
    expect(APPROVAL_MESSAGE.opening).not.toMatch(/\bopened\b|\bis open\b/i)
    expect(APPROVAL_MESSAGE.opening).toContain('Login Items & Extensions')
    expect(APPROVAL_MESSAGE.opening).toContain('Network Extensions')
  })

  it('switches the filter on in the same run once this build\'s extension is activated', async () => {
    // One pending reading, then approved — so the wait is exercised rather than skipped. The mutation is
    // deleting the switch: the run then ends "approval needed" over a Mac that was just approved, which is
    // the second run #799 exists to remove.
    machine({ activated: null, approvedAfterLooks: 1, heartbeatAgeSeconds: -2 })
    const { deps, said } = person({ waitMs: 5_000 })
    const stages: string[] = []
    expect(await followThroughApproval(HANDED, deps, {
      confirmDeadlineMs: 2_000,
      onProgress: (s) => stages.push(`${s}@${mockSpawnSync.mock.calls.length}`),
    })).toEqual({ status: 'installed' })
    expect(switchOnRuns(), 'it asked for another run instead of switching on').toHaveLength(1)
    // **Warned before the switch.** `open` is spawn 1 and the switch is spawn 2, so a warning stamped `2|`
    // arrived after connections had already dropped. #799 records an SSH session closed by this.
    expect(said).toContain(`1|${APPROVAL_MESSAGE.switching}`)
    // And the wait after it is announced, as the install announces its own — up to thirty silent seconds.
    expect(stages).toEqual(['confirming@2'])
  })

  it('does not take a previously activated extension for the approval', async () => {
    // `installNetFilter` does not refuse an older activated extension, so this state reaches here. The
    // mutation is comparing against null instead of against the shipped version: that reads as approval
    // before anyone touched the switch.
    machine({ activated: OLDER, filterRunning: false })
    const { deps } = person()
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 })).toEqual(OBSERVED_OFF)
    expect(switchOnRuns()).toHaveLength(0)
  })

  it('gives up when nobody switches it on within the wait, and sleeps between looks', async () => {
    // Bounded, and not a busy loop. A 1.5 s wait at a one-second pace is three readings — at 0, 1 and
    // 2 s. Deleting the sleep turns that into millions; deleting the deadline never returns.
    //
    // **The approval is unreachable, not merely late.** This was 1 000 looks, and deleting the sleep
    // reached that in a few milliseconds — so the fixture approved, the flow switched on, and the test
    // failed on its outcome while the look count below was never evaluated. The mutation was caught for
    // a reason this test does not name. With no approval to reach, the spin has to be caught by the
    // assertion that says it spun.
    machine({ activated: null, approvedAfterLooks: Number.POSITIVE_INFINITY, filterRunning: false })
    const { deps } = person({ waitMs: 1_500 })
    const began = Date.now()
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 })).toEqual(OBSERVED_OFF)
    expect(Date.now() - began, 'it answered before the wait was over').toBeGreaterThanOrEqual(1_400)
    const looks = mockExecFileSync.mock.calls.filter((c) => String(c[0]).endsWith('/systemextensionsctl'))
    expect(looks.length, 'it spun instead of sleeping between looks').toBeLessThanOrEqual(4)
    expect(switchOnRuns()).toHaveLength(0)
  })

  it('reports the filter as it finds it after waiting, not as it was left', async () => {
    // Minutes pass in the wait, and something else — an agent arming a simulator it booted — may have
    // written the configuration meanwhile. Each exit has its own line to hardcode, so each is asserted.
    machine({ activated: null, approvedAfterLooks: Number.POSITIVE_INFINITY, filterRunning: true })
    expect(await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 0 }),
      'the timed-out wait assumed the filter was still off')
      .toEqual({ status: 'needs-approval', filterLeftDisabled: false })

    vi.resetAllMocks(); hostExits(0)
    machine({ activated: null, approvedAfterLooks: 0, booted: ['iPhone 17'], filterRunning: true })
    expect(await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 0 }),
      'the busy refusal assumed the filter was still off')
      .toEqual({ status: 'refused-devices-busy', busy: ['simulator iPhone 17'], filterLeftDisabled: false })
  })

  it('does not switch on over a device somebody started while it waited', async () => {
    // **Started during the wait, not before it.** The simulator appears only after the extension list
    // has been read once, so moving the check ahead of the wait finds nothing running and switches on —
    // which is the mutation. With the device present from the start, that move was indistinguishable.
    // Nor is the warning printed for a switch that is not made.
    machine({ activated: null, approvedAfterLooks: 0, booted: ['iPhone 17'], bootedAfterListLooks: 0, filterRunning: false })
    const { deps, said } = person()
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 }))
      .toEqual({ status: 'refused-devices-busy', busy: ['simulator iPhone 17'], filterLeftDisabled: true })
    expect(switchOnRuns()).toHaveLength(0)
    expect(said.some((l) => l.endsWith(APPROVAL_MESSAGE.switching)), 'it warned about a switch it did not make')
      .toBe(false)
  })

  it('switches on over running devices when told to', async () => {
    machine({ activated: null, approvedAfterLooks: 0, booted: ['iPhone 17'], heartbeatAgeSeconds: -2 })
    const { deps } = person()
    expect(await followThroughApproval(HANDED, deps, { ignoreRunningDevices: true, confirmDeadlineMs: 2_000 }))
      .toEqual({ status: 'installed' })
    expect(switchOnRuns()).toHaveLength(1)
  })

  it('says the filter is still off when switching it on fails', async () => {
    // The flag is what both commands print "the filter is switched OFF" from; leaving it false would tell
    // someone their network control is merely broken when it is actually disabled.
    machine({ activated: null, approvedAfterLooks: 0 })
    switchOnAnswers({ status: 3, stderr: 'save refused' })
    expect(await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 0 }))
      .toMatchObject({ status: 'failed', code: 3, detail: 'save refused', filterLeftDisabled: true })
  })

  it('treats any non-zero exit from the switch-on as a failure, and reports that exit', async () => {
    // A load failure is 2. Testing only 3 left `status === 3` — and a constant `code` — standing.
    machine({ activated: null, approvedAfterLooks: 0 })
    switchOnAnswers({ status: 2, stderr: 'load refused' })
    expect(await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 0 }))
      .toMatchObject({ status: 'failed', code: 2, detail: 'load refused' })
    expect(switchOnRuns()).toHaveLength(1)
  })

  it('reports a switch-on that ran out of time as unanswered, and looks at whether it landed', async () => {
    // The save waits on macOS's content-filter question, so a run that was cut off is most likely a
    // person still reading it — not a save that failed. And it may have landed after all: here a
    // provider is pulsing, so the flag must say the filter is not off.
    machine({ activated: null, approvedAfterLooks: 0, filterRunning: true })
    switchOnAnswers({ status: null, error: { code: 'ETIMEDOUT', message: 'spawnSync TapflowNetFilter ETIMEDOUT' } })
    const outcome = await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 0 })
    expect(outcome).toMatchObject({ status: 'failed', filterLeftDisabled: false })
    expect((outcome as { detail: string }).detail).toMatch(/nothing answered/)
    expect((outcome as { detail: string }).detail).toMatch(/network content/)
  })

  it('does not explain a failed switch-on with a line the approval run left in the log', async () => {
    // The host log is shared, and the run that stopped at approval wrote its own last line. A switch-on
    // that never started writes nothing, so without the snapshot that stale line is what gets reported.
    machine({ activated: null, approvedAfterLooks: 0 })
    const stale = 'no approval within 120s — approve the extension in System Settings and run this again'
    mockReadFileSync.mockImplementation((p) => {
      if (String(p) === LOG) return stale as never
      if (String(p) === FILTER_STATE_FILE) return JSON.stringify({ at: Math.floor(Date.now() / 1000), pulseSeconds: 5 }) as never
      return '' as never
    })
    switchOnAnswers({ status: null, error: { code: 'ENOENT', message: 'spawnSync TapflowNetFilter ENOENT' } })
    const outcome = await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 0 })
    expect(outcome).toMatchObject({ status: 'failed', filterLeftDisabled: true })
    expect((outcome as { detail: string }).detail).not.toContain('no approval')
    expect((outcome as { detail: string }).detail).toContain('ENOENT')
  })

  it('does not call it installed until a filter reports itself running', async () => {
    // A preference save accepted is not a provider enforcing — the same look the install takes on exit 0.
    machine({ activated: null, approvedAfterLooks: 0, filterRunning: false })
    const { deps } = person()
    expect(await followThroughApproval(HANDED, deps, { confirmDeadlineMs: 0 })).toEqual({ status: 'installed-unconfirmed' })
    expect(switchOnRuns()).toHaveLength(1)
  })

  it('does not accept a heartbeat from the second the filter was switched on', async () => {
    // The same exclusive baseline as the install: a pulse from that second could be a provider that was
    // already there. The mutation is a baseline of 0, which takes any fresh file.
    machine({ activated: null, approvedAfterLooks: 0, heartbeatAgeSeconds: 0 })
    expect(await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 0 }))
      .toEqual({ status: 'installed-unconfirmed' })
  })

  it('waits for the filter to come up rather than answering on the first look', async () => {
    // A provider takes seconds to apply its settings. The mutation is a deadline of zero, which reports
    // "nothing is filtering" over a filter that was about to start — and exits 1.
    machine({ activated: null, approvedAfterLooks: 0, heartbeatAgeSeconds: -2 })
    let stateLooks = 0
    mockExistsSync.mockImplementation((p) => {
      const q = String(p)
      if (q === FILTER_STATE_FILE) return ++stateLooks > 2
      return q.startsWith(NET_FILTER_APP) || q.includes('TapflowNetFilter.app')
    })
    expect(await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 5_000 }))
      .toEqual({ status: 'installed' })
    expect(stateLooks, 'it answered on the first look').toBeGreaterThan(2)
  })

  it('gives the switch-on, and the wait before it, a person\'s time', async () => {
    // **Floors, not fences.** The save waits on a dialog, so a bound on the scale of a preference save
    // kills the host while someone reads it; deleting the bound hangs on a wedged run. Neither value is
    // checked for being exactly right.
    machine({ activated: null, approvedAfterLooks: 0, heartbeatAgeSeconds: -2 })
    await followThroughApproval(HANDED, person().deps, { confirmDeadlineMs: 2_000 })
    const options = switchOnRuns()[0]?.[2] as { timeout?: number } | undefined
    expect(options?.timeout, 'the switch-on run has no human-scale deadline').toBeGreaterThanOrEqual(60_000)
    expect(APPROVAL_WAIT_MS).toBeGreaterThanOrEqual(60_000)
  })
})

describe('doctor — what it says about the filter', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  it('warns rather than fails when nothing is installed, and names both commands', async () => {
    // `warn`, not `fail`: a session works without the filter. Only iOS network control does not.
    machine({ installed: null, activated: null })
    const [check, ...rest] = await netFilterChecks()
    expect(rest).toHaveLength(0)
    expect(check).toMatchObject({ ok: false, warn: true })
    expect(check.detail).toMatch(/setup ios/)
    expect(check.detail, 'an existing install never runs setup again').toMatch(/migrate net-filter/)
  })

  it('says it is installed but unapproved, and where to approve it', async () => {
    machine({ activated: null })
    const [check] = await netFilterChecks()
    expect(check).toMatchObject({ ok: false, warn: true })
    expect(check.detail).toMatch(/System Settings/)
  })

  it('asks for a restart when the files agree and the running one does not', async () => {
    // The state a file comparison calls healthy, and the reason the version check reads
    // `systemextensionsctl` instead.
    machine({ installed: SHIPPED, activated: OLDER })
    const [, version] = await netFilterChecks()
    expect(version).toMatchObject({ label: 'Network filter version', ok: false, warn: true })
    expect(version.detail).toMatch(/[Rr]estart/)
  })

  it('sends an out-of-date Mac to migrate', async () => {
    machine({ installed: OLDER, activated: OLDER })
    const [, version] = await netFilterChecks()
    expect(version.detail).toMatch(/migrate net-filter/)
  })

  it('tells a stale checkout to upgrade itself rather than reinstall the filter', async () => {
    // One Mac, several tapflows. Reinstalling here would downgrade the filter the newer agent needs.
    machine({ installed: NEWER, activated: NEWER })
    const [, version] = await netFilterChecks()
    expect(version.detail).toMatch(/newer tapflow/)
  })

  it('is quiet when the running filter is the one this tapflow carries', async () => {
    // The positive control. Without it every assertion above passes on a build that always warns.
    machine({})
    expect(await netFilterChecks()).toEqual([
      { label: 'Network filter', ok: true },
      { label: 'Network filter version', ok: true },
    ])
  })

  it('still says the filter is off when a version is behind as well', async () => {
    // The version branches all report the same `Network filter` check, so deciding "switched on"
    // inside the matching-version branch left every other branch claiming a healthy filter. A Mac
    // waiting for a restart *and* switched off was told only about the restart — and restarting does
    // not turn a filter back on, so the advice sends the user round a loop that cannot end.
    machine({ installed: SHIPPED, activated: OLDER, filterRunning: false })
    const [check, version] = await netFilterChecks()
    expect(check.ok, 'a version mismatch hid the switched-off filter').toBe(false)
    expect(check.detail).toMatch(/switched off/)
    // Both are true at once, and they want different actions. Neither replaces the other.
    expect(version.ok).toBe(false)
    expect(version.detail).toMatch(/Restart the Mac/)
  })

  it('names the app, not the extension, when the Mac is set up by a newer tapflow', async () => {
    // A host-only release moves one number and not the other, so this branch fires with the extension
    // versions equal. Reporting the extension pair printed the same number twice as the evidence they
    // differed, and never named the thing that was actually newer.
    machine({ installed: NEWER, activated: SHIPPED, shippedExt: SHIPPED })
    const [, version] = await netFilterChecks()
    expect(version.ok).toBe(false)
    expect(version.detail).toMatch(/newer tapflow/)
    expect(version.detail, 'it named the extension for a host mismatch').toContain('/Applications')
    expect(version.detail).toContain(NEWER)
    expect(version.detail, 'it printed the same version twice as proof of a difference')
      .not.toMatch(new RegExp(`extension ${SHIPPED} and this one carries ${SHIPPED}`))
  })

  it('names the app, not the extension, when only the host is behind', async () => {
    // The release shape the split makes common. macOS skips the activation because the extension did
    // not change, so nothing is interrupted — but the agent runs the binary in `/Applications`, and an
    // older one meets flags it does not understand. Reporting this as healthy is how #723 happened.
    machine({ installed: OLDER, activated: SHIPPED, shippedExt: SHIPPED })
    const [check, version] = await netFilterChecks()
    expect(check.ok, 'the filter itself is fine here').toBe(true)
    expect(version.ok, 'doctor called a stale host binary healthy').toBe(false)
    expect(version.detail).toMatch(/\/Applications/)
    expect(version.detail).toMatch(/tapflow migrate net-filter/)
    expect(version.detail, 'it blamed the extension for a host problem').not.toMatch(/Waiting for a restart/)
  })

  it('warns when every version matches and nothing is enforcing', async () => {
    // **Installed, approved and switched on are three things, and only two of them have a version.**
    // `systemextensionsctl` describes the system extension, so a filter switched off leaves this
    // whole section green over a control that does not work — and the replace sequence creates
    // exactly that state when it is interrupted between the disable and the install.
    machine({ filterRunning: false })
    const [check, version] = await netFilterChecks()
    expect(check.ok, 'doctor called a switched-off filter healthy').toBe(false)
    expect(check.warn).toBe(true)
    expect(check.detail).toMatch(/switched off/)
    expect(check.detail, 'it did not say how to fix it').toMatch(/tapflow migrate net-filter/)
    // The version half is still true and says so: this is not a version problem, and telling someone
    // to upgrade would send them somewhere that cannot help.
    expect(version).toEqual({ label: 'Network filter version', ok: true })
  })
})

describe('net filter — how to remove it', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  /** The one command the advice used to give, and the one a Mac with SIP on refuses. */
  const REFUSED_UNDER_SIP = /systemextensionsctl uninstall/

  it('switches the filter off with the binary this package carries, then removes, then restarts', () => {
    machine({ installed: null })
    const steps = removalSteps()
    expect(steps.join('\n')).not.toMatch(REFUSED_UNDER_SIP)
    // **This package's binary, not `/Applications`'s**: every caller is the state where that one is
    // gone, so naming it would hand someone a command that cannot run.
    const bin = join(SHIPPED_APP, 'Contents', 'MacOS', 'TapflowNetFilter')
    // `chmod +x` in the same command: a registry install ships this binary without its executable bit,
    // and nothing on these paths restores it, so a bare path is `permission denied`.
    const off = steps.findIndex((s) => s.includes(`chmod +x ${bin} && ${bin} --off`))
    const remove = steps.findIndex((s) => s.includes('System Settings') && s.includes('Network Extensions'))
    const restart = steps.findIndex((s) => /Restart/.test(s))
    expect(off, 'no step switches the filter off with the shipped binary').toBeGreaterThanOrEqual(0)
    expect(remove, 'no step says where the removal happens').toBeGreaterThanOrEqual(0)
    expect(restart, 'the removal only finishes at a restart, and nothing says so').toBeGreaterThanOrEqual(0)
    // Off before the removal: removing an enforcing filter is the shape that took a Mac's network down.
    expect([off, remove, restart]).toEqual([0, 1, 2])
  })

  it('still says what to switch off with when the package has no binary to name', () => {
    machine({ shipped: null, installed: null })
    const [off] = removalSteps()
    expect(off).toMatch(/--off/)
    expect(off).toMatch(/@tapflowio\/ios-agent/)
  })

  it('quotes a path only when a shell would split it', () => {
    expect(shellQuote('/opt/tapflow/node_modules/@tapflowio/ios-agent/bin/X')).toBe('/opt/tapflow/node_modules/@tapflowio/ios-agent/bin/X')
    expect(shellQuote('/Users/Jo Duchan/bin/X')).toBe(`'/Users/Jo Duchan/bin/X'`)
    expect(shellQuote(`/Users/o'neil/bin/X`)).toBe(`'/Users/o'\\''neil/bin/X'`)
  })

  it('is what doctor gives for an extension whose app is gone', async () => {
    machine({ installed: null, activated: OLDER })
    const [check] = await netFilterChecks()
    expect(check.detail).toMatch(/gone from \/Applications/)
    expect(check.detail).not.toMatch(REFUSED_UNDER_SIP)
    expect(check.detail).not.toMatch(/version matches/)
    expect(check.detail).toMatch(/Every tapflow version refuses while the extension runs/)
    expect(check.detail).toContain(removalSteps().join('; '))
  })

  it('is what setup gives when it leaves such a Mac alone', async () => {
    await onMacFor(async () => {
      machine({ installed: null, activated: OLDER })
      mockExecSyncForIos()
      setTTY(true)
      mockConfirm.mockResolvedValue(true as never)
      const step = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(step?.detail).toMatch(/^Left alone/)
      expect(step?.detail).not.toMatch(REFUSED_UNDER_SIP)
      expect(step?.detail).not.toMatch(/version matches/)
      expect(step?.detail).toMatch(/Every tapflow version refuses while the extension runs/)
      expect(step?.detail).toContain(removalSteps().join('; '))
    })
  })
})

describe('net filter — a version nobody can read', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks(); hostExits(0) })
  afterEach(() => { vi.restoreAllMocks() })

  it('refuses to install an app that will not say what it is', () => {
    // The guard used to sit under `if (shippedVersion)`, so the one artifact no comparison could judge
    // was the one that installed unconditionally — over a filter that was working.
    machine({ shipped: null, installed: NEWER, activated: NEWER })
    mockExistsSync.mockImplementation((p) => String(p).includes('TapflowNetFilter.app'))
    expect(installNetFilter()).toEqual({ status: 'no-artifact' })
    expect(dittoCalls().length, 'it copied an unreadable bundle over a newer one').toBe(0)
  })

  it('does not send the user to a migrate the installer would refuse', async () => {
    // doctor compared with its own `Number(a) > Number(b)`, which answers `false` for a pair neither
    // side can parse while `isNewer` answers `true` and refuses. The two disagreeing produced advice
    // with no exit: doctor says run migrate, migrate says it will not.
    machine({ shipped: 'xyz', installed: 'def', activated: 'abc' })
    const [, version] = await netFilterChecks()
    expect(version?.detail).toMatch(/Upgrade this checkout/)
    expect(version?.detail, 'it recommended the command that refuses').not.toMatch(/migrate net-filter/)
  })
})

describe('doctor — the injected library', () => {
  onMac()
  beforeEach(() => { vi.resetAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  const hookCheck = async () => {
    portIsFree()
    const r = await runDoctorChecks('ios')
    return (r.ios ?? []).find((c) => c.label === 'Network hook')
  }

  it('reports it, which nothing did before — the other half of the same feature had five checks', async () => {
    machine({})
    mockExistsSync.mockImplementation((p) => {
      const s = String(p)
      if (s.endsWith('libtapflow-nethook.dylib')) return true
      if (s === '/Applications/Xcode.app') return true
      return s.includes('TapflowNetFilter.app')
    })
    mockAccessSync.mockReturnValue(undefined as never)
    expect(await hookCheck()).toMatchObject({ label: 'Network hook', ok: true })
  })

  it('warns rather than fails when it is gone, and says what restores it', async () => {
    machine({})
    mockExistsSync.mockImplementation((p) => {
      const s = String(p)
      if (s.endsWith('libtapflow-nethook.dylib')) return false
      if (s === '/Applications/Xcode.app') return true
      return s.includes('TapflowNetFilter.app')
    })
    const check = await hookCheck()
    // Warn, not fail: a session works without it and only iOS network control does not — the same
    // grading the filter's own checks carry.
    expect(check).toMatchObject({ ok: false, warn: true })
    expect(check?.detail).toMatch(/Reinstalling tapflow/)
  })

  it('separates present-but-unreadable from absent, because they are different repairs', async () => {
    machine({})
    mockExistsSync.mockImplementation((p) => {
      const s = String(p)
      if (s.endsWith('libtapflow-nethook.dylib')) return true
      if (s === '/Applications/Xcode.app') return true
      return s.includes('TapflowNetFilter.app')
    })
    mockAccessSync.mockImplementation(() => { throw new Error('EACCES') })
    const check = await hookCheck()
    expect(check).toMatchObject({ ok: false, warn: true })
    expect(check?.detail, 'an unreadable file reported as a missing one').toMatch(/cannot be read/)
  })
})

describe('setup and migrate share one install', () => {
  beforeEach(() => { vi.resetAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  it('marks the step skipped on a host that cannot have it', async () => {
    // **Asserted as a present marker, not as an absence.** "It skips and says so" passes on a build
    // where the step was never written; a step that exists and reports itself skipped cannot.
    const real = process.platform
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    try {
      machine({})
      mockExecSyncForIos()
      const step = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(step, 'the step is missing entirely, so nothing reported the skip').toBeDefined()
      expect(step).toMatchObject({ ok: true, warn: true })
      expect(step?.detail).toMatch(/macOS only/)
    } finally {
      Object.defineProperty(process, 'platform', { value: real, configurable: true })
    }
  })

  it('asks before installing a system extension, and installs when told to', async () => {
    await onMacFor(async () => {
      machine({ installed: null, activated: null })
      mockExecSyncForIos()
      hostExits(0)
      setTTY(true)
      mockConfirm.mockResolvedValue(true as never)
      const step = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(filterPrompts().length, 'it installed without asking').toBe(1)
      expect(step).toMatchObject({ ok: true, state: 'created' })
      expect(dittoCalls().length).toBe(1)
    })
  })

  it('says it is checking before the probe that lets setup skip the install entirely', async () => {
    // **The common path, and the installer's own report cannot reach it.** A Mac that is already set
    // up returns from `setUpNetFilter` before `installNetFilter` is ever called — and the probe it
    // returns on is `systemextensionsctl` plus three `defaults read`, bounded at 10s each. Deleting
    // the `step(...)` in that branch leaves `tapflow setup ios` silent for the whole wait, which is
    // the defect this change exists to end. That deletion is the mutation.
    await onMacFor(async () => {
      machine({})
      mockExecSyncForIos()
      const logged = vi.spyOn(console, 'log').mockImplementation(() => {})
      const result = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(result, 'the step never ran, so the silence proves nothing').toMatchObject({
        ok: true, state: 'found',
      })
      expect(logged.mock.calls.map((c) => String(c[0])).join('\n'))
        .toContain(INSTALL_STAGE_MESSAGE.checking)
    })
  })

  it('offers the approval screen before installing, opens it during the wait, and finishes once it is given', async () => {
    // **The setup half of the wiring.** Three mutations: deleting the `followThroughApproval` call leaves
    // this step pending over a Mac the person just approved; not passing the answer to the install
    // never starts the opener; not passing it to the follow-through asks the same question twice.
    await onMacFor(async () => {
      // Readings of the extension list before the wait: setup's probe, the up-front offer's, the
      // install's. Approval arrives on the fourth, which is the first look the wait takes.
      machine({ installed: null, activated: null, approvedAfterLooks: 3, heartbeatAgeSeconds: -2 })
      mockExecSyncForIos()
      mockSpawnSync.mockImplementation(((_cmd: unknown, args: unknown) => ({
        status: ((args as string[] | undefined) ?? []).includes('--install') ? 4 : 0, stdout: '', stderr: '',
      })) as never)
      setTTY(true)
      mockConfirm.mockResolvedValue(true as never)
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const result = (await runSetupIos()).find((r) => r.label === 'Network filter')
      const prompts = mockConfirm.mock.calls.map((c) => (c[0] as { message?: string }).message)
      expect(prompts, 'the approval screen was never offered').toContain(APPROVAL_MESSAGE.upfront)
      expect(prompts, 'asked twice').not.toContain(APPROVAL_MESSAGE.prompt)
      expect(openerRuns(), 'the answer never reached the install').toHaveLength(1)
      expect(result).toMatchObject({ ok: true, state: 'created' })
    })
  })

  it('installs nothing when the approval question is backed out of', async () => {
    // **The reason `cancelled` exists.** The question warns that connections may drop, SSH included;
    // someone who presses Escape at it has not agreed to the install either. Every other setup prompt
    // reads a cancel as "skip this install", and this one used to install anyway.
    await onMacFor(async () => {
      machine({ installed: null, activated: null })
      mockExecSyncForIos()
      hostExits(0)
      setTTY(true)
      const cancel = Symbol('clack:cancel')
      vi.mocked(isCancel).mockImplementation((v) => v === cancel)
      mockConfirm
        .mockResolvedValueOnce(true as never)
        .mockResolvedValueOnce(cancel as never)
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const result = (await runSetupIos()).find((r) => r.label === 'Network filter')
      const prompts = mockConfirm.mock.calls.map((c) => (c[0] as { message?: string }).message)
      expect(prompts, 'the cancel was never on the approval question').toContain(APPROVAL_MESSAGE.upfront)
      expect(dittoCalls()).toHaveLength(0)
      expect(hostCalls('--install')).toHaveLength(0)
      expect(result).toMatchObject({ ok: true, warn: true })
      expect(result?.detail).toMatch(/^Skipped/)
    })
  })

  it('still offers the screen after the wait when macOS was not expected to ask', async () => {
    // An activated extension is replaced without asking, so nothing is offered up front; if macOS asks
    // after all, the offer after the host's wait is still there.
    await onMacFor(async () => {
      machine({ installed: OLDER, activated: OLDER, approvedAfterLooks: 3, heartbeatAgeSeconds: -2 })
      mockExecSyncForIos()
      mockSpawnSync.mockImplementation(((_cmd: unknown, args: unknown) => ({
        status: ((args as string[] | undefined) ?? []).includes('--install') ? 4 : 0, stdout: '', stderr: '',
      })) as never)
      setTTY(true)
      mockConfirm.mockResolvedValue(true as never)
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const result = (await runSetupIos()).find((r) => r.label === 'Network filter')
      const prompts = mockConfirm.mock.calls.map((c) => (c[0] as { message?: string }).message)
      expect(prompts).not.toContain(APPROVAL_MESSAGE.upfront)
      expect(prompts).toContain(APPROVAL_MESSAGE.prompt)
      expect(openerRuns()).toHaveLength(0)
      expect(result).toMatchObject({ ok: true, state: 'created' })
    })
  })

  it('does not call an approved install whose switch-on was refused a skip', async () => {
    // **The setup half of the refusal after approval.** It used to read "Skipped" with `ok: true` — over
    // a Mac where the install had run and the filter was left off. Dropping the branch is the mutation.
    await onMacFor(async () => {
      // Readings of the extension list: setup's probe (1), the up-front offer's (2), the install's (3),
      // the wait's first look (4). Approval and the simulator both arrive on the fourth, so the install's
      // own busy check saw nothing.
      machine({
        installed: null, activated: null, approvedAfterLooks: 3,
        booted: ['iPhone 17'], bootedAfterListLooks: 3, filterRunning: false,
      })
      mockExecSyncForIos()
      mockSpawnSync.mockImplementation(((_cmd: unknown, args: unknown) => ({
        status: ((args as string[] | undefined) ?? []).includes('--install') ? 4 : 0, stdout: '', stderr: '',
      })) as never)
      setTTY(true)
      mockConfirm.mockResolvedValue(true as never)
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const result = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(result).toMatchObject({ ok: false, warn: true })
      expect(result?.detail).toMatch(/Approved, but not switched on/)
      expect(result?.detail).toMatch(/switched OFF/)
    })
  })

  it('prints the install steps while it installs, not after the run is over', async () => {
    // **The other half of the wiring**, and the reason it is asserted on stdout rather than on the
    // returned step: `runSetupIos` gathers its results and the command prints them once every step
    // has finished, so progress that were merely *returned* would appear after the wait it
    // describes. The mutation is deleting `onProgress` from `setUpNetFilter`'s call.
    await onMacFor(async () => {
      machine({ installed: null, activated: null })
      mockExecSyncForIos()
      hostExits(0)
      setTTY(true)
      mockConfirm.mockResolvedValue(true as never)
      const logged = vi.spyOn(console, 'log').mockImplementation(() => {})
      await runSetupIos()
      const written = logged.mock.calls.map((c) => String(c[0])).join('\n')
      expect(written).toContain(INSTALL_STAGE_MESSAGE.checking)
      // Accepted up front, since every prompt here answers yes.
      expect(written).toContain(INSTALL_STAGE_MESSAGE['activating-with-sheet'])
    })
  })

  it('declining leaves the Mac alone and names the command that installs it later', async () => {
    // **The step this file's siblings all had and this one did not.** Every other install in
    // `setup.ts` is gated on `isTTY` + `confirm()`; written synchronously, this one went straight to
    // activating a system extension that sees every flow the Mac attributes to a simulator.
    await onMacFor(async () => {
      machine({ installed: null, activated: null })
      mockExecSyncForIos()
      hostExits(0)
      setTTY(true)
      mockConfirm.mockResolvedValue(false as never)
      const step = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(dittoCalls().length, 'it installed anyway').toBe(0)
      expect(step?.detail).toMatch(/migrate net-filter/)
    })
  })

  it('does not ask about an install that would do nothing', async () => {
    await onMacFor(async () => {
      machine({})
      mockExecSyncForIos()
      setTTY(true)
      mockConfirm.mockResolvedValue(true as never)
      const step = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(filterPrompts().length, 'a no-op install still stopped to ask').toBe(0)
      expect(step).toMatchObject({ ok: true, state: 'found' })
    })
  })

  it('does not install one in a non-interactive run', async () => {
    await onMacFor(async () => {
      machine({ installed: null, activated: null })
      mockExecSyncForIos()
      hostExits(0)
      setTTY(false)
      const step = (await runSetupIos()).find((r) => r.label === 'Network filter')
      expect(dittoCalls().length).toBe(0)
      expect(step?.detail).toMatch(/non-interactive/)
    })
  })

  it('keeps the install in one place — neither command spawns anything itself', async () => {
    // The real `fs`: this reads the sources under test, and the mocked one returns nothing at all —
    // which would make every assertion below pass on an empty string.
    const { readFileSync: realRead } = await vi.importActual<typeof import('node:fs')>('node:fs')
    // The drift guard. The compiler already forces both surfaces to handle every `InstallOutcome`
    // member, because neither switch has a default; what it cannot see is one of them growing its own
    // copy of the copy-and-activate. `cmdMigrateDataDir` set the precedent: commands present, `lib/`
    // decides.
    const here = new URL('.', import.meta.url).pathname
    for (const file of ['setup.ts', 'migrate.ts']) {
      const src = realRead(join(here, '..', '..', 'commands', file), 'utf8')
      expect(src, `${file} runs its own process`).not.toMatch(/spawnSync|execFileSync|ditto/)
    }
    const lib = realRead(join(here, '..', '..', 'lib', 'net-filter.ts'), 'utf8')
    expect(lib, 'the shared routine no longer copies anything').toMatch(/ditto/)
  })
})

/** `onMac()` is a hook pair and cannot wrap one test inside a describe that must stay cross-platform. */
async function onMacFor(body: () => Promise<void>) {
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  try { await body() } finally {
    Object.defineProperty(process, 'platform', { value: real, configurable: true })
    setTTY(undefined)
  }
}

/** iOS setup also probes brew/Xcode/simctl; none of that is this file's subject. */
function mockExecSyncForIos() {
  vi.mocked(execSync).mockImplementation((cmd) => {
    const c = String(cmd)
    if (c === 'which brew') return '/opt/homebrew/bin/brew\n' as never
    if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n' as never
    if (c === 'xcodebuild -version') return 'Xcode 26.5\n' as never
    if (c.includes('simctl list devices')) return JSON.stringify({ devices: { 'iOS-18': [{ udid: 'A', name: 'iPhone', state: 'Booted' }] } }) as never
    return '' as never
  })
}
