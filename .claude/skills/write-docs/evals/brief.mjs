#!/usr/bin/env node
// Builds the briefs for the harness regression cases, one stage at a time, as the real pipeline runs:
//   node brief.mjs write     <out.md> <harness-dir> <case.md>...   EN only, from the facts
//   node brief.mjs translate <out.md> <harness-dir> <en.md>        EN → KO, the translator's view of the rules
//   node brief.mjs edit-ko   <out.md> <harness-dir> <ko.md>        KO reader review, then the revised KO
//   node brief.mjs meaning   <out.md> <harness-dir> <en.md> <ko.md> EN↔KO meaning check on the edited KO: findings only
//   node brief.mjs fix-ko    <out.md> <harness-dir> <ko.md> <findings.md> Fix the meaning findings, nothing else
//   node brief.mjs facts     <out.md> <cases-dir> <output.md>...    Facts↔EN and facts↔KO drift report (no rewrite)
// <harness-dir> holds AGENTS.md, translate-brief.md, review-brief.md and, if the harness has one, cases.md.
// Use the skill folder plus docs/AGENTS.md for the current harness (see README.md), copies for an old one.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const [mode, out, dir, ...inputs] = process.argv.slice(2)
const MODES = ['write', 'translate', 'edit-ko', 'meaning', 'fix-ko', 'facts']
if (!MODES.includes(mode) || !out || !dir || !inputs.length || (['meaning', 'fix-ko'].includes(mode) && inputs.length !== 2)) {
  console.error(`usage: node brief.mjs ${MODES.join('|')} <out.md> <harness-dir|cases-dir> <input>...`)
  process.exit(2)
}
const read = (f) => readFileSync(join(dir, f), 'utf8').replace(/^<!--[\s\S]*?-->\s*/, '')
const files = inputs.map((f) => `===== ${basename(f)} =====\n` + readFileSync(f, 'utf8').trim())

if (mode === 'facts') {
  // Harness-independent: the same checker reads every output against the case facts, so drift is counted
  // the same way for each harness instead of being left to the maintainer's reading.
  const caseFiles = readdirSync(dir).filter((f) => /^\d\d-.*\.md$/.test(f))
  if (!caseFiles.length || existsSync(join(dir, 'AGENTS.md'))) {
    console.error(`facts takes the cases directory (files like 01-name.md), not a harness directory: ${dir}`)
    process.exit(2)
  }
  const facts = caseFiles
    .sort()
    .map((f) => `===== ${f} =====\n` + readFileSync(join(dir, f), 'utf8').trim())
  const parts = [
    '너는 tapflow 문서의 사실 검증자다. 파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 답하라. 문장이 좋은지는 보지 않는다.',
    '아래 "사실"은 소스와 대조해 확인된 것이다. 결과물마다 EN과 KO를 사실과 맞춰 보고, 뜻이 달라진 곳만 적어라: 사실에 없는 동작·보장·수치가 들어감, 조건이나 한정("~하려고", "지침이 ~하라고 한다", only, by default)이 빠지거나 강해짐, 범주가 바뀜(설정값을 단계의 종류로), 링크 대상이 사실에 없음(KO 링크의 `/ko` 접두는 맞는 것이다). 독자에게 필요 없어 사실 하나를 통째로 뺀 것은 누락으로 적되 심각도를 낮게 둔다.',
    '출력 형식: 결과물 파일과 사례마다 "<파일> / <사례>" 줄, 그 아래 항목마다 "- [EN|KO] 심각도(Critical|Major|Minor) | 인용 | 사실 | 무엇이 달라졌나". 없으면 "- 없음". 그 밖의 설명은 쓰지 마라.',
    '## 사실\n' + facts.join('\n\n'),
    '## 결과물\n' + files.join('\n\n'),
  ]
  writeFileSync(out, parts.join('\n\n') + '\n')
  process.exit(0)
}

