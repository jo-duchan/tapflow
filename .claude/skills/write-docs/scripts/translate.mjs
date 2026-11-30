#!/usr/bin/env node
// EN -> KO translation helper for /write-docs (English is the source; docs/AGENTS.md).
//
//   node translate.mjs brief <out.md> <page>...   a self-contained brief: translate-brief.md beside this folder,
//                                                 the sentence rules and glossary from docs/AGENTS.md, the KO
//                                                 page titles for link text, the output format and the EN pages.
//   node translate.mjs apply <translated.md>      write the KO pages, then put back what the translator must not
//                                                 change, from the KO pages at git HEAD: link targets (KO
//                                                 fragments included), <a id> blocks, the hidden moved-anchors
//                                                 block, heading ids, and <strong> for bold before a particle.
//
// <page> is a docs path without extension under docs/, e.g. get-started/quick-start.
//
// Markdown is read with VitePress's own markdown-it and config.ts's `markdown` block, the renderer the site
// and the docs tests use. An earlier version found headings and code fences with line regexes; review kept
// finding CommonMark cases it got wrong (indented code, fence length, text after a closing fence), one per
// fix. Token line maps and the renderer's own heading ids end that class. Whatever this helper still gets
// wrong, `pnpm test:scripts` (docsAnchors, docsLocaleParity, docsMoves) fails on; it is a helper, not the guard.
//
// Translate with Codex (maintainers; default gpt-6.1-terra) or by hand. Run Codex outside the repo, read-only,
// with the model named:
//   codex exec -m gpt-6.1-terra -s read-only --skip-git-repo-check --ephemeral -C <empty dir> -o <out> - < brief
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
export const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: HERE, encoding: 'utf8' }).trim()
const DOCS = join(ROOT, 'docs')
const TEMPLATE = join(HERE, '..', 'translate-brief.md')

let mdPromise
/** VitePress's markdown-it with the site's config (loaded the way VitePress loads it, so config.ts's TS is fine). */
export function renderer() {
  mdPromise ??= (async () => {
    const vp = await import(pathToFileURL(createRequire(join(DOCS, 'package.json')).resolve('vitepress')).href)
    const cfg = await vp.resolveConfig(DOCS, 'build', 'production')
    return vp.createMarkdownRenderer(cfg.srcDir, cfg.markdown, cfg.site.base, cfg.logger)
  })()
  return mdPromise
}

