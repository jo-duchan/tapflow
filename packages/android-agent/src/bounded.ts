import { PlatformError } from '@tapflowio/agent-core'

/**
 * `work`, or an error once `ms` have passed. **It releases the wait, not the work**: an adb child may outlive it, and is not
 * killed, because killing one mid-write could leave the guest in a worse state.
 *
 * For what others queue behind: gRPC carries its own deadline and adb does not, so one stuck call would wedge every later
 * one on that device. A timeout on every adb call would break slow ones that are right to be slow, such as an install.
 */
export function bounded<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PlatformError(`${what} timed out after ${ms}ms`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}
