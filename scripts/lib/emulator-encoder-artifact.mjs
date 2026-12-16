import fs from 'node:fs'
import path from 'node:path'
import { hashFiles } from './artifact-hash.mjs'

/**
 * What ties the committed macOS `packages/android-agent/bin/emulator-encoder` to the source it was built from.
 *
 * The same guard as `swift-helpers-artifact.mjs` (the iOS agent's four helpers) and `nethook-artifact.mjs`, which
 * explain why the binary's hash is recorded beside the sources' and what the record does not claim. The encoder had
 * no guard and no build script: its flags lived nowhere, and editing the `.swift` without rebuilding would ship the
 * old binary behind a green suite, since every test of the video path talks to a fake encoder.
 *
 * A contributor can fix a failure here with Xcode's command-line tools alone:
 * `pnpm --filter @tapflowio/android-agent build:emulator-encoder`.
 */
export const AGENT_DIR = 'packages/android-agent'
export const RECORD = `${AGENT_DIR}/emulator-encoder-shipped.json`
export const NAME = 'emulator-encoder'
export const BUILD_SCRIPT = 'build-emulator-encoder.sh'

/** Relative to the agent directory, in the order hashed. */
export const SOURCE_FILES = [`src/${NAME}.swift`, BUILD_SCRIPT]

export function collectSources(repo) {
  const base = path.join(repo, AGENT_DIR)
  // A Swift file the build script compiles but this list does not name would change the binary without moving the
  // hash — the shape `nethook-artifact.mjs` refuses for its #imports. Every `.swift` the script names, at any depth
  // and from any directory, must be declared; one it builds from a variable (`$name.swift`) reads as undeclared and
  // is refused too, since the guard cannot see what it resolves to. The whole script is read, comments included, so
  // a source list kept in a variable and passed to swiftc later is not missed: a false alarm on a comment is loud and
  // names the file, a missed compiler input would ship a stale binary silently.
  const script = fs.readFileSync(path.join(base, BUILD_SCRIPT), 'utf8')
  for (const f of script.match(/[\w./-]+\.swift/g) ?? []) {
    if (!SOURCE_FILES.includes(f)) throw new Error(`emulator-encoder guard: ${BUILD_SCRIPT} names ${f}, which SOURCE_FILES does not declare. The whole script is read, comments included, so that a source list kept in a variable is not missed: declare the file, or reword the comment that names it`)
  }
  return SOURCE_FILES.map((f) => {
    const p = path.join(base, f)
    if (!fs.existsSync(p)) throw new Error(`emulator-encoder guard: declared source file is missing: ${AGENT_DIR}/${f}`)
    return p
  })
}

export function binaryPath(repo) {
  return path.join(repo, AGENT_DIR, 'bin', NAME)
}

export function computeRecord(repo) {
  const sources = collectSources(repo)
  const bin = binaryPath(repo)
  const artifact = fs.existsSync(bin) ? [bin] : []
  const base = path.join(repo, AGENT_DIR)
  return {
    sources: hashFiles(base, sources),
    sourceFileCount: sources.length,
    binary: hashFiles(base, artifact),
    binaryBytes: artifact.reduce((n, f) => n + fs.statSync(f).size, 0),
  }
}

export function readRecord(repo) {
  const p = path.join(repo, RECORD)
  if (!fs.existsSync(p)) return null
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}
