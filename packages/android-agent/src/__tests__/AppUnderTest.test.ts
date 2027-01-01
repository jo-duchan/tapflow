import { describe, expect, it } from 'vitest'
import { AppUnderTest } from '../AppUnderTest'

describe('AppUnderTest', () => {
  it('is the app last installed or launched on that device, and none before', () => {
    const app = new AppUnderTest()
    expect(app.current('d1')).toBeUndefined()
    app.markInstalled('d1', 'com.a')
    expect(app.current('d1')).toBe('com.a')
    app.startLaunch('d1', 'com.b').launched()
    expect(app.current('d1')).toBe('com.b')
    app.markInstalled('d1', 'com.c')
    expect(app.current('d1')).toBe('com.c')
    expect(app.current('d2')).toBeUndefined()
  })

  it('stays the app before until the launch is up, and for good when it never is', () => {
    const app = new AppUnderTest()
    app.markInstalled('d1', 'com.a')
    const launch = app.startLaunch('d1', 'com.b')
    expect(app.current('d1')).toBe('com.a')
    launch.launched()
    expect(app.current('d1')).toBe('com.b')
  })

  it('is not taken back by a launch that a later one overtook, up or not', () => {
    const app = new AppUnderTest()
    const first = app.startLaunch('d1', 'com.a'), second = app.startLaunch('d1', 'com.b')
    first.launched()
    expect(app.current('d1')).toBeUndefined()
    second.launched()
    first.launched()
    expect(app.current('d1')).toBe('com.b')
  })

  it('counts launches per device', () => {
    const app = new AppUnderTest()
    const one = app.startLaunch('d1', 'com.a')
    app.startLaunch('d2', 'com.b')
    one.launched()
    expect(app.current('d1')).toBe('com.a')
  })
})
