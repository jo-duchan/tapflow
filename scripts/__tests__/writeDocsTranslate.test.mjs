// The /write-docs translation helper (.claude/skills/write-docs/scripts/translate.mjs): what `restore` puts back
// after a translator returns a KO page. It is a helper, not the guard — docsAnchors, docsLocaleParity and
// docsMoves fail on whatever it gets wrong — but each case below cost a review round once, so it is pinned.
//
// The helper reads markdown with VitePress's own markdown-it. A regex version before it was reviewed into a
// new CommonMark edge case on every fix (indented code, fence length, text after a closing fence, a heading
// inside a fence); the last two cases here are those, and the renderer handles them by construction.
//
// Mutations run by hand before commit, each red: block pieces trimmed of their trailing blank lines (the
// identity case and the existing-page case); the new-page id pins dropped (both new-page cases); anchor
// blocks judged by token type instead of source lines (the existing-page case — `<a id="x"></a>` alone on a
// line is a paragraph to markdown-it). For the three anchor cases from Get started: judging a translation anchor
// new by "KO never had its id" (the first two red), placing by the EN twin dropped (the twin case), placing by KO's own id
// dropped (the own-id case). The reorder case: the copied-anchor position ignored when the shape held. The mixed
// block case: an anchor block kept whole when one of its ids is new.
// The two conflict cases: the agreement check removed (each then returns a page with a moved anchor).
// The split-by-a-new-anchor case: copied positions compared without contentAt.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { restore } from '../../.claude/skills/write-docs/scripts/translate.mjs'

const DOCS = join(import.meta.dirname, '../../docs')

/** Sources from in-memory pages: `{ en: {page: text}, enHead: {...}, koHead: {...} }`. */
const mem = ({ en = {}, enHead = en, koHead = {} }) => ({
  enNow: (p) => en[p] ?? '',
  enHead: (p) => enHead[p] ?? '',
  koHead: (p) => koHead[p] ?? '',
})

describe('restore, on the real pages', () => {
  it('gives back every KO page unchanged when fed that page', async () => {
    const pages = []
    const walk = (d) => readdirSync(d).forEach((e) => {
      const p = join(d, e)
      if (statSync(p).isDirectory()) walk(p)
      else if (e.endsWith('.md')) pages.push(relative(join(DOCS, 'ko'), p).replace(/\.md$/, ''))
    })
    walk(join(DOCS, 'ko'))
    expect(pages.length).toBeGreaterThanOrEqual(50)
    const src = {
      enNow: (p) => { try { return readFileSync(join(DOCS, `${p}.md`), 'utf8') } catch { return '' } },
      enHead: (p) => { try { return readFileSync(join(DOCS, `${p}.md`), 'utf8') } catch { return '' } },
      koHead: (p) => { try { return readFileSync(join(DOCS, 'ko', `${p}.md`), 'utf8') } catch { return '' } },
    }
    const changed = []
    for (const p of pages) {
      const ko = src.koHead(p)
      if ((await restore(ko, p, src)) !== ko) changed.push(p)
    }
    expect(changed).toEqual([])
  }, 60000)
})

describe('restore, a new page', () => {
  const en = { 'zz/page': '# New\n\n## Configuration\n\n```md\n## Example\n```\n\n## Settings\n\nSee [below](#settings).\n\n## Kept {#kept}\n' }

  it('gives each heading the EN id, skips a heading inside a fence, and keeps two alike apart', async () => {
    const ko = '# 새\n\n## 설정\n\n```md\n## Example\n```\n\n## 설정\n\n[아래](#settings)를 보세요.\n\n## 유지 {#kept}\n'
    expect(await restore(ko, 'zz/page', mem({ en }))).toBe(
      '# 새\n\n## 설정 {#configuration}\n\n```md\n## Example\n```\n\n## 설정 {#settings}\n\n[아래](#settings)를 보세요.\n\n## 유지 {#kept}\n')
  })

  it('does not take indented code or a fence line with text after it as a fence boundary', async () => {
    const enPage = { 'zz/fence': '# F\n\n    ```\n\n## Setup\n\n```markdown\n```python\n## Example\n```\n\n## Next\n' }
    const ko = '# F\n\n    ```\n\n## 설정\n\n```markdown\n```python\n## Example\n```\n\n## 다음\n'
    expect(await restore(ko, 'zz/fence', mem({ en: enPage }))).toBe(
      '# F\n\n    ```\n\n## 설정 {#setup}\n\n```markdown\n```python\n## Example\n```\n\n## 다음 {#next}\n')
  })
})

