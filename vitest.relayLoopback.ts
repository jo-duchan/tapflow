import net from 'node:net'
import { expect } from 'vitest'

/**
 * A relay started inside a test worker binds 127.0.0.1 only (`listenHost: '127.0.0.1'`), or the test fails here.
 * A relay a test spawns as a child process is out of reach: `packages/cli/src/__tests__/smoke.test.ts` starts
 * `tapflow relay start` that way, dual-stack, and only reads its stdout.
 *
 * On macOS another local process can bind 127.0.0.1 on a port the relay holds dual-stack, and one bound to `::`
 * takes the `::1` that `localhost` tries first. Either takes the test's connections, which shows up as a stray 404
 * on a developer's Mac and never on CI, where nothing else is listening (#1395). The rule was a line in
 * `packages/relay/AGENTS.md`, and a test added a week later broke it.
 *
 * **Why `net.Server.prototype.listen` and not `RelayServer.prototype.start`:** a setup file that imports
 * `RelayServer` loads its whole module graph before the test file's hoisted `vi.mock` calls are registered, so the
 * relay is bound to the real modules. Measured: `teamAccounts.test.ts` went from 25 passing to 4 failing, its
 * mocked mailer never called. This hook imports nothing of the project. It sees the address at the bind itself,
 * so a helper that spreads its options last, a `dist` copy and a re-imported class are all covered, and it acts
 * only when `RelayServer` is on the stack: other servers in these suites bind where they need to.
 *
 * One test may bind the default, the one that proves the default is dual-stack. The exemption names it here
 * rather than being a flag a test can set.
 */

const RELAY_FRAME = /[\\/]relay[\\/](?:src|dist)[\\/]RelayServer\.(?:ts|js)\b/
const EXEMPT = {
  file: /[\\/]relay[\\/]src[\\/]__tests__[\\/]relayListenHost\.test\.ts$/,
  test: 'the address a relay listens on > is dual-stack by default, so LAN agents reach it over IPv4 and IPv6',
}

/** The host a `listen` call binds, or `undefined` for every interface. */
export function listenHost(args: unknown[]): string | undefined {
  const [first, second] = args
  if (typeof first === 'object' && first !== null && 'port' in first) {
    const host = (first as { host?: unknown }).host
    return typeof host === 'string' ? host : undefined
  }
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    return typeof second === 'string' ? second : undefined
  }
  return '(not a TCP port)'
}

export function refusal(stack: string, args: unknown[], testPath: string | undefined, testName: string | undefined): string | null {
  if (!RELAY_FRAME.test(stack)) return null
  const host = listenHost(args)
  if (host === '127.0.0.1') return null
  if (testPath && EXEMPT.file.test(testPath) && testName === EXEMPT.test) return null
  return `A test started a RelayServer bound to ${host ?? 'every interface'}. Pass \`listenHost: '127.0.0.1'\` and dial `
    + `127.0.0.1, not localhost: on macOS another local server can take its connections (packages/relay/AGENTS.md, #1395).`
}

const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (this: net.Server, ...args: unknown[]) {
  const { testPath, currentTestName } = expect.getState()
  const reason = refusal(new Error().stack ?? '', args, testPath, currentTestName)
  if (reason) throw new Error(reason)
  return (listen as (...a: unknown[]) => net.Server).apply(this, args)
} as typeof net.Server.prototype.listen
