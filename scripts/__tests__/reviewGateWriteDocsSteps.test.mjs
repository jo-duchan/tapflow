// The review gate asks a branch that changes docs pages to record every /write-docs step.
//
// **Written because steps with no artifact were skipped.** On 2026-12-06 a reference rewrite reached
// its PR without the whole-flow check and without the KO ai-tells pass. Each was judged covered by a
// neighbouring step, nothing recorded the decision, and only the user noticed. The gate now refuses
// a docs branch whose review record has no value for one of the steps; `skipped: <reason>` and
// `n/a: <reason>` are values, so a skip is still possible, just never silent.
//
// The hook is a shell script fed JSON on stdin, so it is exercised exactly as Claude Code runs it,
// against a throwaway repository with its own `main`.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const HOOK = join(import.meta.dirname, '..', '..', '.claude', 'hooks', 'adversarial-review-gate.sh')
const CREATE = 'gh pr create --base main'
const BRANCH = 'docs/x'
const KEYS = ['facts', 'outline', 'en-review', 'ko-review', 'ko-meaning', 'flow-en', 'flow-ko', 'ai-tells-en', 'ai-tells-ko', 'render', 'checks']

let repo
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()

function gate({ cwd = repo } = {}) {
  const res = spawnSync('bash', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command: CREATE } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
  })
  return { code: res.status, stderr: res.stderr ?? '' }
}

/** Write the branch's review record: the current HEAD plus whatever body is given. */
function record(body = '') {
  mkdirSync(join(repo, '.work', 'reviews'), { recursive: true })
  writeFileSync(join(repo, '.work', 'reviews', `${BRANCH.replaceAll('/', '__')}.md`), `HEAD: ${git('rev-parse', 'HEAD')}\n\n${body}`)
}
const steps = (lines) => `## write-docs steps\n\n${lines.join('\n')}\n\n## Checks\n\n- ok\n`
/** The keys the refusal says are missing, read from its own list rather than from anywhere in the message. */
const missingIn = (stderr) => (stderr.match(/has no value for these \/write-docs steps:([^.]*)\./)?.[1] ?? '').trim().split(/\s+/).filter(Boolean)
const allSteps = (overrides = {}) => steps(KEYS.map((k) => `- ${k}: ${overrides[k] ?? 'done'}`))

function commitOnBranch(file, content = 'changed\n') {
  mkdirSync(join(repo, file, '..'), { recursive: true })
  writeFileSync(join(repo, file), content)
  git('add', '-A')
  git('commit', '-q', '-m', `change ${file}`)
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'gate-docs-'))
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@example.com')
  git('config', 'user.name', 'T')
  mkdirSync(join(repo, 'docs', 'ko'), { recursive: true })
  writeFileSync(join(repo, 'docs', 'a.md'), 'a\n')
  writeFileSync(join(repo, 'src.ts'), 'x\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  git('checkout', '-q', '-b', BRANCH)
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

describe('a branch that changes docs pages', () => {
  it('is refused without the steps, and the message names every missing one', () => {
    commitOnBranch('docs/ko/a.md')
    record('## Facts\n\nsome review\n')
    const { code, stderr } = gate()
    expect(code).toBe(2)
    // Compared as a list: the message also names every step in its help text, so a check that only
    // looked for each key anywhere in it passed with a key dropped from the gate.
    expect(missingIn(stderr)).toEqual(KEYS)
  })

  it('passes with every step recorded', () => {
    commitOnBranch('docs/a.md')
    record(allSteps())
    expect(gate().code).toBe(0)
  })

  it('accepts a written skip, and refuses an empty value', () => {
    commitOnBranch('docs/a.md')
    record(allSteps({ 'ko-review': 'n/a: no KO change', 'flow-ko': 'skipped: one sentence changed' }))
    expect(gate().code).toBe(0)
    record(allSteps({ 'flow-en': '' }))
    const { code, stderr } = gate()
    expect(code).toBe(2)
    expect(missingIn(stderr)).toEqual(['flow-en'])
  })

  it('refuses a skip with no reason after it', () => {
    commitOnBranch('docs/a.md')
    record(allSteps({ 'flow-ko': 'skipped:', 'ai-tells-ko': 'n/a' }))
    expect(missingIn(gate().stderr)).toEqual(['flow-ko', 'ai-tells-ko'])
  })

  it('refuses when one step is missing, naming only that one', () => {
    commitOnBranch('docs/a.md')
    record(steps(KEYS.filter((k) => k !== 'ai-tells-ko').map((k) => `- ${k}: done`)))
    const { code, stderr } = gate()
    expect(code).toBe(2)
    expect(missingIn(stderr)).toEqual(['ai-tells-ko'])
  })

  it('reads the steps only inside their section', () => {
    // A line elsewhere in the record that starts with `- facts:` is not the step.
    commitOnBranch('docs/a.md')
    record(`## Notes\n\n${KEYS.map((k) => `- ${k}: done`).join('\n')}\n\n## write-docs steps\n\n- facts: done\n`)
    expect(gate().code).toBe(2)
  })

  it('is refused from a session whose cwd is a subdirectory', () => {
    // A pathspec is relative to the cwd, so from `docs/` the query looked at `docs/docs` and a
    // changed page passed with no steps recorded.
    commitOnBranch('docs/a.md')
    record('## Review\n\nfine\n')
    expect(gate({ cwd: join(repo, 'docs') }).code).toBe(2)
  })

  it('still requires the HEAD hash first', () => {
    commitOnBranch('docs/a.md')
    record(allSteps())
    commitOnBranch('docs/b.md')
    expect(gate().stderr).toMatch(/does not reference the current HEAD/)
  })
})

describe('a branch that does not change docs pages', () => {
  it('needs no steps when only code changed', () => {
    commitOnBranch('src.ts')
    record('## Review\n\nfine\n')
    expect(gate().code).toBe(0)
  })

  it('needs no steps when only the writing rules changed', () => {
    commitOnBranch('docs/AGENTS.md')
    commitOnBranch('docs/CLAUDE.md')
    record('## Review\n\nfine\n')
    expect(gate().code).toBe(0)
  })

  it('needs no steps for non-Markdown under docs/', () => {
    commitOnBranch('docs/.vitepress/config.ts')
    record('## Review\n\nfine\n')
    expect(gate().code).toBe(0)
  })

  it('needs no steps when the branch only deleted a page', () => {
    execFileSync('git', ['rm', '-q', 'docs/a.md'], { cwd: repo })
    git('commit', '-q', '-m', 'delete page')
    record('## Review\n\nfine\n')
    expect(gate().code).toBe(0)
  })

  it('needs them as soon as a page changes beside the rules', () => {
    commitOnBranch('docs/AGENTS.md')
    commitOnBranch('docs/ko/guide.md')
    record('## Review\n\nfine\n')
    expect(gate().code).toBe(2)
  })
})
