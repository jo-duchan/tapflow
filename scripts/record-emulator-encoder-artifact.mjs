#!/usr/bin/env node
// Writes the record that ties the committed `packages/android-agent/bin/emulator-encoder` to its sources.
// `build-emulator-encoder.sh` runs this as its last step. The refusal below and `--after-build` exist for the
// reasons spelled out in `record-nethook-artifact.mjs`.
//
//   node scripts/record-emulator-encoder-artifact.mjs [--after-build]
import fs from 'node:fs'
import path from 'node:path'
import { computeRecord, readRecord, RECORD, AGENT_DIR, NAME } from './lib/emulator-encoder-artifact.mjs'

const repo = path.resolve(import.meta.dirname, '..')
const afterBuild = process.argv.slice(2).includes('--after-build')

const record = computeRecord(repo)
if (record.binaryBytes === 0) {
  console.error(`No binary at ${path.join(AGENT_DIR, 'bin', NAME)} — build it before recording.`)
  process.exit(1)
}
const previous = readRecord(repo)
if (!afterBuild && previous && previous.sources !== record.sources && previous.binary === record.binary) {
  console.error(
    `The ${NAME} source changed but the binary did not — it has not been rebuilt.\n`
    + `  Run ${AGENT_DIR}/build-emulator-encoder.sh, which rebuilds and records in one step.`,
  )
  process.exit(1)
}
fs.writeFileSync(path.join(repo, RECORD), `${JSON.stringify(record, null, 2)}\n`)
console.log(`recorded ${RECORD}`)
