/**
 * Tells an iOS simulator build from a device build by reading the Mach-O header of its executable (#1338).
 *
 * Checking the CPU type cannot do this: an Apple Silicon simulator slice and a device slice are both arm64. What
 * separates them is the platform field of the `LC_BUILD_VERSION` load command: PLATFORM_IOSSIMULATOR (7) for a
 * simulator build, PLATFORM_IOS (2) for a device build. The linker writes it for a deployment target of iOS 12 or
 * later; below that, even a current Xcode writes LC_VERSION_MIN_IPHONEOS instead, which names no platform.
 *
 * Reading the platform also means the check needs no `lipo`, so it runs on Linux and Docker relays, where it used
 * to be skipped.
 *
 * The input is an upload, so it is hostile: every offset is checked against the buffer before it is read, and
 * anything that does not parse makes the slice unknown rather than throwing.
 *
 * Format: <mach-o/loader.h> and <mach-o/fat.h>.
 */

const MH_MAGIC = 0xfeedface
const MH_MAGIC_64 = 0xfeedfacf
const FAT_MAGIC = 0xcafebabe
const FAT_MAGIC_64 = 0xcafebabf
const LC_BUILD_VERSION = 0x32
const PLATFORM_IOSSIMULATOR = 7

/**
 * A real universal binary holds a handful of slices. FAT_MAGIC is also the magic of a Java class file, whose next
 * field is a version number in the tens, so a small cap keeps one from being read as a fat binary.
 */
const MAX_FAT_ARCHS = 16

/** A load command list longer than this is not a real executable, and walking it costs time for nothing. */
const MAX_LOAD_COMMANDS = 4096

type SliceKind = 'simulator' | 'other' | 'unknown'

/** Unsigned 32-bit integer at `at`, or -1 when it does not fit in the buffer. */
function u32(buf: Buffer, at: number, littleEndian: boolean): number {
  if (at < 0 || at + 4 > buf.length) return -1
  return littleEndian ? buf.readUInt32LE(at) : buf.readUInt32BE(at)
}

/**
 * The platform of one thin Mach-O slice, read from `LC_BUILD_VERSION`. A slice without that command (a deployment
 * target below iOS 12, for which the linker writes LC_VERSION_MIN_IPHONEOS instead) is unknown rather than a device
 * build.
 */
function sliceKind(slice: Buffer): SliceKind {
  // Apple's targets are all little-endian, so a byte-swapped header (MH_CIGAM) is not a build the relay can run.
  const magic = u32(slice, 0, true)
  if (magic !== MH_MAGIC && magic !== MH_MAGIC_64) return 'unknown'
  const headerSize = magic === MH_MAGIC_64 ? 32 : 28
  const ncmds = u32(slice, 16, true)
  if (ncmds < 0 || ncmds > MAX_LOAD_COMMANDS) return 'unknown'

  let at = headerSize
  for (let i = 0; i < ncmds; i++) {
    const cmd = u32(slice, at, true)
    const cmdsize = u32(slice, at + 4, true)
    // A command shorter than its own 8-byte prefix would never advance the walk, and one running past the slice is
    // a truncated file, whatever its first bytes say.
    if (cmd < 0 || cmdsize < 8 || at + cmdsize > slice.length) return 'unknown'
    if (cmd === LC_BUILD_VERSION) {
      const platform = u32(slice, at + 8, true)
      if (platform < 0) return 'unknown'
      return platform === PLATFORM_IOSSIMULATOR ? 'simulator' : 'other'
    }
    at += cmdsize
  }
  return 'unknown'
}

/** The slices of a universal (fat) binary, or null when its header or any slice runs past the buffer. */
function fatSlices(buf: Buffer, is64: boolean): Buffer[] | null {
  const nfat = u32(buf, 4, false)
  if (nfat < 1 || nfat > MAX_FAT_ARCHS) return null
  const entrySize = is64 ? 32 : 20
  const slices: Buffer[] = []
  for (let i = 0; i < nfat; i++) {
    const entry = 8 + i * entrySize
    if (entry + entrySize > buf.length) return null
    // fat_arch_64 widens offset and size to 64 bits; past 2^53 the slice could not be in a Buffer anyway.
    const offset = is64 ? Number(buf.readBigUInt64BE(entry + 8)) : buf.readUInt32BE(entry + 8)
    const size = is64 ? Number(buf.readBigUInt64BE(entry + 16)) : buf.readUInt32BE(entry + 12)
    if (offset + size > buf.length) return null
    slices.push(buf.subarray(offset, offset + size))
  }
  return slices
}

/**
 * Whether the executable has a slice built for the iOS simulator: true if any slice is one, false if every slice
 * is known to be built for something else (a device), and null when that cannot be told (not a Mach-O, truncated,
 * or a slice with no `LC_BUILD_VERSION`). Null skips the check, as a missing `lipo` used to.
 */
export function machoHasSimulatorSlice(binary: Buffer): boolean | null {
  const magic = u32(binary, 0, false)
  let slices: Buffer[] | null = [binary]
  if (magic === FAT_MAGIC || magic === FAT_MAGIC_64) slices = fatSlices(binary, magic === FAT_MAGIC_64)
  if (slices === null) return null

  const kinds = slices.map(sliceKind)
  if (kinds.includes('simulator')) return true
  if (kinds.includes('unknown')) return null
  return false
}
