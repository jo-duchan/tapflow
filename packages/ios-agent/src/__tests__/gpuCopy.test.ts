import { describe, it, expect } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The capture helper copies each frame on the GPU (`GPUSurfaceCopier`). It runs inside the helper against a live
// simulator, so it is tested the only way that exercises the shipped code: the marked section is cut out of the
// helper's source, compiled with a driver, and handed IOSurfaces whose bytes are known. Needs swiftc and Metal, so it
// runs on a Mac and is skipped elsewhere.
const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'screencapture-helper.swift')
const canCompile = process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const DRIVER = `
func surface(_ w: Int, _ h: Int, padding: Int, format: OSType, seed: Int) -> IOSurface {
  let props: [String: Any] = [
    kIOSurfaceWidth as String: w, kIOSurfaceHeight as String: h, kIOSurfaceBytesPerElement as String: 4,
    kIOSurfaceBytesPerRow as String: w * 4 + padding, kIOSurfacePixelFormat as String: format,
  ]
  let s = IOSurfaceCreate(props as CFDictionary)!
  IOSurfaceLock(s, [], nil)
  let base = IOSurfaceGetBaseAddress(s).assumingMemoryBound(to: UInt8.self), stride = IOSurfaceGetBytesPerRow(s)
  for y in 0..<h { for x in 0..<(w * 4) { base[y * stride + x] = UInt8((x &* 31 &+ y &* 7 &+ seed) & 0xff) } }
  IOSurfaceUnlock(s, [], nil)
  return s
}
func buffer(_ w: Int, _ h: Int) -> CVPixelBuffer {
  var pb: CVPixelBuffer?
  CVPixelBufferCreate(kCFAllocatorDefault, w, h, kCVPixelFormatType_32BGRA,
                      [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
  return pb!
}
func same(_ s: IOSurface, _ b: CVPixelBuffer) -> Bool {
  IOSurfaceLock(s, .readOnly, nil); CVPixelBufferLockBaseAddress(b, .readOnly)
  defer { IOSurfaceUnlock(s, .readOnly, nil); CVPixelBufferUnlockBaseAddress(b, .readOnly) }
  let w = IOSurfaceGetWidth(s), h = IOSurfaceGetHeight(s)
  let sb = IOSurfaceGetBaseAddress(s), ss = IOSurfaceGetBytesPerRow(s)
  let bb = CVPixelBufferGetBaseAddress(b)!, bs = CVPixelBufferGetBytesPerRow(b)
  for y in 0..<h where memcmp(sb + y * ss, bb + y * bs, w * 4) != 0 { return false }
  return true
}
// True when every pixel of \`b\` is the surface's, the last column and row repeated past its edge.
func padded(_ s: IOSurface, _ b: CVPixelBuffer) -> Bool {
  IOSurfaceLock(s, .readOnly, nil); CVPixelBufferLockBaseAddress(b, .readOnly)
  defer { IOSurfaceUnlock(s, .readOnly, nil); CVPixelBufferUnlockBaseAddress(b, .readOnly) }
  let w = IOSurfaceGetWidth(s), h = IOSurfaceGetHeight(s)
  let sb = IOSurfaceGetBaseAddress(s), ss = IOSurfaceGetBytesPerRow(s)
  let bb = CVPixelBufferGetBaseAddress(b)!, bs = CVPixelBufferGetBytesPerRow(b)
  for y in 0..<CVPixelBufferGetHeight(b) { for x in 0..<CVPixelBufferGetWidth(b)
    where memcmp(sb + min(y, h - 1) * ss + min(x, w - 1) * 4, bb + y * bs + x * 4, 4) != 0 { return false } }
  return true
}
var maxSize = 0
for (w, h) in [(1179, 2556), (1125, 2436), (1206, 2622), (2556, 1179)] { print("native-\\(w)x\\(h)", targetDims(w, h)) }
maxSize = 1280
print("tier-1280", targetDims(1179, 2556))
// Three odd shapes: the column, the row, and both with the corner.
let shapes = [(99, 38), (100, 37), (99, 37)]
print("cpu-pad", shapes.map { (w, h) in
  let s = surface(w, h, padding: 128 - (w * 4) % 64, format: kCVPixelFormatType_32BGRA, seed: 7), b = buffer(w + w % 2, h + h % 2)
  CVPixelBufferLockBaseAddress(b, [])
  copyOnCPU(s, to: CVPixelBufferGetBaseAddress(b)!, stride: CVPixelBufferGetBytesPerRow(b), width: w + w % 2, height: h + h % 2)
  CVPixelBufferUnlockBaseAddress(b, [])
  return padded(s, b)
})
guard let copier = GPUSurfaceCopier() else { print("no-metal"); exit(0) }
let (w, h) = (100, 37)
let first = surface(w, h, padding: 64, format: kCVPixelFormatType_32BGRA, seed: 1)
let second = surface(w, h, padding: 64, format: kCVPixelFormatType_32BGRA, seed: 99)
let out = buffer(w, h)
print("first", copier.copy(first, into: out), same(first, out))
print("second", copier.copy(second, into: out), same(second, out))
print("rgba", copier.copy(surface(w, h, padding: 0, format: kCVPixelFormatType_32RGBA, seed: 5), into: out))
print("size", copier.copy(surface(w + 4, h, padding: 0, format: kCVPixelFormatType_32BGRA, seed: 5), into: out))
print("gpu-pad", shapes.map { (w, h) in
  let s = surface(w, h, padding: 128 - (w * 4) % 64, format: kCVPixelFormatType_32BGRA, seed: 7), b = buffer(w + w % 2, h + h % 2)
  return copier.copy(s, into: b) && padded(s, b)
})
print("pad-2", copier.copy(surface(w, h, padding: 0, format: kCVPixelFormatType_32BGRA, seed: 5), into: buffer(w + 2, h)))
// 101 pixels unpadded: 404 bytes a row, which Metal aborts on rather than refusing.
let odd = surface(101, h, padding: 0, format: kCVPixelFormatType_32BGRA, seed: 5)
print("stride", IOSurfaceGetBytesPerRow(odd) % 16 == 0 ? "aligned-anyway" : String(copier.copy(odd, into: buffer(101, h))))
`

