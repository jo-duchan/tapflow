import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sources, readListed } from './sourceFiles.mjs'

// Every repeating task in tapflow's Node packages is written down in contributing/periodic-work.json, with what one
// run of it starts. Each one came in as "it only runs every N seconds", and no single change ever had to look at the
// total. This holds the file to the code, so a new one, or one more process in an always-on one, changes the
// file — and the always-on budget at its top, which is the line a reviewer sees move. Rules and limits:
// contributing/periodic-work.md.
//
// **A floor, not a fence** (contributing/test-and-guard-coverage.md §3). `setInterval(` is found by its spelling; a
// recursive `setTimeout` loop cannot be told from a one-off by reading, so those carry the marker by hand and
// nothing finds one that does not. A process started by a task the ledger says starts none is caught only where a
// count test exists, which is the always-on tasks that start any.

const REPO = join(import.meta.dirname, '../..')
const LEDGER_PATH = 'contributing/periodic-work.json'

/** Browser code: its timers run in a tester's tab, not on the Mac this ledger is about. */
const EXCLUDED_PACKAGES = new Set(['dashboard'])

const MARKER = /^\s*\/\/ periodic: ([a-z0-9-]+)\s*$/
/** A call, not `typeof setInterval` or `clearInterval(`. */
const INTERVAL_CALL = /(?<![\w.])(?:(?:globalThis|global|timers)\.)?setInterval\s*\(/

export function scannedFiles() {
  const files = new Map()
  for (const pkg of sources('packages')) {
    const name = pkg.split('/')[1]
    if (EXCLUDED_PACKAGES.has(name) || !pkg.includes('/src/')) continue
    const text = readListed(join(REPO, pkg))
    if (text !== null) files.set(pkg, text)
  }
  return files
}

/** The numeric value of `const NAME = <literal>` in `text` (`30_000`, `5 * 60_000`), or null. */
export function constValue(text, name) {
  const m = new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?const\\s+${name}\\s*=\\s*([0-9_*\\s]+?)\\s*(?:\\n|$)`).exec(text)
  if (!m) return null
  return m[1].split('*').map((f) => Number(f.trim().replaceAll('_', ''))).reduce((a, b) => a * b, 1)
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const terms = (spawns) => Object.entries(spawns ?? {}).filter(([, n]) => n > 0)
/** To the hundredth, so a 7 s interval's budget need not be written to sixteen places, and the order terms are added in
 *  cannot make two equal sums differ. */
const dropZeros = (o) => Object.fromEntries(Object.entries(o).map(([k, n]) => [k, Math.round(n * 100) / 100]).filter(([, n]) => n !== 0))

/** Every way the code and the ledger disagree, as sentences. Pure, so the self-check below can break each input. */
export function problems(files, ledger, readFile = (p) => readFileSync(join(REPO, p), 'utf8')) {
  const out = []
  const marked = new Map()
  for (const [file, text] of files) {
    const lines = text.split('\n')
    lines.forEach((line, i) => {
      const m = MARKER.exec(line)
      if (m) marked.set(m[1], [...(marked.get(m[1]) ?? []), { file, line: i, after: lines.slice(i + 1, i + 3).join('\n'), text }])
      if (!INTERVAL_CALL.test(line) || line.trim().startsWith('//') || line.trim().startsWith('*')) return
      // The marker sits on one of the two lines above: `const t = x\n  ? setInterval(` takes it above the `const`.
      if (![lines[i - 1], lines[i - 2]].some((l) => l !== undefined && MARKER.test(l))) {
        out.push(`${file}:${i + 1} calls setInterval with no "// periodic: <id>" marker above it`)
      }
    })
  }
  const ids = new Set(ledger.entries.map((e) => e.id))
  for (const [id, where] of marked) if (!ids.has(id)) out.push(`marker "${id}" (${where.map((w) => `${w.file}:${w.line + 1}`).join(', ')}) has no entry in ${LEDGER_PATH}`)
  for (const id of ids) if (!marked.has(id)) out.push(`${LEDGER_PATH} lists "${id}", which no "// periodic:" marker names`)

  const computed = {}
  for (const e of ledger.entries) {
    if (e.scope !== 'always') continue
    if (e.spawns === null) { out.push(`always-on "${e.id}" has no process count: count it`); continue }
    if (terms(e.spawns).length === 0) continue
    const intervalMs = typeof e.interval === 'object' && e.interval !== null ? constValue(readFile(e.interval.file), e.interval.const) : null
    if (intervalMs === null || !(intervalMs > 0)) {
      out.push(`always-on "${e.id}" starts processes, so its interval must name a constant the check can read (const NAME = <number>)`)
      continue
    }
    // The constant's value is only the interval if the timer uses it: a literal at the call would pass with the
    // constant untouched. `via` names what the call uses instead when it takes the constant as a default. Each must be
    // the whole expression, not part of one: `RESOURCE_REPORT_INTERVAL_MS / 5` contains the name and runs five times
    // as often as the budget says.
    for (const w of marked.get(e.id) ?? []) {
      const whole = (name) => new RegExp(`,\\s*${escape(name)}\\s*\\)`).test(w.after)
      const uses = e.interval.via
        ? whole(e.interval.via.call) && new RegExp(`=\\s*${escape(e.interval.via.default)}\\s*;?\\s*(?:\\n|$)`).test(w.text)
        : whole(e.interval.const)
      if (!uses) out.push(`${w.file}:${w.line + 1}: the "${e.id}" timer does not use ${e.interval.const}, the interval the budget is counted at`)
    }
    if (!e.countTest) out.push(`always-on "${e.id}" starts processes and names no countTest`)
    else {
      const countText = readFile(e.countTest)
      if (!countText.includes('periodic-work.json') || !countText.includes(`'${e.id}'`)) {
        out.push(`${e.countTest} must read its expected count for "${e.id}" from ${LEDGER_PATH}`)
      }
    }
    for (const p of e.platforms) {
      computed[p] ??= {}
      for (const [term, n] of terms(e.spawns)) computed[p][term] = (computed[p][term] ?? 0) + (n * 60_000) / intervalMs
    }
  }
  for (const p of new Set([...Object.keys(ledger.alwaysOnBudgetPerMin), ...Object.keys(computed)])) {
    const want = dropZeros(ledger.alwaysOnBudgetPerMin[p] ?? {})
    const got = dropZeros(computed[p] ?? {})
    if (JSON.stringify(Object.entries(want).sort()) !== JSON.stringify(Object.entries(got).sort())) {
      out.push(`${p}: always-on processes per minute come to ${JSON.stringify(got)}, and alwaysOnBudgetPerMin says ${JSON.stringify(want)}`)
    }
  }
  return out
}

const ledger = JSON.parse(readFileSync(join(REPO, LEDGER_PATH), 'utf8'))

describe('periodic work ledger (contributing/periodic-work.json)', () => {
  const files = scannedFiles()

  it('matches the code', () => {
    expect(problems(files, ledger)).toEqual([])
  })

  // What was there when this landed (2026-12-11): a scan that stops finding them passes vacuously.
  it('scans the trees the timers are in', () => {
    const calls = [...files.values()].reduce((n, t) => n + t.split('\n').filter((l) => INTERVAL_CALL.test(l) && !l.trim().startsWith('//')).length, 0)
    expect(calls).toBeGreaterThanOrEqual(25)
    for (const dir of ['agent-core', 'ios-agent', 'android-agent', 'relay', 'cli']) {
      expect([...files.keys()].some((f) => f.startsWith(`packages/${dir}/src/`))).toBe(true)
    }
  })

  // Each break below must be reported, or the check above passes while doing nothing.
  describe('reports what it exists to catch', () => {
    const clone = () => structuredClone(ledger)
    const [file, text] = [...files].find(([, t]) => t.includes('// periodic: device-list'))

    it('a setInterval with no marker', () => {
      const broken = new Map(files).set(file, text.replace('// periodic: device-list\n', ''))
      expect(problems(broken, ledger).join('\n')).toMatch(/no "\/\/ periodic: <id>" marker/)
    })

    it('a marker the ledger does not list, and an entry no marker names', () => {
      const broken = new Map(files).set('packages/x/src/new.ts', '// periodic: brand-new\nsetInterval(() => {}, 1)\n')
      expect(problems(broken, ledger).join('\n')).toMatch(/"brand-new".*has no entry/)
      const extra = clone(); extra.entries.push({ id: 'gone', platforms: ['ios'], scope: 'conditional', spawns: { base: 0 } })
      expect(problems(files, extra).join('\n')).toMatch(/lists "gone"/)
    })

    it('one more process in an always-on task, without moving the budget', () => {
      const raised = clone(); raised.entries.find((e) => e.id === 'resources').spawns.base += 1
      expect(problems(files, raised).join('\n')).toMatch(/ios: always-on processes per minute/)
    })

    it('a new always-on task that starts a process', () => {
      const added = clone()
      added.entries.push({ ...added.entries.find((e) => e.id === 'resources'), id: 'device-list', platforms: ['android'] })
      expect(problems(files, added).join('\n')).toMatch(/android: always-on processes per minute/)
    })

    it('an always-on interval made shorter', () => {
      const read = (p) => {
        const t = readFileSync(join(REPO, p), 'utf8')
        return p.endsWith('resources.ts') ? t.replace('RESOURCE_REPORT_INTERVAL_MS = 5_000', 'RESOURCE_REPORT_INTERVAL_MS = 1_000') : t
      }
      expect(problems(files, ledger, read).join('\n')).toMatch(/always-on processes per minute/)
    })

    it('an always-on timer that stops using its constant', () => {
      const [rf, rt] = [...files].find(([f, t]) => f.endsWith('IOSAgent.ts') && t.includes('// periodic: resources'))
      const broken = new Map(files).set(rf, rt.replace('reportResources() }, RESOURCE_REPORT_INTERVAL_MS)', 'reportResources() }, 1000)'))
      expect(problems(broken, ledger).join('\n')).toMatch(/"resources" timer does not use RESOURCE_REPORT_INTERVAL_MS/)
      const divided = new Map(files).set(rf, rt.replace('reportResources() }, RESOURCE_REPORT_INTERVAL_MS)', 'reportResources() }, RESOURCE_REPORT_INTERVAL_MS / 5)'))
      expect(problems(divided, ledger).join('\n')).toMatch(/"resources" timer does not use RESOURCE_REPORT_INTERVAL_MS/)
    })

    it('a timer that takes its constant as a default, and changes it on the way', () => {
      const atCall = new Map(files).set(file, text.replace('}, this.intervalMs)', '}, this.intervalMs / 5)'))
      expect(problems(atCall, ledger).join('\n')).toMatch(/"device-list" timer does not use DEVICE_REREAD_MS/)
      const atDefault = new Map(files).set(file, text.replace('= options.intervalMs ?? DEVICE_REREAD_MS', '= (options.intervalMs ?? DEVICE_REREAD_MS) / 5'))
      expect(problems(atDefault, ledger).join('\n')).toMatch(/"device-list" timer does not use DEVICE_REREAD_MS/)
    })

    it('an always-on task with no count, or a count test that does not read the ledger', () => {
      const uncounted = clone(); uncounted.entries.find((e) => e.id === 'relay-heartbeat').spawns = null
      expect(problems(files, uncounted).join('\n')).toMatch(/"relay-heartbeat" has no process count/)
      const read = (p) => (p.endsWith('periodicSpawns.test.ts') ? 'expect(calls).toHaveLength(2)' : readFileSync(join(REPO, p), 'utf8'))
      expect(problems(files, ledger, read).join('\n')).toMatch(/must read its expected count/)
    })
  })
})