const git = (rel) => {
  try {
    return execFileSync('git', ['show', `HEAD:docs/${rel}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}
const readOr = (rel) => (existsSync(join(DOCS, rel)) ? readFileSync(join(DOCS, rel), 'utf8') : '')

/** Where `restore` reads the other versions of a page. Tests pass their own. */
export const repoSources = {
  enNow: (page) => readOr(`${page}.md`),
  enHead: (page) => git(`${page}.md`),
  koHead: (page) => git(`ko/${page}.md`),
}

/** `{ fm, body }`: frontmatter (with its fences and trailing newline) kept apart from the markdown body. */
function splitFrontmatter(text) {
  const m = /^---\n[\s\S]*?\n---\n/.exec(text)
  return m ? { fm: m[0], body: text.slice(m[0].length) } : { fm: '', body: text }
}

/** Parsed body: H2–H6 headings as `{ line, id, explicit }`, top-level blocks as `{ start, end, type, html }`, code lines. */
async function parse(text, relPath = 'x.md') {
  const md = await renderer()
  const { body } = splitFrontmatter(text)
  const lines = body.split('\n')
  const tokens = md.parse(body, { path: join(DOCS, relPath), relativePath: relPath, cleanUrls: true })
  const headings = []
  const blocks = []
  const code = new Set()
  for (const t of tokens) {
    if (t.type === 'heading_open' && t.tag !== 'h1' && t.map) {
      const line = t.map[0]
      headings.push({ line, id: t.attrGet('id') ?? '', explicit: /\{#[^}]+\}\s*$/.test(lines[line]) })
    }
    if ((t.type === 'fence' || t.type === 'code_block') && t.map) {
      for (let i = t.map[0]; i < t.map[1]; i++) code.add(i)
    }
    // One block per start line: some plugins emit a second level-0 token at the same line (seen on <VideoPlayer>).
    if (t.level === 0 && t.nesting !== -1 && t.map && blocks.at(-1)?.start !== t.map[0]) {
      blocks.push({ start: t.map[0], type: t.type, html: t.type === 'html_block' ? t.content : '' })
    }
  }
  // A block runs to the next block's start, not to its token's map end: a container's map stops before its
  // closing `:::`, which would otherwise be dropped. Trailing blank lines are trimmed when the block is sliced.
  blocks.forEach((b, i) => { b.end = i + 1 < blocks.length ? blocks[i + 1].start : lines.length })
  return { lines, headings, blocks, code }
}

// Judged on the source lines: `<a id="x"></a>` alone on a line is a paragraph to markdown-it (an open tag
// followed by more than whitespace does not start an HTML block), not an html_block.
const isAnchorBlock = (p, b) => p.lines.slice(b.start, b.end).filter((l) => l.trim()).every((l) => /^<a id="[^"]*"><\/a>$/.test(l.trim()))
const isMovedBlock = (b) => b.type === 'html_block' && /<div class="moved-anchors" hidden>/.test(b.html)
const isComment = (b) => b.type === 'html_block' && /^\s*<!--[\s\S]*-->\s*$/.test(b.html)

const LINK = /\]\(([^)\s]+)\)/g
// A code span: a backtick run closed by a run of the same length (CommonMark).
const CODE_SPAN = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g
const spansOf = (l) => [...l.matchAll(CODE_SPAN)].map((m) => [m.index, m.index + m[0].length])
const inside = (spans, i) => spans.some(([a, b]) => i >= a && i < b)

/**
 * An EN link target as the KO page writes it: `/ko` on site paths, and a fragment moved to the KO heading id.
 * `landed` says the fragment is known to exist on the KO page (or there is none).
 */
async function koLink(target, page, src) {
  if (!target.startsWith('/') && !target.startsWith('#')) return { href: target, landed: true } // external, mailto, relative file
  const hash = target.indexOf('#')
  let path = hash === -1 ? target : target.slice(0, hash)
  let frag = hash === -1 ? '' : target.slice(hash + 1)
  const of = path ? path.replace(/^\/ko(?=\/)/, '').replace(/^\//, '').replace(/\/$/, '') || 'index' : page
  if (path) path = path.startsWith('/ko/') || path === '/ko' ? path : `/ko${path}`
  if (frag) {
    // Both sides at HEAD and paired by position, so a heading reordered in the EN being translated cannot shift it.
    const e = (await parse(src.enHead(of), `${of}.md`)).headings.map((h) => h.id)
    const k = (await parse(src.koHead(of), `ko/${of}.md`)).headings.map((h) => h.id)
    if (e.includes(frag) && !k.includes(frag) && e.length === k.length) frag = k[e.indexOf(frag)]
    const landed = k.includes(frag) || src.koHead(of).includes(`id="${frag}"`)
    return { href: `${path}#${frag}`, landed }
  }
  return { href: path, landed: true }
}

/**
 * Rewrite links and bold on non-code lines of the body, outside inline code spans. Not reference-style links,
 * link titles or angle-bracket links: the docs use none of these (checked 2026-11-29).
 */
async function fixInline(text, page, src, old) {
  const { fm, body } = splitFrontmatter(text)
  const { lines, code } = await parse(text, `ko/${page}.md`)
  // Pairs the page already had (EN at HEAD with KO at HEAD, same count, same path): only a fallback for a fragment
  // the heading lookup cannot place. Korean word order can reverse two links in a sentence, and pairing by
  // position would then swap their fragments, with both ids existing and nothing to notice.
  const el = [...src.enHead(page).matchAll(LINK)].map((m) => m[1])
  const kl = [...old.matchAll(LINK)].map((m) => m[1])
  const known = new Map()
  if (el.length === kl.length) el.forEach((e, i) => { if (kl[i].replace(/^\/ko(?=\/)/, '').split('#')[0] === e.split('#')[0]) known.set(e, kl[i]) })
  const out = []
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i]
    if (!code.has(i)) {
      const parts = []
      let last = 0
      const spans = spansOf(l)
      for (const m of l.matchAll(LINK)) {
        if (inside(spans, m.index)) continue
        const en = m[1].replace(/^\/ko(?=\/)/, '') // the translator was told to add /ko; look up by the EN form
        const r = await koLink(en, page, src)
        parts.push(l.slice(last, m.index), `](${r.landed ? r.href : (known.get(en) ?? r.href)})`)
        last = m.index + m[0].length
      }
      l = parts.join('') + l.slice(last)
      // Bold ending in punctuation right before Hangul never closes (docsKoBold); write it as <strong>.
      const after = spansOf(l)
      l = l.replace(/\*\*([^*\n]*?[\p{P}\p{S}])\*\*(?=[가-힣])/gu, (all, inner, at) => (inside(after, at) ? all : `<strong>${inner}</strong>`))
    }
    out.push(l)
  }
  return fm + out.join('\n')
}

