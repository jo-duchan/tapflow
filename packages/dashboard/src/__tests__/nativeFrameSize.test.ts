import { describe, it, expect } from 'vitest'
import { framelessChrome } from '@/lib/framelessChrome'
import { nativeFrameSize } from '@/lib/nativeFrameSize'

const iPhone16 = { logicalWidth: 393, logicalHeight: 852 }
const of = (width: number, height: number, chrome = iPhone16) => {
  const s = nativeFrameSize({ width, height }, chrome)
  return `${s.width}x${s.height}`
}

describe('nativeFrameSize', () => {
  it('cuts the repeated last column or row of a screen with an odd side', () => {
    expect(of(1180, 2556)).toBe('1179x2556') // iPhone 16
    expect(of(1126, 2436, { logicalWidth: 375, logicalHeight: 812 })).toBe('1125x2436') // iPhone X, Xs, 11 Pro
    expect(of(2556, 1180, { logicalWidth: 852, logicalHeight: 393 })).toBe('2556x1179')
  })

  it('leaves every other frame as it came', () => {
    expect(of(1179, 2556)).toBe('1179x2556') // JPEG, and an agent that does not pad
    expect(of(1178, 2556)).toBe('1178x2556')
    expect(of(1181, 2556)).toBe('1181x2556')
    expect(of(1180, 2557)).toBe('1180x2557') // the other side is not this screen's
    expect(of(576, 1280)).toBe('576x1280') // the 1280 tier
    expect(of(1206, 2622, { logicalWidth: 402, logicalHeight: 874 })).toBe('1206x2622') // iPhone 17 Pro
    expect(of(1180, 2556, framelessChrome({ width: 1180, height: 2556 }))).toBe('1180x2556') // no chrome from the agent
  })
})
