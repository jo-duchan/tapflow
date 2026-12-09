// The Stop gate that asks for an ai-tells pass when the session edited prose under `docs/`.
//
// **It had no test, and it was seeing 6 of 34 docs edits.** The transcript matcher required
// `file_path` to be the first key of the tool input, with a comment saying it is. That is true of
// `Write` and false of `Edit`, which serialises `{"replace_all": false, "file_path": …}` — measured
// across this project's transcripts, 1102 `Edit` records and not one of them adjacent. Editing an
// existing document is what `Edit` is for, so the gate was blind to the common case while reporting
// nothing wrong.
//
// Widening the regex fixed that case and kept the shape of the bug, which review then found: still
// blind to `MultiEdit` with `edits` before `file_path`, counting `.mdx` for an unanchored `\.md`, and
// missing the record entirely if the runtime emitted spaced JSON. The hook parses with `jq` now, so
// none of those is a question about key order any more.
//
// **The `input` shapes below are the real ones** — verified against the corpus, `Edit` writes
// `{"replace_all": …, "file_path": …}` and `Write` writes `{"file_path": …}` — but the envelope is
// not: a real record also carries `id`, `parentUuid`, `message.model` and more. They are omitted
// because nothing here reads them, and saying so is the point: the previous version of this comment
// claimed the records were copied, which was true of the half that mattered and overstated for the
// rest.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '../..')
const HOOK = path.join(REPO, '.claude/hooks/docs-aitells-gate.sh')

/** A transcript line carrying one tool call, in the field order the runtime actually writes. */
const record = (name, input) => JSON.stringify({ message: { content: [{ type: 'tool_use', name, input }] } })

