import fs from 'fs'
import { describe, it, expect, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ReachResult, UIElement } from '@tapflowio/protocol'
import { registerTools } from '../tools.js'
import type { TapflowClient } from '../client.js'
import type { LastAction } from '@tapflowio/flow-runner'

type ToolResult = { content: unknown[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>

function tapTool(client: TapflowClient, options: Parameters<typeof registerTools>[2] = {}): Handler {
  const handlers = new Map<string, Handler>()
  const server = { registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) } }
  registerTools(server as unknown as McpServer, client, options)
  return handlers.get('tap')!
}
const text = (res: ToolResult) => (res.content[0] as { text: string }).text

// #1147: a row partly under the tab bar. Its frame's centre is the tab; the device reaches the row at its top left.
const ROW: UIElement = { role: 'cell', label: 'Row 13', identifier: 'list.row.13', enabled: true, frame: { x: 0, y: 0.879, width: 1, height: 0.06 } }

function client(reach: (target: UIElement) => ReachResult, tree: UIElement[] = [ROW]): TapflowClient {
  return {
    queryUITreeWithTurn: vi.fn(async () => ({ elements: tree })),
    queryUITree: vi.fn(async () => tree),
    reach: vi.fn(async (_s: string, targets: UIElement[]) => targets.map(reach)),
    tap: vi.fn(async () => {}),
    longPress: vi.fn(async () => {}),
    screenshot: vi.fn(async () => Buffer.from('png')),
    reconnectIfClosed: vi.fn(async () => {}),
    releasedByReconnect: vi.fn(() => undefined),
    releasedError: vi.fn(() => undefined),
    lastAction: vi.fn((_s: string): LastAction | undefined => undefined),
    leaveCount: vi.fn((_s: string) => 0),
    isOffline: vi.fn((_s: string): boolean | undefined => undefined),
    networkLost: vi.fn((_s: string) => 0),
    tookItOffline: vi.fn((_s: string) => false),
    setNetwork: vi.fn(async (_s: string, offline: boolean) => ({ offline, available: true as const })),
    noteRun: vi.fn((_s: string, _l: LastAction, _leaves: number) => {}),
    activity: vi.fn(),
  } as unknown as TapflowClient
}

// #1524: each tap is a flow run of its own, so it waits from the session's last action, which the client keeps.
describe('tap — after another tool call', () => {
  const reachable = (t: UIElement): ReachResult => ({ state: 'reachable', point: [0.5, 0.9], atCentre: true, frame: t.frame })

  it('waits out the screen an earlier call may have opened, and leaves its own action for the next', async () => {
    const c = client(reachable)
    vi.mocked(c.lastAction).mockReturnValue({ at: 0 })
    let now = 100
    const sleeps: number[] = []
    const res = await tapTool(c, { engineClock: { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } } })({ sessionId: 's1', element: { id: 'list.row.13' } })
    expect(res.isError).toBeFalsy()
    expect(sleeps).toEqual([500])
    expect(vi.mocked(c.noteRun).mock.calls).toEqual([['s1', expect.objectContaining({ at: 600, screen: [ROW] }), 0]])
  })

  it('does not wait with nothing done before it', async () => {
    const c = client(reachable)
    const sleeps: number[] = []
    await tapTool(c, { engineClock: { now: () => 100, sleep: async (ms: number) => { sleeps.push(ms) } } })({ sessionId: 's1', element: { id: 'list.row.13' } })
    expect(sleeps).toEqual([])
  })
})

