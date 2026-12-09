// The /write-docs translation brief (.claude/skills/write-docs/scripts/translate.mjs `brief`): it slices the
// sentence rules and the glossary out of docs/AGENTS.md by marker. A slice that runs long hands the translator
// rules for a different job; a marker that moved must fail loudly instead of slicing the wrong text.
import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brief } from '../../.claude/skills/write-docs/scripts/translate.mjs'

const PAGE = 'get-started/quick-start'

const RULES = [
  'OUTSIDE-BEFORE: 정보 구조',
  '### 문장',
  'RULE-A',
  'RULE-B',
  '#### 보조 본문',
  'HELPER-BODY: 문서 유형과 흐름',
  '### 용어집',
  '| 개념 | KO 산문 | EN 산문 | 쓰지 않는 표기 |',
  '|---|---|---|---|',
  '| relay | 릴레이 | relay | 리레이 |',
  '| device | 기기 | device | 디바이스 |',
  '',
  'AFTER-TABLE',
  '',
].join('\n')

const CASES = ['<!-- usage -->', '# 사례', '## 정보 설계', 'IA-CASE', '## KO 현지화', 'KO-CASE', '## 외부 문서에서 본 판단', 'EXT-CASE', ''].join('\n')

function run(rules, cases = CASES) {
  const dir = mkdtempSync(join(tmpdir(), 'brief-'))
  try {
    const out = join(dir, 'brief.md')
    brief(out, [PAGE], rules, cases)
    return readFileSync(out, 'utf8')
  } finally {
    rmSync(dir, { recursive: true })
  }
}

describe('brief', () => {
  it('takes the sentence rules from "### 문장" up to "#### 보조 본문" and nothing else', () => {
    const out = run(RULES)
    expect(out).toContain('## 문장 원칙 (docs/AGENTS.md)\nRULE-A\nRULE-B')
    expect(out).not.toContain('OUTSIDE-BEFORE')
    expect(out).not.toContain('HELPER-BODY')
  })

  it('takes the whole glossary table and stops at its blank line', () => {
    const out = run(RULES)
    expect(out).toContain('| relay | 릴레이 | relay | 리레이 |\n| device | 기기 | device | 디바이스 |')
    expect(out).not.toContain('AFTER-TABLE')
  })

  it('gives the translator the KO localization cases and no other section of cases.md', () => {
    const out = run(RULES)
    expect(out).toContain('## KO 현지화 사례 (cases.md)\nKO-CASE')
    expect(out).not.toContain('IA-CASE')
    expect(out).not.toContain('EXT-CASE')
    expect(() => run(RULES, CASES.replace('## KO 현지화', '## other'))).toThrow('## KO 현지화')
    // KO as the last section: the slice runs to the end of the file and keeps its last character.
    const last = run(RULES, ['## 정보 설계', 'IA-CASE', '## KO 현지화', 'KO-CASE-LAST'].join('\n'))
    expect(last).toContain('KO-CASE-LAST')
  })

  it('appends the output format for each page and the English source', () => {
    const out = run(RULES)
    expect(out).toContain(`===== ko/${PAGE}.md =====\n(파일 내용)`)
    expect(out).toContain(`===== ${PAGE}.md =====\n`)
  })

  it.each(['### 문장', '#### 보조 본문', '| 개념 | KO 산문'])('throws when the marker %s is gone', (mark) => {
    expect(() => run(RULES.replace(mark, 'RENAMED'))).toThrow(/no longer has/)
  })

  it('throws when "#### 보조 본문" sits above "### 문장"', () => {
    const swapped = ['#### 보조 본문', RULES.replace('#### 보조 본문', '')].join('\n')
    expect(() => run(swapped)).toThrow(/must come after/)
  })

  it('works on the real docs/AGENTS.md', () => {
    const out = run(undefined)
    expect(out).toContain('## 문장 원칙 (docs/AGENTS.md)')
    expect(out).toContain('| 개념 | KO 산문')
  })
})