const rules = read('AGENTS.md')
const slice = (from, to) => {
  const a = rules.search(from)
  const b = rules.search(to)
  if (a < 0 || b < a) throw new Error(`${dir}/AGENTS.md: no ${from} … ${to} range`)
  return rules.slice(a, b).trim()
}
const principles = slice(/^## 문서 작성 원칙$/m, /^## 확인된 동작 및 주의사항$/m)
const sentences = slice(/^### 문장$/m, /^#### 보조 본문/m)
const glossary = slice(/^\| 개념 \| KO 산문/m, /^- 약어는/m)
const cases = existsSync(join(dir, 'cases.md')) ? read('cases.md').replace(/^# .*\n/, '') : ''
const koCases = (() => {
  const m = /^## KO 현지화$/m.exec(cases)
  // A harness from before cases.md has none, which is fine. One that has cases but lost the heading would
  // silently give the translator no KO cases, as translate.mjs brief() refuses to.
  if (!m && cases.trim()) throw new Error(`${dir}/cases.md has no "## KO 현지화" section`)
  if (!m) return ''
  const rest = cases.slice(m.index)
  const end = rest.slice(1).search(/^## /m)
  return end < 0 ? rest : rest.slice(0, end + 1)
})()
const section = (text, name) => {
  const m = new RegExp(`^## ${name}$`, 'm').exec(text)
  if (!m) return ''
  const rest = text.slice(m.index + m[0].length)
  const end = rest.search(/^## /m)
  return (end < 0 ? rest : rest.slice(0, end)).trim()
}
// The same slice review('ko-reader') in translate.mjs gives the real KO lens, so a change to translate-brief.md
// reaches this stage too.
const translationRules = () => {
  const t = read('translate-brief.md')
  const a = t.search(/^## 뜻의 강도를 그대로 옮긴다/m)
  const b = t.search(/^## 그대로 둘 것/m)
  if (a < 0 || b < a) return ''
  return '## 번역 규칙 (translate-brief.md, 한국어 쪽에서 보이는 것만 기준으로 삼는다)\n' + t.slice(a, b).trim()
}
let parts
if (mode === 'write') {
  parts = [
    '너는 tapflow 사용자 문서의 작성자다. 파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 써라.',
    '사례마다 주어진 사실만으로 그 부분을 영어(EN)로 써라. 사실에 없는 동작, 수치, 보장을 더하지 마라. 문단 수와 H3는 독자를 위해 네가 정한다. 링크는 사실에 적힌 대상만 쓴다. 페이지 제목(H1)은 쓰지 마라.',
    '출력 형식: 사례마다 "===== <사례 파일 이름> =====" 줄, 그 아래 본문. 그 밖의 설명은 쓰지 마라.',
    '## 작성 원칙 (docs/AGENTS.md)\n' + principles,
    cases && '## 사례 (cases.md)\n' + cases.trim(),
    ...files,
  ]
} else if (mode === 'translate') {
  parts = [
    read('translate-brief.md').trim(),
    '## 문장 원칙 (docs/AGENTS.md)\n' + sentences,
    koCases && koCases.replace(/^## KO 현지화$/m, '## KO 현지화 사례 (cases.md)').trim(),
    '## 용어집 (docs/AGENTS.md, KO 산문 열을 쓴다. 쓰지 않는 표기 열은 쓰지 마라)\n' + glossary,
    '## 출력 형식\n입력과 같은 "===== <파일 이름> =====" 줄을 그대로 두고 그 아래에 한국어 본문만 써라. 링크 경로에는 /ko 접두를 붙인다(# 앵커만 있는 링크는 그대로).',
    '## 원문\n' + files.join('\n\n'),
  ]
} else if (mode === 'meaning') {
  // The last check of the real procedure (SKILL.md step 8), as a lens: findings only. Round 3 ran it as a
  // rewrite, and it fixed no meaning change while turning seven reader-edited sentences back into English wording.
  parts = [
    '파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 답하라.',
    section(read('review-brief.md'), 'ko-meaning'),
    cases && '## 사례 (cases.md)\n' + cases.trim(),
    '## 용어집 (docs/AGENTS.md)\n' + glossary,
    '## EN\n' + files[0],
    '## KO\n' + files[1],
  ]
} else if (mode === 'fix-ko') {
  // The writer's side of the meaning check: only what changed meaning is fixed, inside the sentence that is there.
  parts = [
    '너는 tapflow 한국어 문서의 작성자다. 파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 써라.',
    '아래 의미 대조 지적 중 사실, 조건, 보장 범위, 관계가 바뀌었거나 용어집과 다른 표기라고 한 것을 심각도와 관계없이 고쳐라. 그 밖의 지적(표현 차이, 확인만 요청한 것)과 "없음"은 고치지 마라. 심각도는 리뷰어마다 다르게 매긴다("flaky 단계가 없는지 확인"을 사실 검증자는 Major, 의미 대조는 Moderate로 봤다). 고칠 때 EN 표현을 되살리지 말고 빠지거나 바뀐 사실, 조건, 보장 범위를 지금 문장에 녹여라. 지적이 닿지 않은 문장은 한 글자도 바꾸지 마라.',
    '출력 형식: KO 입력과 같은 "===== <파일 이름> =====" 줄을 그대로 두고 그 아래에 본문 전체를 써라. 고칠 것이 없으면 입력을 그대로 써라.',
    '## 문장 원칙 (docs/AGENTS.md)\n' + sentences,
    '## 의미 대조 지적\n' + files[1],
    '## KO\n' + files[0],
  ]
} else {
  const lenses = read('review-brief.md')
  parts = [
    '너는 tapflow 한국어 문서의 리뷰어이자 편집자다. 파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 답하라. 영어 원문은 없다.',
    section(lenses, 'common'),
    section(lenses, 'ko-reader'),
    translationRules(),
    '먼저 리뷰 지침대로 문제를 찾고, 그 지적을 반영해 고친 한국어 본문을 써라. 사실, 조건, 링크, 코드는 바꾸지 마라. 문제없는 문장은 그대로 둬라.',
    '출력 형식: 입력과 같은 "===== <파일 이름> =====" 줄을 그대로 두고 그 아래에 고친 본문만 써라. 지적 목록은 출력하지 마라.',
    '## 작성 원칙 (docs/AGENTS.md)\n' + principles,
    cases && '## 사례 (cases.md)\n' + cases.trim(),
    '## 리뷰할 한국어\n' + files.join('\n\n'),
  ]
}
writeFileSync(out, parts.filter(Boolean).join('\n\n') + '\n')
