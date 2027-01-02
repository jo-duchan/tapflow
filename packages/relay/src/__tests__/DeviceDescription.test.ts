import { describe, it, expect, vi, beforeEach } from 'vitest'
import { WebSocket } from 'ws'
import { DeviceDescription } from '../DeviceDescription'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'

// What an agent says a device looks like, on its way to the viewer, the watchers and whoever joins later. The replay to a
// viewer that joins is `RelayServer.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = (readyState: number = WebSocket.OPEN) => ({ readyState, send: vi.fn() }) as unknown as Fake

describe('DeviceDescription', () => {
  let session: Session
  let holder: Fake
  let description: DeviceDescription
  const captures = { recordChrome: vi.fn() }
  const watchers = { forward: vi.fn() }

  beforeEach(() => {
    vi.clearAllMocks()
    holder = socket()
    const sessions = new SessionManager()
    const [id] = sessions.create(socket(), [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, [])
    session = sessions.get(id!)!
    session.browserSocket = holder
    description = new DeviceDescription(sessions, captures, watchers)
  })

  it.each([
    ['session:chrome', 'chrome', 'chromeData'],
    ['device:postures', 'postures', 'postures'],
    ['session:deviceInfo', 'deviceInfo', 'deviceInfo'],
  ] as const)('%s is kept for the next viewer, and passed on as the agent wrote it', (type, method, kept) => {
    const raw = { type, sessionId: session.id, payload: { addedByANewerAgent: true }, alsoNew: 1 }
    const tell = () => (description[method] as (msg: unknown, raw: unknown) => void)({ type, sessionId: session.id }, raw)
    tell()
    expect(session[kept]).toBe(raw.payload)
    expect(holder.send.mock.calls.map(([m]) => JSON.parse(String(m)) as unknown)).toEqual([raw])
    expect(watchers.forward.mock.calls).toEqual([[session.id, raw]])
    // Nobody there: kept all the same, and the watchers still hear it.
    session.browserSocket = socket(WebSocket.CLOSED)
    tell()
    expect((session.browserSocket as Fake).send).not.toHaveBeenCalled()
    expect(watchers.forward).toHaveBeenCalledTimes(2)
    ;(description[method] as (msg: unknown, raw: unknown) => void)({ type, sessionId: 'gone' }, raw)
    expect(watchers.forward).toHaveBeenCalledTimes(2)
  })

  it('puts a change of the screen in the recording, and nothing else', () => {
    const payload = { width: 1 }
    description.postures({ sessionId: session.id } as never, { payload })
    description.deviceInfo({ sessionId: session.id } as never, { payload })
    expect(captures.recordChrome).not.toHaveBeenCalled()
    description.chrome({ sessionId: session.id } as never, { payload })
    expect(captures.recordChrome.mock.calls).toEqual([[session.id, expect.anything(), payload]])
  })
})
