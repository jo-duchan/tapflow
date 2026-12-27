/**
 * How busy the machine was as a step failed: a slow Mac and a broken app both end as "no element matched". A high CPU
 * points at the machine. A slow read alone does not: the app answers for its own tree, so one that hangs reads slowly
 * too. Told, never judged: it changes neither the result nor its kind.
 */
export interface StepLoad {
  /** How many times the step read the screen, a read that failed or was cut off included. */
  screenReads: number
  /** The slowest of them, one still under way at the failure included. Absent when it read none. */
  slowestReadMs?: number
  /** The CPU use of the machine the device runs on, 0-100, as its agent last reported it: every 5 s, over those 5 s. */
  hostCpuPercent?: number
}

const took = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)

/** One line for a person, or null when there is nothing to say. The CLI and Run detail both print this one. */
export function describeLoad(load: StepLoad): string | null {
  const parts: string[] = []
  if (load.hostCpuPercent !== undefined) parts.push(`host CPU ${Math.round(load.hostCpuPercent)}%`)
  if (load.screenReads > 0 && load.slowestReadMs !== undefined) {
    parts.push(load.screenReads === 1 ? `screen read once, in ${took(load.slowestReadMs)}`
      : `screen read ${load.screenReads} times, slowest ${took(load.slowestReadMs)}`)
  }
  return parts.length ? parts.join(' · ') : null
}

/** The CPU of the machine running `sessionId`'s device, from `agents:listed`. An agent's first report is always 0, since
 *  a rate needs two samples, so 0 is no reading. */
export function hostCpuOf(
  sessions: { resources?: { cpuPercent: number }; devices: { sessionId: string }[] }[], sessionId: string,
): number | undefined {
  const cpu = sessions.find((s) => s.devices.some((d) => d.sessionId === sessionId))?.resources?.cpuPercent
  return typeof cpu === 'number' && cpu > 0 ? cpu : undefined
}

/** How long a failure waits for the CPU: it is asked while the screenshot is taken, and must not hold up the next flow. */
export const HOST_CPU_TIMEOUT_MS = 1_000
