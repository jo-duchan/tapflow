import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { promisify } from 'util'
import { createLogger } from '@tapflowio/agent-core'
import { getAdbPath, getEmulatorPath } from './sdk.js'

const execFileAsync = promisify(execFile)
const logger = createLogger('android-agent:adb')

// `execFile` collects the child's stdout in memory and rejects with "stdout maxBuffer length exceeded"
// once it passes `maxBuffer`, which is 1 MiB unless set. `screencap -p` of a 1080×2424 screen with
// photos on it is larger than that, so every screenshot of such a screen failed inside the agent,
// while a flatter screen of the same size compressed under the limit and went through (#842). 64 MiB
// is what the iOS agent already gives `xcodebuild` in `XCUITreeReader`. `uiautomator dump` runs
// through `exec` and gets the same room: a large accessibility tree is the same failure one call over.
const ADB_MAXBUFFER = 64 * 1024 * 1024

// An empty AVD list is otherwise indistinguishable from an SDK the agent cannot find (#903), so the
// failure is said once rather than on every device poll.
let warnedListAvds = false

export interface AdbRunner {
  exec(...args: string[]): Promise<string>
  /** `exec` with the child killed after `timeoutMs`. Optional so a test double need not have it; a runner without it
   *  is called through `exec`, unbounded. */
  execBounded?(timeoutMs: number, ...args: string[]): Promise<string>
  execBinary(...args: string[]): Promise<Buffer>
  /** `exec` with `input` written to the child's stdin, bounded by `timeoutMs`. For text that must not be in argv,
   *  where `ps` shows it and a failed exec's message carries it (a password set into a field, #1135). Optional so a
   *  test double need not have it. */
  execInput?(input: string, timeoutMs: number, ...args: string[]): Promise<string>
  /** A long-lived adb child with its stdin and stdout piped: the field server (#1135). Optional so a test double need
   *  not have it; without it every field request is a one-shot run. */
  spawnPiped?(...args: string[]): ChildProcessWithoutNullStreams
  listAvds(): Promise<string[]>
  /** The AVDs a running emulator process holds, or null when that could not be told. Optional so a test double need
   *  not have it; without it a re-read places emulators by adb alone. */
  runningAvds?(timeoutMs: number): Promise<Set<string> | null>
}

/**
 * The AVD names in `pgrep -lf qemu-system` output: each line's whole AVD argument (`Pixel` is not `Pixel_8`, the
 * boundary `probeEmulator` keeps for the same reason). Lines without `qemu-system` are dropped, so the `emulator`
 * launcher that started one is not counted on its own.
 *
 * Two forms, both measured: tapflow and Android Studio pass `-avd Name`, and `emulator @Name` reaches qemu as `@Name`
 * unchanged. **A qemu line naming neither makes the answer null**, "cannot tell": the AVD it runs could be any, and
 * leaving it out would report a running emulator as off. A `pgrep -l` that prints only process names (procps on Linux)
 * lands here too, rather than reading as nothing running.
 */
export function avdsInQemuCommandLines(output: string): Set<string> | null {
  const avds = new Set<string>()
  for (const line of output.split('\n')) {
    if (!line.includes('qemu-system')) continue
    const m = /(?:^|\s)(?:-avd\s+|@)(\S+)/.exec(line)
    if (!m?.[1]) return null
    avds.add(m[1])
  }
  return avds
}

export const defaultRunner: AdbRunner = {
  async exec(...args: string[]): Promise<string> {
    const { stdout } = await execFileAsync(getAdbPath(), args, { maxBuffer: ADB_MAXBUFFER })
    return stdout
  },
  async execBounded(timeoutMs: number, ...args: string[]): Promise<string> {
    const { stdout } = await execFileAsync(getAdbPath(), args, { maxBuffer: ADB_MAXBUFFER, timeout: timeoutMs })
    return stdout
  },
  execInput(input: string, timeoutMs: number, ...args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = execFile(getAdbPath(), args, { maxBuffer: ADB_MAXBUFFER, timeout: timeoutMs }, (err, stdout) => {
        if (err) reject(Object.assign(err, { stdout }))
        else resolve(stdout)
      })
      // adb can exit before it reads stdin, and the EPIPE that follows, with no listener, would end the whole agent.
      // The callback above still settles the promise, so the stream's error says nothing it does not.
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
    })
  },
  spawnPiped(...args: string[]): ChildProcessWithoutNullStreams {
    return spawn(getAdbPath(), args, { stdio: 'pipe' })
  },
  async execBinary(...args: string[]): Promise<Buffer> {
    const { stdout } = await execFileAsync(getAdbPath(), args, { encoding: 'buffer', maxBuffer: ADB_MAXBUFFER })
    return stdout
  },
  // One `pgrep` for every AVD, asynchronous and bounded: it runs on every re-read (30 s). Measured 2026-12-11 on a
  // MacBook with 789 processes: 10–20 ms, CPU time under the 10 ms `time` resolves, ~2.5 MB resident while it runs.
  // `-l` prints the whole command line (measured: 3,067 characters, the `-avd` argument at the end intact).
  async runningAvds(timeoutMs: number): Promise<Set<string> | null> {
    try {
      const { stdout } = await execFileAsync('pgrep', ['-lf', 'qemu-system'], { timeout: timeoutMs })
      return avdsInQemuCommandLines(stdout)
    } catch (err) {
      // **Only exit 1 is pgrep saying it looked and found nothing** (as in `probeEmulator`): 2 and 3 are its own
      // errors, and a timeout or a missing pgrep says nothing about the emulators either.
      return (err as { code?: unknown }).code === 1 ? new Set() : null
    }
  },
  async listAvds(): Promise<string[]> {
    try {
      const { stdout } = await execFileAsync(getEmulatorPath(), ['-list-avds'])
      warnedListAvds = false
      return stdout.split('\n').map((l) => l.trim()).filter(Boolean)
    } catch (err) {
      if (!warnedListAvds) {
        warnedListAvds = true
        logger.warn(`cannot list AVDs, so no Android devices will be reported: ${(err as Error).message}`)
      }
      return []
    }
  },
}
