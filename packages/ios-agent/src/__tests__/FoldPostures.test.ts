import { describe, expect, it } from 'vitest'
import { FoldPostures } from '../FoldPostures'

// Who is told of a device's postures, and when. The folds are `FoldableDevices.test.ts`'s.

function setup() {
  const sessions = [{ deviceId: 'a', sessionId: 's-a' }, { deviceId: 'b', sessionId: 's-b' }, { deviceId: 'a', sessionId: 's-a2' }]
  const did: string[] = []
  const reports: Array<() => Promise<void>> = []
  const postures = new FoldPostures({
    foldables: {
      postureReport: async (id) => ({ postures: [], currentId: `${id}'s` }),
      fold: (id, posture, report) => { did.push(`fold ${id} ${posture}`); reports.push(report) },
    },
    sessions: () => sessions,
    send: (m) => { did.push(`${m.type} ${m.sessionId} ${m.payload.currentId}`) },
  })
  return { postures, sessions, did, reports }
}

describe('FoldPostures', () => {
  it('tells every session on the device, and no other', async () => {
    const s = setup()
    s.postures.changed('a')
    await new Promise((r) => setTimeout(r, 0))
    expect(s.did).toEqual(["device:postures s-a a's", "device:postures s-a2 a's"])
  })

  it('tells the session that folded where the device is, once the fold is over', async () => {
    const s = setup()
    s.postures.fold(s.sessions[1]!, 'open')
    expect(s.did).toEqual(['fold b open'])
    await s.reports[0]!()
    expect(s.did).toEqual(['fold b open', "device:postures s-b b's"])
  })
})
