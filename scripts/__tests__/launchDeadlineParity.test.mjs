import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// **`launch_app` and `tapflow flow run` wait as long for a launch.** The MCP client's wait was 15 s while flow-runner's
// was 30 s, and on iOS 27 the first launch after a boot alone took 8.6–12.0 s: MCP reported launches that went on to
// succeed as timed out. The two numbers live in different packages and neither imports the other, so this holds them
// together (the same shape as `bootDeadlineOutlivesAgent.test.mjs`). It reads what each waiter passes, not only a
// declaration, and checks equality, not a value: either may change, as long as both do.

const root = join(import.meta.dirname, '../..')
const read = (p) => readFileSync(join(root, p), 'utf8')
const ms = (s) => Number(s.replace(/_/g, ''))

describe('the launch wait', () => {
  it('is the same for an AI agent (mcp-server) as for `tapflow flow run` (flow-runner)', () => {
    const mcp = read('packages/mcp-server/src/client.ts')
    const declared = /const LAUNCH_DEADLINE_MS = ([\d_]+)/.exec(mcp)
    expect(declared, 'LAUNCH_DEADLINE_MS in mcp-server client.ts').not.toBeNull()
    // The waiter, not only the constant: what `launchApp` passes.
    expect(mcp).toMatch(/'app:launch-error'\) &&\s*m\['requestId'\] === requestId,\s*LAUNCH_DEADLINE_MS,/)

    const runner = read('packages/flow-runner/src/sessionChannel.ts')
    const passed = /'app:launch-error'\) && m\['requestId'\] === requestId,\s*([\d_]+),\s*'app launch'/.exec(runner)
    expect(passed, "the deadline flow-runner's launchApp passes in sessionChannel.ts").not.toBeNull()

    expect(ms(declared[1])).toBe(ms(passed[1]))
  })
})
