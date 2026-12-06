#!/usr/bin/env node
// Compares the repository's security settings with `.github/repo-settings.expected.json`.
//
// Why: every one of these settings is one click away from being undone, in the UI or by an API
// call, and nothing would say so. The file makes the intended state reviewable, and this script
// says when the live state has left it.
//
// It runs at release (.claude/commands/release.md, step 1), not in CI: several of these endpoints
// need an admin token, and a token that can read them could also change them. Running it with the
// maintainer's own `gh` login adds no secret anywhere.
//
// Usage: pnpm settings:audit
// Exit 0 when everything matches, 1 on drift, 2 when a setting cannot be read. Unreadable is not
// "fine": a token without admin scope would otherwise pass every check by seeing nothing.
import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import { pathToFileURL } from 'url'

export const EXPECTED = new URL('../.github/repo-settings.expected.json', import.meta.url)

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * Where `actual` departs from `expected`, as `{ path, expected, actual }` entries. `expected` is a
 * subset: object keys it does not name are ignored, and each item of an expected array must match
 * some item of the actual one. An empty expected array is the exception — the actual one must be
 * empty too — because "no exclusions" is a protection and a subset of anything would always pass.
 */
export function diff(expected, actual, path = '') {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return [{ path, expected, actual }]
    if (expected.length === 0) return actual.length === 0 ? [] : [{ path, expected, actual }]
    return expected.flatMap((item, i) =>
      actual.some((a) => diff(item, a).length === 0) ? [] : [{ path: `${path}[${i}]`, expected: item, actual: 'no matching item' }],
    )
  }
  if (isObject(expected)) {
    if (!isObject(actual)) return [{ path, expected, actual }]
    return Object.entries(expected).flatMap(([k, v]) => diff(v, actual[k], path ? `${path}.${k}` : k))
  }
  return Object.is(expected, actual) ? [] : [{ path, expected, actual }]
}

/**
 * The keys a check lists in `exact` are compared both ways: the live array may hold nothing the
 * file does not name. Subset alone cannot see an addition, and for bypass actors an addition is
 * the weakening — one more actor who can skip every rule.
 */
export function extras(check, live) {
  return (check.exact ?? []).flatMap((key) =>
    (Array.isArray(live?.[key]) ? live[key] : [])
      .filter((item) => !(check.expect[key] ?? []).some((allowed) => diff(allowed, item).length === 0))
      .map((item) => ({ path: key, expected: 'only the items listed', actual: item })),
  )
}

/** Runs every check through `read(check)`, which returns the live value or throws. */
export function audit(checks, read) {
  return checks.map((check) => {
    try {
      const live = read(check)
      return { name: check.name, problems: [...diff(check.expect, live), ...extras(check, live)] }
    } catch (err) {
      return { name: check.name, error: err instanceof Error ? err.message : String(err) }
    }
  })
}

const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))

/** Reads a check's live value. Rulesets are found by name, so a recreated one keeps its check. */
export function makeReader(repo, api = gh) {
  return (check) => {
    if (check.ruleset) {
      const found = api(`repos/${repo}/rulesets`).filter((r) => r.name === check.ruleset)
      if (found.length !== 1) throw new Error(`expected one ruleset named ${check.ruleset}, found ${found.length}`)
      const ruleset = api(`repos/${repo}/rulesets/${found[0].id}`)
      // GitHub leaves the field out for a caller who cannot administer the repo: unreadable, not drift.
      if (!('bypass_actors' in ruleset)) throw new Error(`ruleset ${check.ruleset} came back without bypass_actors: needs an admin login`)
      return ruleset
    }
    return api(check.api.replace('{repo}', repo))
  }
}

function main() {
  const { checks } = JSON.parse(readFileSync(EXPECTED, 'utf8'))
  let repo
  try {
    repo = execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8' }).trim()
  } catch {
    // Not drift: nothing was read. Exit 1 would send the reader looking for a changed setting.
    console.log('Could not resolve the repository with `gh repo view`. Is `gh` installed and logged in?')
    process.exit(2)
  }
  const results = audit(checks, makeReader(repo))
  for (const r of results) {
    if (r.error) console.log(`? ${r.name}\n    could not read: ${r.error.split('\n')[0]}`)
    else if (r.problems.length) {
      console.log(`✗ ${r.name}`)
      for (const p of r.problems) console.log(`    ${p.path || '(value)'}: expected ${JSON.stringify(p.expected)}, got ${JSON.stringify(p.actual)}`)
    } else console.log(`✓ ${r.name}`)
  }
  if (results.some((r) => r.error)) {
    console.log('\nSome settings could not be read. They need an admin `gh` login on this repository.')
    process.exit(2)
  }
  if (results.some((r) => r.problems.length)) {
    console.log('\nA setting has drifted. Restore it, or change .github/repo-settings.expected.json in a PR that says why.')
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