describe('tap — an element', () => {
  it('tells how busy the machine was when it found nothing', async () => {
    const c = client((t) => ({ state: 'reachable', point: [0.5, 0.9], atCentre: true, frame: t.frame }))
    ;(c as unknown as { listDevices: unknown }).listDevices = async () => [{ resources: { cpuPercent: 91 }, devices: [{ sessionId: 's1' }] }]
    let now = 0
    const res = await tapTool(c, { engineClock: { now: () => now, sleep: async (ms: number) => { now += ms } } })({ sessionId: 's1', element: { id: 'nowhere' } })
    expect(JSON.parse(text(res))).toMatchObject({ tapped: false, load: { hostCpuPercent: 91 } })
  })

  it('taps where the device reaches it, not its frame centre', async () => {
    const c = client((t) => ({ state: 'reachable', point: [0.1, 0.885], atCentre: false, frame: t.frame }))
    const res = await tapTool(c)({ sessionId: 's1', element: { id: 'list.row.13' } })
    expect(res.isError).toBeFalsy()
    expect(vi.mocked(c.tap).mock.calls).toEqual([['s1', 0.1, 0.885]])
    expect(JSON.parse(text(res))).toMatchObject({ tapped: true, reach: 'verified' })
  })

  it('fails naming what covers it, and touches nothing', async () => {
    const c = client(() => ({ state: 'occluded', by: 'Button "Hard"' }))
    const res = await tapTool(c)({ sessionId: 's1', element: { label: 'Row 13' } })
    expect(res.isError).toBe(true)
    expect(text(res)).toContain('Hard')
    expect(c.tap).not.toHaveBeenCalled()
    // As run_flow reports the same failure: the product's, and the screen it failed on.
    const body = JSON.parse(text(res))
    expect(body.failureKind).toBe('product')
    expect(fs.existsSync(body.failureScreenshotPath)).toBe(true)
  }, 15_000)

  it('taps the centre where the device cannot judge, and says the tap was not checked', async () => {
    const c = client(() => ({ state: 'unknown', reason: 'old agent' }))
    const res = await tapTool(c)({ sessionId: 's1', element: { id: 'list.row.13' } })
    expect(res.isError).toBeFalsy()
    expect(vi.mocked(c.tap).mock.calls).toEqual([['s1', 0.5, 0.909]])
    expect(JSON.parse(text(res))).toMatchObject({ tapped: true, reach: 'unchecked' })
    expect(JSON.parse(text(res)).reachNote).toContain('old agent')
  })

  it('holds an element with holdMs, at the point the device reaches', async () => {
    const c = client((t) => ({ state: 'reachable', point: [0.1, 0.885], atCentre: false, frame: t.frame }))
    const res = await tapTool(c)({ sessionId: 's1', element: { id: 'list.row.13' }, holdMs: 800 })
    expect(res.isError).toBeFalsy()
    expect(vi.mocked(c.longPress).mock.calls).toEqual([['s1', 0.1, 0.885, 800]])
    expect(c.tap).not.toHaveBeenCalled()
  })

  // #1431 follow-up: `text` is a flow's bare string, the form a capture writes first, so a captured tap by it keeps its name.
  describe('by text', () => {
    const reached = (t: UIElement): ReachResult => ({ state: 'reachable', point: [0.5, 0.909], atCentre: true, frame: t.frame })

    it('finds the element as a flow\'s bare string does, by its label', async () => {
      const c = client(reached)
      const res = await tapTool(c)({ sessionId: 's1', element: { text: 'Row 13' } })
      expect(res.isError).toBeFalsy()
      expect(JSON.parse(text(res))).toMatchObject({ tapped: true, element: 'tapOn("Row 13")' })
    })

    it('finds an identifier first, as a flow\'s bare string does', async () => {
      const save = { ...ROW, label: 'Store', identifier: 'Save' }
      const other = { ...ROW, label: 'Save', identifier: 'other', frame: { ...ROW.frame, y: 0.1 } }
      const c = client(reached, [save, other])
      const res = await tapTool(c)({ sessionId: 's1', element: { text: 'Save' } })
      expect(res.isError).toBeFalsy()
      expect(vi.mocked(c.reach).mock.calls[0]![1]).toMatchObject([{ identifier: 'Save', label: 'Store' }])
    })

    it('waits for the element as an id or label tap does', async () => {
      const c = client(reached, [])
      vi.mocked(c.queryUITreeWithTurn).mockResolvedValueOnce({ elements: [] } as never).mockResolvedValue({ elements: [ROW] } as never)
      vi.mocked(c.queryUITree).mockResolvedValueOnce([]).mockResolvedValue([ROW])
      const res = await tapTool(c)({ sessionId: 's1', element: { text: 'Row 13' } })
      expect(res.isError).toBeFalsy()
    })

    it('holds by text too', async () => {
      const c = client(reached)
      const res = await tapTool(c)({ sessionId: 's1', element: { text: 'Row 13' }, holdMs: 800 })
      expect(res.isError).toBeFalsy()
      expect(vi.mocked(c.longPress).mock.calls).toEqual([['s1', 0.5, 0.909, 800]])
    })

    it('stands alone, as a flow writes it', async () => {
      const c = client(reached)
      const res = await tapTool(c)({ sessionId: 's1', element: { text: 'Row 13', role: 'cell' } })
      expect(res.isError).toBe(true)
      expect(text(res)).toContain('stands alone')
      expect(c.tap).not.toHaveBeenCalled()
    })

    it('waits the tool\'s 5 s for an element that never comes, not the engine\'s 10', async () => {
      const c = client(reached, [])
      const res = await tapTool(c)({ sessionId: 's1', element: { text: 'Row 13' } })
      expect(res.isError).toBe(true)
      expect(JSON.parse(text(res)).message).toContain('within 5s')
    }, 15_000)

    it('is in the tool\'s schema, so a client can send it', () => {
      let schema: Record<string, unknown> | undefined
      const server = { registerTool: (name: string, config: { inputSchema: Record<string, unknown> }) => { if (name === 'tap') schema = config.inputSchema } }
      registerTools(server as unknown as McpServer, client(reached))
      const element = schema!['element'] as { unwrap: () => { shape: Record<string, unknown> } }
      expect(Object.keys(element.unwrap().shape)).toContain('text')
    })

    it('refuses an empty text, as a flow refuses an empty selector', async () => {
      const c = client(reached)
      const res = await tapTool(c)({ sessionId: 's1', element: { text: '' } })
      expect(res.isError).toBe(true)
      expect(c.tap).not.toHaveBeenCalled()
    })
  })

  it('takes a point or an element, not both and not neither', async () => {
    const c = client(() => ({ state: 'unknown', reason: 'x' }))
    const point = { x: 10, y: 20, screenshotWidth: 100, screenshotHeight: 200 }
    for (const args of [{ sessionId: 's1' }, { sessionId: 's1', ...point, element: { id: 'list.row.13' } }, { sessionId: 's1', element: {} }]) {
      const res = await tapTool(c)(args)
      expect(res.isError, JSON.stringify(args)).toBe(true)
    }
    expect(c.tap).not.toHaveBeenCalled()
    expect(c.queryUITreeWithTurn).not.toHaveBeenCalled()
  })

  it('still taps a point as before', async () => {
    const c = client(() => ({ state: 'unknown', reason: 'x' }))
    const res = await tapTool(c)({ sessionId: 's1', x: 10, y: 20, screenshotWidth: 100, screenshotHeight: 200 })
    expect(res.isError).toBeFalsy()
    expect(vi.mocked(c.tap).mock.calls).toEqual([['s1', 0.1, 0.1]])
    expect(c.reach).not.toHaveBeenCalled()
  })
})
