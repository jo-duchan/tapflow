import fs from 'fs'

/**
 * Whether a file is a whole PNG, JPEG or WebP image, read from its bytes: the container is walked to its end and the
 * header that gives the picture's size is read, so a file with an image's signature and anything else behind it, or one
 * cut short, is not one (#1306, CodeRabbit). A client's word for the type is not evidence.
 *
 * **The pixels are not decoded.** A decoder in the relay is a dependency the cost principle (t3.small) does not want,
 * and decoding what a client sent is a resource-exhaustion surface of its own: Mattermost's upload path had one
 * (GHSA-m7w4-q5vg-5xfp). The bar is Discourse's, an image is something whose size can be read, raised to a container
 * that is whole: every PNG chunk's CRC, a JPEG's segments and the marker rules of its scan data through EOI, every WebP
 * chunk to the RIFF's end with a bitstream header. Bytes that keep that structure and draw nothing (a scan of zeros)
 * pass, and that is the line: past it is a decoder.
 *
 * **Bytes after the image are refused for PNG and WebP and allowed for JPEG.** Nothing measured writes them after a PNG
 * or WebP, and there they are how a file is made to be two things at once; after a JPEG they are a camera's or a
 * phone's own (a second picture, a gain map) and a browser draws the first.
 */
export async function isWholeImage(file: string): Promise<boolean> {
  let buf: Buffer
  try { buf = await fs.promises.readFile(file) } catch { return false }
  // A parser bug on hostile bytes is a refused image, never a throw: the caller is the upload's async listener, where a
  // rejection nothing handles would end the relay.
  try { return isPng(buf) || isJpeg(buf) || isWebp(buf) } catch { return false }
}

// Written when `engines` still allowed a Node.js without `zlib.crc32` (added in 22.2). It could be replaced by that now.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 as PNG uses it (ISO 3309). */
export function crc32(bytes: Buffer): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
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
 * Segments from SOI by their lengths, a frame header (SOF) with a size before the first scan, and each scan's data
 * kept to JPEG's marker rules — an FF in it is stuffed (FF00), a restart marker or fill — up to the next marker, until
 * EOI. A progressive JPEG's later scans and tables are walked the same way.
 */
export function isJpeg(buf: Buffer): boolean {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return false
  let at = 2
  let sized = false
  let scanned = false
  while (at + 2 <= buf.length) {
    if (buf[at] !== 0xff) return false
    const marker = buf[at + 1]!
    // Fill bytes before a marker.
    if (marker === 0xff) { at += 1; continue }
    if (marker === 0xd9) return scanned
    // Markers with no length: TEM and the restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue }
    if (at + 4 > buf.length) return false
    const length = buf.readUInt16BE(at + 2)
    if (length < 2 || at + 2 + length > buf.length) return false
    // SOF0–SOF15, less DHT (C4), JPG (C8) and DAC (CC): height and width after the precision byte.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8 || buf.readUInt16BE(at + 5) === 0 || buf.readUInt16BE(at + 7) === 0) return false
      sized = true
    }
    at += 2 + length
    if (marker !== 0xda) continue
    if (!sized) return false
    scanned = true
    while (at < buf.length) {
      if (buf[at] !== 0xff) { at += 1; continue }
      const next = buf[at + 1]
      if (next === undefined) return false
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { at += 2; continue }
      // Fill before a marker stays in the scan (CodeRabbit on #1311): handed to the segment walk, fill then a restart
      // would leave it reading entropy data as segments, and a file libjpeg draws would be refused.
      if (next === 0xff) { at += 1; continue }
      // Anything else is a marker, which the segment walk takes.
      break
    }
  }
  return false
}

/** A key frame's start code and a 14-bit width and height that are not zero. */
function isVp8(body: Buffer): boolean {
  return body.length >= 10 && body[3] === 0x9d && body[4] === 0x01 && body[5] === 0x2a
    && (body.readUInt16LE(6) & 0x3fff) > 0 && (body.readUInt16LE(8) & 0x3fff) > 0
}

/** The lossless signature byte, then width and height minus one, so any size is one or more. */
function isVp8l(body: Buffer): boolean {
  return body.length >= 5 && body[0] === 0x2f
}

/**
 * Chunks from `at` to `end`, each within it (a chunk of odd size is padded by one byte, which a writer may leave off the
 * last: the walk then steps past `end` and stops), every `VP8 `/`VP8L` bitstream with its header, and an animation frame (`ANMF`) holding chunks of its own.
 * Returns the first chunk's kind and whether a picture was among them, or null when the walk does not fit.
 */
function webpChunks(buf: Buffer, at: number, end: number, inFrame = false): { first: string; picture: boolean } | null {
  let first = ''
  let picture = false
  while (at < end) {
    if (at + 8 > end) return null
    const kind = buf.toString('latin1', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (at + 8 + size > end) return null
    const body = buf.subarray(at + 8, at + 8 + size)
    if (!first) first = kind
    if (kind === 'VP8 ' && !isVp8(body)) return null
    if (kind === 'VP8L' && !isVp8l(body)) return null
    if (kind === 'VP8 ' || kind === 'VP8L') picture = true
    if (kind === 'ANMF') {
      // Frames sit at the top level only. Followed inside a frame, a file of nested frames would recurse until the stack
      // overflows (8000 deep fits under the upload cap), and the throw would end the relay.
      if (inFrame) return null
      // Position, size, duration and flags (16 bytes), then the frame's own chunks.
      const frame = size >= 16 ? webpChunks(buf, at + 8 + 16, at + 8 + size, true) : null
      if (!frame?.picture) return null
      picture = true
    }
    at += 8 + size + (size & 1)
  }
  return first ? { first, picture } : null
}

/** A RIFF whose length is the file's, the WEBP form, and chunks to its end with a picture among them. */
export function isWebp(buf: Buffer): boolean {
  if (buf.length < 20 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return false
  if (buf.readUInt32LE(4) + 8 !== buf.length) return false
  const walk = webpChunks(buf, 12, buf.length)
  if (!walk?.picture) return false
  // Simple formats are their bitstream; the extended one (VP8X: flags and canvas, 10 bytes) is followed by it.
  return walk.first === 'VP8 ' || walk.first === 'VP8L' || (walk.first === 'VP8X' && buf.readUInt32LE(16) >= 10)
}
