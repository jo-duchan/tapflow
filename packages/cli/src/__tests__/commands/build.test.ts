import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { cmdBuildLatest, cmdBuildUpload, type BuildDeps, type BuildOptions } from '../../commands/build.js'

// #1211: a build's id for `flow run --build`, from an upload or from what the relay already has.

interface Row { id: number; name: string; version_name: string; build_number: string; version_label: string | null; platform: string; bundle_id: string | null; status_label: string | null }
const row = (id: number, over: Partial<Row> = {}): Row => ({
  id, name: 'Shop', version_name: '1.2', build_number: String(id), version_label: 'main', platform: 'ios', bundle_id: 'com.shop', status_label: null, ...over,
})

let dir: string
let out: string[]
let err: string[]
let requests: { url: URL; init: RequestInit & { headers?: Record<string, string> } }[]
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-build-'))
  out = []; err = []; requests = []
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

function deps(answer: (url: URL) => Response | Promise<Response>, env: NodeJS.ProcessEnv = { TAPFLOW_TOKEN: 'tflw_pat_x' }): BuildDeps {
  return {
    fetch: vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url: new URL(url), init: init as (typeof requests)[number]['init'] })
      return answer(new URL(url))
    }) as unknown as typeof fetch,
    // Never the developer's own file.
    env: { TAPFLOW_TOKEN_FILE: path.join(dir, 'none.json'), ...env },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  }
}

/** The relay's list: its filters, its substring `q`, its pages, newest first. */
function relayWith(rows: Row[]) {
  return deps((url) => {
    const p = url.searchParams
    const q = p.get('q')?.toLowerCase()
    const hits = rows
      .filter((r) => !p.get('platform') || r.platform === p.get('platform'))
      .filter((r) => !p.get('status') || r.status_label === p.get('status'))
      .filter((r) => !q || (r.version_label ?? '').toLowerCase().includes(q) || r.version_name.includes(q))
      .sort((a, b) => b.id - a.id)
    const at = Number(p.get('page')) * Number(p.get('limit'))
    return Response.json({ items: hits.slice(at, at + Number(p.get('limit'))), total: hits.length })
  })
}

