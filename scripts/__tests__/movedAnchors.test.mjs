// The theme's forwarder for old fragments (docs/.vitepress/theme/moved-anchors.mjs): which `location.hash`
// goes where. docsMoves runs the same function on every real entry; this pins the edges it never meets.
import { describe, it, expect } from 'vitest'
import { movedTarget } from '../../docs/.vitepress/theme/moved-anchors.mjs'

/** A page as the forwarder sees it: id → each element's `data-moved-to`, or null for a plain element. */
const page = (entries) => (id) => entries[id] ?? []

describe('movedTarget', () => {
  const p = page({
    'adb-not-found': ['/troubleshooting/install-and-agents#adb-not-found'],
    '_3-팀원-초대': ['/ko/operate/team-and-roles#_3-팀원-초대'],
    'next-steps': [null],
    'came-back': [null, '/elsewhere#came-back'],
  })

  it('forwards a moved id', () => {
    expect(movedTarget('#adb-not-found', p)).toBe('/troubleshooting/install-and-agents#adb-not-found')
  })

  it('decodes a percent-encoded Hangul id, as the browser hands it over', () => {
    expect(movedTarget(`#${encodeURIComponent('_3-팀원-초대')}`, p)).toBe('/ko/operate/team-and-roles#_3-팀원-초대')
  })

  it('matches an NFD address to the NFC id', () => {
    expect(movedTarget(`#${encodeURIComponent('_3-팀원-초대'.normalize('NFD'))}`, p)).toBe('/ko/operate/team-and-roles#_3-팀원-초대')
  })

  it('stays for a heading, and for an id that is also a plain element', () => {
    expect(movedTarget('#next-steps', p)).toBeNull()
    expect(movedTarget('#came-back', p)).toBeNull()
  })

  it('stays for no hash, an unknown id and a malformed escape', () => {
    expect(movedTarget('', p)).toBeNull()
    expect(movedTarget('#', p)).toBeNull()
    expect(movedTarget('#does-not-exist', p)).toBeNull()
    expect(movedTarget('#%E0%A4%A', p)).toBeNull()
  })
})
