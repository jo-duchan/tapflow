import { describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { UIElement } from '@tapflowio/protocol'
import { registerTools } from '../tools.js'
import type { TapflowClient } from '../client.js'

type ToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>

const home: UIElement = { role: 'button', label: 'Home', enabled: true, frame: { x: 0, y: 0, width: 1, height: 0.1 } }

function fakeClient(): TapflowClient {
  return {
    installApp: vi.fn(async () => {}),
    launchApp: vi.fn(async () => {}),
    clearState: vi.fn(async () => {}),
    queryUITree: vi.fn(async () => [home]),
    queryUITreeWithTurn: vi.fn(async () => ({ elements: [home] })),
    appLogsSince: vi.fn(() => ({ seen: true, lines: ['app started', 'request failed: 500'], droppedLines: 0 })),
    screenshot: vi.fn(async () => Buffer.from('')),
    tap: vi.fn(async () => {}),
    swipe: vi.fn(async () => {}),
    typeText: vi.fn(async () => {}),
    pressKey: vi.fn(async () => {}),
    openUrl: vi.fn(async () => {}),
    reach: vi.fn(async (_s: string, targets: unknown[]) => targets.map(() => ({ state: 'unknown', reason: 'fake client' }))),
    reconnectIfClosed: vi.fn(async () => {}),
    releasedByReconnect: vi.fn(() => undefined),
    releasedError: vi.fn(() => undefined),
    lastAction: vi.fn(() => undefined),
    leaveCount: vi.fn(() => 0),
    isOffline: vi.fn(() => undefined),
    networkLost: vi.fn(() => 0),
    tookItOffline: vi.fn(() => false),
    forgetFoundOffline: vi.fn(),
    setNetwork: vi.fn(async (_s: string, offline: boolean) => ({ offline, available: true as const })),
    noteRun: vi.fn(),
    disconnectDevice: vi.fn(),
    activity: vi.fn(),
    lookupBuild: vi.fn(async () => ({ kind: 'unknown', reason: 'no token' })),
    connectDevice: vi.fn(async () => ({ watchUrl: 'http://relay/watch' })),
    listDevices: vi.fn(async () => [{ platform: 'ios', devices: [{ sessionId: 's1', name: 'iPhone A' }, { sessionId: 's2', name: 'iPhone B' }] }]),
    observe: vi.fn(async () => true),
    chrome: vi.fn(async () => null),
    networkState: vi.fn(() => undefined),
    holds: vi.fn(() => true),
    onSend: vi.fn(() => () => {}),
    onObservation: vi.fn(() => () => {}),
    onNetworkState: vi.fn(() => () => {}),
  } as unknown as TapflowClient
}

function captureTools(client: TapflowClient): Map<string, Handler> {
  const handlers = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) },
  }
  registerTools(server as unknown as McpServer, client)
  return handlers
}

const payload = (res: ToolResult): Record<string, unknown> => JSON.parse(res.content[0]!.text!) as Record<string, unknown>

// #1599: a failed run says what the screen showed and what the app logged, without another call.
describe('run_flow failure context', () => {
  it('returns the UI tree and app logs from the failure', async () => {
    const client = fakeClient()
    const res = await captureTools(client).get('run_flow')!({
      sessionId: 's1', flow: 'steps:\n  - assertVisible: { text: Nowhere, timeout: 0.2 }\n',
    })
    const body = payload(res)
    expect(body).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(body['failureContext']).toEqual({
      uiTree: { count: 1, shown: 1, truncated: false, elements: [home] },
      appLogs: { lines: ['app started', 'request failed: 500'], truncated: false, droppedLines: 0 },
    })
  })

  it('bounds a large tree and a long log, with truncation said out loud', async () => {
    const client = fakeClient()
    const many = Array.from({ length: 200 }, (_, i) => ({ ...home, label: `Row ${i}` }))
    vi.mocked(client.queryUITreeWithTurn).mockResolvedValue({ elements: many })
    vi.mocked(client.appLogsSince).mockReturnValue({
      seen: true, lines: Array.from({ length: 150 }, (_, i) => `log ${i}`), droppedLines: 0,
    })
    const res = await captureTools(client).get('run_flow')!({
      sessionId: 's1', flow: 'steps:\n  - assertVisible: { text: Nowhere, timeout: 0.2 }\n',
    })
    const context = payload(res)['failureContext'] as {
      uiTree: { count: number; shown: number; truncated: boolean }
      appLogs: { lines: string[]; truncated: boolean; droppedLines: number }
    }
    expect(context.uiTree).toMatchObject({ count: 200, shown: 150, truncated: true })
    expect(context.appLogs.lines).toHaveLength(100)
    expect(context.appLogs.lines[0]).toBe('log 50')
    expect(context.appLogs).toMatchObject({ truncated: true, droppedLines: 50 })
  })

  it('a context read that fails does not mask the flow failure', async () => {
    const client = fakeClient()
    vi.mocked(client.pressKey).mockRejectedValue(new Error('key refused'))
    vi.mocked(client.queryUITreeWithTurn).mockRejectedValue(new Error('tree read timed out'))
    const res = await captureTools(client).get('run_flow')!({
      sessionId: 's1', flow: 'steps:\n  - pressKey: Enter\n',
    })
    const body = payload(res)
    expect(body).toMatchObject({ status: 'failed', failureMessage: expect.stringContaining('key refused') })
    expect(body['failureContext']).toMatchObject({
      uiTree: { unavailable: 'tree read timed out' },
      appLogs: { lines: ['app started', 'request failed: 500'] },
    })
  })

  it('leaves a passing run exactly as it was', async () => {
    const client = fakeClient()
    const res = await captureTools(client).get('run_flow')!({
      sessionId: 's1', flow: 'steps:\n  - assertVisible: "Home"\n',
    })
    const body = payload(res)
    expect(body).toMatchObject({ status: 'passed' })
    expect(body).not.toHaveProperty('failureContext')
    expect(client.appLogsSince).not.toHaveBeenCalled()
  })

  it('leaves a flow refused before it runs without a context', async () => {
    const client = fakeClient()
    const res = await captureTools(client).get('run_flow')!({
      sessionId: 's1', flow: 'steps:\n  - inputText: { secret: TAPFLOW_TOKEN }\n',
    })
    expect(payload(res)).toMatchObject({ status: 'failed' })
    expect(payload(res)).not.toHaveProperty('failureContext')
  })
})

