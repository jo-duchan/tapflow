import { describe, it, expect, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { UIElement } from '@tapflowio/protocol'
import { EnvironmentStepError, TransientQueryError } from '@tapflowio/flow-runner'
import { registerTools } from '../tools.js'
import type { TapflowClient } from '../client.js'

type ToolResult = { content: Array<{ text?: string }>; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>

const LOGIN: UIElement = { role: 'button', label: 'Log in', identifier: 'login', enabled: true, frame: { x: 0.1, y: 0.5, width: 0.8, height: 0.06 } }

function launchTool(client: Partial<TapflowClient>, launchScreenWaitMs?: number): Handler {
  const handlers = new Map<string, Handler>()
  const server = { registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) } }
  const full = { reconnectIfClosed: vi.fn(async () => {}), releasedByReconnect: vi.fn(() => undefined), activity: vi.fn(), tookItOffline: vi.fn(() => false), ...client }
  registerTools(server as unknown as McpServer, full as unknown as TapflowClient, launchScreenWaitMs === undefined ? {} : { launchScreenWaitMs })
  return handlers.get('launch_app')!
}

/** Reads that fail as the agent does while the app is starting ("not readable yet", a 502), `failures` times, then the screen. */
function startingThen(failures: number) {
  let n = 0
  return vi.fn(async () => {
    if (n++ < failures) throw new TransientQueryError('the screen of com.app is not readable yet — it may still be starting')
    return [LOGIN]
  })
}

// v0.35.0 E2E (Mac mini, iOS 27.0): launch_app answered in 1–2 s, the screen was readable ~8 s later, and a tap by element
// right after the launch failed its 5 s wait. run_flow's launchApp waited, and its next tap passed.
describe('launch_app waits for the app\'s screen', () => {
  it('reads past a screen that is still starting, and answers once it can be read and holds still', async () => {
    const queryUITree = startingThen(3)
    const launch = launchTool({ launchApp: vi.fn(async () => undefined), queryUITree })
    const res = await launch({ sessionId: 's1', buildId: 7 })
    expect(res.isError).toBeFalsy()
    expect(JSON.parse(res.content[0]!.text!)).toEqual({ launched: true, buildId: 7 })
    // Three refusals, then reads of the screen until it held for a second.
    expect(queryUITree.mock.calls.length).toBeGreaterThanOrEqual(5)
  }, 10_000)

  it('answers as before when the screen cannot be read within its bound', async () => {
    const queryUITree = startingThen(Infinity)
    const launch = launchTool({ launchApp: vi.fn(async () => undefined), queryUITree }, 300)
    const at = Date.now()
    const res = await launch({ sessionId: 's1', buildId: 7 })
    expect(Date.now() - at).toBeLessThan(2_000)
    expect(res.isError).toBeFalsy()
    expect(JSON.parse(res.content[0]!.text!)).toEqual({ launched: true, buildId: 7 })
    expect(queryUITree).toHaveBeenCalled()
  })

  it('does not fail the launch on a read that can never succeed, and stops reading', async () => {
    const queryUITree = vi.fn(async () => { throw new EnvironmentStepError('UI tree query failed: the session ended') })
    const launch = launchTool({ launchApp: vi.fn(async () => undefined), queryUITree })
    const res = await launch({ sessionId: 's1', buildId: 7 })
    expect(res.isError).toBeFalsy()
    expect(queryUITree).toHaveBeenCalledTimes(1)
  })

  it('asks an app started offline to take the switch too, and says when it did not', async () => {
    const setNetwork = vi.fn<TapflowClient['setNetwork']>(async () => ({ offline: true, available: true }))
    const offline = { launchApp: vi.fn(async () => undefined), queryUITree: startingThen(0), setNetwork, isOffline: vi.fn(() => true), tookItOffline: vi.fn(() => true) }
    const answer = async (client: Partial<TapflowClient>) => JSON.parse((await launchTool(client, 0)({ sessionId: 's1', buildId: 7 })).content[0]!.text!) as unknown
    expect(await answer(offline)).toEqual({ launched: true, buildId: 7 })
    expect(setNetwork.mock.calls).toEqual([['s1', true]])
    setNetwork.mockResolvedValue({ offline: true, available: false, reason: 'hooks-not-installed' })
    expect(await answer(offline)).toMatchObject({ launched: true, network: { note: expect.stringContaining('did not reach the app') } })
    // Offline by somebody else's hand: not this client's to press again.
    setNetwork.mockClear()
    await answer({ ...offline, tookItOffline: vi.fn(() => false) })
    expect(setNetwork).not.toHaveBeenCalled()
  })

  it('reads nothing when the launch itself fails', async () => {
    const queryUITree = vi.fn(async () => [LOGIN])
    const launch = launchTool({ launchApp: vi.fn(async () => { throw new Error('the app is not installed') }), queryUITree })
    const res = await launch({ sessionId: 's1', buildId: 7 })
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toContain('launch_app failed: the app is not installed')
    expect(queryUITree).not.toHaveBeenCalled()
  })
})
