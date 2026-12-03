// The parsers are unit-tested next door. This drives the actual CLI against a throwaway git
// repository, because the part that broke twice was the wiring, not the parsing: reading
// changesets at a merge that had already deleted them, and counting only ADDED ones so a PR that
// amended an existing entry was reported as a gap.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { cpSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'check-changeset.mjs')

// **The budget is sized to the work, and that is a decision rather than a retreat (#1277).** One test
// here is a real git history: up to ~25 process spawns plus a run of the audit CLI, about a second
// of work on an idle Mac. vitest's 5 s default is sized for in-process unit tests, so under a loaded
// full suite this file timed out while every assertion in it held. Pass and fail are still decided by
// what the CLI prints and exits with.
//
// The test timeout cannot catch a hang here: every test is synchronous, and vitest measures a
// synchronous test only after it returns. So each spawn carries its own `timeout`, which is what turns
// a git waiting on a lock into a red test rather than a worker that never comes back.
vi.setConfig({ testTimeout: 30_000 })
const SPAWN_TIMEOUT = 20_000

let repo
// Identity through the environment rather than `git config`: two fewer processes per fixture.
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t.t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t.t' }
// git by absolute path, resolved once. node resolves a bare `git` by trying each PATH entry in turn,
// and on macOS every miss costs ~5 ms in a process descended from a shebang-launched node — which
// `pnpm` is. Under pnpm's PATH that was ~55 ms a call against ~10 ms, measured. Bare `git` on
// Windows, which has no `/bin/sh` to ask and does not pay that cost. `resolve` because a relative
// PATH entry yields a relative answer, and the calls below run with `cwd` set to the fixture repo.
const GIT = process.platform === 'win32'
  ? 'git'
  : resolve(execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim())
const git = (...args) => execFileSync(GIT, args, { cwd: repo, encoding: 'utf8', env: GIT_ENV, timeout: SPAWN_TIMEOUT }).trim()

/** Commit `files` on a branch and merge it with a GitHub-shaped merge subject. */
function mergePr(number, branch, files) {
  git('checkout', '-q', '-b', branch)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(repo, dirname(path)), { recursive: true })
    writeFileSync(join(repo, path), body)
  }
  git('add', '-A')
  git('commit', '-q', '-m', `work for #${number}`)
  git('checkout', '-q', 'main')
  git('merge', '--no-ff', '-q', branch, '-m', `Merge pull request #${number} from me/${branch}`)
}

/**
 * Runs the audit; returns {code, out, stdout, stderr} rather than throwing, since a gap exits 1.
 * `out` is both streams joined — most assertions only care that a number was mentioned.
 */
function audit(since = 'v0') {
  const opts = { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: SPAWN_TIMEOUT }
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, '--audit', since], opts)
    return { code: 0, stdout, stderr: '', out: stdout }
  } catch (e) {
    const stdout = e.stdout ?? '', stderr = e.stderr ?? ''
    return { code: e.status, stdout, stderr, out: stdout + stderr }
  }
}

// The starting repository is built once and copied per test. Each of these tests is ~25 process
// spawns of real work, so under a loaded suite the seven it took to rebuild the same `init` commit
// every time were a third of what pushed them past the test timeout (#1277). A copy is a file
// operation and spawns nothing; every test still starts from its own repository.
let template
beforeAll(() => {
  template = repo = mkdtempSync(join(tmpdir(), 'tapflow-audit-template-'))
  git('init', '-q', '-b', 'main')
  git('config', 'commit.gpgsign', 'false')
  mkdirSync(join(repo, '.changeset'), { recursive: true })
  writeFileSync(join(repo, '.changeset', 'README.md'), 'changesets')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  git('tag', 'v0')
})
afterAll(() => rmSync(template, { recursive: true, force: true }))

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'tapflow-audit-'))
  cpSync(template, repo, { recursive: true })
})

afterEach(() => rmSync(repo, { recursive: true, force: true }))

const CHANGESET = (body) => `---\n"@tapflowio/relay": patch\n---\n\n${body}\n`

