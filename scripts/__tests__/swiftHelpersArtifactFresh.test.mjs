import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { computeRecord, readRecords, collectSources, HELPERS } from '../lib/swift-helpers-artifact.mjs'

/**
 * The four macOS Swift helpers in `packages/ios-agent/bin/` are committed prebuilts, and npm ships them as they are.
 * The same guard as `guestHelperArtifactFresh.test.mjs`, once per helper; `nethookArtifactFresh.test.mjs` explains
 * each assertion's reason. A failure here needs only Xcode's command-line tools:
 *
 *     pnpm --filter @tapflowio/ios-agent build:swift-helpers
 */
const REPO = path.resolve(import.meta.dirname, '../..')

// Measured floor: a list that lost an entry would watch less than it says.
const HELPER_COUNT = 4

describe('the shipped Swift helpers match what they were recorded against', () => {
  it('has a record for every helper, and no other', () => {
    const records = readRecords(REPO)
    expect(records, 'packages/ios-agent/swift-helpers-shipped.json is missing — run build-swift-helpers.sh').not.toBeNull()
    expect(HELPERS).toHaveLength(HELPER_COUNT)
    expect(Object.keys(records).sort()).toEqual([...HELPERS].sort())
  })

  describe.each(HELPERS)('%s', (name) => {
    it('sees its source and the build script', () => {
      expect(collectSources(REPO, name)).toHaveLength(2)
    })

    it('still matches the source it was built from', () => {
      expect(
        computeRecord(REPO, name).sources,
        `src/${name}.swift or build-swift-helpers.sh changed since the shipped binary was built.\n`
        + `  Rebuild it: pnpm --filter @tapflowio/ios-agent build:swift-helpers ${name} (rebuilds and re-records;\n`
        + '  with no name it rebuilds all four, which a change to the build script needs).',
      ).toBe(readRecords(REPO)[name].sources)
    })

    it('checks the fields it records, so none of them is decoration', () => {
      const now = computeRecord(REPO, name)
      const recorded = readRecords(REPO)[name]
      expect(now.helperBytes).toBe(recorded.helperBytes)
      expect(now.sourceFileCount).toBe(recorded.sourceFileCount)
    })

    it('is the same binary that was recorded', () => {
      expect(computeRecord(REPO, name).helper, `bin/${name} is not the one in the record — rebuild it`).toBe(readRecords(REPO)[name].helper)
    })
  })
})
