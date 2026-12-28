import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { parseFlow, type ImportReport } from '@tapflowio/flow-runner'
import { cmdFlowImport } from '../../commands/flow-import.js'

let dir: string
let logs: string[]

function write(rel: string, text: string): void {
  const file = path.join(dir, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

const read = (rel: string): string => fs.readFileSync(path.join(dir, rel), 'utf-8')
const report = (rel: string): ImportReport => JSON.parse(read(rel)) as ImportReport
const run = (inputs: string[], opts: Parameters<typeof cmdFlowImport>[1]) => cmdFlowImport(inputs, opts, dir)

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-import-'))
  logs = []
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')) })
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')) })
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('cmdFlowImport', () => {
  it('writes each complete flow to .tapflow/flows and its report to .tapflow/import, leaving config.yaml and subflows as inputs', async () => {
    write('.maestro/config.yaml', 'flows:\n  - "*"\n')
    write('.maestro/login.yaml', 'appId: com.a\n---\n- launchApp\n- runFlow: common/fill.yaml\n- assertVisible:\n    id: home\n')
    write('.maestro/common/fill.yaml', 'appId: com.a\n---\n- tapOn:\n    id: ${FIELD}\n- inputText: ${PASSWORD}\n')

    expect(await run(['.maestro'], { from: 'maestro', env: 'FIELD=password' })).toBe(0)

    expect(fs.readdirSync(path.join(dir, '.tapflow/flows'))).toEqual(['login.yaml'])
    const text = read('.tapflow/flows/login.yaml')
    expect(text.startsWith('# Converted from .maestro/login.yaml by `tapflow flow import --from maestro`.\n')).toBe(true)
    expect(parseFlow(text, 'login.yaml').steps).toEqual([
      { type: 'clearState' },
      { type: 'launchApp', options: { restart: true } },
      { type: 'tapOn', selector: { id: 'password', timeoutMs: 17000 } },
      { type: 'inputSecret', name: 'PASSWORD' },
      { type: 'assertVisible', selector: { id: 'home', timeoutMs: 17000 } },
    ])
    const r = report('.tapflow/import/login.report.json')
    expect(r).toMatchObject({
      version: 1,
      source: { format: 'maestro', files: ['.maestro/login.yaml', '.maestro/common/fill.yaml'] },
      complete: true,
      assertions: { source: 1, converted: 1 },
    })
    expect(r.clearState).toBe('added')
    expect(logs.join('\n')).toMatch(/1 given a clearState the source does not have/)
    expect(r.items[2]).toEqual({
      kind: 'step', step: { tapOn: { id: 'password', timeout: 17 } },
      origin: { file: '.maestro/common/fill.yaml', line: 3, via: [{ file: '.maestro/login.yaml', line: 4 }] },
    })
  })

  it('writes only the report for a flow with gaps, and exits 1', async () => {
    write('m/ok.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('m/bad.yaml', 'appId: com.a\n---\n- launchApp\n- takeScreenshot: x\n')

    expect(await run(['m'], { from: 'maestro', out: 'out' })).toBe(1)

    expect(fs.readdirSync(path.join(dir, 'out'))).toEqual(['ok.yaml'])
    expect(report('.tapflow/import/out/bad.report.json')).toEqual({
      version: 1,
      source: { format: 'maestro', files: ['m/bad.yaml'] },
      complete: false,
      assertions: { source: 0, converted: 0 },
      items: [
        { kind: 'step', step: { launchApp: { restart: true } }, detail: expect.stringMatching(/permission/), origin: { file: 'm/bad.yaml', line: 3 } },
        { kind: 'gap', command: 'takeScreenshot', reason: 'no-step', text: '- takeScreenshot: x', detail: expect.any(String), origin: { file: 'm/bad.yaml', line: 4 } },
      ],
    })
    expect(report('.tapflow/import/out/ok.report.json').complete).toBe(true)
  })

  it('keeps each flow\'s path relative to the inputs', async () => {
    write('suite/a/one.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('suite/b/two.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['suite/a/one.yaml', 'suite/b'], { from: 'maestro' })).toBe(0)
    expect(fs.existsSync(path.join(dir, '.tapflow/flows/a/one.yaml'))).toBe(true)
    expect(fs.existsSync(path.join(dir, '.tapflow/flows/b/two.yaml'))).toBe(true)
    expect(fs.existsSync(path.join(dir, '.tapflow/import/b/two.report.json'))).toBe(true)
  })

  it('writes nothing and exits 2 when a flow or a report already exists, until --overwrite', async () => {
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro' })).toBe(0)
    // Edited after the import, with the line that says which import wrote it kept.
    const edited = `${read('.tapflow/flows/login.yaml')}# edited by hand\n`
    write('.tapflow/flows/login.yaml', edited)

    expect(await run(['m'], { from: 'maestro' })).toBe(2)
    expect(read('.tapflow/flows/login.yaml')).toBe(edited)
    expect(logs.join('\n')).toMatch(/--overwrite/)

    expect(await run(['m'], { from: 'maestro', overwrite: true })).toBe(0)
    expect(read('.tapflow/flows/login.yaml')).not.toMatch(/edited by hand/)
  })

  it('leaves a flow an earlier import wrote in place when its source now has a gap, and says flow run still replays it', async () => {
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro' })).toBe(0)
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n- takeScreenshot: x\n')

    expect(await run(['m'], { from: 'maestro', overwrite: true })).toBe(1)
    expect(read('.tapflow/flows/login.yaml')).toMatch(/launchApp/)
    expect(logs.join('\n')).toMatch(/stale.*still replays it/)
  })

  it('names the flows that do not start from cleared data', async () => {
    write('m/kept.yaml', 'appId: com.a\n---\n- launchApp:\n    clearState: false\n')
    expect(await run(['m'], { from: 'maestro' })).toBe(0)
    expect(logs.join('\n')).toMatch(/1 not starting with clearState.*\.tapflow\/flows\/kept\.yaml/)
    expect(logs.join('\n')).not.toMatch(/given a clearState/)
  })

  it('refuses outputs that would land on the Maestro files it reads', async () => {
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', out: 'm', overwrite: true })).toBe(2)
    expect(read('m/login.yaml')).toBe('appId: com.a\n---\n- launchApp\n')
  })

  it('refuses two sources that would share a report', async () => {
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('m/login.yml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro' })).toBe(2)
    expect(fs.existsSync(path.join(dir, '.tapflow'))).toBe(false)
  })

  it('re-imports with --overwrite when the input directory holds the import\'s own output', async () => {
    write('login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['.'], { from: 'maestro' })).toBe(0)
    expect(await run(['.'], { from: 'maestro', overwrite: true })).toBe(0)
  })

  it('keeps a report per output directory, so importing into two --out directories loses neither', async () => {
    write('ios/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('android/login.yaml', 'appId: com.a\n---\n- back\n')
    expect(await run(['ios'], { from: 'maestro', out: '.tapflow/flows/ios' })).toBe(0)
    expect(await run(['android'], { from: 'maestro', out: '.tapflow/flows/android' })).toBe(0)
    expect(report('.tapflow/import/ios/login.report.json').source.files).toEqual(['ios/login.yaml'])
    expect(report('.tapflow/import/android/login.report.json').source.files).toEqual(['android/login.yaml'])
    write('e2e-src/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['e2e-src'], { from: 'maestro', out: 'e2e' })).toBe(0)
    expect(fs.existsSync(path.join(dir, '.tapflow/import/e2e/login.report.json'))).toBe(true)
  })

  it('refuses two sources whose reports differ only in case, and an --out outside the working directory', async () => {
    write('f/Login.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('f/login.yml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['f'], { from: 'maestro' })).toBe(2)
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', out: '../elsewhere' })).toBe(2)
    expect(fs.existsSync(path.join(dir, '.tapflow'))).toBe(false)
  })

  it('names a source outside the working directory by a relative path, never an absolute one', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    fs.mkdirSync(path.join(dir, 'app'))
    expect(await cmdFlowImport(['../m'], { from: 'maestro' }, path.join(dir, 'app'))).toBe(0)
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'app/.tapflow/import/a.report.json'), 'utf-8')) as ImportReport
    expect(r.source.files).toEqual(['../m/a.yaml'])
    expect(fs.readFileSync(path.join(dir, 'app/.tapflow/flows/a.yaml'), 'utf-8')).toMatch(/^# Converted from \.\.\/m\/a\.yaml/)
  })

  it('never overwrites a Maestro file it did not read, even with --overwrite and an --out inside the inputs', async () => {
    write('.maestro/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('.maestro/common/login.yaml', 'appId: com.a\n---\n- back\n')
    expect(await run(['.maestro'], { from: 'maestro', out: '.maestro/common', overwrite: true })).toBe(2)
    expect(read('.maestro/common/login.yaml')).toBe('appId: com.a\n---\n- back\n')
  })

  it('refuses to replace a report another source\'s import wrote, even with --overwrite', async () => {
    write('ios/login.yaml', 'appId: com.a\n---\n- launchApp\n- takeScreenshot: x\n')
    write('android/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['ios'], { from: 'maestro', out: 'e2e' })).toBe(1)
    expect(await run(['android'], { from: 'maestro', out: '.tapflow/flows/e2e', overwrite: true })).toBe(2)
    expect(report('.tapflow/import/e2e/login.report.json').source.files).toEqual(['ios/login.yaml'])
    expect(logs.join('\n')).toMatch(/belongs to another import/)
  })

  it('refuses a file that is not a Maestro flow, and an --out among the reports', async () => {
    write('m/flow.txt', '- launchApp\n')
    write('m/config.yaml', 'flows:\n  - "*"\n')
    expect(await run(['m/flow.txt'], { from: 'maestro' })).toBe(2)
    expect(await run(['m/config.yaml'], { from: 'maestro' })).toBe(2)
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m/a.yaml'], { from: 'maestro', out: '.tapflow/import' })).toBe(2)
    expect(fs.existsSync(path.join(dir, '.tapflow'))).toBe(false)
  })

  it('never replaces a flow an import of the same source did not write, even with --overwrite', async () => {
    write('.tapflow/flows/login.yaml', 'name: my hand flow\nsteps:\n  - launchApp\n')
    write('.maestro/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['.maestro'], { from: 'maestro', overwrite: true })).toBe(2)
    expect(read('.tapflow/flows/login.yaml')).toBe('name: my hand flow\nsteps:\n  - launchApp\n')
    expect(logs.join('\n')).toMatch(/not written by an import of the same Maestro flow/)
  })

  it('does not read a flow it wrote as a Maestro flow', async () => {
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', out: 'm/out' })).toBe(0)
    expect(await run(['m/out'], { from: 'maestro', out: 'again' })).toBe(2)
    expect(await run(['m/out/login.yaml'], { from: 'maestro', out: 'again' })).toBe(2)
  })

  it('names a file it cannot read relative to the working directory, and reports a broken link without stopping', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- runFlow: sub/missing.yaml\n')
    write('m/b.yaml', 'appId: com.a\n---\n- launchApp\n')
    fs.symlinkSync('nowhere.yaml', path.join(dir, 'm/c.yaml'))
    expect(await run(['m'], { from: 'maestro' })).toBe(1)
    const a = read('.tapflow/import/a.report.json')
    expect(a).toContain('ENOENT: m/sub/missing.yaml')
    expect(a).not.toContain(dir)
    expect(report('.tapflow/import/c.report.json').items.map((i) => i.kind === 'gap' ? i.reason : i.kind)).toEqual(['unreadable'])
    expect(report('.tapflow/import/b.report.json').complete).toBe(true)
  })

  it('re-imports a flow whose source path is long', async () => {
    const deep = `${'d'.repeat(120)}/${'e'.repeat(120)}/login.yaml`
    write(deep, 'appId: com.a\n---\n- launchApp\n')
    expect(await run([deep], { from: 'maestro' })).toBe(0)
    expect(await run([deep], { from: 'maestro', overwrite: true })).toBe(0)
  })

  it('refuses a second --out that would share an earlier import\'s reports, a flow among the reports, and a repeated option', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', out: 'e2e' })).toBe(0)
    expect(await run(['m'], { from: 'maestro', out: '.tapflow/flows/e2e', overwrite: true })).toBe(2)
    expect(fs.existsSync(path.join(dir, '.tapflow/flows/e2e'))).toBe(false)
    write('n/x.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('n/import/y.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['n/x.yaml', 'n/import/y.yaml'], { from: 'maestro', out: '.tapflow' })).toBe(2)
    expect(await run(['m'], { from: 'maestro', out: ['w1', 'w2'] })).toBe(2)
    expect(await run(['m'], { from: ['maestro', 'maestro'] })).toBe(2)
  })

  it('accepts an --out whose name starts with two dots, refuses an empty one, and one that leaves through a link', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', out: '..converted' })).toBe(0)
    expect(fs.existsSync(path.join(dir, '..converted/a.yaml'))).toBe(true)
    expect(await run(['m'], { from: 'maestro', out: '' })).toBe(2)
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-outside-'))
    fs.symlinkSync(outside, path.join(dir, 'link'))
    expect(await run(['m'], { from: 'maestro', out: 'link/flows' })).toBe(2)
    expect(fs.readdirSync(outside)).toEqual([])
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('treats a file at a report path that is not a report as no one\'s to replace', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('.tapflow/import/a.report.json', '{"source":{"files":["m/a.yaml"]}}\n')
    expect(await run(['m'], { from: 'maestro', overwrite: true })).toBe(2)
    expect(logs.join('\n')).toMatch(/not a report flow import wrote/)
  })

  it('treats a report missing a field the import writes as no one\'s to replace', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('.tapflow/import/a.report.json', '{"version":1,"source":{"format":"maestro","files":["m/a.yaml"]},"items":[]}\n')
    expect(await run(['m'], { from: 'maestro', overwrite: true })).toBe(2)
    expect(logs.join('\n')).toMatch(/not a report flow import wrote/)
  })

  it('refuses a report or flow path that a link below the output directories carries out of the working directory', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-outside-'))
    fs.mkdirSync(path.join(dir, '.tapflow/import'), { recursive: true })
    fs.symlinkSync(outside, path.join(dir, '.tapflow/import/e2e'))
    expect(await run(['m'], { from: 'maestro', out: 'e2e', overwrite: true })).toBe(2)
    expect(logs.join('\n')).toMatch(/\.tapflow\/import\/e2e\/a\.report\.json leads outside the working directory/)
    expect(fs.readdirSync(outside)).toEqual([])
    // A link that points nowhere yet would have the write create its target.
    fs.mkdirSync(path.join(dir, 'e3'))
    fs.symlinkSync(path.join(outside, 'a.yaml'), path.join(dir, 'e3/a.yaml'))
    expect(await run(['m'], { from: 'maestro', out: 'e3', overwrite: true })).toBe(2)
    expect(fs.readdirSync(outside)).toEqual([])
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('reads --out as typed, not as cac\'s number', async () => {
    const { rawOption } = await import('../../commands/flow-import.js')
    expect(rawOption(['node', 'tapflow', 'flow', 'import', '--out', '007'], '--out')).toBe('007')
    expect(rawOption(['node', 'tapflow', 'flow', 'import', '--out='], '--out')).toBe('')
  })

  it('exits 2 on a usage error', async () => {
    expect(await run(['m'], {})).toBe(2)
    expect(await run([], { from: 'maestro' })).toBe(2)
    expect(await run(['missing'], { from: 'maestro' })).toBe(2)
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', env: 'not-a-pair' })).toBe(2)
  })

  it('does not print the value of an --env pair it refuses, which may be a secret', async () => {
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', env: 'API-KEY=sk_live_secret' })).toBe(2)
    expect(logs.join('\n')).toContain('--env takes KEY=VALUE')
    expect(logs.join('\n')).not.toContain('sk_live_secret')
  })

  it.runIf(process.platform === 'darwin' || process.platform === 'win32')('refuses an --out among the reports written in another case', async () => {
    write('m/a.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m/a.yaml'], { from: 'maestro', out: '.Tapflow/Import' })).toBe(2)
    expect(logs.join('\n')).toContain('where the reports go')
  })
})
