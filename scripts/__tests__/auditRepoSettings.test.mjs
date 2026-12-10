// The settings audit's judgement, tested against the shapes the GitHub API returned on 2026-12-06.
//
// Each drift case is paired with the matching live value passing, because a comparison that
// reports nothing is also what a broken one does.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { diff, extras, audit, makeReader, EXPECTED } from '../audit-repo-settings.mjs'

const file = JSON.parse(readFileSync(EXPECTED, 'utf8'))
const check = (name) => file.checks.find((c) => c.name.startsWith(name))

// protect-main as the API returned it, trimmed of fields the file does not name.
const liveMain = () => ({
  id: 16141680,
  name: 'protect-main',
  target: 'branch',
  enforcement: 'active',
  bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
  conditions: { ref_name: { exclude: [], include: ['refs/heads/main'] } },
  rules: [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    {
      type: 'pull_request',
      parameters: {
        required_approving_review_count: 1,
        dismiss_stale_reviews_on_push: true,
        require_last_push_approval: true,
        require_extra_approval_for_unattributed_changes: true,
        require_code_owner_review: false,
        allowed_merge_methods: ['merge', 'squash', 'rebase'],
      },
    },
    {
      type: 'required_status_checks',
      parameters: { strict_required_status_checks_policy: false, do_not_enforce_on_create: false, required_status_checks: [{ context: 'ci', integration_id: 15368 }, { context: 'changeset', integration_id: 15368 }] },
    },
  ],
})

describe('diff', () => {
  it('passes the live protect-main and reports each weakening by path', () => {
    const expected = check('protect-main').expect
    expect(diff(expected, liveMain())).toEqual([])

    const unapproved = liveMain()
    unapproved.rules[2].parameters.require_last_push_approval = false
    expect(diff(expected, unapproved).map((p) => p.path)).toEqual(['rules[2]'])

    const noCi = liveMain()
    noCi.rules[3].parameters.required_status_checks = [{ context: 'changeset' }]
    expect(diff(expected, noCi).map((p) => p.path)).toEqual(['rules[3]'])

    // Without the app id, any app or token with status write could post a passing `ci`.
    const anyApp = liveMain()
    delete anyApp.rules[3].parameters.required_status_checks[0].integration_id
    expect(diff(expected, anyApp).map((p) => p.path)).toEqual(['rules[3]'])

    const gone = liveMain()
    gone.rules = gone.rules.filter((r) => r.type !== 'non_fast_forward')
    expect(diff(expected, gone).map((p) => p.path)).toEqual(['rules[1]'])

    // On a tag target the conditions match no branch: main loses every rule while it still reads active.
    const tagged = liveMain()
    tagged.target = 'tag'
    expect(diff(expected, tagged)).toEqual([{ path: 'target', expected: 'branch', actual: 'tag' }])

    const unattributed = liveMain()
    unattributed.rules[2].parameters.require_extra_approval_for_unattributed_changes = false
    expect(diff(expected, unattributed).map((p) => p.path)).toEqual(['rules[2]'])

    const onCreate = liveMain()
    onCreate.rules[3].parameters.do_not_enforce_on_create = true
    expect(diff(expected, onCreate).map((p) => p.path)).toEqual(['rules[3]'])

    const off = liveMain()
    off.enforcement = 'evaluate'
    expect(diff(expected, off)).toEqual([{ path: 'enforcement', expected: 'active', actual: 'evaluate' }])
  })

  it('an empty expected array means none: an added exclusion is drift', () => {
    const expected = check('protect-main').expect
    const excluded = liveMain()
    excluded.conditions.ref_name.exclude = ['refs/heads/main']
    expect(diff(expected, excluded).map((p) => p.path)).toEqual(['conditions.ref_name.exclude'])
  })

  it('ignores keys the file does not name, but not a missing one', () => {
    expect(diff({ a: true }, { a: true, b: false })).toEqual([])
    expect(diff({ a: true }, {})).toEqual([{ path: 'a', expected: true, actual: undefined }])
    expect(diff({ a: { s: 'enabled' } }, { a: null })).toEqual([{ path: 'a', expected: { s: 'enabled' }, actual: null }])
  })

  it('compares scalars strictly: "true" is not true', () => {
    expect(diff({ sha_pinning_required: true }, { sha_pinning_required: 'true' })).toHaveLength(1)
    expect(diff({ n: 1 }, { n: 0 })).toHaveLength(1)
    // 1 == true loosely: a looser comparison would let a number stand in for a flag.
    expect(diff({ enabled: true }, { enabled: 1 })).toHaveLength(1)
  })
})

