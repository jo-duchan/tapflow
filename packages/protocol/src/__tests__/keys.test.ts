import { describe, it, expect } from 'vitest'
import { KEY_NAMES, isKeyName } from '../keys/index.js'

// #1126: both agents judge a key by this list, so `unsupported` means one thing on either platform.
describe('KEY_NAMES', () => {
  it('names each key once', () => {
    expect(new Set(KEY_NAMES).size).toBe(KEY_NAMES.length)
  })

  it('knows a listed key, and nothing a lookup up the prototype chain would find', () => {
    expect(isKeyName('KeyS')).toBe(true)
    expect(isKeyName('Numpad1')).toBe(true)
    for (const name of ['KeyQx', 'Digit12', 'F13', 'ImeAction', 'constructor', 'toString', '']) expect(isKeyName(name)).toBe(false)
  })
})