describe.skipIf(!canCompile)('GPUSurfaceCopier (the capture helper\'s GPU frame copy)', () => {
  const lines = (() => {
    let cached: Map<string, string> | undefined
    return () => {
      if (cached) return cached
      const dir = mkdtempSync(path.join(os.tmpdir(), 'tapflow-gpucopy-'))
      try {
        const source = readFileSync(HELPER, 'utf8')
        const cut = (name: string) => {
          const section = source.match(new RegExp(`// BEGIN ${name}[\\s\\S]*?// END ${name}`))
          if (!section) throw new Error(`${name} markers not found in screencapture-helper.swift`)
          return section[0]
        }
        writeFileSync(path.join(dir, 'main.swift'), `import Foundation\nimport IOSurface\nimport CoreVideo\nimport Metal\n${cut('target-dims')}\n${cut('gpu-copy')}\n${DRIVER}`)
        // Unoptimised on purpose: the helper ships with -O, and overflow or exclusivity traps fire in both builds.
        execFileSync('xcrun', ['swiftc', '-o', path.join(dir, 'drive'), path.join(dir, 'main.swift'),
          '-framework', 'Metal', '-framework', 'CoreVideo', '-framework', 'IOSurface'], { stdio: 'pipe' })
        const out = execFileSync(path.join(dir, 'drive'), { encoding: 'utf8' }).trim().split('\n')
        cached = new Map(out.map((l) => { const [k, ...v] = l.split(' '); return [k, v.join(' ')] }))
        return cached
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })()

  it('copies every byte of each row, past the source surface\'s row padding', (ctx) => {
    if (lines().has('no-metal')) ctx.skip() // no device: say so rather than pass
    expect(lines().get('first')).toBe('true true')
  }, 60_000)

  it('reads a new surface of the same size, not the texture it made for the last one', (ctx) => {
    if (lines().has('no-metal')) ctx.skip() // no device: say so rather than pass
    expect(lines().get('second')).toBe('true true')
  }, 60_000)

  it('refuses a surface that is not 32-bit BGRA or not the buffer\'s size, so the caller copies on the CPU', (ctx) => {
    if (lines().has('no-metal')) ctx.skip() // no device: say so rather than pass
    expect(lines().get('rgba')).toBe('false')
    expect(lines().get('size')).toBe('false')
  }, 60_000)

  it('refuses a row stride Metal cannot wrap, instead of letting Metal abort the helper', (ctx) => {
    if (lines().has('no-metal')) ctx.skip() // no device: say so rather than pass
    // IOSurface may pad the row itself; then there is nothing to refuse and the case is moot on this machine.
    expect(['false', 'aligned-anyway']).toContain(lines().get('stride'))
  }, 60_000)

  it('encodes an odd screen at the next even size at native, and in sixteens at a downscale tier', () => {
    expect(lines().get('native-1179x2556')).toBe('(1180, 2556)')
    expect(lines().get('native-1125x2436')).toBe('(1126, 2436)')
    expect(lines().get('native-2556x1179')).toBe('(2556, 1180)')
    expect(lines().get('native-1206x2622')).toBe('(1206, 2622)')
    expect(lines().get('tier-1280')).toBe('(576, 1280)')
  }, 60_000)

  it('repeats the last column and row of an odd surface and keeps every other pixel, on the CPU as on the GPU', (ctx) => {
    expect(lines().get('cpu-pad')).toBe('[true, true, true]')
    if (lines().has('no-metal')) ctx.skip() // no device: say so rather than pass
    expect(lines().get('gpu-pad')).toBe('[true, true, true]')
    expect(lines().get('pad-2')).toBe('false')
  }, 60_000)
})
