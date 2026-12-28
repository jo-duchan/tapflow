import { describe, expect, it } from 'vitest'
import type { AttemptedFlow } from '@tapflowio/flow-runner'
import { runSummary, type RunSummary } from '../../lib/runSummary'

const flow = (over: Partial<AttemptedFlow> = {}): AttemptedFlow => ({ name: 'x', status: 'passed', steps: [], durationMs: 1200, ...over })
const failed = (failureMessage: string, over: Partial<AttemptedFlow> = {}) => flow({ status: 'failed', failureKind: 'product', failureMessage, ...over })
const summary = (over: Partial<RunSummary> = {}) => runSummary({ flows: [], runId: 'r1', runUrl: null, relayUrl: 'wss://relay.example.com', ...over })

describe('runSummary', () => {
  it('counts the flows and lists them, failures first', () => {
    expect(summary({
      flows: [
        { name: 'home', result: flow() },
        { name: 'other app', skipped: 'for com.other' },
        { name: 'late' },
        { name: 'pay', result: failed('no Pay button', { retries: [flow({ durationMs: 800 })] }) },
        { name: 'login', result: failed('no "Sign in"') },
        { name: 'boot', result: failed('agent left', { failureKind: 'environment' }) },
      ],
      runUrl: 'https://qa.example.com/automation/runs/r1',
    })).toBe(`### tapflow: 2/5 flows passed, 1 flaky, 1 skipped, 1 not run

| Flow | Result | Time | Reason |
|---|---|---|---|
| login | ❌ Failed | 1.2s | no "Sign in" |
| boot | ❌ Failed (environment) | 1.2s | agent left |
| pay | ⚠️ Flaky | 2.0s | no Pay button |
| late | Not run |  |  |
| home | ✅ Passed | 1.2s |  |
| other app | Skipped |  | for com.other |

[Open this run in tapflow](https://qa.example.com/automation/runs/r1)

`)
  })

  it('names the run by its ID when there is no link to show, and nothing when it was not recorded', () => {
    expect(summary()).toContain('Recorded as run `r1`')
    expect(summary({ runId: null })).not.toContain('ecorded')
  })

  it('leaves the relay\'s address out of names, reasons and the error, however it is written', () => {
    const out = summary({
      error: 'cannot connect to relay at wss://relay.example.com: getaddrinfo ENOTFOUND relay.example.com',
      flows: [{ name: 'a', result: failed('GET https://Relay.example.com:8443/api failed, host relay.example.com:443, not relay.example.community') }],
    })
    expect(out.replaceAll('relay.example.community', '')).not.toMatch(/relay\.example/i)
    expect(out).toContain('GET \\*\\*\\*/api failed')
    expect(out).toContain('relay.example.community')
  })

  it('leaves a one-word host\'s name in a message, and takes its URL out', () => {
    const out = summary({ relayUrl: 'ws://mac:4000', error: 'the mac at http://mac:4000/x is busy' })
    expect(out).toContain('the mac at \\*\\*\\*/x is busy')
  })

  it('keeps each flow on its row and shows its text as it is', () => {
    const out = summary({ flows: [{ name: 'a|b <img src=x>', result: failed('line 1\nline 2 [x](http://y) `z`') }] })
    expect(out).toContain('| a\\|b &lt;img src=x&gt; | ❌ Failed | 1.2s | line 1 line 2 \\[x\\](http://y) \\`z\\` |')
  })

  it('cuts a long reason without splitting a character', () => {
    const out = summary({ flows: [{ name: 'a', result: failed('👍'.repeat(400)) }] })
    expect(out).toContain(`${'👍'.repeat(300)}…`)
    expect(out).not.toContain('👍'.repeat(301))
  })

  it('says why a run with no flow names ended', () => {
    expect(summary({ error: 'no devices registered' })).toBe('### tapflow: 0/0 flows passed\n\nno devices registered\n\nRecorded as run `r1`\n\n')
  })
})
