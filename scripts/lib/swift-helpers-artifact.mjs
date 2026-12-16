import fs from 'node:fs'
import path from 'node:path'
import { hashFiles } from './artifact-hash.mjs'

/**
 * What ties each committed macOS Swift helper in `packages/ios-agent/bin/` to the source it was built from.
 *
 * The same guard as `nethook-artifact.mjs` and `guest-helper-artifact.mjs`, which explain why the binary's hash is
 * recorded beside the sources' and what the record does not claim. The four helpers had no guard and no build
 * script: their flags lived in AGENTS.md, and editing a `.swift` without rebuilding shipped the old binary behind a
 * green suite, since every test of these paths talks to a fake or compiles the source itself. #1455 met it: a
 * change to comments alone produced a different `screencapture-helper`, and only a hand-run rebuild noticed.
 *
 * One record per helper, so a rebuild of one does not re-record the others. `build-swift-helpers.sh` is a source
 * of every helper: it holds all four's flags, so changing it means rebuilding all four.
 *
 * A contributor can fix a failure here with Xcode's command-line tools alone:
 * `pnpm --filter @tapflowio/ios-agent build:swift-helpers`.
 */
export const AGENT_DIR = 'packages/ios-agent'
export const RECORD = `${AGENT_DIR}/swift-helpers-shipped.json`
export const HELPERS = ['touch-helper', 'keyboard-helper', 'rotation-helper', 'screencapture-helper']
export const BUILD_SCRIPT = 'build-swift-helpers.sh'

/** Relative to the agent directory, in the order hashed. `ScreenCaptureStreamer.helperSourceHash` hashes the same
 *  two files the same way, so its dev build can tell a fresh `bin/` from a stale one; a test holds the two equal. */
export function sourceFiles(name) {
  return [`src/${name}.swift`, BUILD_SCRIPT]
}

function known(name) {
  if (!HELPERS.includes(name)) throw new Error(`swift-helpers guard: unknown helper ${name} (known: ${HELPERS.join(', ')})`)
}

export function collectSources(repo, name) {
  known(name)
  const base = path.join(repo, AGENT_DIR)
  return sourceFiles(name).map((f) => {
    const p = path.join(base, f)
    if (!fs.existsSync(p)) throw new Error(`swift-helpers guard: declared source file is missing: ${AGENT_DIR}/${f}`)
    return p
  })
}

export function helperPath(repo, name) {
  known(name)
  return path.join(repo, AGENT_DIR, 'bin', name)
}

export function computeRecord(repo, name) {
  const sources = collectSources(repo, name)
  const bin = helperPath(repo, name)
  const artifact = fs.existsSync(bin) ? [bin] : []
  const base = path.join(repo, AGENT_DIR)
  return {
    sources: hashFiles(base, sources),
    sourceFileCount: sources.length,
    helper: hashFiles(base, artifact),
    helperBytes: artifact.reduce((n, f) => n + fs.statSync(f).size, 0),
  }
}

export function readRecords(repo) {
  const p = path.join(repo, RECORD)
  if (!fs.existsSync(p)) return null
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}
