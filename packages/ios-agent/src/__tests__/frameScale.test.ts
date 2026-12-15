import { describe, it, expect } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The capture helper downscales each frame for the 1280 and 1000 tiers with `FrameScaler` (VideoToolbox's pixel
// transfer, vImage as the fallback). Tested as gpuCopy.test.ts tests the GPU copy: the marked section is cut out of
// the helper's source, compiled with a driver, and handed buffers whose colour is known. Needs swiftc and
// VideoToolbox, so it runs on a Mac and is skipped elsewhere.
const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'screencapture-helper.swift')
const canCompile = process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// A solid colour scales to itself whatever the filter, so the destination can be checked exactly. `fill` writes the
// source again right after a scale: reuse safety rests on the destination being written by then.
const DRIVER = `
func buffer(_ w: Int, _ h: Int) -> CVPixelBuffer {
  var pb: CVPixelBuffer?
  CVPixelBufferCreate(kCFAllocatorDefault, w, h, kCVPixelFormatType_32BGRA,
                      [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
  return pb!
}
func fill(_ b: CVPixelBuffer, _ bgra: [UInt8]) {
  CVPixelBufferLockBaseAddress(b, [])
  let base = CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: UInt8.self), stride = CVPixelBufferGetBytesPerRow(b)
  for y in 0..<CVPixelBufferGetHeight(b) { for x in 0..<CVPixelBufferGetWidth(b) { for c in 0..<4 { base[y * stride + x * 4 + c] = bgra[c] } } }
  CVPixelBufferUnlockBaseAddress(b, [])
}
func all(_ b: CVPixelBuffer, _ bgra: [UInt8]) -> Bool {
  CVPixelBufferLockBaseAddress(b, .readOnly); defer { CVPixelBufferUnlockBaseAddress(b, .readOnly) }
  let base = CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: UInt8.self), stride = CVPixelBufferGetBytesPerRow(b)
  for y in 0..<CVPixelBufferGetHeight(b) { for x in 0..<CVPixelBufferGetWidth(b) { for c in 0..<4 where base[y * stride + x * 4 + c] != bgra[c] { return false } } }
  return true
}
let blue: [UInt8] = [0x99, 0x66, 0x33, 0xff], orange: [UInt8] = [0x20, 0x40, 0xe0, 0xff]
let src = buffer(603, 1311), dst = buffer(288, 640)
let scaler = FrameScaler()
var held = true
for i in 0..<50 {
  let colour = i % 2 == 0 ? blue : orange
  fill(src, colour)
  if !scaler.scale(src, into: dst) || scaler.lastPath != "vt" { print("hardware", scaler.lastPath); exit(0) }
  fill(src, i % 2 == 0 ? orange : blue)
  if !all(dst, colour) { held = false }
}
print("hardware vt", held)
scaler.useHardware = false
fill(dst, blue)  // so a fallback that writes nothing cannot pass on what the last hardware frame left
fill(src, orange)
print("cpu", scaler.scale(src, into: dst), scaler.lastPath, all(dst, orange))
`

describe.skipIf(!canCompile)('FrameScaler (the capture helper\'s downscale)', () => {
  const lines = (() => {
    let cached: Map<string, string> | undefined
    return () => {
      if (cached) return cached
      const dir = mkdtempSync(path.join(os.tmpdir(), 'tapflow-framescale-'))
      try {
        const section = readFileSync(HELPER, 'utf8').match(/\/\/ BEGIN frame-scale[\s\S]*?\/\/ END frame-scale/)
        if (!section) throw new Error('frame-scale markers not found in screencapture-helper.swift')
        writeFileSync(path.join(dir, 'main.swift'),
          `import Foundation\nimport CoreVideo\nimport Accelerate\nimport VideoToolbox\n${section[0]}\n${DRIVER}`)
        execFileSync('xcrun', ['swiftc', '-o', path.join(dir, 'drive'), path.join(dir, 'main.swift'),
          '-framework', 'CoreVideo', '-framework', 'VideoToolbox'], { stdio: 'pipe' })
        const out = execFileSync(path.join(dir, 'drive'), { encoding: 'utf8' }).trim().split('\n')
        cached = new Map(out.map((l) => { const [k, ...v] = l.split(' '); return [k, v.join(' ')] }))
        return cached
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })()

  it('scales on the hardware and has written the destination when it returns', () => {
    // "true" is every one of 50 frames still holding its colour after the source was rewritten at once.
    expect(lines().get('hardware')).toBe('vt true')
  }, 60_000)

  it('falls back to vImage, which scales the same colour', () => {
    expect(lines().get('cpu')).toBe('true vimage true')
  }, 60_000)
})
