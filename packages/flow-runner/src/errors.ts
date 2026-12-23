import { PlatformError } from '@tapflowio/agent-core/errors'

// A ui-tree query failure the runner should treat as transient — poll again until the step deadline
// instead of failing the step (e.g. the app isn't in the foreground yet right after launch, or the
// screen hasn't gone idle). Permanent failures (bad request, auth, missing session) are not wrapped
// in this and fail the step immediately.
export class TransientQueryError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'TransientQueryError'
  }
}

// A step failure whose cause is the environment rather than the product under test: relay, agent
// or session level (a refused input with an environmental reason, a session lost to an agent restart,
// a dropped relay connection). The engine marks the flow result with it so the CLI can exit 2;
// anything else stays a product failure (exit 1). A PlatformError subclass, not a bare Error, so
// consumers catching PlatformError around driver calls keep seeing the environmental path too.
// Carries the original error as `cause` so no diagnosis is lost in the retype. Messages are preserved
// verbatim.
export class EnvironmentStepError extends PlatformError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'EnvironmentStepError'
  }
}

/**
 * The device cannot do what the step asks — a posture on a device that does not fold, an orientation on one that does
 * not report how it is held. The environment's for the exit code, like any device fault, but **the device is not
 * suspect**: a `--parallel` worker keeps it for the next flow (`FlowResult.deviceLacks`), as it keeps one after a
 * button refusal (`failedBeforeRun`). Leaving it would cost the run a healthy device per such flow.
 */
export class DeviceLacksError extends EnvironmentStepError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DeviceLacksError'
  }
}

const markedEnvironmentFailures = new WeakSet<object>()

// Keep the original error object for callers that already narrow on a public error class, while
// giving the engine an explicit classification for relay-driver failures.
export function markEnvironmentFailure<T extends Error>(error: T): T {
  markedEnvironmentFailures.add(error)
  return error
}

export function isEnvironmentStepFailure(error: unknown): boolean {
  return error instanceof EnvironmentStepError
    || (typeof error === 'object' && error !== null && markedEnvironmentFailures.has(error))
}

const MAX_ERROR_VISITS = 64

function readProp(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function safeString(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return String(value)
  } catch {
    return ''
  }
}

function collectErrorDetails(
  err: unknown,
  visiting: Set<object>,
  out: string[],
  unique: Set<string>,
  budget: { remaining: number },
): boolean {
  if (typeof err === 'string') {
    const text = nonEmptyString(err)
    if (text === undefined) return false
    if (!unique.has(text)) {
      unique.add(text)
      out.push(text)
    }
    return true
  }
  if (typeof err !== 'object' || err === null) return false
  if (visiting.has(err) || budget.remaining <= 0) return false

  budget.remaining--
  visiting.add(err)
  try {
    const message = nonEmptyString(readProp(err, 'message'))
    if (message !== undefined) {
      if (!unique.has(message)) {
        unique.add(message)
        out.push(message)
      }
      return true
    }

    const errors = readProp(err, 'errors')
    if (Array.isArray(errors)) {
      let found = false
      for (const sub of errors) {
        if (collectErrorDetails(sub, visiting, out, unique, budget)) found = true
      }
      if (found) return true
    }

    const cause = readProp(err, 'cause')
    if (cause !== undefined && collectErrorDetails(cause, visiting, out, unique, budget)) {
      return true
    }

    const code = nonEmptyString(readProp(err, 'code'))
    if (code !== undefined) {
      if (!unique.has(code)) {
        unique.add(code)
        out.push(code)
      }
      return true
    }

    return false
  } finally {
    visiting.delete(err)
  }
}

/**
 * macOS 15 and later can keep a program off the local network, and all it gets is `EHOSTUNREACH`, the error of a host
 * that is off: measured from node, while curl reached the same relay. Apple allows tools run from Terminal or over SSH
 * by itself (TN3179), so this meets the ones another app starts, such as an editor's terminal or an AI agent's MCP server.
 */
const LOCAL_NETWORK_HINT = '. If that computer is on and reachable, macOS may be keeping this program off your local network: '
  + 'check System Settings > Privacy & Security > Local Network'

/** This module also runs in a browser, where there is no `process`. */
function hostPlatform(): string | undefined {
  return typeof process === 'undefined' ? undefined : process.platform
}

/**
 * Extracts a readable, non-empty diagnostic message from any thrown value.
 *
 * Node's dual-stack `localhost` connect (`::1` and `127.0.0.1`) rejects with an `AggregateError`
 * whose own `message` is `""`, while `errors` holds each address failure (e.g.
 * `connect ECONNREFUSED ::1:4000`, `connect ECONNREFUSED 127.0.0.1:4000`) and `code` holds
 * `'ECONNREFUSED'`. Reading `.message` directly leaves a blank error after the colon.
 */
export function formatError(err: unknown, platform: string | undefined = hostPlatform()): string {
  const out: string[] = []
  const unique = new Set<string>()
  if (collectErrorDetails(err, new Set(), out, unique, { remaining: MAX_ERROR_VISITS }) && out.length > 0) {
    const blocked = platform === 'darwin' && typeof err === 'object' && err !== null && readProp(err, 'code') === 'EHOSTUNREACH'
    return out.join(', ') + (blocked ? LOCAL_NETWORK_HINT : '')
  }

  if (typeof err === 'object' && err !== null) {
    const name = nonEmptyString(readProp(err, 'name'))
    if (name !== undefined) return name
  }

  const fallback = safeString(err)
  return fallback.trim().length > 0 ? fallback : 'Unknown error'
}
