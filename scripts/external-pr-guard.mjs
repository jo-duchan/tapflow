#!/usr/bin/env node
// Marks open pull requests from forks that touch paths a reviewer must not skim past, and blocks the
// few changes an outside contributor should never make: prebuilt binaries and their records, and
// bidi control characters (Trojan Source). It also flags, without blocking, code evaluation, long
// encoded strings and URLs to hosts outside `allowedHosts` on added lines. Run by
// `.github/workflows/external-pr-guard.yml`.
//
// **Why it runs from main and never on the PR's own events.** A `pull_request` run executes the
// PR's copy of the workflow, so a fork could delete this check in the same PR that needs it, and a
// missing non-required job shows nothing. This runs on `workflow_run`, `schedule` and
// `workflow_dispatch`, which always execute main's files, and it reads the PR only as data — through
// the API, never checked out, never installed, never run.
//
// **PR-derived text is hostile.** A file name can hold a newline followed by `::stop-commands::`, or
// markup that forges a line of the summary. Nothing taken from a PR is printed raw, written to
// `$GITHUB_ENV`/`$GITHUB_OUTPUT`, or put in a status description; it reaches the summary only through
// `htmlCode`, and `gh` is called with an argument array, never through a shell.
//
// **A maintainer's own rebuild on a fork's branch turns the status red, and that one is expected.** The
// verdict is about the PR's files, not about who committed them — telling a maintainer's commit from a
// contributor's would mean trusting the commit's author field, which the fork writes. The status is
// not a required check, so it does not stop the merge; a ❌ you did not cause is the one to read.
//
// The verdict is written to the PR's *current* head, read twice: once to judge and once right before
// writing. A head that moved in between gets nothing — writing a verdict on a SHA it was not computed
// for is how a force-push could launder a blocked commit into a ✅.
import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { appendFileSync, readFileSync, realpathSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

export const CONTEXT = 'external-pr-guard'
export const LABEL = 'sensitive-paths'
const BOT = 'github-actions[bot]'

const BIDI = /[\u202A-\u202E\u2066-\u2069]/
// Invisible but not reordering: zero-width characters, the BOM, and the implicit direction marks
// (LRM, RLM, ALM). Flagged for a look rather than blocked, because the clipboard sentinel in
// `agent-core/src/types.ts` uses one on purpose.
// Tag characters (U+E0000–E007F) are included because they spell text that an LLM reads and GitHub
// does not show, and this repository is worked on by coding agents. Variation selectors too, which
// ordinary emoji also carry — one more reason this tier only flags.
const INVISIBLE = /[\u200B-\u200F\u2060\uFEFF\u061C\uFE00-\uFE0F\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/u

// A binary stanza in a diff has no content to scan. Images and video are what legitimate PRs add
// (docs screenshots); anything else that git will not show as text — a UTF-16 `.ts`, a file with a
// NUL byte in it — is listed for a look, because a bidi character there was never read.
const MEDIA = /\.(png|jpe?g|gif|webp|ico|mp4|webm|mov)$/i

// Signals in ordinary source that a reviewer should read twice. Measured on 37 past fork PRs and 100
// of ours (2026-12-06): code evaluation and long encoded strings never appeared in a fork PR, and a
// host outside the allow list appeared in one (#1238, a download URL — worth the look it would get).
// A new `child_process` import was left out: 4 of 37 fork PRs added one, all legitimate, because
// driving adb, simctl and xcrun is what this project does.
// Anything that runs: Gradle scripts at build time, Vue and HTML on the docs and dashboard builds.
const CODE = /\.(?:[cm]?[jt]sx?|swift|kts?|gradle|java|sh|py|rb|go|rs|[ch]|mm?|vue|html?)$/i
// The bare word, so `(0, eval)(s)` and `eval?.(s)` count; `Function(` with or without `new`; the vm
// entry points by name, since `const { runInNewContext } = vm` never writes `vm.` before them.
const MARKUP = /\.(?:vue|html?)$/i
const EVALISH = /\beval\b|\bFunction\s*\(|\b(?:runIn\w*Context|compileFunction)\b|\bvm\.Script\b/
// 100 base64 characters is 75 bytes, past any hash or key this repository writes inline (an
// integrity hash is 88); 80 hex digits is past a SHA-256. Test fixtures with inline images do trip it.
const ENCODED = /[A-Za-z0-9+/]{100,}={0,2}|\b[0-9a-fA-F]{80,}\b/
// Where a URL in an added line connects, decided by the WHATWG parser `fetch` itself uses rather
// than by a regex imitating it: the parser accepts any number of slashes (`https:evil.io`), takes the
// host after the last `@` even past a quote (`https://localhost'@evil.io`), and drops tabs. Escapes are
// decoded first, since the string `fetch` receives is the one after them.
//
// A heuristic against casual exfiltration, not a fence: string concatenation, a host from a variable,
// a protocol-relative `//evil.io` and a scheme-less `curl evil.io` all pass, and no regex tier can
// close them. What it buys is that a literal URL cannot dress an outside host as an allowed one.
const SCHEME = /\b(?:https?|wss?):[^ \r\n]*/gi
// The same, carried across spaces up to an `@` in the authority: the parser percent-encodes a space
// in userinfo, so `https://localhost @evil.io` goes to evil.io.
const SCHEME_USERINFO = /\b(?:https?|wss?):[\\/]*[^/\\?#\r\n]*@[^ \r\n]*/gi
// A parsed host holding any of these is a cut that ran past the end of its string literal
// (`evil.io")`), not a host. Anything else the parser accepts is judged, `*.evil.io` included.
const PAST_LITERAL = /["'`(){}<>,;$\\]/
// A template placeholder becomes a value the parser takes, so `localhost:${port}` and
// `localhost'@evil.io:${port}` still parse to the host they reach.
const PLACEHOLDER = /\$\{[^}]*\}/g
// Bounds, because this runs over hostile text and parses once per cut: unbounded, a line of 256k
// quotes after `https://` took 42 s, and one such PR would time out the job judging every open PR.
// Past a bound the line is not passed — it reports a host no pattern allows, so the PR is flagged.
// Within them the worst line measured 1.8 ms, and a diff GitHub will still serve is short enough
// that the whole scan stays in seconds.
const MAX_LINE = 8192
const MAX_CANDIDATES = 16
const MAX_CUTS = 64
export const UNREAD = '(unread: too long)'

/** A source line as the string a program would hold: escapes decoded (`\x40`, `\u{0040}`, `\100`,
 *  `\'`, `\/`), then tab, CR and LF removed, as the URL parser removes them. */
export function unescape(line) {
  // Case-sensitive introducers: `\X2f` is not an escape in JavaScript, it is the text `X2f`.
  const decoded = line.replace(/\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([0-7]{1,3})|(.))/g,
    (_, x, ub, u, U, oct, c) => {
      const hex = x ?? ub ?? u ?? U
      if (hex !== undefined) return String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff))
      if (oct !== undefined) return String.fromCodePoint(parseInt(oct, 8))
      return { n: '\n', r: '\r', t: '\t' }[c] ?? c
    })
  return decoded.replace(/[\t\r\n]/g, '')
}

/** Every host a URL starting in `line` could reach, whichever quote or bracket ends its literal.
 *  The line is read decoded, as JavaScript holds it; in markup (`markup`), raw as well, because in an
 *  HTML attribute a `\\` is literal and the parser takes it for `/`, so the two can reach different
 *  hosts. Raw is not read elsewhere: a regex literal like `/^https:\/\/tapflow\.dev/` would name
 *  `tapflow`. A candidate the parser rejects outright falls back to its authority. */
export function hostsIn(line, { markup = false } = {}) {
  // Oversized lines are not read at all, not even for a scheme: one may be spelled with escapes.
  if (line.length > MAX_LINE) return [UNREAD]
  const hosts = new Set()
  const readings = markup ? [line.replace(/[\t\r\n]/g, ''), unescape(line)] : [unescape(line)]
  for (const text of new Set(readings)) {
    const candidates = [...text.matchAll(SCHEME), ...text.matchAll(SCHEME_USERINFO)].map(([c]) => c.replace(PLACEHOLDER, '0'))
    if (candidates.length > MAX_CANDIDATES) return [UNREAD]
    for (const candidate of candidates) {
      const cuts = [...candidate.matchAll(/["'`()<>,;]/g)].map((m) => m.index).concat(candidate.length)
      if (cuts.length > MAX_CUTS) { hosts.add(UNREAD); continue }
      let parsed = false
      for (const cut of cuts) {
        let host
        try { host = new URL(candidate.slice(0, cut)).hostname } catch { continue }
        parsed = true
        if (host && !PAST_LITERAL.test(host)) hosts.add(host.replace(/\.$/, ''))
      }
      if (!parsed) {
        const authority = candidate.match(/^[a-z]+:[\\/]*([^/\\?#"'`<>()]*)/i)?.[1] ?? ''
        const rest = authority.slice(authority.lastIndexOf('@') + 1)
        // A bracketed IPv6 literal keeps its colons; only a name loses its port at the first `:`.
        const host = (rest.startsWith('[') ? rest.slice(0, rest.indexOf(']') + 1) : rest.split(':')[0]).toLowerCase().replace(/\.$/, '')
        if (host && !PAST_LITERAL.test(host)) hosts.add(host)
      }
    }
  }
  return [...hosts]
}

/** A host pattern from `allowedHosts`. `*` matches any run of host characters, so `*.example.com`
 *  covers every subdomain but not `example.com` itself — except in a pattern that starts with a
 *  digit, where it matches digits and dots only: `10.*` must not admit `10.evil.io`. */
export function hostToRegExp(pattern) {
  const any = /^\d/.test(pattern) ? '[0-9.]*' : '[a-z0-9.-]*'
  return new RegExp(`^${pattern.split('*').map(escapeRe).join(any)}$`, 'i')
}

/** A glob from `.github/sensitive-paths.json` as an anchored RegExp: `*` stays inside a segment,
 *  `**` crosses them (`**\/x` also matches a root-level `x`), `{a,b}` is an alternative. */
export function globToRegExp(glob) {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2 } else { re += '.*'; i += 1 }
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else if (c === '{') {
      const end = glob.indexOf('}', i)
      re += `(?:${glob.slice(i + 1, end).split(',').map(escapeRe).join('|')})`
      i = end
    } else re += escapeRe(c)
  }
  // Case-insensitive: on a default (case-insensitive) APFS volume `.Claude/settings.json` *is*
  // `.claude/settings.json`, so a guard that told them apart would wave the hook file through.
  // `s` (dotAll): git allows a newline inside a file name, and `.` would stop at it, letting
  // `bin/touch\nhelper` out of `bin/**`.
  return new RegExp(`^${re}$`, 'is')
}

const escapeRe = (s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&')

/** Which changed paths fall under `block` and which under `flag`. A rename is judged on both of its
 *  names: moving a file *out* of a sensitive path is as much a change to that path as editing it. */
export function classify(files, config) {
  const block = (config.block ?? []).map(globToRegExp)
  const flag = (config.flag ?? []).map(globToRegExp)
  const ignore = (config.ignore ?? []).map(globToRegExp)
  const paths = new Set()
  for (const f of files) {
    paths.add(f.filename)
    if (f.previous_filename) paths.add(f.previous_filename)
  }
  const out = { block: [], flag: [] }
  for (const p of [...paths].sort()) {
    if (block.some((r) => r.test(p))) out.block.push(p)
    else if (flag.some((r) => r.test(p)) && !ignore.some((r) => r.test(p))) out.flag.push(p)
  }
  return out
}

/** Hidden characters on *added* lines of a unified diff, with their line numbers in the new file.
 *
 *  Inside a hunk the header's line counts decide what a line is, not its first characters: an added
 *  line whose content is `++ i;` reads `+++ i;`, which a prefix test would take for a file header —
 *  skipping exactly the line an attacker chose. Headers are recognised only between hunks. */
export function scanAddedLines(diff, config = {}) {
  const out = { bidi: [], zeroWidth: [], binary: [], evalish: [], encoded: [], hosts: [] }
  const allowed = (config.allowedHosts ?? []).map(hostToRegExp)
  let file = null
  let line = 0
  let oldLeft = 0
  let newLeft = 0
  for (const raw of diff.split('\n')) {
    const l = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (oldLeft > 0 || newLeft > 0) {
      if (l.startsWith('+')) {
        if (BIDI.test(l)) out.bidi.push({ file, line })
        else if (INVISIBLE.test(l)) out.zeroWidth.push({ file, line })
        if (ENCODED.test(l)) out.encoded.push({ file, line })
        // A git-quoted path (`"b/src/caf\303\251.ts"`) keeps its closing quote; the extension is before it.
        const path = file?.replace(/"$/, '')
        if (path && CODE.test(path)) {
          if (EVALISH.test(l)) out.evalish.push({ file, line })
          for (const host of hostsIn(l, { markup: MARKUP.test(path) })) {
            if (!allowed.some((r) => r.test(host))) out.hosts.push({ file, line, host })
          }
        }
        line++
        newLeft--
      } else if (l.startsWith('-')) oldLeft--
      else if (l.startsWith('\\')) { /* "\ No newline at end of file" belongs to the line before */ }
      else { line++; oldLeft--; newLeft-- }
      continue
    }
    // A non-ASCII path arrives in git's quoted form (`"b/\342\200\256x"`) and is reported that way;
    // only the name in the summary is less readable. The quotes are stripped before the media test,
    // so a screenshot with a Korean name is still recognised as an image.
    if (l.startsWith('+++ ')) { file = l.startsWith('+++ b/') ? l.slice(6) : l.slice(4); continue }
    // Anchored on the `a/` and `b/` sides so a name containing " and " is kept whole. A deletion
    // (`and /dev/null`) has no new content to hide anything in.
    const binary = l.match(/^Binary files (?:\/dev\/null|"?a\/.*?) and (?:\/dev\/null|"?b\/(.*?)"?) differ$/)
    if (binary && binary[1] !== undefined && !MEDIA.test(binary[1])) { out.binary.push(binary[1]); continue }
    const hunk = l.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1])
      line = Number(hunk[2])
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3])
    }
  }
  return out
}

/** The status to post. Descriptions carry nothing taken from the PR, and end with the list-and-script
 *  hash so that a changed list re-judges every open PR instead of leaving old verdicts standing. */
export function decide({ isFork, classification, unicode, truncated, diffUnavailable, impostor, cfg }) {
  const tail = ` · cfg:${cfg}`
  if (!isFork) return { state: 'success', description: `not a fork PR${tail}`, label: false }

  const blocked = []
  if (truncated) blocked.push('file list incomplete')
  if (impostor) blocked.push(`a check named ${CONTEXT} that this guard did not post`)
  if (classification.block.length) blocked.push('prebuilt binary or record changed')
  if (unicode.bidi.length) blocked.push('bidi control characters')
  // Not a review note: the part of the diff nobody read is where a bidi character would go.
  if (diffUnavailable) blocked.push('diff could not be scanned')
  if (blocked.length) {
    const more = blocked.length > 1 ? ` (+${blocked.length - 1} more)` : ''
    return { state: 'failure', description: `blocked: ${blocked[0]}${more}${tail}`.slice(0, 140), label: true }
  }

  const review = []
  if (classification.flag.length) review.push(`${classification.flag.length} sensitive path(s)`)
  if (unicode.binary?.length) review.push(`${unicode.binary.length} unscanned binary file(s)`)
  if (unicode.zeroWidth.length) review.push('invisible characters')
  if (unicode.evalish?.length) review.push('code evaluation')
  if (unicode.encoded?.length) review.push('long encoded string')
  if (unicode.hosts?.length) review.push(`${new Set(unicode.hosts.map((h) => h.host)).size} unlisted host(s)`)
  if (review.length) return { state: 'success', description: `review: ${review.join(', ')}${tail}`.slice(0, 140), label: true }

  return { state: 'success', description: `no sensitive paths${tail}`, label: false }
}

/** Inline code for the job summary that no file name can break out of. GitHub parses markdown
 *  inside `<code>`, so escaping `<` is not enough: everything outside a small safe set becomes a
 *  numeric entity (no link, emphasis or image can form), and anything beyond ASCII — bidi controls
 *  and zero-width characters included — is spelled out as `\uXXXX` so it is seen, not rendered. */
export function htmlCode(s) {
  const spelled = [...String(s)].map((ch) => {
    const cp = ch.codePointAt(0)
    if (/[A-Za-z0-9 ./-]/.test(ch)) return ch
    if (cp < 0x80) return `&#${cp};`
    return `\\u${cp.toString(16).padStart(4, '0')}`
  })
  return `<code>${spelled.join('')}</code>`
}

const lines = (out) => out.split('\n').filter(Boolean).map((l) => JSON.parse(l))

/**
 * Judge every open PR (or, with `eventHeadSha`, the ones at that head) and write what changed.
 * `gh(args)` returns stdout and throws on failure. Returns the markdown summary.
 */
export function run({ gh, repo, config, cfg, eventHeadSha, targetUrl, log = () => {} }) {
  let prs = lines(gh(['api', '--paginate', `repos/${repo}/pulls?state=open&per_page=100`, '--jq', '.[]']))
  if (eventHeadSha) prs = prs.filter((p) => p.head?.sha === eventHeadSha)

  const summary = [`### ${CONTEXT}`, '']
  const failures = []
  for (const { number } of prs) {
    try {
      summary.push(...judge(number))
    } catch (e) {
      failures.push(number)
      log(`#${number}: ${JSON.stringify(String(e?.message ?? e))}`)
      summary.push(`- #${number}: could not be judged; it keeps its previous status (none means not scanned).`)
    }
  }
  if (!prs.length) summary.push('No matching open pull requests.')
  if (failures.length) {
    const err = new Error(`could not judge: ${failures.map((n) => `#${n}`).join(', ')}`)
    err.summary = summary.join('\n')
    throw err
  }
  return summary.join('\n')

  function judge(number) {
    const pr = JSON.parse(gh(['api', `repos/${repo}/pulls/${number}`]))
    const sha = pr.head.sha
    const isFork = !pr.head.repo || pr.head.repo.full_name !== repo

    let classification = { block: [], flag: [] }
    let unicode = { bidi: [], zeroWidth: [], binary: [], evalish: [], encoded: [], hosts: [] }
    let truncated = false
    let diffUnavailable = false
    let impostor = false
    if (isFork) {
      // **Read the commits, not the pull request.** `pulls/N/files` and the PR diff describe whatever
      // the head is *at the moment of each call*, so a push to a clean head and back between our reads
      // would hand a clean verdict to the malicious SHA the re-check below still sees. The compare of
      // two SHAs is immutable, and `pr` was read in one response, so `changed_files` belongs to `sha`.
      const compare = `repos/${repo}/compare/${pr.base.sha}...${sha}`
      const files = lines(gh(['api', compare, '--jq', '.files[]']))
      // Compare lists at most 300 files. A list shorter than the PR's own count is an unread remainder,
      // and an unread remainder is where a binary would go — so a PR that large fails rather than passes.
      truncated = files.length !== pr.changed_files
      classification = classify(files, config)
      try {
        unicode = scanAddedLines(gh(['api', compare, '-H', 'Accept: application/vnd.github.diff']), config)
      } catch {
        diffUnavailable = true
      }
      impostor = JSON.parse(gh(['api', `repos/${repo}/commits/${sha}/check-runs?check_name=${CONTEXT}`])).total_count > 0
    }
    const verdict = decide({ isFork, classification, unicode, truncated, diffUnavailable, impostor, cfg })

    const mine = lines(gh(['api', '--paginate', `repos/${repo}/commits/${sha}/statuses?per_page=100`, '--jq', '.[]']))
      .find((s) => s.context === CONTEXT)
    const unchanged = mine && mine.creator?.login === BOT && mine.state === verdict.state && mine.description === verdict.description

    const now = JSON.parse(gh(['api', `repos/${repo}/pulls/${number}`])).head.sha
    if (now !== sha) {
      log(`#${number}: head moved during the check; left for the next run`)
      return [`- #${number}: head moved while it was being judged; the next run judges the new head.`]
    }

    // The label is reconciled on every judgment, not only when the status changes: a head that goes
    // sensitive → clean → back to the same sensitive SHA finds its old status unchanged, while the clean
    // round removed the label. Label before status, so a run that dies between the two never leaves a
    // fresh status over a missing label.
    const labelled = (pr.labels ?? []).some((l) => l.name === LABEL)
    if (isFork && verdict.label && !labelled) gh(['api', '--method', 'POST', `repos/${repo}/issues/${number}/labels`, '-f', `labels[]=${LABEL}`])
    if (isFork && !verdict.label && labelled) gh(['api', '--method', 'DELETE', `repos/${repo}/issues/${number}/labels/${LABEL}`])
    if (!unchanged) {
      const args = ['api', '--method', 'POST', `repos/${repo}/statuses/${sha}`,
        '-f', `state=${verdict.state}`, '-f', `context=${CONTEXT}`, '-f', `description=${verdict.description}`]
      if (targetUrl) args.push('-f', `target_url=${targetUrl}`)
      gh(args)
    }
    log(`#${number}: ${verdict.state} ${verdict.description}${unchanged ? ' (unchanged)' : ''}`)

    const out = [`- #${number} ${verdict.state === 'failure' ? '❌' : '✅'} ${verdict.description}`]
    for (const p of classification.block) out.push(`  - block: ${htmlCode(p)}`)
    for (const p of classification.flag) out.push(`  - flag: ${htmlCode(p)}`)
    for (const u of unicode.bidi) out.push(`  - bidi: ${htmlCode(`${u.file}:${u.line}`)}`)
    for (const u of unicode.zeroWidth) out.push(`  - invisible: ${htmlCode(`${u.file}:${u.line}`)}`)
    for (const p of unicode.binary) out.push(`  - unscanned binary: ${htmlCode(p)}`)
    for (const u of unicode.evalish) out.push(`  - code evaluation: ${htmlCode(`${u.file}:${u.line}`)}`)
    for (const u of unicode.encoded) out.push(`  - long encoded string: ${htmlCode(`${u.file}:${u.line}`)}`)
    for (const u of unicode.hosts) out.push(`  - unlisted host ${htmlCode(u.host)}: ${htmlCode(`${u.file}:${u.line}`)}`)
    return out
  }
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const configText = readFileSync(join(root, '.github/sensitive-paths.json'), 'utf8')
  const cfg = createHash('sha256').update(configText).update(readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 7)
  const { GITHUB_REPOSITORY: repo, GITHUB_SERVER_URL, GITHUB_RUN_ID, GITHUB_STEP_SUMMARY, GUARD_EVENT_HEAD_SHA } = process.env
  if (!repo) throw new Error('GITHUB_REPOSITORY is not set')
  const targetUrl = GITHUB_SERVER_URL && GITHUB_RUN_ID ? `${GITHUB_SERVER_URL}/${repo}/actions/runs/${GITHUB_RUN_ID}` : undefined
  const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  const writeSummary = (s) => { if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${s}\n`) }
  try {
    writeSummary(run({ gh, repo, config: JSON.parse(configText), cfg, eventHeadSha: GUARD_EVENT_HEAD_SHA || undefined, targetUrl, log: console.log }))
  } catch (e) {
    if (e.summary) writeSummary(e.summary)
    console.error(JSON.stringify(String(e?.message ?? e)))
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main()
