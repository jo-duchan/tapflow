/**
 * Hand-built Mach-O executables, laid out per <mach-o/loader.h> and <mach-o/fat.h>, so the simulator-slice check
 * can be tested without a Mac or a real build.
 */

const LC_SEGMENT_64 = 0x19
const LC_BUILD_VERSION = 0x32
const LC_VERSION_MIN_IPHONEOS = 0x25
const CPU_TYPE_ARM64 = 0x0100000c
const CPU_TYPE_X86_64 = 0x01000007

export const PLATFORM_IOS = 2
export const PLATFORM_IOSSIMULATOR = 7

type Thin = {
  /** `LC_BUILD_VERSION`'s platform; omitted, the slice carries `LC_VERSION_MIN_IPHONEOS` instead, as pre-Xcode 10. */
  platform?: number
  cpu?: 'arm64' | 'x86_64'
  /** Build a 32-bit header (MH_MAGIC) instead of a 64-bit one. */
  bits32?: boolean
}

function loadCommand(cmd: number, body: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32LE(cmd, 0)
  head.writeUInt32LE(8 + body.length, 4)
  return Buffer.concat([head, body])
}

/** One thin slice: a header, a segment command ahead of the platform, then `LC_BUILD_VERSION` or its predecessor. */
export function thinMacho({ platform, cpu = 'arm64', bits32 = false }: Thin = {}): Buffer {
  // A segment first, so the reader has to walk past a command that is not the one it wants.
  const segment = loadCommand(LC_SEGMENT_64, Buffer.alloc(64))
  const version = Buffer.alloc(16)
  let platformCmd: Buffer
  if (platform === undefined) {
    platformCmd = loadCommand(LC_VERSION_MIN_IPHONEOS, version.subarray(0, 8))
  } else {
    version.writeUInt32LE(platform, 0) // platform; minos, sdk and ntools stay 0
    platformCmd = loadCommand(LC_BUILD_VERSION, version)
  }
  const cmds = Buffer.concat([segment, platformCmd])

  const header = Buffer.alloc(bits32 ? 28 : 32)
  header.writeUInt32LE(bits32 ? 0xfeedface : 0xfeedfacf, 0)
  header.writeUInt32LE(cpu === 'arm64' ? CPU_TYPE_ARM64 : CPU_TYPE_X86_64, 4)
  header.writeUInt32LE(2, 12) // MH_EXECUTE
  header.writeUInt32LE(2, 16) // ncmds
  header.writeUInt32LE(cmds.length, 20) // sizeofcmds
  return Buffer.concat([header, cmds])
}

/** A universal binary holding `slices`, each aligned to 16 bytes, with 32- or 64-bit fat_arch entries. */
export function fatMacho(slices: Buffer[], { fat64 = false }: { fat64?: boolean } = {}): Buffer {
  const entrySize = fat64 ? 32 : 20
  const header = Buffer.alloc(8 + slices.length * entrySize)
  header.writeUInt32BE(fat64 ? 0xcafebabf : 0xcafebabe, 0)
  header.writeUInt32BE(slices.length, 4)

  const align = (n: number): number => Math.ceil(n / 16) * 16
  let offset = align(header.length)
  const body: Buffer[] = [header, Buffer.alloc(offset - header.length)]
  slices.forEach((slice, i) => {
    const entry = 8 + i * entrySize
    header.writeUInt32BE(slice.readUInt32LE(4), entry) // cputype
    if (fat64) {
      header.writeBigUInt64BE(BigInt(offset), entry + 8)
      header.writeBigUInt64BE(BigInt(slice.length), entry + 16)
    } else {
      header.writeUInt32BE(offset, entry + 8)
      header.writeUInt32BE(slice.length, entry + 12)
    }
    const padded = align(slice.length)
    body.push(slice, Buffer.alloc(padded - slice.length))
    offset += padded
  })
  return Buffer.concat(body)
}