describe('restore, an existing page', () => {
  const en = { 'zz/page': '# P\n\n## Why tapflow\n\nIntro.\n\n## Setup {#setup}\n\nBody.\n\n## Old wording\n\nMore.\n' }
  const koHead = {
    'zz/page': '# P\n\n## tapflow를 쓰는 이유 {#왜-tapflow인가요}\n\n소개.\n\n<a id="legacy"></a>\n\n## 설정 {#setup}\n\n본문.\n\n## 예전 문구\n\n더.\n\n<!-- moved -->\n<div class="moved-anchors" hidden>\n<a id="gone" data-moved-to="/elsewhere#gone"></a>\n</div>\n',
  }

  it('puts back an explicit KO id, an <a id> block, the old slug of a reworded heading, and the moved block', async () => {
    const translated = '# P\n\n## tapflow를 쓰는 이유\n\n소개.\n\n## 설정 {#setup}\n\n본문.\n\n## 새 문구\n\n더.\n'
    expect(await restore(translated, 'zz/page', mem({ en, koHead }))).toBe(
      '# P\n\n## tapflow를 쓰는 이유 {#왜-tapflow인가요}\n\n소개.\n\n<a id="legacy"></a>\n\n## 설정 {#setup}\n\n본문.\n\n## 새 문구 {#예전-문구}\n\n더.\n\n<!-- moved -->\n<div class="moved-anchors" hidden>\n<a id="gone" data-moved-to="/elsewhere#gone"></a>\n</div>\n')
  })

  it('does not swap fragments when Korean word order reverses two links', async () => {
    const enR = { 'zz/r': '# R\n\n## A\n\n## B\n\nSee [A](#a) and [B](#b).\n' }
    const koR = { 'zz/r': '# R\n\n## 가\n\n## 나\n\n[나](#나)와 [가](#가)를 보세요.\n' }
    const translated = '# R\n\n## 가\n\n## 나\n\n[나](#b)와 [가](#a)를 보세요.\n'
    expect(await restore(translated, 'zz/r', mem({ en: enR, koHead: koR }))).toContain('[나](#나)와 [가](#가)')
  })

  it('places a KO <a id> block by the heading after it when EN gained a paragraph, and keeps an anchor EN gained', async () => {
    const enHead = { 'zz/g': '# G\n\n## Intro\n\nOne.\n\n## Setup\n\nBody.\n' }
    const enNow = { 'zz/g': '# G\n\n## Intro\n\nOne.\n\nTwo.\n\n<a id="new-one"></a>\n\n## Setup\n\nBody.\n' }
    const koHead = { 'zz/g': '# G\n\n## 소개\n\n하나.\n\n<a id="old"></a>\n\n## 설정\n\n본문.\n' }
    const translated = '# G\n\n## 소개\n\n하나.\n\n둘.\n\n<a id="new-one"></a>\n\n## 설정\n\n본문.\n'
    expect(await restore(translated, 'zz/g', mem({ en: enNow, enHead, koHead }))).toBe(
      '# G\n\n## 소개\n\n하나.\n\n둘.\n\n<a id="new-one"></a>\n\n<a id="old"></a>\n\n## 설정\n\n본문.\n')
  })

  // Get started (2026-12): the translator sees only EN, so it copied EN's legacy ids where KO has its own. Both
  // runs stopped on "anchors differ", and the anchors then went before the next heading instead of their paragraph.
  const enQ = '# Q\n\n## Sign in\n\nOne.\n\n<a id="_2-sign-in"></a>\n\nTwo.\n\n## Next\n\nN.\n'
  const koQ = '# Q\n\n## 로그인 {#sign-in}\n\n하나.\n\n<a id="_2-로그인"></a>\n\n둘.\n\n## 다음 {#next}\n\n엔.\n'

  it('drops an EN anchor the translator copied when KO has its own there', async () => {
    const translated = koQ.replace('_2-로그인', '_2-sign-in')
    expect(await restore(translated, 'zz/q', mem({ en: { 'zz/q': enQ }, koHead: { 'zz/q': koQ } }))).toBe(koQ)
  })

  it('puts a KO anchor where the translator copied its EN twin when EN gained a paragraph', async () => {
    const enNow = { 'zz/q': enQ.replace('One.', 'Zero.\n\nOne.') }
    const translated = koQ.replace('하나.', '영.\n\n하나.').replace('_2-로그인', '_2-sign-in')
    expect(await restore(translated, 'zz/q', mem({ en: enNow, enHead: { 'zz/q': enQ }, koHead: { 'zz/q': koQ } }))).toBe(
      koQ.replace('하나.', '영.\n\n하나.'))
  })

  it('puts a KO anchor where the translation carries its own id when EN gained a paragraph', async () => {
    const enNow = { 'zz/q': enQ.replace('One.', 'Zero.\n\nOne.') }
    const translated = koQ.replace('하나.', '영.\n\n하나.')
    expect(await restore(translated, 'zz/q', mem({ en: enNow, enHead: { 'zz/q': enQ }, koHead: { 'zz/q': koQ } }))).toBe(translated)
  })

  it('follows the copied EN anchor when EN reorders paragraphs inside a section', async () => {
    const enHead = { 'zz/o': '# O\n\n## S\n\nA.\n\n<a id="e"></a>\n\nB.\n\nC.\n\n## N\n\nN.\n' }
    const enNow = { 'zz/o': '# O\n\n## S\n\nA.\n\nC.\n\n<a id="e"></a>\n\nB.\n\n## N\n\nN.\n' }
    const koHead = { 'zz/o': '# O\n\n## 에스 {#s}\n\n가.\n\n<a id="_k"></a>\n\n나.\n\n다.\n\n## 엔 {#n}\n\n엔.\n' }
    const translated = '# O\n\n## 에스 {#s}\n\n가.\n\n다.\n\n<a id="e"></a>\n\n나.\n\n## 엔 {#n}\n\n엔.\n'
    expect(await restore(translated, 'zz/o', mem({ en: enNow, enHead, koHead }))).toBe(translated.replace('"e"', '"_k"'))
  })

  it('stops when KO and EN anchors swapped places', async () => {
    const enHead = { 'zz/w': '# W\n\n## S\n\n<a id="a"></a>\n\nA.\n\n<a id="b"></a>\n\nB.\n' }
    const enNow = { 'zz/w': '# W\n\n## S\n\nZ.\n\n<a id="a"></a>\n\nA.\n\n<a id="b"></a>\n\nB.\n' }
    const koHead = { 'zz/w': '# W\n\n## 에스 {#s}\n\n<a id="b"></a>\n\n가.\n\n<a id="a"></a>\n\n나.\n' }
    const translated = '# W\n\n## 에스 {#s}\n\n제트.\n\n<a id="a"></a>\n\n가.\n\n<a id="b"></a>\n\n나.\n'
    await expect(restore(translated, 'zz/w', mem({ en: enNow, enHead, koHead }))).rejects.toThrow(/in different places/)
  })

  it('keeps two KO anchors together when a new EN anchor sits between their copies', async () => {
    const enHead = { 'zz/u': '# U\n\n## S\n\n<a id="x"></a>\n<a id="y"></a>\n\nA.\n' }
    const enNow = { 'zz/u': '# U\n\n## S\n\nZ.\n\n<a id="x"></a>\n\n<a id="new"></a>\n\n<a id="y"></a>\n\nA.\n' }
    const koHead = { 'zz/u': '# U\n\n## 에스 {#s}\n\n<a id="_x"></a>\n<a id="_y"></a>\n\n가.\n' }
    const translated = '# U\n\n## 에스 {#s}\n\n제트.\n\n<a id="x"></a>\n\n<a id="new"></a>\n\n<a id="y"></a>\n\n가.\n'
    expect(await restore(translated, 'zz/u', mem({ en: enNow, enHead, koHead }))).toBe(
      '# U\n\n## 에스 {#s}\n\n제트.\n\n<a id="new"></a>\n\n<a id="_x"></a>\n<a id="_y"></a>\n\n가.\n')
  })

  it('stops when the anchors of one KO block end up in different places', async () => {
    const enHead = { 'zz/v': '# V\n\n## S\n\n<a id="x"></a>\n<a id="y"></a>\n\nA.\n\nB.\n' }
    const enNow = { 'zz/v': '# V\n\n## S\n\n<a id="y"></a>\n\nA.\n\n<a id="x"></a>\n\nB.\n' }
    const koHead = { 'zz/v': '# V\n\n## 에스 {#s}\n\n<a id="x"></a>\n<a id="y"></a>\n\n가.\n\n나.\n' }
    const translated = '# V\n\n## 에스 {#s}\n\n<a id="y"></a>\n\n가.\n\n<a id="x"></a>\n\n나.\n'
    await expect(restore(translated, 'zz/v', mem({ en: enNow, enHead, koHead }))).rejects.toThrow(/in different places/)
  })

  it('keeps only the new id of an anchor block EN extended under a legacy anchor', async () => {
    const enHead = { 'zz/x': '# X\n\n## S\n\nA.\n\n<a id="old"></a>\n\nB.\n' }
    const enNow = { 'zz/x': '# X\n\n## S\n\nA.\n\nA2.\n\n<a id="old"></a>\n<a id="new"></a>\n\nB.\n' }
    const koHead = { 'zz/x': '# X\n\n## 에스 {#s}\n\n가.\n\n<a id="_k"></a>\n\n나.\n' }
    const translated = '# X\n\n## 에스 {#s}\n\n가.\n\n가2.\n\n<a id="old"></a>\n<a id="new"></a>\n\n나.\n'
    expect(await restore(translated, 'zz/x', mem({ en: enNow, enHead, koHead }))).toBe(
      '# X\n\n## 에스 {#s}\n\n가.\n\n가2.\n\n<a id="new"></a>\n\n<a id="_k"></a>\n\n나.\n')
  })

  it('keeps a moved-anchors block EN gained, and leaves blank lines inside code alone on a new page', async () => {
    const enHead = { 'zz/m': '# M\n\n## Setup\n\nBody.\n' }
    const enNow = { 'zz/m': '# M\n\n## Setup\n\nBody.\n\n<div class="moved-anchors" hidden>\n<a id="x" data-moved-to="/y#x"></a>\n</div>\n' }
    const koHead = { 'zz/m': '# M\n\n## 설정 {#setup}\n\n본문.\n' }
    const moved = '<div class="moved-anchors" hidden>\n<a id="x" data-moved-to="/y#x"></a>\n</div>\n'
    expect(await restore(`# M\n\n## 설정 {#setup}\n\n본문.\n\n${moved}`, 'zz/m', mem({ en: enNow, enHead, koHead }))).toContain(moved)
    const code = '# C\n\n```txt\na\n\n\nb\n```\n'
    expect(await restore(code, 'zz/c', mem({ en: { 'zz/c': code } }))).toBe(code)
  })

  it('moves a KO <a id> with its section when EN reorders sections without changing the block count', async () => {
    const enHead = { 'zz/o': '# O\n\n## A\n\na.\n\n## B\n\nb.\n' }
    const enNow = { 'zz/o': '# O\n\n## B\n\nb.\n\n## A\n\na.\n' }
    const koHead = { 'zz/o': '# O\n\n## 가\n\n가.\n\n<a id="old-b"></a>\n\n## 나\n\n나.\n' }
    const translated = '# O\n\n## 나\n\n나.\n\n## 가\n\n가.\n'
    expect(await restore(translated, 'zz/o', mem({ en: enNow, enHead, koHead }))).toBe('# O\n\n<a id="old-b"></a>\n\n## 나\n\n나.\n\n## 가\n\n가.\n')
  })

  it('gives a section KO never had the EN id', async () => {
    const enHead = { 'zz/s': '# S\n\n## Intro\n\nx.\n' }
    const enNow = { 'zz/s': '# S\n\n## Intro\n\nx. See [settings](#settings).\n\n## Settings\n\ny.\n' }
    const koHead = { 'zz/s': '# S\n\n## 소개\n\nx.\n' }
    const out = await restore('# S\n\n## 소개\n\nx. [설정](#settings)을 보세요.\n\n## 설정\n\ny.\n', 'zz/s', mem({ en: enNow, enHead, koHead }))
    expect(out).toContain('## 설정 {#settings}')
    expect(out).toContain('[설정](#settings)')
  })

  it('warns instead of merging when EN changed its moved-anchors block', async () => {
    const block = (to) => `<div class="moved-anchors" hidden>\n<a id="x" data-moved-to="${to}"></a>\n</div>\n`
    const enHead = { 'zz/w': `# W\n\n## Setup\n\nBody.\n\n${block('/old#x')}` }
    const enNow = { 'zz/w': `# W\n\n## Setup\n\nBody.\n\n${block('/new#x')}` }
    const koHead = { 'zz/w': `# W\n\n## 설정 {#setup}\n\n본문.\n\n${block('/ko/old#x')}` }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const out = await restore(`# W\n\n## 설정 {#setup}\n\n본문.\n\n${block('/new#x')}`, 'zz/w', mem({ en: enNow, enHead, koHead }))
      expect(out).toContain(block('/ko/old#x'))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('moved-anchors block changed in EN'))
    } finally {
      warn.mockRestore()
    }
  })

  it('leaves links and bold inside inline code alone', async () => {
    const enI = { 'zz/i': '# I\n\nWrite `[x](/reference/configuration)` or `**a.**`.\n' }
    const ko = '# I\n\n`[x](/reference/configuration)` 또는 `**a.**는`처럼 씁니다.\n'
    expect(await restore(ko, 'zz/i', mem({ en: enI, koHead: { 'zz/i': ko } }))).toBe(ko)
  })

  it('rewrites site links and bold before a particle, and leaves external links and code alone', async () => {
    const enL = { 'zz/l': '# L\n\nSee [A](/zz/page#old-wording) and [B](https://example.com).\n\n```sh\n[x](/zz/page)\n```\n' }
    const translated = '# L\n\n[A](/ko/zz/page#old-wording)와 [B](https://example.com)를 보세요. **Status (optional)**에서.\n\n```sh\n[x](/zz/page)\n```\n'
    const out = await restore(translated, 'zz/l', mem({ en: { ...en, ...enL }, koHead: { ...koHead, 'zz/l': '# L\n\n옛.\n\n```sh\n[x](/zz/page)\n```\n' } }))
    expect(out).toContain('[A](/ko/zz/page#예전-문구)')
    expect(out).toContain('[B](https://example.com)')
    expect(out).toContain('<strong>Status (optional)</strong>에서')
    expect(out).toContain('```sh\n[x](/zz/page)\n```')
  })
})
