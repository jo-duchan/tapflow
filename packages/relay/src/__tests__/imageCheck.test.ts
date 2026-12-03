import { describe, it, expect } from 'vitest'
import { crc32 } from 'zlib'
import { isPng, isJpeg, isWebp } from '../lib/imageCheck'
import { pngImage, JPEG_IMAGE, WEBP_LOSSLESS, WEBP_LOSSY } from './imageFixtures'

// A signature is not an image (CodeRabbit on #1311): each case below starts as its format does and is not a whole one.
// Mutations: drop the CRC check (the corrupt-chunk case passes), drop the EOI search (the cut JPEG passes), drop the
// RIFF length check (the padded WebP passes), drop the bitstream's own length check (the long bitstream passes), drop
// the SOF requirement (the JPEG with no frame passes).

const garbage = Buffer.alloc(56, 0x42)

describe('isPng', () => {
  it('takes a whole PNG', () => expect(isPng(pngImage())).toBe(true))

  it.each([
    ['a signature and garbage', () => Buffer.concat([pngImage().subarray(0, 8), garbage])],
    ['a chunk whose CRC is wrong', () => { const b = pngImage(); b[b.length - 20] ^= 0xff; return b }],
    ['no IEND (cut short)', () => pngImage().subarray(0, -12)],
    ['bytes after IEND', () => Buffer.concat([pngImage(), Buffer.from('<?php')])],
    ['an IHDR of size zero', () => {
      const b = pngImage()
      b.writeUInt32BE(0, 16)
      b.writeUInt32BE(crc32(b.subarray(12, 29)), 29)
      return b
    }],
  ])('refuses %s', (_name, make) => expect(isPng(make())).toBe(false))
})

describe('isJpeg', () => {
  it('takes a whole JPEG', () => expect(isJpeg(JPEG_IMAGE)).toBe(true))

  it.each([
    ['a signature and garbage', Buffer.concat([JPEG_IMAGE.subarray(0, 3), garbage])],
    ['no EOI (cut short)', JPEG_IMAGE.subarray(0, -2)],
    ['a segment longer than the file', JPEG_IMAGE.subarray(0, 40)],
    // SOI, then straight to a scan: no frame header says how big the picture is.
    ['no frame header', Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9])],
  ])('refuses %s', (_name, b) => expect(isJpeg(b)).toBe(false))
})

describe('isWebp', () => {
  it.each([['lossless', WEBP_LOSSLESS], ['lossy', WEBP_LOSSY]])('takes a whole %s WebP', (_name, b) => expect(isWebp(b)).toBe(true))

  it.each([
    ['a signature and garbage', Buffer.concat([WEBP_LOSSY.subarray(0, 12), garbage])],
    ['a RIFF length that is not the file', Buffer.concat([WEBP_LOSSY, Buffer.alloc(8)])],
    ['cut short', WEBP_LOSSY.subarray(0, -4)],
    // The RIFF agrees with the file, but the bitstream says it runs past both.
    ['a bitstream longer than the file', (() => { const b = Buffer.from(WEBP_LOSSY); b.writeUInt32LE(0xffff, 16); return b })()],
    ['a RIFF that is not WebP', Buffer.concat([Buffer.from('RIFF'), WEBP_LOSSY.subarray(4, 8), Buffer.from('WAVE'), WEBP_LOSSY.subarray(12)])],
  ])('refuses %s', (_name, b) => expect(isWebp(b)).toBe(false))
})