/** `text` with `{#id}` appended to body lines, by line number. (A closing `##` sequence or a Setext heading would
 *  keep its marker before the id; the docs use neither.) */
function withIds(text, pins) {
  const { fm, body } = splitFrontmatter(text)
  const lines = body.split('\n')
  for (const [line, id] of pins) lines[line] = `${lines[line]} {#${id}}`
  return fm + lines.join('\n')
}

/** The translated page with everything the translator must not change put back. `old` is KO at HEAD ('' if new). */
export async function restore(translated, page, src = repoSources) {
  const old = src.koHead(page)
  let text = await fixInline(translated, page, src, old)
  const enNow = (await parse(src.enNow(page), `${page}.md`)).headings

  if (!old) {
    // A new page: nothing to restore from. Keep its own <a id>s (apply checks them against EN), and give each
    // heading without an id the EN one, so `#setup` still lands once `## Setup` reads `## 설정`.
    const nh = (await parse(text, `ko/${page}.md`)).headings
    if (nh.length !== enNow.length) throw new Error(`${page}: ${nh.length} headings translated vs ${enNow.length} in EN`)
    return withIds(text, nh.flatMap((h, i) => (!h.explicit && h.id !== enNow[i].id ? [[h.line, enNow[i].id]] : [])))
  }

  // <a id> blocks go back before the same content block they preceded in KO; the moved-anchors block (and the
  // comment above it) is taken from KO whole, at the end.
  const o = await parse(old, `ko/${page}.md`)
  const n = await parse(text, `ko/${page}.md`)
  const enOld = (await parse(src.enHead(page), `${page}.md`)).headings
  if (enOld.length !== o.headings.length) throw new Error(`${page}: EN and KO at HEAD have different heading counts`)
  if (n.headings.length !== enNow.length) throw new Error(`${page}: ${n.headings.length} headings translated vs ${enNow.length} in EN`)
  // A piece keeps the blank lines after it, so joining pieces with '\n' gives back the spacing as written
  // (a list right under a paragraph stays right under it; a page fed back unchanged comes out byte for byte).
  const slice = (p, b) => p.lines.slice(b.start, b.end).join('\n')
  const special = (bs) => new Set(bs.flatMap((b, i) => (isMovedBlock(b) ? (i > 0 && isComment(bs[i - 1]) ? [i - 1, i] : [i]) : [])))
  const oSpecial = special(o.blocks)
  const nSpecial = special(n.blocks)
  const before = new Map()
  let k = 0
  o.blocks.forEach((b, i) => {
    if (oSpecial.has(i)) return
    if (isAnchorBlock(o, b)) before.set(k, [...(before.get(k) ?? []), slice(o, b)])
    else k++
  })
  // The translation's own <a id> blocks are dropped in favour of KO's, except ones whose id KO never had: those
  // came with a change to EN and stay where the translator put them.
  const oIds = new Set([...old.matchAll(/<a id="([^"]+)"/g)].map((m) => m[1]))
  const isNewAnchor = (b) => [...slice(n, b).matchAll(/<a id="([^"]+)"/g)].some((m) => !oIds.has(m[1]))
  const kept = n.blocks.filter((b, i) => !nSpecial.has(i) && (!isAnchorBlock(n, b) || isNewAnchor(b)))
  const content = kept.map((b) => slice(n, b))
  let place = before
  // Position k means the same block only if the page kept its shape: same block count and EN headings in the
  // same order. Otherwise (blocks gained or lost, sections reordered) each anchor is placed by section.
  const sameShape = content.length === k && enOld.map((h) => h.id).join('\n') === enNow.map((h) => h.id).join('\n')
  if (before.size && !sameShape) {
    // The page changed shape, so position k no longer means the same block. Put each KO anchor before
    // the heading that followed it at HEAD, found again through EN (KO heading j -> EN id at HEAD -> EN now -> the
    // translated heading at that index); one with no heading after it goes to the end.
    place = new Map()
    let kk = 0
    o.blocks.forEach((b, i) => {
      if (oSpecial.has(i)) return
      if (!isAnchorBlock(o, b)) { kk++; return }
      const j = o.headings.findIndex((h) => h.line >= b.end)
      const at = j === -1 ? -1 : enNow.findIndex((e) => e.id === enOld[j].id)
      const idx = at === -1 ? content.length : kept.findIndex((c) => c.start === n.headings[at].line)
      if (j !== -1 && (at === -1 || idx === -1)) throw new Error(`${page}: cannot place an <a id> block of KO line ${b.start + 1}: the heading after it is gone from EN`)
      place.set(idx, [...(place.get(idx) ?? []), slice(o, b)])
    })
  }
  const out = []
  content.forEach((c, i) => out.push(...(place.get(i) ?? []), c))
  out.push(...(place.get(content.length) ?? []))
  // The comment and the block it annotates sit on adjacent lines; take them as one span, as written. KO's, or the
  // translation's when KO has none yet (a block EN just gained).
  const span = (p, set) => { const sp = [...set].sort((a, b) => a - b); return sp.length ? [slice(p, { start: p.blocks[sp[0]].start, end: p.blocks[sp.at(-1)].end })] : [] }
  const tail = oSpecial.size ? span(o, oSpecial) : span(n, nSpecial)
  // KO's block has KO paths and KO ids, so an EN change to its block (a section moved again) cannot be merged
  // mechanically. Keep KO's and say so; /write-docs §4 has the by-hand procedure.
  if (oSpecial.size) {
    const movedOf = async (t, rel) => { const q = await parse(t, rel); return span(q, special(q.blocks)).join('') }
    if ((await movedOf(src.enHead(page), `${page}.md`)) !== (await movedOf(src.enNow(page), `${page}.md`))) {
      console.warn(`${page}: the moved-anchors block changed in EN since HEAD; KO keeps its old block. Update it by hand (/write-docs §4).`)
    }
  }
  const { fm, body } = splitFrontmatter(text)
  if (body.trim()) {
    const first = n.blocks[0]?.start ?? 0
    const lead = first > 0 ? n.lines.slice(0, first).join('\n') + '\n' : ''
    const joined = [...out, ...tail].join('\n')
    text = fm + lead + (joined.endsWith('\n') ? joined : `${joined}\n`)
  }

  // Heading ids: a translated heading without `{#id}` keeps the id KO had at HEAD for the same section (its
  // explicit id or its Korean slug), so KO links keep landing. Sections are matched through EN: current EN
  // heading i -> same id in EN at HEAD -> KO heading at that position at HEAD.
  const nh = (await parse(text, `ko/${page}.md`)).headings
  const pins = []
  nh.forEach((h, i) => {
    if (h.explicit) return
    const j = enOld.findIndex((e) => e.id === enNow[i].id)
    // A section KO never had takes the EN id, so a `#settings` link written in the same change lands.
    const want = j === -1 ? enNow[i].id : o.headings[j].id
    if (want && want !== h.id) pins.push([h.line, want])
  })
  return withIds(text, pins)
}

const anchorIds = (s) => [...s.matchAll(/<a id="[^"]+"/g)].map((m) => m[0]).sort()

export async function apply(file, src = repoSources) {
  const raw = readFileSync(file, 'utf8')
  const results = []
  // Every page is restored and checked before any is written: a failure halfway leaves docs/ko untouched.
  for (const chunk of raw.split(/^===== ko\//m).slice(1)) {
    const [name, ...rest] = chunk.split(' =====\n')
    const page = name.replace(/\.md$/, '')
    // The name comes from model output: a docs page that exists in EN, nothing else (no `..`, no absolute path).
    if (!/^[a-z0-9][a-z0-9/_-]*$/.test(page) || page.includes('//') || !src.enNow(page)) throw new Error(`${name}: not an EN docs page`)
    const fixed = await restore(rest.join(' =====\n').trim() + '\n', page, src)
    const koHead = src.koHead(page)
    if (koHead) {
      // Every <a id> KO had survives, and the page gains exactly as many as EN gained since HEAD.
      const missing = anchorIds(koHead).filter((a) => !anchorIds(fixed).includes(a))
      const gained = anchorIds(src.enNow(page)).length - anchorIds(src.enHead(page)).length
      if (missing.length || anchorIds(fixed).length - anchorIds(koHead).length !== gained) throw new Error(`${page}: anchors differ (${missing.join(', ') || `expected ${gained} new`})`)
    } else if (JSON.stringify(anchorIds(fixed)) !== JSON.stringify(anchorIds(src.enNow(page)))) {
      throw new Error(`${page}: anchors differ from EN`)
    }
    results.push([join(DOCS, 'ko', `${page}.md`), fixed])
  }
  for (const [target, fixed] of results) {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, fixed)
    console.log('wrote', relative(ROOT, target))
  }
}

/** (EN title, KO title) pairs for link text: sidebar labels first, then page titles. */
function titlePairs() {
  const title = (t) => (/^title: *"?(.+?)"?\s*$/m.exec(t) ?? /^# (.+?)( \{#.*)?$/m.exec(t))?.[1]
  const pages = []
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e)
      const rel = relative(DOCS, p)
      if (statSync(p).isDirectory()) {
        if (!['ko', 'node_modules', '.vitepress', 'public'].includes(e)) walk(p)
      } else if (e.endsWith('.md') && !['AGENTS.md', 'CLAUDE.md', 'index.md'].includes(e) && existsSync(join(DOCS, 'ko', rel))) {
        pages.push([title(readFileSync(p, 'utf8')), title(readFileSync(join(DOCS, 'ko', rel), 'utf8'))])
      }
    }
  }
  walk(DOCS)
  const cfg = readFileSync(join(DOCS, '.vitepress/config.ts'), 'utf8')
  const en = cfg.slice(cfg.indexOf('const enSidebar'), cfg.indexOf('const koSidebar'))
  let ko = cfg.slice(cfg.indexOf('const koSidebar'))
  if (ko.includes('\nfunction ')) ko = ko.slice(0, ko.indexOf('\nfunction '))
  const pick = (s) => [...s.matchAll(/text: '([^']+)',\s*link: '([^']+)'/g)].map((m) => [m[1], m[2]])
  const koByLink = new Map(pick(ko).map(([t, l]) => [l.replace(/^\/ko/, ''), t]))
  const side = pick(en).filter(([t, l]) => koByLink.has(l) && t !== 'Overview').map(([t, l]) => [t, koByLink.get(l)])
  const seen = new Set(side.map(([e]) => e))
  return [...side.filter(([e, k]) => e !== k), ...pages.filter(([e, k]) => e && k && e !== k && !seen.has(e))]
}

