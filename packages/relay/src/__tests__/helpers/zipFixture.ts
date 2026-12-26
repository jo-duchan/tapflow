import fs from 'fs'
import path from 'path'

export type ZipFixtureEntry = {
  name: string
  data?: Buffer | string
  /** The "version made by" host byte: 0 (MS-DOS) by default, which is what this writer always produced, or 3 (Unix) when `unixMode` is set. */
  host?: number
  /** A Unix mode for the upper half of the external attributes (e.g. 0o120777 for a symlink). */
  unixMode?: number
  /** What the central directory claims the entry inflates to, in place of its real length. */
  declaredSize?: number
  /** An Info-ZIP Unicode Path extra field (0x7075) naming the entry differently from its header name. */
  unicodePath?: string
}

export type ZipFixtureOptions = {
  /** Write Zip64 records: `full` overflows every size and offset field, `offset-only` only the local-header offset. */
  zip64?: 'full' | 'offset-only'
  /** An archive comment after the end-of-central-directory record. */
  comment?: string
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function entryData(entry: ZipFixtureEntry): Buffer {
  if (entry.data === undefined) return Buffer.alloc(0)
  return Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data)
}

// Keep this writer in-process: the repo has no ZIP library, and fixtures must not
// depend on a system zip executable.
function makeZip(entries: readonly ZipFixtureEntry[], opts: ZipFixtureOptions = {}): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  const utf8Flag = 0x800
  const dosDate = 33 // 1980-01-01
  let offset = 0

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const data = entryData(entry)
    const checksum = crc32(data)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(utf8Flag, 6)
    localHeader.writeUInt16LE(0, 8) // stored, not compressed
    localHeader.writeUInt16LE(0, 10) // 00:00
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(data.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(name.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, name, data)

    const declared = entry.declaredSize ?? data.length
    const extras: Buffer[] = []
    if (opts.zip64) {
      const fields = opts.zip64 === 'full' ? [declared, data.length, offset] : [offset]
      const z = Buffer.alloc(4 + fields.length * 8)
      z.writeUInt16LE(0x0001, 0)
      z.writeUInt16LE(fields.length * 8, 2)
      fields.forEach((v, i) => z.writeBigUInt64LE(BigInt(v), 4 + i * 8))
      extras.push(z)
    }
    if (entry.unicodePath !== undefined) {
      const u = Buffer.from(entry.unicodePath, 'utf8')
      const z = Buffer.alloc(4 + 5 + u.length)
      z.writeUInt16LE(0x7075, 0)
      z.writeUInt16LE(5 + u.length, 2)
      z.writeUInt8(1, 4)
      z.writeUInt32LE(crc32(name), 5)
      u.copy(z, 9)
      extras.push(z)
    }
    const extra = Buffer.concat(extras)
    const sizesOverflow = opts.zip64 === 'full'
    const offsetOverflows = opts.zip64 !== undefined
    const dosAttrs = entry.name.endsWith('/') ? 0x10 : 0
    const externalAttrs = entry.unixMode === undefined ? dosAttrs : ((entry.unixMode << 16) | dosAttrs) >>> 0

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(((entry.host ?? (entry.unixMode === undefined ? 0 : 3)) << 8) | 20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(utf8Flag, 8)
    centralHeader.writeUInt16LE(0, 10) // stored, not compressed
    centralHeader.writeUInt16LE(0, 12) // 00:00
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(sizesOverflow ? 0xffffffff : data.length, 20)
    centralHeader.writeUInt32LE(sizesOverflow ? 0xffffffff : declared, 24)
    centralHeader.writeUInt16LE(name.length, 28)
    centralHeader.writeUInt16LE(extra.length, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(externalAttrs, 38)
    centralHeader.writeUInt32LE(offsetOverflows ? 0xffffffff : offset, 42)
    centralParts.push(centralHeader, name, extra)

    offset += localHeader.length + name.length + data.length
  }

  const centralDirectory = Buffer.concat(centralParts)
  const zip64Records: Buffer[] = []
  if (opts.zip64) {
    const record = Buffer.alloc(56)
    record.writeUInt32LE(0x06064b50, 0)
    record.writeBigUInt64LE(44n, 4)
    record.writeUInt16LE(45, 12)
    record.writeUInt16LE(45, 14)
    record.writeBigUInt64LE(BigInt(entries.length), 24)
    record.writeBigUInt64LE(BigInt(entries.length), 32)
    record.writeBigUInt64LE(BigInt(centralDirectory.length), 40)
    record.writeBigUInt64LE(BigInt(offset), 48)
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeBigUInt64LE(BigInt(offset + centralDirectory.length), 8)
    locator.writeUInt32LE(1, 16)
    zip64Records.push(record, locator)
  }
  const comment = Buffer.from(opts.comment ?? '', 'utf8')
  const endOfCentralDirectory = Buffer.alloc(22)
  endOfCentralDirectory.writeUInt32LE(0x06054b50, 0)
  endOfCentralDirectory.writeUInt16LE(0, 4)
  endOfCentralDirectory.writeUInt16LE(0, 6)
  endOfCentralDirectory.writeUInt16LE(opts.zip64 ? 0xffff : entries.length, 8)
  endOfCentralDirectory.writeUInt16LE(opts.zip64 ? 0xffff : entries.length, 10)
  endOfCentralDirectory.writeUInt32LE(opts.zip64 ? 0xffffffff : centralDirectory.length, 12)
  endOfCentralDirectory.writeUInt32LE(opts.zip64 ? 0xffffffff : offset, 16)
  endOfCentralDirectory.writeUInt16LE(comment.length, 20)

  return Buffer.concat([...localParts, centralDirectory, ...zip64Records, endOfCentralDirectory, comment])
}

export function writeZipFixture(zipPath: string, entries: readonly ZipFixtureEntry[], opts: ZipFixtureOptions = {}): string {
  fs.writeFileSync(zipPath, makeZip(entries, opts))
  return zipPath
}

/** `binary` is the app's executable; the default is a bare Mach-O magic, which the simulator-slice check cannot read and so skips. */
export function makeAppZip(tmpDir: string, appName: string, plistXml: string, binary: Buffer = Buffer.from([0xcf, 0xfa, 0xed, 0xfe])): string {
  const zipPath = path.join(tmpDir, `${appName}.app.zip`)
  return writeZipFixture(zipPath, [
    // This explicit, apparently empty directory entry is load-bearing: production
    // findAppDirInZip relies on unzip -l output containing a line ending in .app/.
    { name: `${appName}.app/` },
    { name: `${appName}.app/Info.plist`, data: plistXml },
    { name: `${appName}.app/${appName}`, data: binary },
  ])
}
