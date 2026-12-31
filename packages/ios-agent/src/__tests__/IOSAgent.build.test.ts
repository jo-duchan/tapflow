import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { ValidationError } from '@tapflowio/agent-core'
import { IOSAgent } from '../IOSAgent'
import type { SimctlWrapper } from '../SimctlWrapper'

// Placing a build on a simulator, for what `IOSAgent.test.ts` does not hold: what `simctl` is given, what a refusal says,
// and that nothing is left behind. The archives and the tools are real unless a test puts its own tool on PATH.

interface Internals {
  relayUrl: string | null
  builds: { install(udid: string, filePath: string, bundleId?: string | null, remote?: { buildTicket?: string; buildName?: string; buildBytes?: number }): Promise<void> }
}

const APP = 'com.example.app'
const env = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR }
let root: string
let temp: string

/** `files` by path, archived as `name`; a path ending in `/` is a folder. `locked` folders are archived without write permission. */
function archive(name: string, files: Record<string, string>, locked: string[] = []): string {
  const src = fs.mkdtempSync(path.join(root, 'src-'))
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(src, file.endsWith('/') ? file : path.dirname(file)), { recursive: true })
    if (!file.endsWith('/')) fs.writeFileSync(path.join(src, file), text)
  }
  for (const dir of locked) fs.chmodSync(path.join(src, dir), 0o555)
  const out = path.join(fs.mkdtempSync(path.join(root, 'out-')), name)
  const tops = [...new Set(Object.keys(files).map((f) => f.split('/')[0]!))]
  const made = name.toLowerCase().endsWith('.zip')
    ? spawnSync('zip', ['-q', '-r', out, ...tops], { cwd: src })
    : spawnSync('tar', ['-czf', out, '-C', src, ...tops])
  for (const dir of [...locked].reverse()) fs.chmodSync(path.join(src, dir), 0o755)
  expect(made.status).toBe(0)
  return out
}

/** Puts a script on PATH in place of an archive tool. */
function fakeTool(name: string, script: string): void {
  const bin = fs.mkdtempSync(path.join(root, 'bin-'))
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  process.env.PATH = `${bin}:${env.PATH ?? ''}`
}

function setup() {
  const placed: string[] = []
  const simctl = {
    uninstallApp: vi.fn(async () => {}),
    // Read while it is installed: the folder is gone once the install returns.
    installApp: vi.fn(async (_udid: string, app: string) => {
      placed.push(fs.statSync(app).isDirectory() ? fs.readdirSync(app).sort().join() : fs.readFileSync(app, 'utf8'))
    }),
  }
  const agent = new IOSAgent({}, simctl as unknown as SimctlWrapper) as unknown as Internals
  return { agent, simctl, placed, given: () => simctl.installApp.mock.calls[0]?.[1] ?? '' }
}