const EDIT = (file) => record('Edit', { replace_all: false, file_path: file, old_string: 'a', new_string: 'b' })
const WRITE = (file) => record('Write', { file_path: file, content: 'x' })
/** `edits` before `file_path`: the order a regex scoped with `[^}]*` could never reach. */
const MULTI_EDIT = (file) => record('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }], file_path: file })
const AI_TELLS = record('Skill', { skill: 'ai-tells', args: 'en detect' })
const AI_TELLS_KO = record('Skill', { skill: 'ai-tells', args: 'ko detect docs/ko/guide/agent.md' })
/** A transcript line with only a timestamp: the runtime stamps every record, and the gate reads the first. */
const STAMP = (iso) => JSON.stringify({ type: 'user', timestamp: iso, message: { content: [] } })
/** An Edit as the runtime records it, in an `assistant` line with the time of the call. */
const EDIT_AT = (file, iso) => JSON.stringify({ type: 'assistant', timestamp: iso, message: JSON.parse(EDIT(file)).message })
/** How the runtime records a Stop hook's block: an attachment carrying the hook's message. */
const BLOCK_AT = (iso, text = 'This session changed docs/ prose without an ai-tells pass for: ko. Run …') =>
  JSON.stringify({ type: 'attachment', timestamp: iso, attachment: { type: 'hook_blocking_error', hookEvent: 'Stop', blockingError: { blockingError: text, command: 'command hook 3' } } })
/** A dump of a whole API request: it replays past tool calls and has no timestamp of its own. */
const REQUEST_BLOB = (file) => JSON.stringify({ type: 'api-request-blob', hash: 'h', message: JSON.parse(EDIT(file)).message })

/**
 * Run the gate over a transcript built from `lines`. Returns its stdout (a JSON verdict, or '').
 *
 * `cwd` defaults to a directory that is not a git repository, so the transcript is the only source
 * and the real checkout's working tree cannot leak into a verdict. Tests of the git source pass one.
 */
function run(lines, { stopHookActive = false, cwd } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'aitells-'))
  const tx = path.join(dir, 'transcript.jsonl')
  writeFileSync(tx, lines.join('\n') + '\n')
  try {
    const r = spawnSync('bash', [HOOK], {
      input: JSON.stringify({ transcript_path: tx, stop_hook_active: stopHookActive, cwd: cwd ?? dir }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: cwd ?? dir },
      // A hung hook would block the worker for good: the call is synchronous, so vitest's timer cannot
      // stop it. Killed here, `status` is null and the assertion below fails instead.
      timeout: 20_000,
    })
    expect(r.status, r.stderr).toBe(0)
    return r.stdout.trim()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const blocked = (lines, opts) => {
  const out = run(lines, opts)
  return out !== '' && JSON.parse(out).decision === 'block'
}

describe('which docs edits the gate can see', () => {
  it('sees one made with Edit, where file_path is not the first key', () => {
    // The regression this file exists for. `Edit` is how an existing document is changed.
    expect(blocked([EDIT('/repo/docs/guide/agent.md')])).toBe(true)
  })

  it('sees one made with Write', () => {
    expect(blocked([WRITE('/repo/docs/guide/agent.md')])).toBe(true)
  })

  it('sees a translated doc under docs/ko', () => {
    expect(blocked([EDIT('/repo/docs/ko/guide/agent.md')])).toBe(true)
    expect(blocked([EDIT('/repo/docs/ko/guide/agent.md'), AI_TELLS_KO])).toBe(false)
  })

  it('sees Markdown at any depth under docs/', () => {
    // The prose said `docs/*.md`, which in a reader's head excludes a nested path even though the
    // shell glob and the jq filter both take it. Every doc in this repo is nested.
    for (const f of ['/repo/docs/a.md', '/repo/docs/guide/agent.md', '/repo/docs/ko/reference/cli.md']) {
      expect(blocked([EDIT(f)]), f).toBe(true)
    }
  })

  it('does not fire on an edit outside docs/', () => {
    expect(blocked([EDIT('/repo/packages/relay/src/server.ts'), WRITE('/repo/AGENTS.md')])).toBe(false)
  })

  it('sees a MultiEdit whose file_path comes after its edits', () => {
    // The order a `[^}]*` scan cannot reach, because the `}` closing the first edit ends the scan.
    // `MultiEdit` writes no records on this machine today, which is exactly why a half-blind matcher
    // for it would go unnoticed if it came back.
    expect(blocked([MULTI_EDIT('/repo/docs/guide/agent.md')])).toBe(true)
  })

  it('counts only .md, not every suffix that starts with it', () => {
    for (const f of ['/repo/docs/a.mdx', '/repo/docs/a.md.bak', '/repo/docs/a.markdown']) {
      expect(blocked([EDIT(f)]), f).toBe(false)
    }
  })

  it('does not depend on the transcript being written without spaces', () => {
    // The runtime writes compact JSON today. A matcher that only works because of that is one
    // serialisation change away from counting zero, which is the regression this file is about.
    const spaced = JSON.stringify(JSON.parse(EDIT('/repo/docs/guide/agent.md')), null, 1)
      .replace(/\n\s*/g, ' ')
    expect(blocked([spaced])).toBe(true)
  })

  it('does not fire on a docs path that is only mentioned in the replaced text', () => {
    // `[^}]*` keeps the match inside the same `input` object, so a source edit whose old_string
    // quotes a docs path is not a docs edit. Scoping to the whole line would have counted it.
    const line = record('Edit', {
      replace_all: false,
      file_path: '/repo/packages/relay/src/server.ts',
      old_string: 'see docs/guide/agent.md',
      new_string: 'see the guide',
    })
    expect(blocked([line])).toBe(false)
  })
})

describe('the hook agrees with a real parse of the same transcript', () => {
  // **The oracle.** Every case above asserts one shape at a time, which is how a matcher and its
  // tests come to agree with each other about a wrong shape — the failure this whole file exists
  // for. This one computes the answer independently, by parsing, and asks the hook to match it.
  const CORPUS = [
    EDIT('/repo/docs/guide/agent.md'),
    WRITE('/repo/docs/ko/guide/agent.md'),
    MULTI_EDIT('/repo/docs/reference/cli.md'),
    EDIT('/repo/packages/relay/src/server.ts'),
    EDIT('/repo/docs/a.mdx'),
    record('Edit', { replace_all: false, file_path: '/repo/src/x.ts', old_string: 'docs/guide/agent.md', new_string: '' }),
    'not json at all',
  ]

  /** What a JSON parse says the answer is, with no regard for how the line is spelled. */
  const byParsing = (lines) => lines.filter((line) => {
    let rec
    try { rec = JSON.parse(line) } catch { return false }
    return (rec.message?.content ?? []).some((c) =>
      c.type === 'tool_use'
      && ['Edit', 'Write', 'MultiEdit'].includes(c.name)
      && /\/docs\/.*\.md$/.test(c.input?.file_path ?? ''))
  }).length

  it('blocks exactly when a parse finds a docs edit', () => {
    expect(byParsing(CORPUS), 'three docs edits, three decoys, one unparseable line').toBe(3)
    expect(blocked(CORPUS)).toBe(true)
    expect(blocked(CORPUS.filter((l) => byParsing([l]) === 0)), 'decoys alone').toBe(false)
  })
})

describe('what satisfies it', () => {
  it('an ai-tells run in the same session', () => {
    expect(blocked([EDIT('/repo/docs/guide/agent.md'), AI_TELLS])).toBe(false)
  })

  it('but not the reminder text that merely names the skill', () => {
    // The reminder is injected into the transcript and says "run /ai-tells detect". Matching on the
    // prose rather than the invocation key would let the gate satisfy itself.
    const reminder = JSON.stringify({ message: { content: [{ type: 'text', text: 'Run /ai-tells detect before finishing.' }] } })
    expect(blocked([EDIT('/repo/docs/guide/agent.md'), reminder])).toBe(true)
  })
})

describe('each language needs its own pass', () => {
  // **Why this exists.** One `ai-tells en detect` used to satisfy the gate for a session that had
  // rewritten Korean pages too, and the KO pass was skipped on exactly that basis (2026-12-06).
  // The two rule files check different things — translationese and connective-ending commas in KO,
  // em-dash asides in EN — so one cannot stand in for the other.
  it('an EN pass does not cover a KO change', () => {
    const out = run([EDIT('/repo/docs/ko/guide/agent.md'), AI_TELLS])
    expect(JSON.parse(out).decision).toBe('block')
    expect(JSON.parse(out).reason).toMatch(/for: ko\./)
  })

  it('a KO pass does not cover an EN change', () => {
    const out = run([EDIT('/repo/docs/guide/agent.md'), AI_TELLS_KO])
    expect(JSON.parse(out).reason).toMatch(/for: en\./)
  })

  it('both changed and both passed is satisfied, and both missing names both', () => {
    const both = [EDIT('/repo/docs/guide/agent.md'), EDIT('/repo/docs/ko/guide/agent.md')]
    expect(blocked([...both, AI_TELLS, AI_TELLS_KO])).toBe(false)
    expect(JSON.parse(run(both)).reason).toMatch(/for: en and ko\./)
  })

  it('reads the language case-insensitively, and a run with no language counts for neither', () => {
    expect(blocked([EDIT('/repo/docs/ko/a.md'), record('Skill', { skill: 'ai-tells', args: 'KO detect' })])).toBe(false)
    expect(blocked([EDIT('/repo/docs/ko/a.md'), record('Skill', { skill: 'ai-tells' })])).toBe(true)
    expect(blocked([EDIT('/repo/docs/a.md'), record('Skill', { skill: 'ai-tells', args: 'detect en' })])).toBe(true)
  })

  it('does not count another skill whose arguments name a language', () => {
    expect(blocked([EDIT('/repo/docs/ko/a.md'), record('Skill', { skill: 'write-docs', args: 'ko translate' })])).toBe(true)
  })
})

describe('a change it already blocked for is not counted again', () => {
  // "Stop again and this passes" held for one turn only: the next turn counted the same change and
  // blocked again. A session 26 days old had edited a KO page on day 3 and was blocked 18 times on
  // 2026-12-06, in turns that never touched docs. A block the user stopped through is a deliberate
  // skip of what it covered, so only changes after the latest block count.
  const T0 = '2026-11-13T07:36:00.000Z'
  const BLOCKED = '2026-12-06T10:04:40.922Z'
  const LATER = '2026-12-06T11:00:00.000Z'

  it('passes on later turns once the user stopped through the block', () => {
    expect(blocked([STAMP(T0), EDIT_AT('/repo/docs/ko/a.md', T0)])).toBe(true)
    expect(blocked([STAMP(T0), EDIT_AT('/repo/docs/ko/a.md', T0), BLOCK_AT(BLOCKED), STAMP(LATER)])).toBe(false)
  })

  it('blocks again for a change made after the block', () => {
    const lines = [STAMP(T0), EDIT_AT('/repo/docs/ko/a.md', T0), BLOCK_AT(BLOCKED), EDIT_AT('/repo/docs/guide/b.md', LATER)]
    expect(JSON.parse(run(lines)).reason).toMatch(/for: en\./)
  })

  it('is not moved by another Stop hook\'s block', () => {
    const other = BLOCK_AT(BLOCKED, 'Blocked: a11y-lens has pending files')
    expect(blocked([STAMP(T0), EDIT_AT('/repo/docs/ko/a.md', T0), other])).toBe(true)
  })

  it('still counts an edit whose record has no timestamp', () => {
    expect(blocked([STAMP(T0), BLOCK_AT(BLOCKED), EDIT('/repo/docs/ko/a.md')])).toBe(true)
  })

  it('does not let an ai-tells run from before the block cover a change after it', () => {
    const runAt = (args, iso) => JSON.stringify({ type: 'assistant', timestamp: iso, message: JSON.parse(record('Skill', { skill: 'ai-tells', args })).message })
    const lines = [STAMP(T0), runAt('en detect', T0), EDIT_AT('/repo/docs/ko/a.md', T0), BLOCK_AT(BLOCKED), EDIT_AT('/repo/docs/guide/b.md', LATER)]
    expect(JSON.parse(run(lines)).reason).toMatch(/for: en\./)
    expect(blocked([...lines, runAt('en detect', LATER)])).toBe(false)
  })

  it('does not count an old edit replayed inside a request dump', () => {
    // Found replaying the real session: each `api-request-blob` line carries the whole conversation,
    // so with no timestamp to filter on it brought every pre-block edit back.
    const lines = [STAMP(T0), EDIT_AT('/repo/docs/ko/a.md', T0), BLOCK_AT(BLOCKED), REQUEST_BLOB('/repo/docs/ko/a.md')]
    expect(blocked(lines)).toBe(false)
  })
})

// Each test here builds a throwaway repository with several commits and runs the hook against it,
// several git processes per test. Under a full `pnpm test:scripts` run one took 6.6 s and another
// 7.4 s, over vitest's 5 s default, while passing alone in about 2 s: a time limit, not a defect.
describe('changes made outside the editing tools', { timeout: 30_000 }, () => {
  // A session that rewrites docs with a script through Bash leaves no Edit/Write record. The
  // 2026-12-06 reference rewrite did almost all of its edits that way, so the transcript-only gate
  // saw next to nothing. git answers instead: uncommitted changes, and this branch's commits made
  // since the session's first timestamp.
  let repo
  const g = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...gitEnv } }).trim()
  let gitEnv = {}
  const HOUR_AGO = new Date(Date.now() - 3600_000).toISOString()

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'aitells-git-'))
    gitEnv = {}
    g('init', '-q', '-b', 'main')
    g('config', 'user.email', 't@example.com')
    g('config', 'user.name', 'T')
    mkdirSync(path.join(repo, 'docs', 'ko'), { recursive: true })
    writeFileSync(path.join(repo, 'docs', 'a.md'), 'a\n')
    writeFileSync(path.join(repo, 'docs', 'ko', 'a.md'), 'a\n')
    gitEnv = { GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' }
    g('add', '-A')
    g('commit', '-q', '-m', 'base')
    gitEnv = {}
    g('checkout', '-q', '-b', 'docs/x')
  }, 30_000)
  afterEach(() => rmSync(repo, { recursive: true, force: true }))

  it('sees an uncommitted KO change no tool call recorded', () => {
    writeFileSync(path.join(repo, 'docs', 'ko', 'a.md'), 'changed\n')
    const out = run([STAMP(HOUR_AGO)], { cwd: repo })
    expect(JSON.parse(out).reason).toMatch(/for: ko\./)
    expect(blocked([STAMP(HOUR_AGO), AI_TELLS_KO], { cwd: repo })).toBe(false)
  })

  it('sees an untracked new page', () => {
    writeFileSync(path.join(repo, 'docs', 'new.md'), 'new\n')
    expect(JSON.parse(run([STAMP(HOUR_AGO)], { cwd: repo })).reason).toMatch(/for: en\./)
  })

  it('sees a commit this branch made during the session', () => {
    writeFileSync(path.join(repo, 'docs', 'ko', 'a.md'), 'committed\n')
    g('commit', '-qam', 'ko change')
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(true)
  })

  it('does not count a commit from before the session began', () => {
    writeFileSync(path.join(repo, 'docs', 'ko', 'a.md'), 'old\n')
    gitEnv = { GIT_AUTHOR_DATE: '2020-06-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-06-01T00:00:00Z' }
    g('commit', '-qam', 'old ko change')
    gitEnv = {}
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(false)
  })

  it('still sees the commit when the transcript is long', () => {
    // `jq | head -n 1` killed jq with SIGPIPE on a long transcript, and `pipefail` turned that into
    // an empty start time, switching the commit check off for long sessions (reproduced at 94k lines).
    writeFileSync(path.join(repo, 'docs', 'ko', 'a.md'), 'committed\n')
    g('commit', '-qam', 'ko change')
    const long = [STAMP(HOUR_AGO), ...Array.from({ length: 5000 }, () => STAMP(new Date().toISOString()))]
    expect(blocked(long, { cwd: repo })).toBe(true)
  })

  it('still sees the commit after it was pushed with -u', () => {
    // With `@{upstream}` first among the bases, a pushed branch measured only its unpushed commits.
    const remote = mkdtempSync(path.join(tmpdir(), 'aitells-remote-'))
    try {
      execFileSync('git', ['init', '-q', '--bare', remote])
      g('remote', 'add', 'origin', remote)
      g('push', '-q', 'origin', 'main')
      g('fetch', '-q', 'origin')
      writeFileSync(path.join(repo, 'docs', 'ko', 'a.md'), 'pushed\n')
      g('commit', '-qam', 'ko change')
      g('push', '-q', '-u', 'origin', 'docs/x')
      expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(true)
    } finally {
      rmSync(remote, { recursive: true, force: true })
    }
  })

  it('sees a page whose path has a space', () => {
    // `status --porcelain` quotes such a path even with core.quotepath off, and the quote kept it
    // from matching `^docs/`.
    writeFileSync(path.join(repo, 'docs', 'ko', 'a b.md'), 'x\n')
    expect(JSON.parse(run([STAMP(HOUR_AGO)], { cwd: repo })).reason).toMatch(/for: ko\./)
  })

  it('does not count an uncommitted page last touched before the session began', () => {
    // Stop runs every turn: work in progress left by the user or an earlier session would otherwise
    // block a session that never touched docs, once per turn.
    const f = path.join(repo, 'docs', 'ko', 'a.md')
    writeFileSync(f, 'left over\n')
    const old = new Date('2020-06-01T00:00:00Z')
    utimesSync(f, old, old)
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(false)
  })

  it('does not count a deleted page, uncommitted or committed', () => {
    rmSync(path.join(repo, 'docs', 'ko', 'a.md'))
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(false)
    g('commit', '-qam', 'delete ko page')
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(false)
  })

  it('does not count a commit or an uncommitted page from before its last block', () => {
    const f = path.join(repo, 'docs', 'ko', 'a.md')
    writeFileSync(f, 'committed before the block\n')
    gitEnv = { GIT_AUTHOR_DATE: HOUR_AGO, GIT_COMMITTER_DATE: HOUR_AGO }
    g('commit', '-qam', 'ko change')
    gitEnv = {}
    writeFileSync(path.join(repo, 'docs', 'b.md'), 'left before the block\n')
    const before = new Date(Date.now() - 1800_000)
    utimesSync(path.join(repo, 'docs', 'b.md'), before, before)
    const BLOCK = new Date(Date.now() - 600_000).toISOString()
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(true)
    expect(blocked([STAMP(HOUR_AGO), BLOCK_AT(BLOCK)], { cwd: repo })).toBe(false)
    writeFileSync(f, 'changed after the block\n')
    expect(JSON.parse(run([STAMP(HOUR_AGO), BLOCK_AT(BLOCK)], { cwd: repo })).reason).toMatch(/for: ko\./)
  })

  it('does not count a page the session changed and then deleted in a later commit', () => {
    // `--diff-filter=d` drops the deletion entry, not the earlier commit that modified the page.
    writeFileSync(path.join(repo, 'docs', 'ko', 'a.md'), 'changed\n')
    g('commit', '-qam', 'ko change')
    g('rm', '-q', 'docs/ko/a.md')
    g('commit', '-qm', 'delete ko page')
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(false)
  })

  it('does not count non-Markdown under docs/ or Markdown elsewhere', () => {
    mkdirSync(path.join(repo, 'docs', '.vitepress'), { recursive: true })
    writeFileSync(path.join(repo, 'docs', '.vitepress', 'config.ts'), 'x\n')
    writeFileSync(path.join(repo, 'README.md'), 'x\n')
    expect(blocked([STAMP(HOUR_AGO)], { cwd: repo })).toBe(false)
  })
})