describe('extras', () => {
  it('an added bypass actor is drift, though subset matching alone would pass it', () => {
    const c = check('protect-main')
    expect(extras(c, liveMain())).toEqual([])
    const writer = { actor_id: 4, actor_type: 'RepositoryRole', bypass_mode: 'always' }
    const widened = liveMain()
    widened.bypass_actors.push(writer)
    expect(diff(c.expect, widened)).toEqual([])
    expect(extras(c, widened)).toEqual([{ path: 'bypass_actors', expected: 'only the items listed', actual: writer }])
    // Same id, another kind of actor: actor 5 as an app is not the Admin role.
    const app = liveMain()
    app.bypass_actors = [{ ...app.bypass_actors[0], actor_type: 'Integration' }]
    expect(extras(c, app)).toHaveLength(1)
  })

  it('protect-docs-production allows no bypass actor at all', () => {
    const c = check('protect-docs-production')
    expect(diff(c.expect, { ...c.expect, bypass_actors: [] })).toEqual([])
    expect(diff(c.expect, { ...c.expect, bypass_actors: [liveMain().bypass_actors[0]] }).map((p) => p.path)).toEqual(['bypass_actors'])
  })
})

describe('audit', () => {
  const live = {
    'repos/o/r/actions/permissions': { enabled: true, allowed_actions: 'all', sha_pinning_required: true },
    'repos/o/r/rulesets?per_page=100': [{ id: 1, name: 'protect-main' }],
    'repos/o/r/rulesets/1': liveMain(),
  }
  const api = (path) => {
    if (!(path in live)) throw new Error(`HTTP 404: ${path}`)
    return structuredClone(live[path])
  }

  it('reads each check through its endpoint and finds rulesets by name', () => {
    const checks = [check('actions must be pinned'), check('protect-main')]
    expect(audit(checks, makeReader('o/r', api))).toEqual([
      { name: checks[0].name, problems: [] },
      { name: checks[1].name, problems: [] },
    ])
    const unpinned = { ...live['repos/o/r/actions/permissions'], sha_pinning_required: false }
    const [r] = audit([checks[0]], makeReader('o/r', (p) => (p.endsWith('/permissions') ? unpinned : api(p))))
    expect(r.problems).toEqual([{ path: 'sha_pinning_required', expected: true, actual: false }])
  })

  it('reports an added bypass actor through the full check', () => {
    const widened = liveMain()
    widened.bypass_actors.push({ actor_id: 4, actor_type: 'RepositoryRole', bypass_mode: 'always' })
    const [r] = audit([check('protect-main')], makeReader('o/r', (p) => (p === 'repos/o/r/rulesets/1' ? widened : api(p))))
    expect(r.problems.map((p) => p.path)).toEqual(['bypass_actors'])
  })

  it('a ruleset read without admin rights is unreadable, not drift', () => {
    const { bypass_actors: _hidden, ...anonymous } = liveMain()
    const [r] = audit([check('protect-main')], makeReader('o/r', (p) => (p === 'repos/o/r/rulesets/1' ? anonymous : api(p))))
    expect(r.error).toMatch(/needs an admin login/)
  })

  it('an unreadable setting is an error, never a pass', () => {
    const [unread] = audit([check('private vulnerability')], makeReader('o/r', api))
    expect(unread.error).toMatch(/404/)
    expect(unread.problems).toBeUndefined()
    const twice = (p) => (p.startsWith('repos/o/r/rulesets?') ? [{ id: 1, name: 'protect-main' }, { id: 2, name: 'protect-main' }] : api(p))
    const [dup] = audit([check('protect-main')], makeReader('o/r', twice))
    expect(dup.error).toMatch(/one ruleset named protect-main, found 2/)
  })

  // The list was read and the ruleset is not in it: the protection is gone, and a retry with
  // another login would not bring it back.
  it('a deleted ruleset is drift, not unreadable', () => {
    const [missing] = audit([check('protect-docs-production')], makeReader('o/r', api))
    expect(missing.error).toBeUndefined()
    expect(missing.problems).toEqual([{ path: '', expected: 'present', actual: 'no ruleset named protect-docs-production' }])
  })

  it('a block GitHub hides from a non-admin is unreadable, not drift', () => {
    const [r] = audit([check('secret scanning')], makeReader('o/r', () => ({ name: 'tapflow', private: false })))
    expect(r.error).toMatch(/response has no security_and_analysis: needs an admin login/)
  })

  it('keeps the command\'s stderr, which names the actual failure', () => {
    const fail = () => {
      const err = new Error('Command failed: gh api repos/o/r/actions/permissions')
      err.stderr = 'gh: Resource not accessible by integration (HTTP 403)'
      throw err
    }
    const [r] = audit([check('actions must be pinned')], makeReader('o/r', fail))
    expect(r.error).toMatch(/HTTP 403/)
  })
})
