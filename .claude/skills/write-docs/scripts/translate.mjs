#!/usr/bin/env node
// EN -> KO translation helper for /write-docs (English is the source; docs/AGENTS.md).
//
//   node translate.mjs brief <out.md> <page>...   a self-contained brief: translate-brief.md beside this folder,
//                                                 the sentence rules and glossary from docs/AGENTS.md, the KO
//                                                 localization cases from cases.md, the KO page titles for link
//                                                 text, the output format and the EN pages.
//   node translate.mjs review <lens> <out.md> <page>...
//                                                 a self-contained reviewer brief, lens en-reader | ko-reader |
//                                                 ko-meaning: review-brief.md's common and lens sections, docs/
//                                                 AGENTS.md's writing principles through the review checklist, the
//                                                 cases in cases.md, the translation rules (ko-reader), the title and H2s of every page
//                                                 the pages link to (reader lenses), and the pages (EN, KO, both).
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
const REVIEW_TEMPLATE = join(HERE, '..', 'review-brief.md')
const CASES = join(HERE, '..', 'cases.md')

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
  // The translation's own <a id> blocks are dropped in favour of KO's, except ones EN gained since HEAD and KO
  // does not have yet: those stay where the translator put them. "KO never had it" is not the test: the translator
  // sees only EN, so it copies EN's legacy ids (`_2-sign-in` where KO has `_2-로그인`), and those are not new.
  const idsIn = (t) => [...t.matchAll(/<a id="([^"]+)"/g)].map((m) => m[1])
  const oIds = new Set(idsIn(old))
  const enHeadIds = new Set(idsIn(src.enHead(page)))
  const isNewId = (id) => !oIds.has(id) && !enHeadIds.has(id)
  const kept = []
  const keptText = new Map()
  // Where each dropped translation anchor stood: the index in `content` of the block after it. An EN id the
  // translator copied marks the paragraph EN puts it before, which is where KO's matching anchor belongs. An
  // anchor block holding both a new id and a copied one (EN added a line under a legacy anchor) keeps only the new.
  const copied = new Map()
  n.blocks.forEach((b, i) => {
    if (nSpecial.has(i)) return
    if (!isAnchorBlock(n, b)) { kept.push(b); return }
    const lines = slice(n, b).split('\n')
    for (const id of idsIn(slice(n, b))) if (!isNewId(id) && !copied.has(id)) copied.set(id, kept.length)
    const own = lines.filter((l) => !/<a id="/.test(l) || idsIn(l).some(isNewId))
    if (own.some((l) => l.trim())) { keptText.set(b, own.join('\n')); kept.push(b) }
  })
  const content = kept.map((b) => keptText.get(b) ?? slice(n, b))
  // A kept anchor-only block (one EN gained) is in `kept` but is not content: a copied anchor just before it belongs
  // before the content block after it, so two KO anchors split only by a new one still agree on their place.
  const contentAt = (i) => { while (i < kept.length && isAnchorBlock(n, kept[i])) i++; return i }
  let place = before
  // Position k is a guess at the same block: same block count and EN headings in the same order. It is wrong when
  // EN reordered paragraphs inside a section, so wherever the translation carries an anchor (copied below), that
  // position wins; position k is used only for the rest. Otherwise (blocks gained or lost, sections reordered)
  // each remaining anchor is placed by section.
  const sameShape = content.length === k && enOld.map((h) => h.id).join('\n') === enNow.map((h) => h.id).join('\n')
  if (before.size && (!sameShape || copied.size)) {
    // A KO anchor the translation also carries (its own id, or its EN counterpart at HEAD: the anchor before the
    // same block, when EN and KO at HEAD have the same sequence of block types) goes where the translation has it.
    // Any other keeps position k when the shape held, or goes before the heading that followed it at HEAD, found
    // again through EN (KO heading j -> EN id at HEAD -> EN now -> the translated heading at that index); one with
    // no heading after it goes to the end.
    const eh = await parse(src.enHead(page), `${page}.md`)
    const ehSpecial = special(eh.blocks)
    const enBefore = new Map()
    const types = (p, sp) => p.blocks.filter((b, i) => !sp.has(i) && !isAnchorBlock(p, b)).map((b) => b.type).join(' ')
    let ek = 0
    eh.blocks.forEach((b, i) => {
      if (ehSpecial.has(i)) return
      if (isAnchorBlock(eh, b)) enBefore.set(ek, [...(enBefore.get(ek) ?? []), ...idsIn(slice(eh, b))])
      else ek++
    })
    const parallel = types(eh, ehSpecial) === types(o, oSpecial)
    place = new Map()
    let kk = 0
    o.blocks.forEach((b, i) => {
      if (oSpecial.has(i)) return
      if (!isAnchorBlock(o, b)) { kk++; return }
      // Every marker must agree: KO's own ids and the EN counterparts may sit at different places in the
      // translation (two anchors swapped, or a block whose anchors EN split apart). Picking one would move an anchor
      // silently, and apply cannot see it because the ids and the count still match, so stop and say where.
      const marks = [...idsIn(slice(o, b)), ...(parallel ? (enBefore.get(kk) ?? []) : [])].filter((id) => copied.has(id))
      const spots = [...new Set(marks.map((id) => contentAt(copied.get(id))))]
      if (spots.length > 1) throw new Error(`${page}: the translation puts the anchors of the <a id> block at KO line ${b.start + 1} (${marks.join(', ')}) in different places; place them by hand`)
      if (spots.length) { place.set(spots[0], [...(place.get(spots[0]) ?? []), slice(o, b)]); return }
      if (sameShape) { place.set(kk, [...(place.get(kk) ?? []), slice(o, b)]); return }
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
  // mechanically. Keep KO's and say so; /write-docs references/pages.md has the by-hand procedure.
  if (oSpecial.size) {
    const movedOf = async (t, rel) => { const q = await parse(t, rel); return span(q, special(q.blocks)).join('') }
    if ((await movedOf(src.enHead(page), `${page}.md`)) !== (await movedOf(src.enNow(page), `${page}.md`))) {
      console.warn(`${page}: the moved-anchors block changed in EN since HEAD; KO keeps its old block. Update it by hand (/write-docs references/pages.md).`)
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

/** `rules` is docs/AGENTS.md's text, `cases` cases.md's; tests pass their own. */
export function brief(out, pages, rules = readFileSync(join(DOCS, 'AGENTS.md'), 'utf8'), cases = readFileSync(CASES, 'utf8')) {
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
  // The translator gets the KO localization cases: principles alone did not carry how far to restructure a sentence.
  const ko = /^## KO 현지화$/m.exec(cases)
  if (!ko) throw new Error(`cases.md has no "## KO 현지화" section: update brief() in ${import.meta.filename}`)
  const koRest = cases.slice(ko.index + ko[0].length)
  const koCases = '## KO 현지화 사례 (cases.md)' + koRest.slice(0, koRest.search(/^## /m) < 0 ? undefined : koRest.search(/^## /m)).trimEnd()
  const titles = titlePairs().map(([e, k]) => `${e} → ${k}`).join(' / ')
  const outfmt = '## 출력 형식\n파일들을 아래처럼 이어서 출력하고, 그 밖의 설명은 쓰지 마라.\n\n' + pages.map((p) => `===== ko/${p}.md =====\n(파일 내용)\n`).join('')
  const body = '## 원문\n' + pages.map((p) => `===== ${p}.md =====\n` + readFileSync(join(DOCS, `${p}.md`), 'utf8')).join('')
  writeFileSync(out, `${head.trimEnd()}\n\n${sentences.trimEnd()}\n\n${koCases}\n\n## 용어집 (docs/AGENTS.md, KO 산문 열을 쓴다. 쓰지 않는 표기 열은 쓰지 마라)\n${table}\n\n## 한국어 페이지 제목 (링크 글자)\n${titles}\n\n${outfmt}\n${body}`)
}

// Reviewer briefs were written by hand per review until 2026-11-30, and each lens got a different slice of the
// rules: the KO reader lens had no glossary and no checklist, the meaning lens had no rules at all, and no lens
// saw the pages a page links to, so a related-docs line that did not match its target page went unflagged.
const LENS_PAGES = { 'en-reader': ['en'], 'ko-reader': ['ko'], 'ko-meaning': ['en', 'ko'] }

/** Title and H2 texts of a docs page (`ko/…` or EN path without extension), or null when it does not exist. */
async function outline(rel) {
  const file = join(DOCS, `${rel}.md`)
  if (!existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
  const p = await parse(text, `${rel}.md`)
  const title = (/^title: *"?(.+?)"?\s*$/m.exec(text) ?? /^# (.+?)( \{#.*)?$/m.exec(text))?.[1] ?? rel
  const h2 = p.headings.map((h) => p.lines[h.line]).filter((l) => /^## /.test(l)).map((l) => l.replace(/^## /, '').replace(/\s*\{#[^}]+\}\s*$/, ''))
  return `${title}: ${h2.join(' / ')}`
}

/**
 * Site paths (`/x/y`, no `/ko`, no fragment) that a page's prose links to, code excluded, in order.
 * The code and inline-code exclusions are not covered by writeDocsReview: pages are read from docs/, so a fixture
 * would need DOCS injected. A target that does not resolve to a page (a directory index, `/`, a KO page that
 * does not exist yet) is dropped by `outline()`; on 2026-12-01 all 1440 absolute links in docs/ resolved.
 */
async function linkedPaths(rel) {
  const p = await parse(readFileSync(join(DOCS, `${rel}.md`), 'utf8'), `${rel}.md`)
  const out = []
  p.lines.forEach((l, i) => {
    if (p.code.has(i)) return
    const spans = spansOf(l)
    for (const m of l.matchAll(LINK)) {
      if (inside(spans, m.index) || !m[1].startsWith('/')) continue
      const path = m[1].split('#')[0].replace(/^\/ko(?=\/|$)/, '').replace(/\/$/, '')
      if (path && !out.includes(path)) out.push(path)
    }
  })
  return out
}

/** `rules` is docs/AGENTS.md's text, `lenses` review-brief.md's, `cases` cases.md's; tests pass their own. */
export async function review(lens, out, pages, rules = readFileSync(join(DOCS, 'AGENTS.md'), 'utf8'), lenses = readFileSync(REVIEW_TEMPLATE, 'utf8'), cases = readFileSync(CASES, 'utf8')) {
  const which = LENS_PAGES[lens]
  if (!which) throw new Error(`unknown lens "${lens}": use ${Object.keys(LENS_PAGES).join(', ')}`)
  // Headings are found as whole lines: `### common` or a mention in prose must not match `## common`.
  const lineAt = (text, heading) => new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: .*)?$`, 'm').exec(text)?.index ?? -1
  const section = (name) => {
    const at = lineAt(lenses, `## ${name}`)
    if (at < 0) throw new Error(`review-brief.md has no "## ${name}" section`)
    const rest = lenses.slice(lenses.indexOf('\n', at) + 1)
    const next = rest.search(/^## /m)
    return (next < 0 ? rest : rest.slice(0, next)).trim()
  }
  // Present AND in this order, or the slice silently drops the checklist or comes out empty.
  const marks = ['## 문서 작성 원칙', '#### 검수 체크리스트', '## 확인된 동작 및 주의사항'].map((m) => [m, lineAt(rules, m)])
  for (const [m, at] of marks) {
    if (at < 0) throw new Error(`docs/AGENTS.md no longer has "${m}": update review() in ${import.meta.filename}`)
  }
  if (!(marks[0][1] < marks[1][1] && marks[1][1] < marks[2][1])) throw new Error(`docs/AGENTS.md: "${marks.map(([m]) => m).join('" < "')}" must come in this order for review() in ${import.meta.filename}`)
  const writing = rules.slice(marks[0][1], marks[2][1]).trim()
  let translation = ''
  if (lens === 'ko-reader') {
    const t = readFileSync(TEMPLATE, 'utf8')
    const [from, to] = [lineAt(t, '## 뜻의 강도를 그대로 옮긴다'), lineAt(t, '## 그대로 둘 것')]
    if (from < 0 || to < from) throw new Error(`translate-brief.md needs "## 뜻의 강도를 그대로 옮긴다" before "## 그대로 둘 것": update review() in ${import.meta.filename}`)
    // Through 문체: docs/AGENTS.md does not say 합니다체, the translation brief does.
    translation = '## 번역 규칙 (translate-brief.md, 한국어 쪽에서 보이는 것만 기준으로 삼는다)\n' + t.slice(from, to).trim()
  }
  const lang = (p, l) => (l === 'ko' ? `ko/${p}` : p)
  const linked = []
  // The meaning lens compares EN and KO with each other; it has no use for the linked pages.
  if (lens !== 'ko-meaning') for (const p of pages) {
    for (const path of await linkedPaths(lang(p, which.at(-1)))) {
      const target = path.replace(/^\//, '')
      const o = await outline(which.includes('ko') ? `ko/${target}` : target)
      if (o && !linked.some(([q]) => q === path)) linked.push([path, o])
    }
  }
  const linkedText = linked.length ? linked.map(([path, o]) => `- ${which.includes('ko') ? '/ko' : ''}${path} — ${o}`).join('\n') : '(없음)'
  const body = pages.flatMap((p) => which.map((l) => `===== ${lang(p, l)}.md =====\n` + readFileSync(join(DOCS, `${lang(p, l)}.md`), 'utf8'))).join('\n')
  // Each case carries its reason and its exceptions, so reviewers judge by the same cases the writer read.
  const casesText = cases.replace(/^<!--[\s\S]*?-->\s*/, '').replace(/^# .*\n/, '').trim()
  if (!casesText) throw new Error(`cases.md is empty: review() in ${import.meta.filename} gives its cases to every lens`)
  const parts = [section('common'), section(lens), '## 작성 규칙 (docs/AGENTS.md)\n' + writing, '## 사례 (cases.md, 같은 판단을 찾는다)\n' + casesText, translation, lens === 'ko-meaning' ? '' : '## 링크된 페이지 (제목: 절 제목)\n' + linkedText, '## 리뷰할 페이지\n' + body]
  writeFileSync(out, parts.filter(Boolean).join('\n\n') + '\n')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'brief' && args.length >= 2) brief(args[0], args.slice(1))
  else if (cmd === 'review' && args.length >= 3) await review(args[0], args[1], args.slice(2))
  else if (cmd === 'apply' && args.length === 1) await apply(args[0])
  else {
    console.error('usage: translate.mjs brief <out.md> <page>... | translate.mjs review <lens> <out.md> <page>... | translate.mjs apply <translated.md>')
    process.exit(2)
  }
}
