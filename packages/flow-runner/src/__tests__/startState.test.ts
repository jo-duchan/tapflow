import { describe, expect, it } from 'vitest'
import type { Flow, Step } from '../schema.js'
import { startsCleared } from '../startState.js'

const flow = (steps: Step[], appId?: string): Pick<Flow, 'appId' | 'steps'> => ({ steps, ...(appId ? { appId } : {}) })
const launch: Step = { type: 'launchApp' }
const offline: Step = { type: 'setNetwork', network: 'offline' }
const clear = (appId?: string): Step => ({ type: 'clearState', ...(appId ? { appId } : {}) })

describe('startsCleared', () => {
  it.each<[string, Pick<Flow, 'appId' | 'steps'>, boolean]>([
    ['a clearState first', flow([clear(), launch]), true],
    ['going offline, then a clearState', flow([offline, clear(), launch]), true],
    ['unfolding the device, then a clearState', flow([{ type: 'setPosture', posture: 'unfolded' }, clear(), launch]), true],
    ['its app named', flow([clear('com.a'), launch], 'com.a'), true],
    ['an app named where the flow names none', flow([clear('com.a'), launch]), true],
    ['another app cleared', flow([clear('com.b'), launch], 'com.a'), false],
    ['another app cleared, then its own', flow([clear('com.b'), clear(), launch], 'com.a'), true],
    ['a clearState after the launch', flow([launch, clear()]), false],
    ['no clearState', flow([launch]), false],
    ['nothing but going offline', flow([offline]), false],
  ])('%s', (_, f, cleared) => {
    expect(startsCleared(f)).toBe(cleared)
  })

  it('takes the build\'s app for a flow that names none, and the flow\'s own over it', () => {
    expect(startsCleared(flow([clear('com.b'), launch]), 'com.a')).toBe(false)
    expect(startsCleared(flow([clear('com.a'), launch]), 'com.a')).toBe(true)
    expect(startsCleared(flow([clear('com.b'), launch], 'com.b'), 'com.a')).toBe(true)
  })
})