/**
 * Runs the **PR gate** — the same script with no `--audit` — against a base ref in the throwaway repo.
 *
 * The audit is what this file was built for, and the gate had no integration coverage at all: its
 * branches are unit-tested as pure functions and nothing drove the wiring. That is the half this file's
 * own header says broke twice.
 */
function gate(base = 'main') {
  const opts = { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PR_BODY: '' }, timeout: SPAWN_TIMEOUT }
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, base], opts)
    return { code: 0, out: stdout }
  } catch (e) {
    return { code: e.status, out: (e.stdout ?? '') + (e.stderr ?? '') }
  }
}

/** Commit `files` on a branch off main and leave HEAD there — the shape the gate sees on a PR. */
function branchWith(files) {
  git('checkout', '-q', '-b', 'feature')
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(repo, dirname(path)), { recursive: true })
    writeFileSync(join(repo, path), body)
  }
  git('add', '-A')
  git('commit', '-q', '-m', 'work')
}

const SHIPPED = 'packages/relay/src/thing.ts'

describe('the PR gate asks for a root CHANGELOG entry', () => {
  // The root CHANGELOG is hand-written and had nothing enforcing it, so it went four days and 22
  // merged PRs stale while every one of those PRs carried a changeset. The rule was in CONTRIBUTING
  // and the enforcement was in neither place.
  it('fails a changeset that leaves the root CHANGELOG untouched', () => {
    branchWith({ [SHIPPED]: 'export const a = 1\n', '.changeset/x.md': CHANGESET('a fix') })
    const r = gate()
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/no entry in the root CHANGELOG/i)
    expect(r.out).toContain('.changeset/x.md')
  })

  it('passes when the branch also writes the entry', () => {
    branchWith({
      [SHIPPED]: 'export const a = 1\n',
      '.changeset/x.md': CHANGESET('a fix'),
      'CHANGELOG.md': '## [Unreleased]\n\n### Fixed\n\n- a fix\n',
    })
    expect(gate().code).toBe(0)
  })

  // Not every changeset earns an entry — half a typing cycle is invisible to a user, and forcing a line
  // for each would fill the file with noise nobody can act on. Opting out is a written decision.
  it('passes when the changeset says it is internal', () => {
    branchWith({
      [SHIPPED]: 'export const a = 1\n',
      '.changeset/x.md': `${CHANGESET('typing only')}\n<!-- changelog: internal — no observable behaviour -->\n`,
    })
    expect(gate().code).toBe(0)
  })

  // **Not an ordering claim, and a first draft said it was.** There is no gate "ahead of" this one — the
  // changelog block runs *before* the missing-changeset error, and this passes because a branch with no
  // changeset has nothing to owe an entry for. Stating the wrong mechanism is worse than stating none: it
  // reads as covering an ordering that a later edit could break silently. The assertion that matters is
  // that this branch prints the *changeset* instruction and not the changelog one, since a contributor
  // told to write a CHANGELOG entry when what they are missing is a changeset goes to the wrong file.
  it('tells a branch with no changeset to add one, not to write a changelog entry', () => {
    branchWith({ [SHIPPED]: 'export const a = 1\n' })
    const r = gate()
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/adds no changeset/i)
    expect(r.out).not.toMatch(/no entry in the root CHANGELOG/i)
  })

  // Deleting the file is not writing in it. `changed` comes from a bare `--name-only`, which lists a
  // deletion like any other path, so the first draft of the demand was satisfied by removing the file.
  it('does not accept deleting the CHANGELOG as writing an entry', () => {
    writeFileSync(join(repo, 'CHANGELOG.md'), '## [Unreleased]\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'a changelog to delete')
    git('checkout', '-q', '-b', 'feature')
    mkdirSync(join(repo, dirname(SHIPPED)), { recursive: true })
    writeFileSync(join(repo, SHIPPED), 'export const a = 1\n')
    writeFileSync(join(repo, '.changeset', 'x.md'), CHANGESET('a fix'))
    rmSync(join(repo, 'CHANGELOG.md'))
    git('add', '-A')
    git('commit', '-q', '-m', 'work')
    const r = gate()
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/no entry in the root CHANGELOG/i)
  })

  // The mirror of the amended case: satisfying the demand must actually pass. Widening the demand to
  // `AMR` while the success path still counted only `added` made this a false failure.
  it('passes an amended changeset that does write its entry', () => {
    writeFileSync(join(repo, '.changeset', 'existing.md'), CHANGESET('first pass'))
    git('add', '-A')
    git('commit', '-q', '-m', 'earlier changeset')
    branchWith({
      [SHIPPED]: 'export const a = 1\n',
      '.changeset/existing.md': CHANGESET('first pass, now also this'),
      'CHANGELOG.md': '## [Unreleased]\n\n### Fixed\n\n- also this\n',
    })
    expect(gate().code).toBe(0)
  })

  // The amended and renamed cases, which keying on `--diff-filter=A` let through. A follow-up that
  // extends an existing unconsumed changeset with new behaviour is the ordinary shape of a second PR on
  // one subject, and it was invisible.
  it('demands an entry for an amended changeset, not only a new one', () => {
    writeFileSync(join(repo, '.changeset', 'existing.md'), CHANGESET('first pass'))
    git('add', '-A')
    git('commit', '-q', '-m', 'earlier changeset')
    branchWith({ [SHIPPED]: 'export const a = 1\n', '.changeset/existing.md': CHANGESET('first pass, now also this') })
    const r = gate()
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/no entry in the root CHANGELOG/i)
  })
})

