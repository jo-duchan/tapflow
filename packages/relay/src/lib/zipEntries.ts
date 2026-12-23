import fs from 'fs'

/**
 * A zip's central directory, read in-process.
 *
 * **Why not `unzip`:** the Docker relay is `node:24-alpine`, whose `unzip` is BusyBox. It has no `-Z` (zipinfo), and its
 * `-l` listing shows no mode bits, so a symlink entry cannot be told from a file through the CLI there. The central
 * directory is a fixed format, and it is what Info-ZIP itself trusts for names and attributes when extracting.
 *
 * Only the central directory is read, never the entry data, so a data descriptor (general-purpose bit 3, used by
 * `ditto`) needs no handling: the directory carries the final sizes either way. The local headers are not cross-checked
 * against it; the uploader is trusted to run code on the agent Mac (SECURITY.md), so a crafted mismatch reaches nothing
 * this check guards.
 */

export type ZipEntry = {
  /** The header name, then the Info-ZIP Unicode Path (0x7075) name when one is present: unzip may use either. */
  names: string[]
  /** As declared in the central directory, not measured. */
  uncompressedSize: number
  /** The upper half of the external attributes: a Unix mode when the writer set one, otherwise 0. */
  mode: number
}

export class ZipFormatError extends Error {}

const EOCD_SIG = 0x06054b50
const EOCD_LEN = 22
const MAX_COMMENT = 0xffff
const ZIP64_LOCATOR_SIG = 0x07064b50
const ZIP64_LOCATOR_LEN = 20
const ZIP64_EOCD_SIG = 0x06064b50
const ZIP64_EOCD_LEN = 56
const CENTRAL_SIG = 0x02014b50
const CENTRAL_LEN = 46
const ZIP64_EXTRA = 0x0001
const UNICODE_PATH_EXTRA = 0x7075
const FLAG_UTF8 = 0x800

function fail(why: string): never {
  throw new ZipFormatError(why)
}

function readAt(fd: number, pos: number, len: number): Buffer {
  const buf = Buffer.alloc(len)
  if (len > 0 && fs.readSync(fd, buf, 0, len, pos) !== len) fail('short read')
  return buf
}

function safe(n: bigint): number {
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) fail('64-bit field out of range')
  return Number(n)
}

/** Throws `ZipFormatError` on anything it cannot read as a well-formed archive. */
export function readZipEntries(zipPath: string): ZipEntry[] {
  const fd = fs.openSync(zipPath, 'r')
  try {
    const size = fs.fstatSync(fd).size
    if (size < EOCD_LEN) fail('too short for an end-of-central-directory record')
    const tailLen = Math.min(size, EOCD_LEN + MAX_COMMENT)
    const tailStart = size - tailLen
    const tail = readAt(fd, tailStart, tailLen)

    // Scanned from the end, and a candidate counts only when its comment length reaches the end of the file exactly:
    // the comment is free text and can contain the signature itself.
    let eocd = -1
    for (let i = tailLen - EOCD_LEN; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG && i + EOCD_LEN + tail.readUInt16LE(i + 20) === tailLen) {
        eocd = i
        break
      }
    }
    if (eocd < 0) fail('no end-of-central-directory record')
    const eocdPos = tailStart + eocd

    let count = tail.readUInt16LE(eocd + 10)
    let cdSize = tail.readUInt32LE(eocd + 12)
    let cdOffset = tail.readUInt32LE(eocd + 16)
    let cdEnd = eocdPos
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const locatorPos = eocdPos - ZIP64_LOCATOR_LEN
      if (locatorPos < 0) fail('no Zip64 locator')
      const locator = readAt(fd, locatorPos, ZIP64_LOCATOR_LEN)
      if (locator.readUInt32LE(0) !== ZIP64_LOCATOR_SIG) fail('no Zip64 locator')
      const recordPos = safe(locator.readBigUInt64LE(8))
      if (recordPos + ZIP64_EOCD_LEN > locatorPos) fail('Zip64 record out of range')
      const record = readAt(fd, recordPos, ZIP64_EOCD_LEN)
      if (record.readUInt32LE(0) !== ZIP64_EOCD_SIG) fail('no Zip64 end-of-central-directory record')
      count = safe(record.readBigUInt64LE(32))
      cdSize = safe(record.readBigUInt64LE(40))
      cdOffset = safe(record.readBigUInt64LE(48))
      cdEnd = recordPos
    }
    // Offsets are from the start of the file. An archive with bytes prepended (a self-extractor stub) shifts them, and
    // lands here or on a bad signature below: refused as corrupt, which no simulator build is.
    if (cdOffset + cdSize > cdEnd) fail('central directory out of range')
    const cd = readAt(fd, cdOffset, cdSize)

    const entries: ZipEntry[] = []
    let p = 0
    for (let n = 0; n < count; n++) {
      if (p + CENTRAL_LEN > cd.length || cd.readUInt32LE(p) !== CENTRAL_SIG) fail('bad central directory header')
      const flags = cd.readUInt16LE(p + 8)
      const compressed32 = cd.readUInt32LE(p + 20)
      const uncompressed32 = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      const external = cd.readUInt32LE(p + 38)
      const offset32 = cd.readUInt32LE(p + 42)
      const nameEnd = p + CENTRAL_LEN + nameLen
      const extraEnd = nameEnd + extraLen
      const next = extraEnd + commentLen
      if (next > cd.length) fail('central directory header out of range')

      const rawName = cd.subarray(p + CENTRAL_LEN, nameEnd)
      // Without the UTF-8 flag the name is CP437 to Info-ZIP. Every byte this check looks at (`/`, `\`, `.`, `-`, `:`)
      // is ASCII in both, so latin1 reads them the same.
      const names = [rawName.toString(flags & FLAG_UTF8 ? 'utf8' : 'latin1')]
      let uncompressedSize = uncompressed32

      let sawZip64 = false
      let q = nameEnd
      while (q + 4 <= extraEnd) {
        const id = cd.readUInt16LE(q)
        const len = cd.readUInt16LE(q + 2)
        const data = q + 4
        if (data + len > extraEnd) fail('extra field out of range')
        if (id === ZIP64_EXTRA) {
          sawZip64 = true
          // Only the fields whose header value overflowed are present, always in this order (APPNOTE 4.5.3).
          let f = data
          const take = (): bigint => {
            if (f + 8 > data + len) fail('short Zip64 extra field')
            const v = cd.readBigUInt64LE(f)
            f += 8
            return v
          }
          if (uncompressed32 === 0xffffffff) uncompressedSize = safe(take())
          if (compressed32 === 0xffffffff) take()
          if (offset32 === 0xffffffff) take()
        } else if (id === UNICODE_PATH_EXTRA && len >= 5 && cd.readUInt8(data) === 1) {
          names.push(cd.subarray(data + 5, data + len).toString('utf8'))
        }
        q = data + len
      }
      // The marker with nothing to replace it: the real size is unknown, so the cap below could not be applied.
      if (uncompressed32 === 0xffffffff && !sawZip64) fail('size overflowed with no Zip64 field')

      entries.push({ names, uncompressedSize, mode: external >>> 16 })
      p = next
    }
    return entries
  } finally {
    fs.closeSync(fd)
  }
}
