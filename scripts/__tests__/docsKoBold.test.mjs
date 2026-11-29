// A Korean particle written straight after bold text that ends in punctuation leaves the bold open.
//
// CommonMark closes `**` only when it is right-flanking. After punctuation (`)`, `.`, `…`, a closing
// backtick) that means it must be followed by whitespace or more punctuation, and a Korean particle is a
// letter: `**Status (optional)**에서` renders the asterisks as text. English never meets this, because
// English puts a space after the bold; Korean attaches the particle. A machine translation of an English
// page produced the case on 2026-11-29, and 14 more were already on the site, none caught by the build.
//
// The fix is `<strong>…</strong>`, which has no flanking rule. Rewording to put a space after the bold
// works too. The scan covers docs/ko prose only (code blocks and inline code are skipped by `proseLines`
// and by stripping backtick spans).
//
// The scan runs per block of adjacent prose lines, not per line: some pages wrap a paragraph, and a line break
// does not close bold, so `**Status\n(optional)**에서` is the same defect split over two lines.
//
// Mutation run by hand before commit: `<strong>Status (optional)</strong>에서` in
// docs/ko/testing/app-center.md put back to `**Status (optional)**에서` → red, naming file and line.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { proseLines } from '../lib/prose-lines.mjs'

const root = join(import.meta.dirname, '../..')
const koDir = join(root, 'docs/ko')

/**
 * Bold content ending in punctuation. "Punctuation" is CommonMark's: any Unicode punctuation or symbol, so
 * full-width `）`, `」`, `。` and the em dash count, not only ASCII.
 */
const ENDS_IN_PUNCT = /[\p{P}\p{S}]$/u

/**
 * True when some bold span closes on punctuation with a Hangul syllable right after. The `**` are paired in
 * order, opener then closer, so the closer of `**설정**` and the opener of a later `(**저장**)` are never read
 * as one span.
 */
function hasUnclosed(text) {
  const parts = text.split('**')
  for (let i = 1; i < parts.length - 1; i += 2) {
    if (ENDS_IN_PUNCT.test(parts[i]) && /^[가-힣]/.test(parts[i + 1])) return true
  }
  return false
}

function pages(dir) {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e)
    return statSync(p).isDirectory() ? pages(p) : p.endsWith('.md') ? [p] : []
  })
}

export function findUnclosedBold(body) {
  // Group adjacent prose lines into blocks; a blank line, a skipped line (code) or a gap ends a block.
  const blocks = []
  let last = -2
  for (const { raw, line, index } of proseLines(body, { skipFrontmatter: true })) {
    if (!line) { last = -2; continue }
    if (index === last + 1) blocks[blocks.length - 1].push(raw)
    else blocks.push([raw])
    last = index
  }
  const hits = []
  for (const block of blocks) {
    // Inline code may hold `**` literally; only bold around it matters, so blank the code's inside.
    // A code span closes on a backtick run of the same length (CommonMark), so ``a`b`` is one span.
    const text = block.join('\n').replace(/(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g, (m, tick, inner) => tick + inner.replace(/[^\n]/g, 'x') + tick)
    if (hasUnclosed(text)) hits.push(block[0].trim())
  }
  return hits
}

describe('Korean bold followed by a particle', () => {
  it('flags bold that ends in punctuation right before Hangul, and nothing else', () => {
    expect(findUnclosedBold('필요하면 **Status (optional)**에서 고릅니다.')).toHaveLength(1)
    expect(findUnclosedBold('**`No route to host`**가 뜹니다.')).toHaveLength(1)
    for (const p of ['）', '」', '。', '—']) expect(findUnclosedBold(`**설명${p}**에서`)).toHaveLength(1)
    expect(findUnclosedBold('**Done**인 빌드')).toEqual([])                    // ends in a letter: closes
    expect(findUnclosedBold('**Status (optional)** 항목에서')).toEqual([])      // space after: closes
    expect(findUnclosedBold('<strong>Status (optional)</strong>에서')).toEqual([])
    expect(findUnclosedBold('```\n**a.**가\n```')).toEqual([])                  // code block
    expect(findUnclosedBold('``**`No route to host`**가``')).toEqual([])       // all inside one code span
    expect(findUnclosedBold('필요하면 **Status\n(optional)**에서 고릅니다.')).toHaveLength(1) // wrapped
    expect(findUnclosedBold('**a.**\n\n가')).toEqual([])                        // blank line between
    expect(findUnclosedBold('**설정**에서(**저장**)')).toEqual([])               // closer then next opener
    expect(findUnclosedBold('**설정**에서 **Status (optional)**을')).toHaveLength(1) // second span
  })

  it('docs/ko has none', () => {
    const files = pages(koDir)
    expect(files.length).toBeGreaterThanOrEqual(28)
    const found = files.flatMap((f) => findUnclosedBold(readFileSync(f, 'utf8')).map((l) => `${relative(koDir, f)}: ${l}`))
    expect(found).toEqual([])
  })
})
