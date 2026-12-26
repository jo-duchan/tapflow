import type { ChromeData } from '@/lib/types'

interface Size { width: number; height: number }

/** Pixels per point: every iOS screen is one of these. */
const SCALES = [1, 2, 3]

/**
 * How much of an iOS frame is the screen. H.264 cannot carry an odd size, so the agent encodes an iPhone 16's
 * 1179×2556 as 1180×2556 with the last column repeated (`targetDims` in `screencapture-helper.swift`), and the stream
 * has no field for it. Drawn as it is, everything sits a fraction of a pixel off the device's own screenshot.
 *
 * The screen's size is its points times its scale, which the chrome already says. **Only an exact match is cut**: both
 * sides at one scale, an odd one rounded up. A downscaled stream, an agent that does not pad, and a screen whose pixels
 * are not its points times a whole number are left as they came. So is any frame when the agent sent no chrome
 * (`framelessChrome` makes up its points): the repeated column then stays.
 */
export function nativeFrameSize(frame: Size, chrome: Pick<ChromeData, 'logicalWidth' | 'logicalHeight'>): Size {
  for (const scale of SCALES) {
    const width = chrome.logicalWidth * scale
    const height = chrome.logicalHeight * scale
    if (frame.width === width + (width % 2) && frame.height === height + (height % 2)) return { width, height }
  }
  return frame
}
