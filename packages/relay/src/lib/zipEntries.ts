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
/** Far above any build's directory (a React Native build's is a few MB), and below what an upload could make it ask for. */
const MAX_CENTRAL_DIRECTORY_BYTES = 64 * 1024 * 1024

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
    // the comment is free text and can contain the signature itself. Info-ZIP also accepts bytes after the record; no
    // writer a build comes from adds them, so such an archive is refused.
    let eocd = -1
    for (let i = tailLen - EOCD_LEN; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG && i + EOCD_LEN + tail.readUInt16LE(i + 20) === tailLen) {
        eocd = i
        break
      }
    }
    if (eocd < 0) fail('no end-of-central-directory record')
    const eocdPos = tailStart + eocd

    const count32 = tail.readUInt16LE(eocd + 10)
    const cdSize32 = tail.readUInt32LE(eocd + 12)
    const cdOffset32 = tail.readUInt32LE(eocd + 16)
    let count = count32
    let cdSize = cdSize32
    let cdOffset = cdOffset32
    let cdEnd = eocdPos
    if (count32 === 0xffff || cdSize32 === 0xffffffff || cdOffset32 === 0xffffffff) {
      const locatorPos = eocdPos - ZIP64_LOCATOR_LEN
      const locator = locatorPos >= 0 ? readAt(fd, locatorPos, ZIP64_LOCATOR_LEN) : null
      if (locator?.readUInt32LE(0) === ZIP64_LOCATOR_SIG) {
        const recordPos = safe(locator.readBigUInt64LE(8))
        if (recordPos + ZIP64_EOCD_LEN > locatorPos) fail('Zip64 record out of range')
        const record = readAt(fd, recordPos, ZIP64_EOCD_LEN)
        if (record.readUInt32LE(0) !== ZIP64_EOCD_SIG) fail('no Zip64 end-of-central-directory record')
        // A Zip64 value replaces only a field holding the marker, as in Info-ZIP, which keeps a 32-bit value that is
        // not the marker. One that disagrees would have the two read different directories, so it is refused.
        const pick = (v32: number, marker: number, v64: bigint): number => {
          const v = safe(v64)
          if (v32 !== marker && v32 !== v) fail('Zip64 record disagrees with the end record')
          return v
        }
        count = pick(count32, 0xffff, record.readBigUInt64LE(32))
        cdSize = pick(cdSize32, 0xffffffff, record.readBigUInt64LE(40))
        cdOffset = pick(cdOffset32, 0xffffffff, record.readBigUInt64LE(48))
        cdEnd = recordPos
      } else if (cdSize32 === 0xffffffff || cdOffset32 === 0xffffffff) {
        fail('no Zip64 locator')
      }
      // Otherwise only the count is the marker and nothing follows it: exactly 65535 entries, which Python's
      // `zipfile` writes without Zip64. The count is held to the headers modulo 65536 below, which covers it.
    }
    // The directory must end exactly where the next record starts. Info-ZIP reads a gap there as bytes prepended to the
    // archive (a self-extractor stub) and shifts every offset by it, so it would read a different directory from this
    // one. Every writer a build comes from leaves no gap.
    if (cdOffset + cdSize !== cdEnd) fail('central directory does not end at the end record')
    if (cdSize > MAX_CENTRAL_DIRECTORY_BYTES) fail('central directory too large')
    // Checked before the directory is read whole: an end record pointing at the start of a large upload would
    // otherwise allocate and read all of it first.
    if (cdSize > 0 && readAt(fd, cdOffset, 4).readUInt32LE(0) !== CENTRAL_SIG) fail('bad central directory header')
    const cd = readAt(fd, cdOffset, cdSize)

    // **Every header, not `count` of them.** Info-ZIP reads headers for as long as their signatures continue and holds
    // the count to them only modulo 65536 (archives past 65535 entries written without Zip64). A parser that stopped at
    // a count written low passed a link that `unzip` still created.
    const entries: ZipEntry[] = []
    let p = 0
    while (p < cd.length) {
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
    if (entries.length % 0x10000 !== count % 0x10000) fail('entry count does not match the end record')
    return entries
  } finally {
    fs.closeSync(fd)
  }
}