/** `rules` is docs/AGENTS.md's text; tests pass their own. */
export function brief(out, pages, rules = readFileSync(join(DOCS, 'AGENTS.md'), 'utf8')) {
  let head = readFileSync(TEMPLATE, 'utf8')
  if (head.startsWith('<!--')) head = head.slice(head.indexOf('\n', head.indexOf('-->')) + 1) // drop the usage comment
  // A renamed heading would make indexOf answer -1 and the slice below quietly hand the translator the wrong text.
  for (const mark of ['### 문장', '#### 보조 본문', '| 개념 | KO 산문']) {
    if (!rules.includes(mark)) throw new Error(`docs/AGENTS.md no longer has "${mark}": update brief() in ${import.meta.filename}`)
  }
  if (rules.indexOf('#### 보조 본문') < rules.indexOf('### 문장')) throw new Error(`docs/AGENTS.md: "#### 보조 본문" must come after "### 문장" for brief() in ${import.meta.filename}`)
  // The sentence rules too, so a change to them reaches the translator without editing the template.
  const sentences = rules.slice(rules.indexOf('### 문장'), rules.indexOf('#### 보조 본문')).replace('### 문장', '## 문장 원칙 (docs/AGENTS.md)')
  let table = rules.slice(rules.indexOf('| 개념 | KO 산문'))
  table = table.slice(0, table.indexOf('\n\n'))
  const titles = titlePairs().map(([e, k]) => `${e} → ${k}`).join(' / ')
  const outfmt = '## 출력 형식\n파일들을 아래처럼 이어서 출력하고, 그 밖의 설명은 쓰지 마라.\n\n' + pages.map((p) => `===== ko/${p}.md =====\n(파일 내용)\n`).join('')
  const body = '## 원문\n' + pages.map((p) => `===== ${p}.md =====\n` + readFileSync(join(DOCS, `${p}.md`), 'utf8')).join('')
  writeFileSync(out, `${head.trimEnd()}\n\n${sentences.trimEnd()}\n\n## 용어집 (docs/AGENTS.md, KO 산문 열을 쓴다. 쓰지 않는 표기 열은 쓰지 마라)\n${table}\n\n## 한국어 페이지 제목 (링크 글자)\n${titles}\n\n${outfmt}\n${body}`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'brief' && args.length >= 2) brief(args[0], args.slice(1))
  else if (cmd === 'apply' && args.length === 1) await apply(args[0])
  else {
    console.error('usage: translate.mjs brief <out.md> <page>... | translate.mjs apply <translated.md>')
    process.exit(2)
  }
}
