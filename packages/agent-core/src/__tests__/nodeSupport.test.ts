import { describe, expect, it } from 'vitest'
import { nodeCanOpenDatabase } from '../utils/nodeSupport.js'

describe('nodeCanOpenDatabase', () => {
  it.each([
    ['9', false], // Node 22.0 to 22.13, and 23.0 to 23.5
    ['10', true], // 22.14, 23.6, 24
    ['11', true],
    ['none', true], // a runtime that reports no version answers for itself
  ])('Node-API %s → %s', (napi, expected) => {
    expect(nodeCanOpenDatabase(napi)).toBe(expected)
  })

  it('accepts the Node.js this suite runs on, which engines allows', () => {
    expect(nodeCanOpenDatabase()).toBe(true)
  })
})
