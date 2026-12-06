#!/usr/bin/env node
// Marks open pull requests from forks that touch paths a reviewer must not skim past, and blocks the
// few changes an outside contributor should never make: prebuilt binaries and their records, and
// bidi control characters (Trojan Source). Run by `.github/workflows/external-pr-guard.yml`.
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

const BIDI = /[‪-‮⁦-⁩]/
const ZERO_WIDTH = /[​-‍⁠﻿]/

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
  return new RegExp(`^${re}$`)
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

/** Hidden characters on *added* lines of a unified diff, with their line numbers in the new file. */
export function scanAddedLines(diff) {
  const out = { bidi: [], zeroWidth: [] }
  let file = null
  let line = 0
  for (const raw of diff.split('\n')) {
    const l = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (l.startsWith('+++ ')) { file = l.startsWith('+++ b/') ? l.slice(6) : l.slice(4); continue }
    if (l.startsWith('--- ') || l.startsWith('diff --git ')) continue
    const hunk = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunk) { line = Number(hunk[1]); continue }
    if (l.startsWith('+')) {
      if (BIDI.test(l)) out.bidi.push({ file, line })
      else if (ZERO_WIDTH.test(l)) out.zeroWidth.push({ file, line })
      line++
    } else if (l.startsWith(' ')) line++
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
  if (blocked.length) {
    const more = blocked.length > 1 ? ` (+${blocked.length - 1} more)` : ''
    return { state: 'failure', description: `blocked: ${blocked[0]}${more}${tail}`.slice(0, 140), label: true }
  }

  const review = []
  if (classification.flag.length) review.push(`${classification.flag.length} sensitive path(s)`)
  if (unicode.zeroWidth.length) review.push('zero-width characters')
  if (diffUnavailable) review.push('diff could not be scanned')
  if (review.length) return { state: 'success', description: `review: ${review.join(', ')}${tail}`.slice(0, 140), label: true }

  return { state: 'success', description: `no sensitive paths${tail}`, label: false }
}

/** Inline code for the job summary that no file name can break out of. */
export function htmlCode(s) {
  const flat = JSON.stringify(String(s)).slice(1, -1)
  return `<code>${flat.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`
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
    let unicode = { bidi: [], zeroWidth: [] }
    let truncated = false
    let diffUnavailable = false
    let impostor = false
    if (isFork) {
      const files = lines(gh(['api', '--paginate', `repos/${repo}/pulls/${number}/files?per_page=100`, '--jq', '.[]']))
      // The files endpoint stops at 3000. A list shorter than the PR's own count is an unread
      // remainder, and an unread remainder is where a binary would go.
      truncated = files.length !== pr.changed_files
      classification = classify(files, config)
      try {
        unicode = scanAddedLines(gh(['api', `repos/${repo}/pulls/${number}`, '-H', 'Accept: application/vnd.github.diff']))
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

    if (!unchanged) {
      const labelled = (pr.labels ?? []).some((l) => l.name === LABEL)
      // Label before status: a run that dies between the two leaves a label with an old status,
      // which the next run corrects, rather than a fresh status that makes it skip the label forever.
      if (isFork && verdict.label && !labelled) gh(['api', '--method', 'POST', `repos/${repo}/issues/${number}/labels`, '-f', `labels[]=${LABEL}`])
      if (isFork && !verdict.label && labelled) gh(['api', '--method', 'DELETE', `repos/${repo}/issues/${number}/labels/${LABEL}`])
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
    for (const u of unicode.zeroWidth) out.push(`  - zero-width: ${htmlCode(`${u.file}:${u.line}`)}`)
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
