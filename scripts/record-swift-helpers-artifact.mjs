#!/usr/bin/env node
// Writes the records that tie the committed Swift helpers in `packages/ios-agent/bin/` to their sources.
// `build-swift-helpers.sh` runs this as its last step for the helpers it built. The refusal below and
// `--after-build` exist for the reasons spelled out in `record-nethook-artifact.mjs`.
//
//   node scripts/record-swift-helpers-artifact.mjs [--after-build] [helper ...]   (no helper: all four)
import fs from 'node:fs'
import path from 'node:path'
import { computeRecord, readRecords, HELPERS, RECORD } from './lib/swift-helpers-artifact.mjs'

const repo = path.resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const afterBuild = args.includes('--after-build')
const names = args.filter((a) => a !== '--after-build')
const targets = names.length > 0 ? names : HELPERS

const records = readRecords(repo) ?? {}
for (const name of targets) {
  const record = computeRecord(repo, name)
  if (record.helperBytes === 0) {
    console.error(`No helper at ${path.join('packages/ios-agent/bin', name)} — build it before recording.`)
    process.exit(1)
  }
  const previous = records[name]
  if (!afterBuild && previous && previous.sources !== record.sources && previous.helper === record.helper) {
    console.error(
      `The ${name} source changed but the binary did not — it has not been rebuilt.\n`
      + `  Run packages/ios-agent/build-swift-helpers.sh ${name}, which rebuilds and records in one step.`,
    )
    process.exit(1)
  }
  records[name] = record
}

// Written in HELPERS order, so a partial re-record does not reorder the file.
const ordered = Object.fromEntries(HELPERS.filter((n) => records[n]).map((n) => [n, records[n]]))
fs.writeFileSync(path.join(repo, RECORD), `${JSON.stringify(ordered, null, 2)}\n`)
console.log(`recorded ${RECORD}: ${targets.join(', ')}`)
