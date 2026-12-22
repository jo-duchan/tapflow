import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { listDir, readListed } from './sourceFiles.mjs'

// A test that starts a RelayServer dials it at 127.0.0.1, never `localhost`.
//
// The bind half of the rule is enforced at run time by `vitest.relayLoopback.ts`, which sees the address a relay
// actually binds. The dial half cannot be: a relay on 127.0.0.1 reached through `localhost` works until another
// local server holds `::1` on that port, and then the connection silently goes there (#1395). So this is a
// **spelling check, and a floor rather than a fence**: it catches a URL or host literal written in the obvious
// way at a dial call, and nothing built by concatenation or held in a variable
// (contributing/test-and-guard-coverage.md §3). `localhost` as data (a Host or Origin header, an expected link,
// a config value) is not a dial and is not matched.
//
// Walked from disk, tests included (`sources()` skips `__tests__` on purpose), so a new helper file is covered
// the moment it exists.

const repoRoot = join(import.meta.dirname, '../..')
const PACKAGES = join(repoRoot, 'packages')
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage', 'public'])

function walk(dir, out = []) {
  for (const e of listDir(dir, { withFileTypes: true })) {
    const path = join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) walk(path, out)
    } else if (/\.[cm]?[jt]sx?$/.test(e.name)) {
      out.push(path)
    }
  }
  return out
}

/** A dial at `localhost`: a URL literal opening a connection or request, or a `host`/`hostname` option. */
export const LOCALHOST_DIAL = new RegExp(
  String.raw`(?:new\s+WebSocket|fetch|request|\.get|\.post|connect)\(\s*[\x60'"](?:wss?|https?)://localhost\b`
  + String.raw`|\bhost(?:name)?\s*:\s*[\x60'"]localhost[\x60'"]`,
)

function relayStartingFiles() {
  return walk(PACKAGES)
    .map((path) => ({ path, text: readListed(path) }))
    .filter((f) => f.text !== null && /new RelayServer\(/.test(f.text))
    .filter((f) => /[\\/](?:__tests__|test-utils)[\\/]|\.test\.[cm]?[jt]sx?$/.test(f.path))
}

describe('a test that starts a RelayServer dials 127.0.0.1', () => {
  it('matches the dial shapes it claims to, and not localhost used as data', () => {
    for (const dial of [
      'new WebSocket(`ws://localhost:${port}`)',
      "fetch('http://localhost:4000/api')",
      'request(`http://localhost:${port}/x`, opts)',
      "http.request({ host: 'localhost', port })",
      "net.connect({ hostname: 'localhost', port })",
    ]) expect(LOCALHOST_DIAL.test(dial), dial).toBe(true)
    for (const data of [
      'new WebSocket(`ws://127.0.0.1:${port}`)',
      "{ Host: `localhost:${port}`, Origin: `http://localhost:${port}` }",
      "expect(href).toBe(`http://localhost:${config.local.port}/invite`)",
      "config.relay.url = 'ws://localhost:4000'",
    ]) expect(LOCALHOST_DIAL.test(data), data).toBe(false)
  })

  it('finds none', () => {
    const files = relayStartingFiles()
    // Measured 2026-12-18: 87 test files start a relay (relay 83, ios-agent 2, android-agent 2). A walk that
    // reaches fewer has stopped seeing them, which would make the next assertion pass about nothing.
    expect(files.length).toBeGreaterThanOrEqual(87)
    const offenders = files.flatMap((f) =>
      f.text.split('\n').flatMap((line, i) => (LOCALHOST_DIAL.test(line) ? [`${f.path.slice(repoRoot.length + 1)}:${i + 1}: ${line.trim()}`] : [])),
    )
    expect(offenders).toEqual([])
  })
})
