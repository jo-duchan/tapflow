import { describe, it, expect } from 'vitest'
import { machoHasSimulatorSlice } from '../lib/machoPlatform'
import { fatMacho, thinMacho, PLATFORM_IOS, PLATFORM_IOSSIMULATOR } from './helpers/machoFixture'

const sim = (cpu: 'arm64' | 'x86_64' = 'arm64'): Buffer => thinMacho({ platform: PLATFORM_IOSSIMULATOR, cpu })
const device = (): Buffer => thinMacho({ platform: PLATFORM_IOS })

describe('machoHasSimulatorSlice', () => {
  describe('thin binaries', () => {
    it('accepts an arm64 simulator build', () => {
      expect(machoHasSimulatorSlice(sim('arm64'))).toBe(true)
    })

    it('accepts an x86_64 simulator build', () => {
      expect(machoHasSimulatorSlice(sim('x86_64'))).toBe(true)
    })

    // The bug in #1338: `lipo -info` says arm64 for this one too, and the old check let it through.
    it('rejects an arm64 device build', () => {
      expect(machoHasSimulatorSlice(device())).toBe(false)
    })

    it('reads a 32-bit header', () => {
      expect(machoHasSimulatorSlice(thinMacho({ platform: PLATFORM_IOSSIMULATOR, bits32: true }))).toBe(true)
      expect(machoHasSimulatorSlice(thinMacho({ platform: PLATFORM_IOS, bits32: true }))).toBe(false)
    })

    it('cannot tell a build without LC_BUILD_VERSION (deployment target below iOS 12), so it does not reject it', () => {
      expect(machoHasSimulatorSlice(thinMacho({}))).toBeNull()
    })
  })

  describe('universal binaries', () => {
    it('accepts one with a simulator slice beside a device slice', () => {
      expect(machoHasSimulatorSlice(fatMacho([device(), sim('x86_64')]))).toBe(true)
    })

    it('rejects one whose every slice is a device slice', () => {
      expect(machoHasSimulatorSlice(fatMacho([device(), device()]))).toBe(false)
    })

    it('reads 64-bit fat_arch entries', () => {
      expect(machoHasSimulatorSlice(fatMacho([device(), sim()], { fat64: true }))).toBe(true)
      expect(machoHasSimulatorSlice(fatMacho([device()], { fat64: true }))).toBe(false)
    })

    it('does not reject when a slice cannot be read and none is a simulator slice', () => {
      expect(machoHasSimulatorSlice(fatMacho([device(), thinMacho({})]))).toBeNull()
    })
  })

  // An upload is hostile: a malformed file is "cannot tell", never a throw.
  describe('malformed input', () => {
    it('returns null for an empty buffer and for a file that is not a Mach-O', () => {
      expect(machoHasSimulatorSlice(Buffer.alloc(0))).toBeNull()
      expect(machoHasSimulatorSlice(Buffer.from('#!/bin/sh\necho hi\n'))).toBeNull()
    })

    it('returns null for every truncation of a device build', () => {
      const whole = device()
      for (let len = 0; len < whole.length; len++) {
        expect(machoHasSimulatorSlice(whole.subarray(0, len))).toBeNull()
      }
    })

    it('returns null when a load command claims a size smaller than its own prefix', () => {
      const buf = device()
      buf.writeUInt32LE(0, 32 + 4) // first command's cmdsize
      expect(machoHasSimulatorSlice(buf)).toBeNull()
    })

    it('returns null when ncmds is absurd', () => {
      const buf = device()
      buf.writeUInt32LE(0xffffffff, 16)
      expect(machoHasSimulatorSlice(buf)).toBeNull()
    })

    it('returns null when a fat slice runs past the end of the file', () => {
      const buf = fatMacho([device()])
      buf.writeUInt32BE(buf.length, 8 + 12) // slice size
      expect(machoHasSimulatorSlice(buf)).toBeNull()
    })

    // A Java class file starts with the same 0xCAFEBABE; its next field is a version in the tens.
    it('does not read a Java class file as a universal binary', () => {
      const cls = Buffer.alloc(64)
      cls.writeUInt32BE(0xcafebabe, 0)
      cls.writeUInt32BE(0x00000041, 4)
      expect(machoHasSimulatorSlice(cls)).toBeNull()
    })
  })
})
