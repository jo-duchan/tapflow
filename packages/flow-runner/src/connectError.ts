// Not in errors.ts: that one is part of the browser entry, which reaches no Node global.
import { runningInCI, withoutDialled } from './ci.js'
import { formatError, MAX_ERROR_VISITS, nonEmptyString, readProp } from './errors.js'

/** The code of every address tried: an `AggregateError`'s own `code` is only the first one's. */
function connectCodes(err: unknown, budget = MAX_ERROR_VISITS): string[] {
  if (typeof err !== 'object' || err === null || budget <= 0) return []
  const errors = readProp(err, 'errors')
  if (Array.isArray(errors) && errors.length > 0) return errors.map((e) => nonEmptyString(readProp(e, 'code')) ?? '')
  const code = nonEmptyString(readProp(err, 'code'))
  return code === undefined ? connectCodes(readProp(err, 'cause'), budget - 1) : [code]
}

/**
 * `formatError` for a first connection to the relay. macOS 15 and later can keep a program off the local network, and
 * all it gets is `EHOSTUNREACH`, the error of a host that is off: measured from node, while curl reached the same relay.
 * Apple allows tools run from Terminal or over SSH by itself (TN3179); one that another app starts, such as an AI
 * agent's MCP server, can be blocked. Not for a reconnect: the program that had a connection is not blocked.
 *
 * In CI, without the host and the IP address the system's error names: a log may be public, and a secret that holds the
 * relay's URL masks neither.
 */
export function describeConnectError(err: unknown, platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  const text = runningInCI(env) ? withoutDialled(formatError(err)) : formatError(err)
  const codes = connectCodes(err)
  // A refusal comes from the host itself, so the network is open and the relay is what is missing.
  if (platform !== 'darwin' || !codes.includes('EHOSTUNREACH') || codes.includes('ECONNREFUSED')) return text
  return `${text}. If that computer is on and reachable, macOS 15 or later may be keeping this program off your local network: `
    + 'check System Settings > Privacy & Security > Local Network'
}
