import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'

vi.mock('ws')

import { WebSocket } from 'ws'
import type { SessionInfo } from '@tapflowio/protocol'
import { cmdStatus } from '../../commands/status.js'

type WsEventMap = {
  open: () => void
  message: (data: Buffer) => void
  error: (err: Error) => void
}

function createMockWs(behavior: (handlers: WsEventMap) => void) {
  const handlers: Partial<WsEventMap> = {}
  const instance = {
    on: vi.fn((event: string, cb: unknown) => { handlers[event as keyof WsEventMap] = cb as never }),
    send: vi.fn(),
    close: vi.fn(),
    terminate: vi.fn(),
  }
  vi.mocked(WebSocket).mockImplementation(function () {
    setTimeout(() => behavior(handlers as WsEventMap), 0)
    return instance as never
  })
  return instance
}

// The shape `SessionManager.list()` emits: `busy` on every device, `holder` only for a live AI client,
// and no `joinedBy`. Typed as the protocol's SessionInfo so the fixture cannot drift from the relay.
const idle = { id: 'u3', name: 'iPhone 14', platform: 'ios', status: 'booted', sessionId: 's3', busy: false }
const realSessions: SessionInfo[] = [{
  agentName: 'mac-mini-office',
  platform: 'ios',
  capabilities: [],
  admission: { booting: false, overloaded: false, memoryRefuses: [] },
  devices: [
    { id: 'u1', name: 'iPhone 16 Pro', platform: 'ios', status: 'booted', sessionId: 's1', busy: true },
    { id: 'u2', name: 'iPhone 15', platform: 'ios', status: 'booted', sessionId: 's2', busy: true, holder: { kind: 'mcp', user: 'qa@company.com' } },
    idle,
    // A device waiting for a person who dropped: nobody is on it now.
    { ...idle, id: 'u4', name: 'iPad Air', sessionId: 's4', waiting: { user: 'qa@company.com', name: 'qa', remainingMs: 5000 } },
  ],
}]

describe('cmdStatus', () => {
  let output: string[]
  let exitSpy: MockInstance

  beforeEach(() => {
    vi.resetAllMocks()
    output = []
    vi.spyOn(console, 'log').mockImplementation((...args) => output.push(args.join(' ')))
    vi.spyOn(console, 'error').mockImplementation((...args) => output.push(args.join(' ')))
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit') })
  })

  afterEach(() => vi.restoreAllMocks())

  it('open 시 agents:list 전송', async () => {
    const ws = createMockWs((h) => {
      h.open()
      h.message(Buffer.from(JSON.stringify({ type: 'agents:listed', sessions: [] })))
    })

    await cmdStatus({})
    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'agents:list' }))
  })

  it('에이전트 없으면 "No agents connected" 출력', async () => {
    createMockWs((h) => {
      h.open()
      h.message(Buffer.from(JSON.stringify({ type: 'agents:listed', sessions: [] })))
    })

    await cmdStatus({})
    expect(output.join('\n')).toContain('No agents connected')
  })

  it('에이전트 있으면 이름과 디바이스 출력', async () => {
    createMockWs((h) => {
      h.open()
      h.message(Buffer.from(JSON.stringify({
        type: 'agents:listed',
        sessions: [{
          agentName: 'mac-mini-office',
          devices: [
            { name: 'iPhone 16 Pro', status: 'available' },
            { name: 'iPhone 15', status: 'available' },
          ],
        }],
      })))
    })

    await cmdStatus({})
    const joined = output.join('\n')
    expect(joined).toContain('mac-mini-office')
    expect(joined).toContain('iPhone 16 Pro')
    expect(joined).toContain('iPhone 15')
  })

  it('세션 요약(agent/device/active 수) 출력', async () => {
    createMockWs((h) => {
      h.open()
      h.message(Buffer.from(JSON.stringify({
        type: 'agents:listed',
        sessions: [{
          agentName: 'mac-mini',
          devices: [
            { name: 'iPhone 16 Pro', status: 'available', busy: true },
            { name: 'iPhone 15', status: 'available' },
          ],
        }],
      })))
    })

    await cmdStatus({})
    const joined = output.join('\n')
    expect(joined).toContain('1 agent(s)')
    expect(joined).toContain('2 device(s)')
    expect(joined).toContain('1 active session(s)')
  })

  it('relay가 실제로 보내는 busy/holder로 사용 중 표시', async () => {
    createMockWs((h) => {
      h.open()
      h.message(Buffer.from(JSON.stringify({ type: 'agents:listed', sessions: realSessions })))
    })

    await cmdStatus({})
    const lines = output.join('\n').split('\n')
    const row = (name: string) => lines.find((l) => l.includes(name)) ?? ''
    expect(row('iPhone 16 Pro')).toContain('◉')
    expect(row('iPhone 15')).toContain('◉')
    expect(row('iPhone 15')).toContain('← qa@company.com (mcp)')
    expect(row('iPhone 14')).toContain('○')
    expect(row('iPad Air')).toContain('○')
    expect(output.join('\n')).toContain('2 active session(s)')
  })

  it('연결 오류 시 exit(1)', async () => {
    createMockWs((h) => {
      h.error(new Error('ECONNREFUSED'))
    })

    await expect(cmdStatus({})).rejects.toThrow('process.exit')
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('prints sub-error details when ws emits an empty-message AggregateError on localhost', async () => {
    const errV6 = Object.assign(new Error('connect ECONNREFUSED ::1:4000'), { code: 'ECONNREFUSED' })
    const errV4 = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:4000'), { code: 'ECONNREFUSED' })
    const agg = Object.assign(new AggregateError([errV6, errV4], ''), { code: 'ECONNREFUSED' })
    createMockWs((h) => {
      h.error(agg)
    })

    await expect(cmdStatus({})).rejects.toThrow('process.exit')
    expect(exitSpy).toHaveBeenCalledWith(1)
    const errorLine = output.find((line) => line.includes('✗')) ?? ''
    expect(errorLine).toContain('connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000')
  })

  it('falls back to error.code when ws emits an empty-message error without sub-errors', async () => {
    const err = Object.assign(new Error(''), { code: 'ECONNREFUSED' })
    createMockWs((h) => {
      h.error(err)
    })

    await expect(cmdStatus({})).rejects.toThrow('process.exit')
    expect(exitSpy).toHaveBeenCalledWith(1)
    const errorLine = output.find((line) => line.includes('✗')) ?? ''
    expect(errorLine).toContain('ECONNREFUSED')
  })

  it('--relay 옵션의 URL 사용', async () => {
    createMockWs((h) => {
      h.open()
      h.message(Buffer.from(JSON.stringify({ type: 'agents:listed', sessions: [] })))
    })

    await cmdStatus({ relay: 'http://remote:4000' })
    expect(vi.mocked(WebSocket)).toHaveBeenCalledWith('ws://remote:4000')
  })
})
