import { describe, it, expect } from 'vitest'
import { crc32 as zlibCrc32 } from 'zlib'
import { crc32, isPng, isJpeg, isWebp } from '../lib/imageCheck'
import { pngImage, JPEG_IMAGE, WEBP_LOSSLESS, WEBP_LOSSY, WEBP_ALPHA, WEBP_ANIMATED } from './imageFixtures'

// A signature is not an image (CodeRabbit on #1311): each refused case starts as its format does and is not a whole
// one, and each accepted one is a real image. Every check in `imageCheck.ts` has a case here that fails without it
// (mutation-tested: the CRC, IEND at the end, IHDR first, an IDAT, the size in IHDR and SOF, a frame before the scan,
// the scan's marker rules, the RIFF length, each chunk within it, the VP8 start code, the VP8L signature, a picture
// behind VP8X, an ANMF's own picture).

const garbage = Buffer.alloc(56, 0x42)

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(zlibCrc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

describe('crc32', () => {
  it('is the CRC zlib computes', () => {
    for (const b of [Buffer.alloc(0), Buffer.from('IEND'), pngImage(), JPEG_IMAGE]) expect(crc32(b)).toBe(zlibCrc32(b))
  })
})

describe('isPng', () => {
  it('takes a whole PNG', () => expect(isPng(pngImage())).toBe(true))

  // Signature 8, IHDR 25, IDAT …, IEND 12.
  const ihdr = () => pngImage().subarray(8, 33)
  const idat = () => pngImage().subarray(33, -12)
  const iend = () => pngImage().subarray(-12)
  const sig = () => pngImage().subarray(0, 8)
  it.each([
    ['a signature and garbage', () => Buffer.concat([sig(), garbage])],
    ['a chunk whose CRC is wrong', () => { const b = pngImage(); b[b.length - 20]! ^= 0xff; return b }],
    ['no IEND (cut short)', () => pngImage().subarray(0, -12)],
    ['bytes after IEND', () => Buffer.concat([pngImage(), Buffer.from('<?php')])],
    ['no IDAT', () => Buffer.concat([sig(), ihdr(), iend()])],
    // As long as an IHDR and with a size where IHDR has one, so only its type tells it apart.
    ['a chunk before IHDR', () => Buffer.concat([sig(), pngChunk('tEXt', Buffer.from('Title\0abcdefg')), ihdr(), idat(), iend()])],
    ['an IHDR of width zero', () => {
      const h = Buffer.from(ihdr().subarray(8, 21))
      h.writeUInt32BE(0, 0)
      return Buffer.concat([sig(), pngChunk('IHDR', h), idat(), iend()])
    }],
  ])('refuses %s', (_name, make) => expect(isPng(make())).toBe(false))
})

describe('isJpeg', () => {
  const sof = JPEG_IMAGE.indexOf(Buffer.from([0xff, 0xc0]))
  const sos = JPEG_IMAGE.indexOf(Buffer.from([0xff, 0xda]))
  const throughSos = JPEG_IMAGE.subarray(0, sos + 2 + JPEG_IMAGE.readUInt16BE(sos + 2))

  it.each([
    ['a whole JPEG', JPEG_IMAGE],
    ['fill bytes before a marker', Buffer.concat([JPEG_IMAGE.subarray(0, 2), Buffer.from([0xff]), JPEG_IMAGE.subarray(2)])],
    // A phone's second picture or gain map, after the first one's EOI.
    ['bytes after EOI', Buffer.concat([JPEG_IMAGE, JPEG_IMAGE])],
  ])('takes %s', (_name, b) => expect(isJpeg(b)).toBe(true))

  it.each([
    ['a signature and garbage', Buffer.concat([JPEG_IMAGE.subarray(0, 3), garbage])],
    ['no EOI (cut short)', JPEG_IMAGE.subarray(0, -2)],
    ['a segment longer than the file', JPEG_IMAGE.subarray(0, 40)],
    // SOI, then straight to a scan: no frame header says how big the picture is.
    ['no frame header', Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9])],
    ['EOI before any scan', Buffer.concat([JPEG_IMAGE.subarray(0, sos), Buffer.from([0xff, 0xd9])])],
    ['a frame of width zero', (() => { const b = Buffer.from(JPEG_IMAGE); b.writeUInt16BE(0, sof + 7); return b })()],
    // Scan data whose FF is followed by neither a stuffed zero, a restart, nor a marker that fits: an EOI further on
    // does not make it an image.
    ['a scan that breaks the marker rules', Buffer.concat([throughSos, Buffer.from('abc'), Buffer.from([0xff, 0x41]), Buffer.from('zz'), Buffer.from([0xff, 0xd9])])],
  ])('refuses %s', (_name, b) => expect(isJpeg(b)).toBe(false))
})

describe('isWebp', () => {
  it.each([['lossless', WEBP_LOSSLESS], ['lossy', WEBP_LOSSY], ['alpha (VP8X)', WEBP_ALPHA], ['animated', WEBP_ANIMATED]])(
    'takes a whole %s WebP', (_name, b) => expect(isWebp(b)).toBe(true))

  const withRiff = (b: Buffer) => { b.writeUInt32LE(b.length - 8, 4); return b }
  const vp8x = WEBP_ALPHA.subarray(0, 30)
  it.each([
    ['a signature and garbage', Buffer.concat([WEBP_LOSSY.subarray(0, 12), garbage])],
    ['a RIFF length that is not the file', Buffer.concat([WEBP_LOSSY, Buffer.alloc(8)])],
    ['cut short', WEBP_LOSSY.subarray(0, -4)],
    // The RIFF agrees with the file, but the bitstream says it runs past both.
    ['a bitstream longer than the file', (() => { const b = Buffer.from(WEBP_LOSSY); b.writeUInt32LE(0xffff, 16); return b })()],
    ['a RIFF that is not WebP', Buffer.concat([Buffer.from('RIFF'), WEBP_LOSSY.subarray(4, 8), Buffer.from('WAVE'), WEBP_LOSSY.subarray(12)])],
    ['a VP8 with no start code', (() => { const b = Buffer.from(WEBP_LOSSY); b[23] = 0; return b })()],
    ['a VP8L with no signature', (() => { const b = Buffer.from(WEBP_LOSSLESS); b[20] = 0; return b })()],
    ['a VP8X header and garbage', withRiff(Buffer.concat([vp8x, Buffer.from('<?php system($_GET[1]);?>!!')]))],
    ['a VP8X header and no picture', withRiff(Buffer.from(vp8x))],
    ['an animation frame with no picture', (() => {
      const b = Buffer.from(WEBP_ANIMATED)
      const frame = b.indexOf('ANMF') + 8 + 16
      b.write('JUNK', frame, 'latin1')
      return b
    })()],
  ])('refuses %s', (_name, b) => expect(isWebp(b)).toBe(false))
})
