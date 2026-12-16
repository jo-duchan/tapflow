import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { computeRecord, readRecord, collectSources, SOURCE_FILES } from '../lib/emulator-encoder-artifact.mjs'

/**
 * The macOS Swift encoder in `packages/android-agent/bin/` is a committed prebuilt, and npm ships it as it is.
 * The same guard as `swiftHelpersArtifactFresh.test.mjs`; `nethookArtifactFresh.test.mjs` explains each assertion's
 * reason. A failure here needs only Xcode's command-line tools:
 *
 *     pnpm --filter @tapflowio/android-agent build:emulator-encoder
 */
const REPO = path.resolve(import.meta.dirname, '../..')

describe('the shipped emulator encoder matches what it was recorded against', () => {
  it('has a record', () => {
    expect(readRecord(REPO), 'packages/android-agent/emulator-encoder-shipped.json is missing — run build-emulator-encoder.sh').not.toBeNull()
  })

  it('sees its source and the build script', () => {
    // Measured floor: a list that lost an entry would watch less than it says.
    expect(SOURCE_FILES).toHaveLength(2)
    expect(collectSources(REPO)).toHaveLength(2)
  })

  it('still matches the source it was built from', () => {
    expect(
      computeRecord(REPO).sources,
      'src/emulator-encoder.swift or build-emulator-encoder.sh changed since the shipped binary was built.\n'
      + '  Rebuild it: pnpm --filter @tapflowio/android-agent build:emulator-encoder (rebuilds and re-records).',
    ).toBe(readRecord(REPO).sources)
  })

  it('checks the fields it records, so none of them is decoration', () => {
    const now = computeRecord(REPO)
    const recorded = readRecord(REPO)
    expect(now.binaryBytes).toBe(recorded.binaryBytes)
    expect(now.sourceFileCount).toBe(recorded.sourceFileCount)
  })

  it('is the same binary that was recorded', () => {
    expect(computeRecord(REPO).binary, 'bin/emulator-encoder is not the one in the record — rebuild it').toBe(readRecord(REPO).binary)
  })
})