describe('tap failure context', () => {
  it('an element tap that fails carries the same context', async () => {
    const client = fakeClient()
    vi.mocked(client.tap).mockRejectedValue(new Error('tap refused'))
    const res = await captureTools(client).get('tap')!({ sessionId: 's1', element: { text: 'Home' } })
    expect(res.isError).toBe(true)
    const body = payload(res)
    expect(body).toMatchObject({ tapped: false, message: expect.stringContaining('tap refused') })
    expect(body['failureContext']).toMatchObject({
      uiTree: { count: 1, elements: [home] },
      appLogs: { lines: ['app started', 'request failed: 500'] },
    })
  })
})

describe('recorded typed values in failure context', () => {
  const echoing = (client: TapflowClient): void => {
    vi.mocked(client.queryUITreeWithTurn).mockResolvedValue({
      elements: [home, { ...home, role: 'text', label: 'Welcome hunter2' }],
    })
    vi.mocked(client.appLogsSince).mockReturnValue({
      seen: true, lines: ['echo hunter2 accepted'], droppedLines: 0,
    })
  }
  const expectRedacted = (body: Record<string, unknown>): void => {
    const context = body['failureContext'] as {
      uiTree: { elements: Array<{ label: string }> }
      appLogs: { lines: string[] }
    }
    expect(context.uiTree.elements.map((e) => e.label)).toEqual(['Home', 'Welcome [redacted]'])
    expect(context.appLogs.lines).toEqual(['echo [redacted] accepted'])
    expect(JSON.stringify(body)).not.toContain('hunter2')
  }

  it('redacts a retained type_text value after a later failed tap', async () => {
    const client = fakeClient()
    echoing(client)
    const tools = captureTools(client)
    await tools.get('connect_device')!({ sessionId: 's1', capture: true })
    await tools.get('type_text')!({ sessionId: 's1', text: 'hunter2' })
    vi.mocked(client.tap).mockRejectedValue(new Error('tap refused'))
    const res = await tools.get('tap')!({ sessionId: 's1', element: { text: 'Home' } })
    expectRedacted(payload(res))
  })

  it('redacts a retained type_text value after a key-only run_flow fails', async () => {
    const client = fakeClient()
    echoing(client)
    const tools = captureTools(client)
    await tools.get('connect_device')!({ sessionId: 's1', capture: true })
    await tools.get('type_text')!({ sessionId: 's1', text: 'hunter2' })
    vi.mocked(client.pressKey).mockRejectedValue(new Error('key refused'))
    const res = await tools.get('run_flow')!({
      sessionId: 's1', flow: 'steps:\n  - pressKey: Enter\n',
    })
    expectRedacted(payload(res))
  })

  it('does not carry one session recorder values into another session failure', async () => {
    const client = fakeClient()
    echoing(client)
    const tools = captureTools(client)
    await tools.get('connect_device')!({ sessionId: 's1', capture: true })
    await tools.get('type_text')!({ sessionId: 's1', text: 'hunter2' })
    vi.mocked(client.tap).mockRejectedValue(new Error('tap refused'))
    const res = await tools.get('tap')!({ sessionId: 's2', element: { text: 'Home' } })
    const context = payload(res)['failureContext'] as { appLogs: { lines: string[] } }
    expect(context.appLogs.lines).toEqual(['echo hunter2 accepted'])
  })
})

describe('network restore and the failure tree', () => {
  it('waits for the pending tree snapshot before restoring connectivity', async () => {
    const client = fakeClient()
    const order: string[] = []
    let releaseTree: (() => void) | undefined
    vi.mocked(client.queryUITreeWithTurn).mockImplementation(() => new Promise((resolve) => {
      releaseTree = () => { order.push('tree'); resolve({ elements: [home] }) }
    }))
    vi.mocked(client.pressKey).mockRejectedValue(new Error('key refused'))
    vi.mocked(client.setNetwork).mockImplementation(async (_s: string, offline: boolean) => {
      order.push(offline ? 'offline' : 'online')
      return { offline, available: true as const }
    })
    const pending = captureTools(client).get('run_flow')!({
      sessionId: 's1', flow: 'steps:\n  - setNetwork: offline\n  - pressKey: Enter\n',
    })
    // Let the run reach the failure and begin the tree read.
    for (let i = 0; i < 50 && releaseTree === undefined; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(releaseTree).toBeDefined()
    await new Promise((r) => setTimeout(r, 50))
    expect(order).toEqual(['offline'])
    releaseTree!()
    const body = payload(await pending)
    expect(order).toEqual(['offline', 'tree', 'online'])
    expect(body).toMatchObject({ status: 'failed' })
    expect(body['failureContext']).toMatchObject({ uiTree: { count: 1, elements: [home] } })
  })
})
