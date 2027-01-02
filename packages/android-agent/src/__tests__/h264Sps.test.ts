import { describe, expect, it } from 'vitest'
import { parseSpsFromNal } from '../h264Sps'

describe('parseSpsFromNal', () => {
  // Independent Exp-Golomb SPS writer — a separate implementation of the H.264 SPS bit layout, so
  // the dimensions we assert come from the values WE encode, not from re-running the parser.
  class SpsBuilder {
    private bits: number[] = []
    u(n: number, val: number): this {
      for (let i = n - 1; i >= 0; i--) this.bits.push((val >> i) & 1)
      return this
    }
    ue(val: number): this {
      const code = val + 1
      const nb = Math.floor(Math.log2(code))
      for (let i = 0; i < nb; i++) this.bits.push(0)
      for (let i = nb; i >= 0; i--) this.bits.push((code >> i) & 1)
      return this
    }
    annexB(): Buffer {
      const padded = [...this.bits]
      while (padded.length % 8 !== 0) padded.push(0)
      const body: number[] = []
      for (let i = 0; i < padded.length; i += 8) {
        let b = 0
        for (let j = 0; j < 8; j++) b = (b << 1) | padded[i + j]!
        body.push(b)
      }
      // 4-byte Annex B start code + NAL header byte (0x67 = ref_idc 3, type 7 = SPS)
      return Buffer.concat([Buffer.from([0, 0, 0, 1, 0x67]), Buffer.from(body)])
    }
  }

  // Common SPS prefix up to (and including) gaps_in_frame_num_value_allowed_flag for a baseline
  // (profile_idc 66) stream — baseline skips the high-profile chroma_format block.
  function baselineHead(b: SpsBuilder): SpsBuilder {
    return b
      .u(8, 66)    // profile_idc = 66 (baseline → no chroma block)
      .u(8, 0xc0)  // constraint flags (consumed, value irrelevant)
      .u(8, 31)    // level_idc
      .ue(0)       // seq_parameter_set_id
      .ue(0)       // log2_max_frame_num_minus4
      .ue(0)       // pic_order_cnt_type = 0
      .ue(0)       // log2_max_pic_order_cnt_lsb_minus4 (poc_type 0)
      .ue(1)       // max_num_ref_frames
      .u(1, 0)     // gaps_in_frame_num_value_allowed_flag
  }

  it('parses width/height from a 1280×720 baseline SPS (no cropping)', () => {
    const sps = baselineHead(new SpsBuilder())
      .ue(79)   // pic_width_in_mbs_minus1 → (79+1)*16 = 1280
      .ue(44)   // pic_height_in_map_units_minus1 → (44+1)*16 = 720
      .u(1, 1)  // frame_mbs_only_flag = 1
      .u(1, 1)  // direct_8x8_inference_flag
      .u(1, 0)  // frame_cropping_flag = 0
      .annexB()

    expect(parseSpsFromNal(sps)).toEqual({ width: 1280, height: 720 })
  })

  it('applies frame cropping (1920×1080 from a 1088-tall coded frame)', () => {
    const sps = baselineHead(new SpsBuilder())
      .ue(119)  // width → (119+1)*16 = 1920
      .ue(67)   // map units → (67+1)*16 = 1088 coded height
      .u(1, 1)  // frame_mbs_only_flag = 1
      .u(1, 1)  // direct_8x8_inference_flag
      .u(1, 1)  // frame_cropping_flag = 1
      .ue(0).ue(0).ue(0) // crop left/right/top = 0
      .ue(4)    // crop_bottom = 4 → 1088 - 4*2(subHeightC) = 1080
      .annexB()

    expect(parseSpsFromNal(sps)).toEqual({ width: 1920, height: 1080 })
  })

  it('returns null for a NAL with no Annex B start code', () => {
    expect(parseSpsFromNal(Buffer.from([0x67, 0x42, 0xc0, 0x1f]))).toBeNull()
  })

  it('returns null for a non-SPS NAL unit (type ≠ 7)', () => {
    // start code + 0x41 (nal_unit_type = 1, a P-slice) → not an SPS
    expect(parseSpsFromNal(Buffer.from([0, 0, 0, 1, 0x41, 0x9a, 0x00]))).toBeNull()
  })

  it('returns null for a truncated SPS instead of throwing', () => {
    // start code + SPS header but no dimension fields → bit reader runs out → caught → null
    expect(parseSpsFromNal(Buffer.from([0, 0, 0, 1, 0x67]))).toBeNull()
  })
})