async function serve(body: Buffer) {
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Length': body.length }); res.end(body) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as { port: number }
  return { url: `ws://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) }
}

describe('IOSAgent build install', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-build-test-'))
    temp = path.join(root, 'temp')
    fs.mkdirSync(temp)
    process.env.TMPDIR = temp
  })
  afterEach(() => {
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('gives simctl a file that is not an archive as it is', async () => {
    const s = setup()
    const file = path.join(root, 'Plain.app')
    fs.writeFileSync(file, 'plain')
    await s.agent.builds.install('dev-1', file)
    expect(s.simctl.installApp).toHaveBeenCalledExactlyOnceWith('dev-1', file)
    expect(s.simctl.uninstallApp).not.toHaveBeenCalled()
  })

  it.each(['A.APP.ZIP', 'A.TAR.GZ', 'A.TGZ'])('extracts %s, whatever the case of its extension', async (name) => {
    const s = setup()
    await s.agent.builds.install('dev-1', archive(name, { 'A.app/Info.plist': 'x' }))
    expect(path.basename(s.given())).toBe('A.app')
    expect(s.placed).toEqual(['Info.plist'])
  })

  it('takes the .app that is a folder, not a file of that name or a folder of another', async () => {
    const s = setup()
    await s.agent.builds.install('dev-1', archive('A.app.zip', { 'Aaa.app': 'a file', 'Bbb/x': 'x', 'Real.app/Info.plist': 'x' }))
    expect(path.basename(s.given())).toBe('Real.app')
  })

  it('installs although the app to replace could not be removed', async () => {
    const s = setup()
    s.simctl.uninstallApp.mockRejectedValueOnce(new Error('not installed'))
    await s.agent.builds.install('dev-1', archive('A.app.zip', { 'A.app/Info.plist': 'x' }), APP)
    expect(s.simctl.uninstallApp).toHaveBeenCalledExactlyOnceWith('dev-1', APP)
    expect(s.placed).toEqual(['Info.plist'])
  })

  it('leaves nothing in the temporary folder, installed or not', async () => {
    const s = setup()
    const good = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
    await s.agent.builds.install('dev-1', good)
    expect(s.given().startsWith(temp)).toBe(true)
    expect(fs.readdirSync(temp)).toEqual([])
    s.simctl.installApp.mockRejectedValueOnce(new Error('no space'))
    await expect(s.agent.builds.install('dev-1', good)).rejects.toThrow('no space')
    await expect(s.agent.builds.install('dev-1', archive('B.app.zip', { 'readme.txt': 'x' }))).rejects.toThrow(ValidationError)
    expect(fs.readdirSync(temp)).toEqual([])
  })

  // `simctl install` refuses such a folder with `Permission denied` (measured on iOS 26.5).
  it.each(['A.app.zip', 'A.tar.gz'])('gives simctl folders it can copy when %s holds read-only ones', async (name) => {
    const s = setup()
    const modes: string[] = []
    s.simctl.installApp.mockImplementationOnce(async (_udid, app) => {
      for (const p of ['', 'Locked', 'Locked/deep']) modes.push((fs.statSync(path.join(app, p)).mode & 0o777).toString(8))
    })
    const files = { 'A.app/Info.plist': 'x', 'A.app/Locked/deep/file': 'x' }
    await s.agent.builds.install('dev-1', archive(name, files, ['A.app/Locked/deep', 'A.app/Locked', 'A.app']))
    expect(modes).toEqual(['755', '755', '755'])
    expect(fs.readdirSync(temp)).toEqual([])
  })

  it('leaves a folder a link in the build points to as it was', async () => {
    const s = setup()
    const outside = path.join(root, 'outside')
    fs.mkdirSync(outside)
    fs.chmodSync(outside, 0o555)
    const file = archive('A.tar.gz', { 'A.app/Info.plist': 'x' })
    fakeTool('tar', `mkdir -p "$4/A.app" && ln -s "${outside}" "$4/A.app/link"`)
    await s.agent.builds.install('dev-1', file)
    expect(s.placed).toEqual(['link'])
    expect(fs.statSync(outside).mode & 0o777).toBe(0o555)
  })

  it('says why an archive was refused, and deletes it, when it left a read-only folder', async () => {
    const s = setup()
    const file = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
    fakeTool('unzip', 'mkdir -p "$5/A.app/Locked/deep" && chmod 555 "$5/A.app/Locked"; echo broken >&2; exit 3')
    await expect(s.agent.builds.install('dev-1', file)).rejects.toThrow(/ \(unzip: broken\)$/)
    expect(fs.readdirSync(temp)).toEqual([])
  })

  it('leaves the answer to the tool and simctl when the folders could not be made writable', async () => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stat = vi.spyOn(fs.promises, 'stat').mockRejectedValue(new Error('name too long'))
    try {
      const file = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
      await s.agent.builds.install('dev-1', file)
      expect(s.placed).toEqual(['Info.plist'])
      expect(warn.mock.calls.flat().join(' ')).toContain('could not make the folders of A.app.zip writable: name too long')
      fakeTool('unzip', 'echo broken >&2; exit 3')
      await expect(s.agent.builds.install('dev-1', file)).rejects.toThrow(/ \(unzip: broken\)$/)
    } finally {
      stat.mockRestore()
      warn.mockRestore()
    }
  })

  it('says how the install ended when its folder could not be deleted', async () => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const rm = vi.spyOn(fs.promises, 'rm').mockRejectedValue(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    try {
      const good = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
      await s.agent.builds.install('dev-1', good)
      expect(warn.mock.calls.flat().join(' ')).toMatch(/could not delete .*tapflow-install-.*: busy/)
      s.simctl.installApp.mockRejectedValueOnce(new Error('no space'))
      await expect(s.agent.builds.install('dev-1', good)).rejects.toThrow('no space')
    } finally {
      rm.mockRestore()
      warn.mockRestore()
    }
  })

  it('keeps two installs of one build apart', async () => {
    const s = setup()
    const good = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
    await Promise.all([s.agent.builds.install('dev-1', good), s.agent.builds.install('dev-2', good)])
    const [one, two] = s.simctl.installApp.mock.calls.map((c) => c[1])
    expect(one).not.toBe(two)
    expect(s.placed).toEqual(['Info.plist', 'Info.plist'])
  })

  it.each([
    ['unzip', 'A.app.zip', 'Could not extract the .app.zip. Upload a simulator .app.zip.'],
    ['tar', 'A.tar.gz', 'Could not extract the .tar.gz. Upload a simulator .tar.gz with no path escapes or symlinks.'],
  ])('says what %s said, cut to 300 characters', async (tool, name, message) => {
    const s = setup()
    const file = archive(name, { 'A.app/Info.plist': 'x' })
    const long = 'e'.repeat(400)
    fakeTool(tool, `printf '\\n${long}\\n' >&2; exit 3`)
    const err = await s.agent.builds.install('dev-1', file).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ValidationError)
    expect((err as Error).message).toBe(`${message} (${tool}: ${'e'.repeat(300)})`)
  })

  it('leaves out what the tool said after its first line', async () => {
    const s = setup()
    const file = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
    fakeTool('unzip', "printf 'first\\nsecond\\n' >&2; exit 3")
    await expect(s.agent.builds.install('dev-1', file)).rejects.toThrow(/ \(unzip: first\)$/)
  })

  it('says only its own words when the tool said nothing', async () => {
    const s = setup()
    const file = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
    fakeTool('unzip', 'exit 3')
    await expect(s.agent.builds.install('dev-1', file)).rejects.toThrow(/^Could not extract the \.app\.zip\. Upload a simulator \.app\.zip\.$/)
  })

  it('reads a character the tool wrote in two pieces', async () => {
    const s = setup()
    const file = archive('A.app.zip', { 'A.app/Info.plist': 'x' })
    // U+AC00 is EA B0 80. The pause lets the first piece be read by itself.
    fakeTool('unzip', "printf '\\352' >&2; sleep 0.2; printf '\\260\\200' >&2; exit 3")
    await expect(s.agent.builds.install('dev-1', file)).rejects.toThrow('(unzip: \uAC00)')
  })

  it('names tar when tar could not be run, and does not call it a bad archive', async () => {
    const s = setup()
    const file = archive('A.tar.gz', { 'A.app/Info.plist': 'x' })
    process.env.PATH = path.join(root, 'nowhere')
    const err = await s.agent.builds.install('dev-1', file).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(ValidationError)
    expect((err as Error).message).toBe('archive extraction failed to run (tar: ENOENT)')
  })

  describe('a build the relay hands over', () => {
    let relay: Awaited<ReturnType<typeof serve>>
    let bytes: Buffer
    beforeEach(async () => {
      bytes = fs.readFileSync(archive('A.app.zip', { 'A.app/Info.plist': 'x' }))
      relay = await serve(bytes)
    })
    afterEach(() => relay.close())

    it.each([
      ['a name with folders in it', '../escaped.app.zip'],
      ['no name', undefined],
    ])('stays in its own folder with %s', async (_what, buildName) => {
      const s = setup()
      s.agent.relayUrl = relay.url
      await s.agent.builds.install('dev-1', '/nowhere/Sent.app.zip', null, { buildTicket: 't', buildName, buildBytes: bytes.length })
      expect(s.placed).toEqual(['Info.plist'])
      expect(fs.readdirSync(temp)).toEqual([])
    })

    it('opens the path when the relay sent no ticket', async () => {
      const s = setup()
      s.agent.relayUrl = relay.url
      const local = archive('Local.app.zip', { 'Local.app/Info.plist': 'x' })
      await s.agent.builds.install('dev-1', local, null, { buildName: 'A.app.zip', buildBytes: bytes.length })
      expect(path.basename(s.given())).toBe('Local.app')
    })

    it('asks the relay the agent has now, not the one it started with', async () => {
      const s = setup()
      s.agent.relayUrl = 'ws://127.0.0.1:1'
      s.agent.relayUrl = relay.url
      await s.agent.builds.install('dev-1', '/nowhere/A.app.zip', null, { buildTicket: 't', buildName: 'A.app.zip', buildBytes: bytes.length })
      expect(s.placed).toEqual(['Info.plist'])
    })
  })
})
