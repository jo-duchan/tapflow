import fs from 'fs'
import { crc32 } from 'zlib'

/**
 * Whether a file is a whole PNG, JPEG or WebP image, read from its bytes: the container is walked to its end and the
 * header that gives the picture's size is read, so a file with an image's signature and anything else behind it, or one
 * cut short, is not one (#1306, CodeRabbit). A client's word for the type is not evidence.
 *
 * **The pixels are not decoded.** A decoder in the relay is a dependency the cost principle (t3.small) does not want,
 * and decoding what a client sent is a resource-exhaustion surface of its own: Mattermost's upload path had one
 * (GHSA-m7w4-q5vg-5xfp). The bar is Discourse's, an image is something whose size can be read, raised to a container
 * that is whole: every PNG chunk's CRC, a JPEG's markers through EOI, a WebP's RIFF length and bitstream header. What
 * passes and still does not draw is an encoder's own bug, not an upload that is not an image.
 */
export function isWholeImage(file: string): boolean {
  let buf: Buffer
  try { buf = fs.readFileSync(file) } catch { return false }
  return isPng(buf) || isJpeg(buf) || isWebp(buf)
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Chunks from the signature to IEND at the file's end, each with its CRC; IHDR first with a size, an IDAT among them. */
export function isPng(buf: Buffer): boolean {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return false
  let at = 8
  let first = true
  let data = false
  while (at + 12 <= buf.length) {
    const length = buf.readUInt32BE(at)
    const end = at + 12 + length
    if (length > 0x7fffffff || end > buf.length) return false
    const type = buf.toString('latin1', at + 4, at + 8)
    if (crc32(buf.subarray(at + 4, at + 8 + length)) !== buf.readUInt32BE(at + 8 + length)) return false
    if (first && (type !== 'IHDR' || length !== 13 || buf.readUInt32BE(at + 8) === 0 || buf.readUInt32BE(at + 12) === 0)) return false
    first = false
    if (type === 'IDAT') data = true
    if (type === 'IEND') return data && end === buf.length
    at = end
  }
  return false
}

/**
 * Segments from SOI by their lengths to the first SOS, a frame header (SOF) with a size before it, and EOI after it.
 * Bytes after EOI are allowed: cameras append data there, and a browser draws the image regardless.
 */
export function isJpeg(buf: Buffer): boolean {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return false
  let at = 2
  let sized = false
  while (at + 4 <= buf.length) {
    if (buf[at] !== 0xff) return false
    const marker = buf[at + 1]!
    // Fill bytes before a marker.
    if (marker === 0xff) { at += 1; continue }
    // Markers with no length: TEM and the restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue }
    const length = buf.readUInt16BE(at + 2)
    if (length < 2 || at + 2 + length > buf.length) return false
    // SOF0–SOF15, less DHT (C4), JPG (C8) and DAC (CC): height and width after the precision byte.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8 || buf.readUInt16BE(at + 5) === 0 || buf.readUInt16BE(at + 7) === 0) return false
      sized = true
    }
    if (marker === 0xda) return sized && buf.indexOf(Buffer.from([0xff, 0xd9]), at + 2 + length) >= 0
    at += 2 + length
  }
  return false
}

/**
 * A RIFF whose length is the file's, the WEBP form, and a first chunk that is a VP8 (lossy), VP8L (lossless) or VP8X
 * (extended) bitstream whose header gives a size.
 */
export function isWebp(buf: Buffer): boolean {
  if (buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return false
  const riff = buf.readUInt32LE(4)
  // The RIFF length counts from byte 8; a chunk of odd length is padded by one byte.
  if (riff + 8 !== buf.length && riff + 9 !== buf.length) return false
  const kind = buf.toString('latin1', 12, 16)
  const size = buf.readUInt32LE(16)
  if (20 + size > buf.length) return false
  const body = buf.subarray(20, 20 + size)
  if (kind === 'VP8 ') {
    // Frame tag (3 bytes), then the key frame's start code and its 14-bit width and height.
    return body.length >= 10 && body[3] === 0x9d && body[4] === 0x01 && body[5] === 0x2a
      && (body.readUInt16LE(6) & 0x3fff) > 0 && (body.readUInt16LE(8) & 0x3fff) > 0
  }
  // The lossless signature byte; width and height minus one follow, so any size is one or more.
  if (kind === 'VP8L') return body.length >= 5 && body[0] === 0x2f
  // Flags, three reserved bytes, then canvas width and height minus one: the image's chunks follow.
  if (kind === 'VP8X') return body.length >= 10 && 20 + size + 8 <= buf.length
  return false
}
