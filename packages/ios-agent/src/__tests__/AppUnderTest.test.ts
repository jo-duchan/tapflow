import { describe, expect, it } from 'vitest'
import { AppUnderTest } from '../AppUnderTest'

// The events themselves are covered through the agent (`IOSAgent.stateResets.test.ts`). These two are not visible there:
// a device going down also forgets the app's name, and both ways to learn it again clear the same mark.
describe('AppUnderTest: an app a paste gave up on, once its device goes down', () => {
  it('is waited for again', () => {
    const app = new AppUnderTest()
    app.startPaste('dev-1', 'com.app').gaveUp()
    expect(app.startPaste('dev-1', 'com.app').waitForApp).toBe(false)
    app.forget('dev-1')
    expect(app.startPaste('dev-1', 'com.app').waitForApp).toBe(true)
  })

  it('is not given up on by a paste that started before', () => {
    const app = new AppUnderTest()
    const late = app.startPaste('dev-1', 'com.app')
    app.forget('dev-1')
    late.gaveUp()
    expect(app.startPaste('dev-1', 'com.app').waitForApp).toBe(true)
  })
})
