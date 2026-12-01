// The /write-docs reviewer briefs (.claude/skills/write-docs/scripts/translate.mjs `review`). Each lens must get the
// same writing rules, and the KO reader lens must not get the English page: given the EN beside the KO, reviewers
// read for fidelity and passed sentences that kept the English structure (the AI Agent QA section, 2026-11-30).
// A marker that moved must fail loudly instead of slicing the wrong rules.
import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { review } from '../../.claude/skills/write-docs/scripts/translate.mjs'

const PAGE = 'ai-agents'
const DOCS = join(import.meta.dirname, '../../docs')

const RULES = [
  'BEFORE-PRINCIPLES',
  '## 문서 작성 원칙',
  'PLATFORM-RULE',
  '### 용어집',
  '| 개념 | KO 산문 | EN 산문 | 쓰지 않는 표기 |',
  'SENTENCE-RULE',
  '#### 검수 체크리스트 (사람에게 보이기 전에 먼저 거른다)',
  'CHECKLIST-ITEM',
  '## 확인된 동작 및 주의사항',
  'THEME-NOTE',
  '',
].join('\n')

const LENSES = [
  '<!-- usage -->',
  '## common',
  'COMMON-TEXT',
  '## en-reader',
  'EN-READER-TEXT',
  '## ko-reader',
  'KO-READER-TEXT',
  '## ko-meaning',
  'KO-MEANING-TEXT',
  '',
].join('\n')

const CASES = ['<!-- usage -->', '# 사례', 'CASE-TEXT', ''].join('\n')

async function run(lens, rules = RULES, lenses = LENSES, cases = CASES) {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  try {
    const out = join(dir, 'brief.md')
    await review(lens, out, [PAGE], rules, lenses, cases)
    return readFileSync(out, 'utf8')
  } finally {
    rmSync(dir, { recursive: true })
  }
}

const en = readFileSync(join(DOCS, `${PAGE}.md`), 'utf8')
const ko = readFileSync(join(DOCS, `ko/${PAGE}.md`), 'utf8')
const firstH2 = (text) => /^## (.+?)(\s*\{#[^}]+\})?\s*$/m.exec(text)[1]

describe('review', () => {
  it('gives every lens the rules from the writing principles through the checklist, and nothing after', async () => {
    for (const lens of ['en-reader', 'ko-reader', 'ko-meaning']) {
      const out = await run(lens)
      expect(out).toContain('SENTENCE-RULE')
      expect(out).toContain('CHECKLIST-ITEM')
      expect(out).toContain('PLATFORM-RULE')
      expect(out).not.toContain('BEFORE-PRINCIPLES')
      expect(out).not.toContain('THEME-NOTE')
      expect(out).toContain('COMMON-TEXT')
    }
  })

  it('takes only its own lens section', async () => {
    const out = await run('ko-reader')
    expect(out).toContain('KO-READER-TEXT')
    expect(out).not.toContain('EN-READER-TEXT')
    expect(out).not.toContain('KO-MEANING-TEXT')
  })

  it('gives the KO reader lens the KO page and not the English one', async () => {
    const out = await run('ko-reader')
    expect(out).toContain(ko)
    expect(out).not.toContain(en)
  })

  it('gives the meaning lens both pages and the EN reader lens only English', async () => {
    const meaning = await run('ko-meaning')
    expect(meaning).toContain(en)
    expect(meaning).toContain(ko)
    const reader = await run('en-reader')
    expect(reader).toContain(en)
    expect(reader).not.toContain(ko)
  })

  it('adds the translation rules for the KO reader lens only', async () => {
    const koOut = await run('ko-reader')
    expect(koOut).toContain('## 뜻의 강도')
    expect(koOut).toContain('합니다체') // the 문체 section: docs/AGENTS.md does not say it
    expect(await run('ko-meaning')).not.toContain('## 뜻의 강도')
    expect(await run('en-reader')).not.toContain('## 뜻의 강도')
  })

  it('lists the headings of linked pages in the lens language', async () => {
    // Read the one line, not the whole brief: the page body can contain the same words (the KO overview's
    // related list says 플로우를 만드는 방법), which let a mutation that listed English headings pass.
    const line = (out, path) => out.split('\n').find((l) => l.startsWith(`- ${path} — `)) ?? ''
    expect(line(await run('ko-reader'), '/ko/automation')).toContain(firstH2(readFileSync(join(DOCS, 'ko/automation.md'), 'utf8')))
    expect(line(await run('en-reader'), '/automation')).toContain(firstH2(readFileSync(join(DOCS, 'automation.md'), 'utf8')))
  })

  it('gives the linked pages to the reader lenses only, once each across pages', async () => {
    expect(await run('ko-meaning')).not.toContain('## 링크된 페이지')
    // Both pages link the MCP server page; it is listed once.
    const dir = mkdtempSync(join(tmpdir(), 'review-'))
    try {
      const out = join(dir, 'brief.md')
      await review('en-reader', out, [PAGE, 'ai-agents/exploratory-runs'], RULES, LENSES, CASES)
      const lines = readFileSync(out, 'utf8').split('\n').filter((l) => l.startsWith('- /ai-agents/mcp-server — '))
      expect(lines).toHaveLength(1)
    } finally {
      rmSync(dir, { recursive: true })
    }
  })

  it.each(['## 문서 작성 원칙', '#### 검수 체크리스트', '## 확인된 동작 및 주의사항'])('throws when the marker %s is gone', async (mark) => {
    await expect(run('ko-reader', RULES.replace(mark, 'MOVED'))).rejects.toThrow(mark)
  })

  it('throws when the markers are out of order instead of slicing short', async () => {
    const swapped = RULES.replace('#### 검수 체크리스트 (사람에게 보이기 전에 먼저 거른다)\nCHECKLIST-ITEM\n', '').replace('THEME-NOTE', 'THEME-NOTE\n#### 검수 체크리스트\nCHECKLIST-ITEM')
    await expect(run('ko-reader', swapped)).rejects.toThrow('must come in this order')
    // A mention of the end marker in prose before the start must not count as the heading.
    const mention = RULES.replace('BEFORE-PRINCIPLES', 'see `## 확인된 동작 및 주의사항` below')
    expect(await run('ko-reader', mention)).toContain('SENTENCE-RULE')
  })

  it('finds a lens section by its whole heading line', async () => {
    const decoy = LENSES.replace('## common', '### common\nDECOY\n## common')
    expect(await run('ko-reader', RULES, decoy)).not.toContain('DECOY')
  })

  it('gives every lens the cases without their usage comment, and refuses an empty file', async () => {
    // Reviewers judge by the same cases the writer read; each case carries its reason and exceptions.
    for (const lens of ['en-reader', 'ko-reader', 'ko-meaning']) {
      const out = await run(lens)
      expect(out).toContain('CASE-TEXT')
      expect(out).not.toContain('<!-- usage -->')
      expect(out).not.toMatch(/^# 사례$/m)
    }
    await expect(run('en-reader', RULES, LENSES, '<!-- only a comment -->\n')).rejects.toThrow('cases.md is empty')
  })

  it('throws on an unknown lens or a missing lens section', async () => {
    await expect(run('nope')).rejects.toThrow('unknown lens')
    await expect(run('ko-meaning', RULES, LENSES.replace('## ko-meaning', '## other'))).rejects.toThrow('## ko-meaning')
  })
})
