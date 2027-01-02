import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LegacyInstallerWarnings } from '../LegacyInstallerWarnings'

describe('the relay warns once about an agent that cannot download', () => {
  let warnings: LegacyInstallerWarnings
  let warned: string[]
  let restore: () => void

  beforeEach(() => {
    warnings = new LegacyInstallerWarnings()
    warned = []
    const original = console.warn
    console.warn = (...args: unknown[]) => { warned.push(args.map(String).join(' ')) }
    restore = () => { console.warn = original }
  })
  afterEach(() => { restore() })

  const warn = (identity: string, capabilities: string[]) => warnings.warn(identity, capabilities)

  // Mutation: drop the `capabilities.includes` check and every agent gets told it is out of date.
  it('says nothing to an agent that can download', () => {
    warn('mac-b', ['clipboard', 'build-download'])
    expect(warned).toEqual([])
  })

  // Mutation: remove the `warned` set. `agent:register` runs again on every
  // reconnect — the comment on that handler names a Wi-Fi blip and a laptop waking — so this would
  // repeat for the life of the relay.
  it('warns once per agent, not once per registration', () => {
    warn('mac-a', ['clipboard'])
    warn('mac-a', ['clipboard'])
    warn('mac-a', ['clipboard'])
    expect(warned).toHaveLength(1)
    expect(warned[0]).toContain('mac-a')
  })

  // **The wording is the finding.** Such an agent installs perfectly well beside its relay, and the
  // relay cannot tell which case this is — the dashboard hands out a LAN address even for the same
  // machine. Saying "installs will fail" would be false for most people who see it.
  //
  // Mutation: state it unconditionally. This assertion is what fails.
  it('makes the failure conditional on the agent being elsewhere', () => {
    warn('mac-c', [])
    expect(warned[0]).toMatch(/if it is not on the same machine/i)
    expect(warned[0]).toMatch(/update the agent/i)
  })

  it('keys on the identity, so a second agent is warned too', () => {
    warn('mac-a', [])
    warn('mac-b', [])
    expect(warned).toHaveLength(2)
  })
})
