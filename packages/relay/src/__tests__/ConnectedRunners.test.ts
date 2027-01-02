import { describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { ConnectedRunners } from '../ConnectedRunners'
import type { Session } from '../SessionManager'

describe('ConnectedRunners', () => {
  const socket = (readyState: number = WebSocket.OPEN) => ({ readyState }) as WebSocket
  const [runner, second, closing, unknown] = [socket(), socket(), socket(WebSocket.CLOSING), socket()]
  const keys = new Map([[runner, '7:run'], [second, 'anon:run'], [closing, '8:run']])
  const holds = new Map([[runner, ['a', 'b']], [second, ['c']], [closing, ['d']], [unknown, ['e']]])
  const runners = new ConnectedRunners(
    () => [runner, second, closing, unknown],
    { getByBrowserSocket: (ws) => (holds.get(ws as WebSocket) ?? []).map((id) => ({ id }) as Session) },
    { recordedKeyOf: (ws) => keys.get(ws) },
  )

  it('counts a run as connected only while its socket is open', () => {
    expect(runners.connectedKeys()).toEqual(new Set(['7:run', 'anon:run']))
  })

  it('finds every session the sockets with these keys hold, one run on several devices included', () => {
    expect(runners.heldSessions(['7:run', 'anon:run'])).toEqual(['a', 'b', 'c'])
    expect(runners.heldSessions(['8:run'])).toEqual([])
    expect(runners.heldSessions([])).toEqual([])
  })
})