describe('audit --audit against real git history', () => {
  it('reports a merge that shipped code without a changeset', () => {
    mergePr(101, 'fix-a', { 'packages/relay/src/a.ts': 'export const a = 1\n' })
    const { code, out } = audit()
    expect(code).toBe(1)
    expect(out).toContain('#101')
  })

  it('stays quiet when the same merge carries its changeset', () => {
    mergePr(101, 'fix-a', {
      'packages/relay/src/a.ts': 'export const a = 1\n',
      '.changeset/fix-a.md': CHANGESET('Fixes a.'),
    })
    expect(audit().code).toBe(0)
  })

  // The reason this feature exists. Without it the gap is reported for the whole release cycle,
  // and confirming it is a false alarm means matching changesets to merges by hand every run.
  it('clears an earlier merge when a later changeset declares it backfills it', () => {
    mergePr(101, 'fix-a', { 'packages/relay/src/a.ts': 'export const a = 1\n' })
    mergePr(102, 'backfill', { '.changeset/late.md': CHANGESET('Fixes a.\n\nBackfills: #101') })
    const { code, out } = audit()
    expect(code).toBe(0)
    expect(out).toContain('Every merge')
  })

  it('does not clear a merge the backfill did not name', () => {
    mergePr(101, 'fix-a', { 'packages/relay/src/a.ts': 'export const a = 1\n' })
    mergePr(103, 'fix-b', { 'packages/relay/src/b.ts': 'export const b = 1\n' })
    mergePr(102, 'backfill', { '.changeset/late.md': CHANGESET('Fixes a.\n\nBackfills: #101') })
    const { code, out } = audit()
    expect(code).toBe(1)
    expect(out).toContain('#103')
    expect(out).not.toContain('#101')
  })

  // A PR that extends an existing entry is still writing release notes. Counting only ADDED
  // changesets reported #420 as a gap when it had amended the clipboard entry.
  it('accepts an amended changeset, not just a new one', () => {
    mergePr(101, 'first', {
      'packages/relay/src/a.ts': 'export const a = 1\n',
      '.changeset/entry.md': CHANGESET('Fixes a.'),
    })
    mergePr(102, 'follow-up', {
      'packages/relay/src/a.ts': 'export const a = 2\n',
      '.changeset/entry.md': CHANGESET('Fixes a, and b as well.'),
    })
    expect(audit().code).toBe(0)
  })

  // `changeset version` consumes changesets and bumps every package.json. Reading them at that
  // merge fails outright — they no longer exist there.
  it('does not choke on the release merge, which deletes changesets', () => {
    mergePr(101, 'fix-a', {
      'packages/relay/src/a.ts': 'export const a = 1\n',
      '.changeset/entry.md': CHANGESET('Fixes a.'),
    })
    git('checkout', '-q', '-b', 'release')
    rmSync(join(repo, '.changeset', 'entry.md'))
    writeFileSync(join(repo, 'packages/relay/package.json'), '{"version":"0.2.0"}\n')
    writeFileSync(join(repo, 'packages/relay/CHANGELOG.md'), '## 0.2.0\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'release')
    git('checkout', '-q', 'main')
    git('merge', '--no-ff', '-q', 'release', '-m', 'Merge pull request #199 from me/release')

    const { code, out } = audit()
    expect(code).toBe(0)
    expect(out).not.toMatch(/fatal|does not exist/)
  })

  // Removing a shipped file is the highest-consequence change there is. Narrowing the file list
  // to added/changed dropped deletions from the check, and every test still passed.
  it('reports a merge that DELETES published source without a changeset', () => {
    mergePr(101, 'add-b', {
      'packages/relay/src/b.ts': 'export const b = 1\n',
      '.changeset/add-b.md': CHANGESET('Adds b.'),
    })
    git('checkout', '-q', '-b', 'rip')
    rmSync(join(repo, 'packages/relay/src/b.ts'))
    git('add', '-A')
    git('commit', '-q', '-m', 'remove b')
    git('checkout', '-q', 'main')
    git('merge', '--no-ff', '-q', 'rip', '-m', 'Merge pull request #201 from me/rip')

    const { code, out } = audit()
    expect(code).toBe(1)
    expect(out).toContain('#201')
  })

  // The marker switches a gate off, and every doc in this repo prints it verbatim. A changeset
  // that documents the convention must not clear whatever number the example names.
  it('ignores a backfill claim quoted inside a code fence', () => {
    mergePr(101, 'fix-a', { 'packages/relay/src/a.ts': 'export const a = 1\n' })
    mergePr(102, 'docs', {
      '.changeset/late.md': CHANGESET('Explains the rule:\n\n```\nBackfills: #101\n```\n'),
    })
    const { code, out } = audit()
    expect(code).toBe(1)
    expect(out).toContain('#101')
  })

  // A claim can only speak for what already happened.
  it('does not let a claim pre-clear a merge that lands after it', () => {
    mergePr(102, 'early-claim', { '.changeset/early.md': CHANGESET('Later.\n\nBackfills: #101') })
    mergePr(101, 'fix-a', { 'packages/relay/src/a.ts': 'export const a = 1\n' })
    const { code, out } = audit()
    expect(code).toBe(1)
    expect(out).toContain('#101')
  })

  // Claim it, then think better of it: nothing reaches the changelog, so the gap is real again.
  it('stops honouring a claim whose changeset was dropped afterwards', () => {
    mergePr(101, 'fix-a', { 'packages/relay/src/a.ts': 'export const a = 1\n' })
    mergePr(102, 'backfill', { '.changeset/late.md': CHANGESET('Fixes a.\n\nBackfills: #101') })
    git('checkout', '-q', '-b', 'undo')
    rmSync(join(repo, '.changeset', 'late.md'))
    git('add', '-A')
    git('commit', '-q', '-m', 'drop it')
    git('checkout', '-q', 'main')
    git('merge', '--no-ff', '-q', 'undo', '-m', 'Merge pull request #103 from me/undo')

    const { code, out } = audit()
    expect(code).toBe(1)
    expect(out).toContain('#101')
  })

  it('counts a renamed changeset, which is still a changeset', () => {
    mergePr(101, 'first', {
      'packages/relay/src/a.ts': 'export const a = 1\n',
      '.changeset/old-name.md': CHANGESET('Fixes a.'),
    })
    git('checkout', '-q', '-b', 'rename')
    git('mv', '.changeset/old-name.md', '.changeset/new-name.md')
    writeFileSync(join(repo, 'packages/relay/src/a.ts'), 'export const a = 2\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'rename and edit')
    git('checkout', '-q', 'main')
    git('merge', '--no-ff', '-q', 'rename', '-m', 'Merge pull request #102 from me/rename')

    expect(audit().code).toBe(0)
  })

  // stdout carries the verdict, stderr the diagnosis, so `2>/dev/null` leaves a caller with the
  // answer and nothing else. One line of the guidance block stayed on stdout and broke that.
  it('keeps stdout empty when there are gaps, and puts the whole report on stderr', () => {
    mergePr(101, 'fix-a', { 'packages/relay/src/a.ts': 'export const a = 1\n' })
    const { code, stdout, stderr } = audit()
    expect(code).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('#101')
    expect(stderr).toContain('Backfills:')          // the guidance block travels with it
  })

  it('puts only the verdict on stdout when there is nothing to report', () => {
    mergePr(101, 'fix-a', {
      'packages/relay/src/a.ts': 'export const a = 1\n',
      '.changeset/fix-a.md': CHANGESET('Fixes a.'),
    })
    const { code, stdout } = audit()
    expect(code).toBe(0)
    expect(stdout.trim()).toBe('Every merge that changed published source carries a changeset.')
  })

  it('ignores a bot merge, which can never carry a changeset', () => {
    mergePr(104, 'dependabot/npm/foo', { 'packages/relay/package.json': '{"a":1}\n' })
    expect(audit().code).toBe(0)
  })

  // Three shapes the audit reported as gaps during the v0.18.0 release, none of them real. Each
  // was diagnosed by hand there; these are what stop the next release paying for it again.

  it('ignores main being merged back into a feature branch', () => {
    // Not a PR landing — someone refreshing their branch. It rides onto main inside their PR, and
    // diffed against its first parent it shows everything main did since the fork, all of which
    // already had changesets. One such commit reported 32 files.
    // The branch has to fork BEFORE main moves, or the back-merge carries nothing and the test
    // passes with or without the fix — measured, that is exactly what a first attempt did.
    git('checkout', '-q', '-b', 'long-running')
    writeFileSync(join(repo, 'README.md'), 'notes\n')
    git('add', '-A'); git('commit', '-q', '-m', 'docs while main moved on')
    git('checkout', '-q', 'main')

    mergePr(201, 'shipped', {
      'packages/relay/src/a.ts': 'export const a = 1\n',
      '.changeset/a.md': CHANGESET('Ships a.'),
    })
    // …and released, so the changeset that covered it is gone by the time the back-merge happens.
    // That is the real shape: the back-merge carries the source without the note.
    git('rm', '-q', '.changeset/a.md')
    writeFileSync(join(repo, 'packages/relay/CHANGELOG.md'), '# relay\n\n## 0.2.0\n')
    git('add', '-A'); git('commit', '-q', '-m', 'chore: release v0.2.0')

    git('checkout', '-q', 'long-running')
    git('merge', '--no-ff', '-q', 'main', '-m', "Merge remote-tracking branch 'origin/main' into long-running")
    git('checkout', '-q', 'main')
    git('merge', '--no-ff', '-q', 'long-running', '-m', 'Merge pull request #202 from me/long-running')

    expect(audit().code).toBe(0)
  })

  it('ignores a merge that only touched a private package', () => {
    // A test-only helper nobody installs. The PR gate got this right and the audit did not, which
    // is how one repository came to hold two answers about the same commit.
    mergePr(203, 'helpers', {
      'packages/test-utils/package.json': '{"name":"@tapflowio/test-utils","private":true}\n',
      'packages/test-utils/src/socket.ts': 'export const wait = () => {}\n',
    })
    expect(audit().code).toBe(0)
  })

  it('still reports a new published package, which has no manifest to judge it by yet', () => {
    // The direction that must not be traded away for the two above: a package appearing for the
    // first time is the case that most needs a release note.
    mergePr(204, 'new-pkg', {
      'packages/flow-capture/package.json': '{"name":"@tapflowio/flow-capture"}\n',
      'packages/flow-capture/src/index.ts': 'export const capture = () => {}\n',
    })
    const { code, out } = audit()
    expect(code).toBe(1)
    expect(out).toContain('#204')
  })
})