describe('it fails open where it must', () => {
  it('passes when re-entered after its own block', () => {
    // Without this a scripting error blocks the session forever.
    expect(blocked([EDIT('/repo/docs/guide/agent.md')], { stopHookActive: true })).toBe(false)
  })

  it('passes when the transcript is missing', () => {
    const r = spawnSync('bash', [HOOK], {
      input: JSON.stringify({ transcript_path: '/nowhere/at/all.jsonl' }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: REPO },
    })
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe('')
  })

  it('passes on a payload it cannot parse', () => {
    const r = spawnSync('bash', [HOOK], { input: 'not json', encoding: 'utf8', env: { ...process.env } })
    expect(r.status, 'a Stop hook that dies would block every session').toBe(0)
  })
})

describe('the message reaches a contributor who does not read Korean', () => {
  // `.claude/` is committed, so these hooks fire for anyone working in the repo with Claude Code —
  // #698 arrived from a first-time contributor carrying a `.work/reviews/` record, which exists only
  // because a hook demanded one. A block written in Korean is unreadable to exactly the people
  // AGENTS.md says to write English for.
  it('blocks in English', () => {
    const out = run([EDIT('/repo/docs/guide/agent.md')])
    expect(JSON.parse(out).reason).not.toMatch(/[가-힣]/)
  })
})
