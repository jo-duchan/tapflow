import { describe, it, expect, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { UIElement } from '@tapflowio/protocol'
import { fromFramePoint, toFramePoint, type InterfaceTurn } from '@tapflowio/protocol/screen'
import { registerTools } from '../tools.js'
import type { TapflowClient } from '../client.js'

type ToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>

function register(client: TapflowClient): Map<string, Handler> {
  const handlers = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) },
  }
  registerTools(server as unknown as McpServer, client)
  return handlers
}

function makeClient(read: { elements: UIElement[]; interfaceTurn?: InterfaceTurn }): TapflowClient {
  return {
    queryUITreeWithTurn: vi.fn(async () => read),
    tap: vi.fn(async () => {}),
    reconnectIfClosed: vi.fn(async () => {}),
    releasedByReconnect: vi.fn(() => undefined),
  } as unknown as TapflowClient
}

const APP_BUTTON: UIElement = {
  role: 'button',
  label: 'Play',
  identifier: 'play',
  enabled: true,
  // Center in app space is (0.3, 0.25).
  frame: { x: 0.1, y: 0.2, width: 0.4, height: 0.1 },
}

// #1119: on iOS drawn in landscape, screenshot stays the portrait framebuffer (e.g. 1206x2622) while the
// ui-tree response carries interfaceTurn. query_ui_tree frames must match the screenshot's space so
// multiplying a frame center by the screenshot pixel size lands on the element in tap.
describe('query_ui_tree — frame space matches portrait screenshot', () => {
  it.each([
    [270, { x: 0.7, y: 0.1, width: 0.1, height: 0.4 }, [0.75, 0.3]],
    [90, { x: 0.2, y: 0.5, width: 0.1, height: 0.4 }, [0.25, 0.7]],
    [180, { x: 0.5, y: 0.7, width: 0.4, height: 0.1 }, [0.7, 0.75]],
  ] as const)(
    'turns element frames into screenshot space when interfaceTurn is %s',
    async (interfaceTurn, expectedFrame, expectedTap) => {
      const client = makeClient({ elements: [APP_BUTTON], interfaceTurn })
      const tools = register(client)

      const res = await tools.get('query_ui_tree')!({ sessionId: 's1' })
      expect(res.isError).toBeFalsy()

      const parsed = JSON.parse(res.content[0]!.text!) as { count: number; elements: UIElement[] }
      expect(parsed.count).toBe(1)
      const element = parsed.elements[0]!
      const frame = element.frame
      expect({ ...element, frame: APP_BUTTON.frame }).toEqual(APP_BUTTON)
      expect(frame.x).toBeCloseTo(expectedFrame.x, 6)
      expect(frame.y).toBeCloseTo(expectedFrame.y, 6)
      expect(frame.width).toBeCloseTo(expectedFrame.width, 6)
      expect(frame.height).toBeCloseTo(expectedFrame.height, 6)

      // Turned-rect center matches toFramePoint(turn, original center), and fromFramePoint inverts it.
      const screenshotWidth = 1206
      const screenshotHeight = 2622
      const cx = frame.x + frame.width / 2
      const cy = frame.y + frame.height / 2
      const origCenter: [number, number] = [
        APP_BUTTON.frame.x + APP_BUTTON.frame.width / 2,
        APP_BUTTON.frame.y + APP_BUTTON.frame.height / 2,
      ]
      const turnedCenter = toFramePoint(interfaceTurn, origCenter)
      expect(cx).toBeCloseTo(turnedCenter[0], 6)
      expect(cy).toBeCloseTo(turnedCenter[1], 6)
      const roundTrip = fromFramePoint(interfaceTurn, turnedCenter)
      expect(roundTrip[0]).toBeCloseTo(origCenter[0], 6)
      expect(roundTrip[1]).toBeCloseTo(origCenter[1], 6)
      await tools.get('tap')!({
        sessionId: 's1',
        x: cx * screenshotWidth,
        y: cy * screenshotHeight,
        screenshotWidth,
        screenshotHeight,
      })

      expect(client.tap).toHaveBeenCalledTimes(1)
      const [sid, tapX, tapY] = vi.mocked(client.tap).mock.calls[0]!
      expect(sid).toBe('s1')
      expect(tapX).toBeCloseTo(expectedTap[0], 6)
      expect(tapY).toBeCloseTo(expectedTap[1], 6)
    },
  )

  it.each([undefined, 0] as const)(
    'leaves element frames unchanged when interfaceTurn is %s (portrait / Android)',
    async (interfaceTurn) => {
      const client = makeClient({
        elements: [APP_BUTTON],
        ...(interfaceTurn !== undefined ? { interfaceTurn } : {}),
      })
      const tools = register(client)

      const res = await tools.get('query_ui_tree')!({ sessionId: 's1' })
      expect(res.isError).toBeFalsy()

      const parsed = JSON.parse(res.content[0]!.text!) as { elements: UIElement[] }
      expect(parsed.elements[0]!.frame).toEqual(APP_BUTTON.frame)
    },
  )
})