describe('tapflow build upload', () => {
  const file = (name = 'My App.app.zip', body = 'zip bytes') => {
    const f = path.join(dir, name)
    fs.writeFileSync(f, body)
    return f
  }

  it('sends the file with its label and status, and prints only the id on stdout', async () => {
    const d = deps(() => Response.json(row(42), { status: 201 }))
    expect(await cmdBuildUpload([file()], { relay: 'wss://relay.example', label: '@main', status: 'In Progress' }, d)).toBe(0)
    expect(out).toEqual(['42'])
    expect(requests[0]!.url.href).toBe('https://relay.example/api/v1/builds')
    expect(requests[0]!.init.method).toBe('POST')
    expect(requests[0]!.init.headers).toEqual({ Authorization: 'Bearer tflw_pat_x' })
    const form = requests[0]!.init.body as FormData
    const sent = form.get('file') as File
    expect(sent.name).toBe('My App.app.zip')
    expect(await sent.text()).toBe('zip bytes')
    expect(form.get('label')).toBe('@main')
    expect(form.get('status')).toBe('In Progress')
    expect(err.join('\n')).toContain('uploaded Shop 1.2 (42) [ios] "main"')
  })

  it('connects where flow run does, not where TAPFLOW_RELAY_URL says', async () => {
    const d = deps(() => Response.json(row(1), { status: 201 }), { TAPFLOW_TOKEN: 'tflw_pat_x', TAPFLOW_RELAY_URL: 'wss://elsewhere.example' })
    await cmdBuildUpload([file()], {}, d)
    expect(requests[0]!.url.origin).toBe('http://localhost:4000')
    expect((requests[0]!.init.body as FormData).has('label')).toBe(false)
  })

  it.each<[string, () => string[], BuildOptions, RegExp]>([
    ['no file', () => [], {}, /no build file given/],
    ['two files', () => [file('a.apk'), file('b.apk')], {}, /one build file at a time \(got 2/],
    ['a missing file', () => [path.join(dir, 'gone.apk')], {}, /cannot read .*gone\.apk/],
    ['an unzipped .app', () => { fs.mkdirSync(path.join(dir, 'A.app')); return [path.join(dir, 'A.app')] }, {}, /is a directory: zip/],
    ['an unknown status', () => [file()], { status: 'in progress' }, /--status must be one of/],
    ['an empty label', () => [file()], { label: '' }, /--label is empty/],
    ['an empty token', () => [file()], { token: '' }, /--token is empty/],
    ['an empty relay', () => [file()], { relay: ' ' }, /--relay is empty/],
    ['a relay with no scheme', () => [file()], { relay: 'localhost:4000' }, /--relay is not a relay URL/],
  ])('refuses %s before asking the relay', async (_name, files, opts, message) => {
    const d = deps(() => Response.json(row(1)))
    expect(await cmdBuildUpload(files(), opts, d)).toBe(2)
    expect(err.join('\n')).toMatch(message)
    expect(requests).toEqual([])
    expect(out).toEqual([])
  })

  it('needs a token even for a relay on this machine', async () => {
    const d = deps(() => Response.json(row(1)), {})
    expect(await cmdBuildUpload([file()], {}, d)).toBe(2)
    expect(err.join('\n')).toContain('no token for the relay at http://localhost:4000')
    expect(requests).toEqual([])
  })

  it('refuses a token with a line break in it, without printing it', async () => {
    const d = deps(() => Response.json(row(1)), { TAPFLOW_TOKEN: 'tflw_pat_abc\ndef' })
    expect(await cmdBuildUpload([file()], {}, d)).toBe(2)
    expect(err.join('\n')).toContain('copy it again')
    expect(err.join('\n')).not.toContain('tflw_pat_abc')
    expect(requests).toEqual([])
  })

  // CI masks a secret as it was given, so `https://` for `wss://` would put the relay's host in a public log.
  it.each<[string, () => Response]>([
    ['cannot be reached', () => { throw new TypeError('fetch failed') }],
    ['answers with a page', () => new Response('<html>')],
  ])('names a relay that %s by the address it was given', async (_name, answer) => {
    await cmdBuildUpload([file()], { relay: 'wss://qa.example' }, deps(answer))
    expect(err.at(-1)).toContain('wss://qa.example')
    expect(err.join('\n')).not.toContain('https://qa.example')
  })

  it.each<[string, () => Response, RegExp]>([
    ['a refused build', () => Response.json({ error: 'File exceeds the upload size limit' }, { status: 400 }), /answered 400: File exceeds the upload size limit/],
    ['a token without the scope', () => Response.json({ error: 'Insufficient scope' }, { status: 403 }), /\(Insufficient scope\): builds need the builds:write scope/],
    ['a revoked token', () => Response.json({ error: 'Unauthorized' }, { status: 401 }), /did not accept the token from TAPFLOW_TOKEN/],
    ['a proxy error page', () => new Response('<html>', { status: 502 }), /the relay answered 502$/m],
    ['a sign-in page', () => new Response('<html>'), /something other than a build/],
    ['a relay that is not there', () => { throw new TypeError('fetch failed') }, /could not reach the relay at ws:\/\/localhost:4000/],
  ])('reports %s and prints no id', async (_name, answer, message) => {
    expect(await cmdBuildUpload([file()], {}, deps(answer))).toBe(2)
    expect(err.join('\n')).toMatch(message)
    expect(out).toEqual([])
  })
})

describe('tapflow build latest', () => {
  const latest = async (rows: Row[], opts: BuildOptions = {}) => ({ code: await cmdBuildLatest([], opts, relayWith(rows)), id: out.at(-1) })

  it('prints the newest build', async () => {
    expect(await latest([row(3), row(9), row(5)])).toEqual({ code: 0, id: '9' })
    expect(out).toEqual(['9'])
  })

  it('takes the higher id of two uploaded in the same second', async () => {
    const d = deps(() => Response.json({ items: [row(4), row(5)], total: 2 }))
    await cmdBuildLatest([], {}, d)
    expect(out).toEqual(['5'])
  })

  it('matches the whole label, where the relay matches any part of it or of the version', async () => {
    const rows = [row(1), row(2, { version_label: 'main-2' }), row(3, { version_label: 'Main' }), row(4, { version_label: null, version_name: 'main' })]
    expect(await latest(rows, { label: 'main' })).toEqual({ code: 0, id: '1' })
    expect(requests[0]!.url.searchParams.get('q')).toBe('main')
  })

  it('looks for a long label as the relay stored it, cut to 100 characters', async () => {
    const long = `feature/${'x'.repeat(120)}`
    expect(await latest([row(1, { version_label: long.slice(0, 100) })], { label: ` ${long}` })).toEqual({ code: 0, id: '1' })
  })

  it('reads on past a full page with no match', async () => {
    const rows = [row(1), ...Array.from({ length: 100 }, (_, i) => row(i + 2, { version_label: `main-${i}` }))]
    expect(await latest(rows, { label: 'main' })).toEqual({ code: 0, id: '1' })
    expect(requests).toHaveLength(2)
  })

  it('stops at the first page with a match once the app and platform are named', async () => {
    const rows = Array.from({ length: 250 }, (_, i) => row(i + 1))
    expect(await latest(rows, { app: 'com.shop', platform: 'ios' })).toEqual({ code: 0, id: '250' })
    expect(requests).toHaveLength(1)
  })

  it('does not choose between two apps, however far down the other is', async () => {
    const rows = [row(1, { bundle_id: 'com.old', name: 'Old' }), ...Array.from({ length: 100 }, (_, i) => row(i + 2))]
    expect(await latest(rows)).toEqual({ code: 2, id: undefined })
    expect(err.join('\n')).toContain('--platform ios --app com.shop  Shop')
    expect(err.join('\n')).toContain('--platform ios --app com.old  Old')
  })

  it('does not choose between one app\'s platforms, and does once told', async () => {
    const rows = [row(1), row(2, { platform: 'android' })]
    expect((await latest(rows, { app: 'com.shop' })).code).toBe(2)
    expect(await latest(rows, { platform: 'ios' })).toEqual({ code: 0, id: '1' })
  })

  it('reads on for the other platform when only the app is named', async () => {
    const rows = [row(1, { platform: 'android' }), ...Array.from({ length: 100 }, (_, i) => row(i + 2))]
    expect((await latest(rows, { app: 'com.shop' })).code).toBe(2)
    expect(requests).toHaveLength(2)
  })

  it('narrows by status', async () => {
    expect(await latest([row(1, { status_label: 'Done' }), row(2)], { status: 'Done' })).toEqual({ code: 0, id: '1' })
  })

  it('names what it looked for when nothing matches', async () => {
    expect((await latest([row(1)], { label: 'dev', platform: 'ios' })).code).toBe(2)
    expect(err).toContain('✗ no build matches --platform ios --label "dev"')
  })

  it.each<[BuildOptions, RegExp]>([
    [{ label: '' }, /--label is empty/],
    [{ app: '' }, /--app is empty/],
    [{ platform: 'iOS' }, /--platform must be ios or android/],
  ])('refuses %j rather than dropping the filter', async (opts, message) => {
    expect((await latest([row(1)], opts)).code).toBe(2)
    expect(err.join('\n')).toMatch(message)
    expect(requests).toEqual([])
  })

  it('takes no file, and reports an answer that is no list', async () => {
    expect(await cmdBuildLatest(['a.apk'], {}, relayWith([row(1)]))).toBe(2)
    expect(await cmdBuildLatest([], {}, deps(() => new Response('<html>')))).toBe(2)
    expect(err.join('\n')).toMatch(/takes no file[\s\S]*something other than a build/)
    expect(out).toEqual([])
  })
})
