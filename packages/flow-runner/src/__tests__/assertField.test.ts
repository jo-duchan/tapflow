import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { activityLabel, runFlow, type FlowDriver } from '../engine.js'
import { parseFlow } from '../schema.js'
import { flowToYaml } from '../capture/yaml.js'
import { stepHoldsSecret } from '../capture/secrets.js'
import { TransientQueryError } from '../errors.js'
import { RelayHttpError } from '../sessionErrors.js'
import { predatesFieldRoute, readFieldBody, type FieldRead } from '../uiTreeRead.js'

// #1486: `assertField` checks what the focused field holds — what a key became on the device, which the tree cannot show
// for a field whose text it hides or cuts (a PIN's boxes, iOS's 18-character `value:`).

const flowOf = (yaml: string) => parseFlow(yaml, 'test.yaml')

const field = (value: string | undefined, over: Partial<{ identifier: string; placeholder: string; secure: boolean }> = {}): FieldRead => ({
  field: { identifier: 'email', placeholder: 'Email', secure: false, ...(value !== undefined ? { value } : {}), ...over },
})

/** A device that answers each field read in turn, the last one repeating, on a clock that moves only when it sleeps. */
function device(reads: Array<FieldRead | Error | undefined>, opts: { noReadField?: boolean } = {}) {
  let i = 0
  let now = 0
  const clock = { now: () => now, sleep: async (ms: number) => { now += ms } }
  const readField = vi.fn(async () => {
    const r = reads[Math.min(i++, reads.length - 1)]
    if (r instanceof Error) throw r
    return r
  })
  const driver: FlowDriver = {
    queryUITree: vi.fn(async () => []),
    tap: vi.fn(async () => {}), swipe: vi.fn(async () => {}), inputText: vi.fn(async () => {}), pressKey: vi.fn(async () => {}),
    openUrl: vi.fn(async () => {}), launchApp: vi.fn(async () => undefined), clearState: vi.fn(async () => {}),
    screenshot: vi.fn(async () => new Uint8Array()), pressButton: vi.fn(async () => {}), longPress: vi.fn(async () => {}),
    pinch: vi.fn(async () => {}), setOrientation: vi.fn(async () => {}), setPosture: vi.fn(async () => {}),
    ...(opts.noReadField ? {} : { readField }),
  }
  return { driver, readField, clock, elapsed: () => now }
}

const run = (yaml: string, d: ReturnType<typeof device>, secrets?: Record<string, string>) =>
  runFlow(flowOf(yaml), d.driver, { pollIntervalMs: 500, defaultTimeoutMs: 3000, clock: d.clock, ...(secrets ? { secrets } : {}) })

describe('assertField — schema', () => {
  it('reads a string as the whole value and a mapping with its options', () => {
    expect(flowOf('steps:\n  - assertField: "a@b.c"\n').steps[0]).toEqual({ type: 'assertField', value: 'a@b.c' })
    expect(flowOf('steps:\n  - assertField: { value: "b.c", exact: false, id: email, timeout: 2 }\n').steps[0])
      .toEqual({ type: 'assertField', value: 'b.c', exact: false, id: 'email', timeoutMs: 2000 })
    // `exact: true` is the default and is dropped, so the step reads back the same however it was written.
    expect(flowOf('steps:\n  - assertField: { value: "", exact: true }\n').steps[0]).toEqual({ type: 'assertField', value: '' })
  })

  it.each([
    ['{ value: 3 }', /"assertField.value" must be a string/],
    ['{ value: "", exact: false }', /exact: false needs a non-empty value/],
    ['{ value: "a", id: "" }', /"assertField.id" must be a non-empty string/],
    ['{ value: "a", label: "x" }', /unknown assertField keys: label/],
    ['{ value: "a", timeout: 0 }', /"timeout" must be a positive number/],
    ['[1]', /"assertField" must be a string or/],
  ])('refuses %s', (value, error) => {
    expect(() => flowOf(`steps:\n  - assertField: ${value}\n`)).toThrow(error)
  })

  it('takes no expect, since it touches nothing', () => {
    expect(() => flowOf('steps:\n  - assertField: "a"\n    expect: { appear: [{ text: "x" }] }\n')).toThrow(/"expect" goes only on a touch step/)
  })

  it('is written back as it was read', () => {
    for (const line of ['assertField: a@b.c', 'assertField:\n      value: b.c\n      exact: false\n      id: email\n      timeout: 2']) {
      const flow = flowOf(`steps:\n  - ${line}\n`)
      expect(flowOf(flowToYaml({ name: 'f', steps: flow.steps })).steps).toEqual(flow.steps)
    }
  })

  it('is in the JSON schema', () => {
    const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'schema', 'tapflow-flow.schema.json'), 'utf8')
    expect(JSON.parse(schema)).toBeTruthy()
    expect(schema).toContain('"assertField"')
  })

  // MCP capture keeps an agent's `run_flow` steps as written, and drops one that would write a typed secret into the file.
  it('counts as holding a secret when its value is one', () => {
    expect(stepHoldsSecret({ type: 'assertField', value: 'hunter2' }, ['hunter2'])).toBe(true)
    expect(stepHoldsSecret({ type: 'assertField', value: 'a@b.c' }, ['hunter2'])).toBe(false)
  })

  // A watcher of the session sees the step's name; the value is what the flow typed, as `inputText`'s text is.
  it('hides the value from watchers', () => {
    expect(activityLabel({ type: 'assertField', value: 'hunter2' })).toBe('assertField (7 chars)')
  })
})

describe('assertField — engine', () => {
  it('passes when the focused field holds the value', async () => {
    const d = device([field('a@b.c')])
    expect((await run('steps:\n  - assertField: "a@b.c"\n', d)).status).toBe('passed')
    expect(d.readField).toHaveBeenCalledTimes(1)
  })

  it('waits for a value that lands late', async () => {
    const d = device([field('a@b'), field('a@b.c')])
    expect((await run('steps:\n  - assertField: "a@b.c"\n', d)).status).toBe('passed')
    expect(d.readField).toHaveBeenCalledTimes(2)
  })

  it('fails as the product, saying how what the field held differs, when it never holds the value', async () => {
    const d = device([field('A@b.c')])
    const result = await run('steps:\n  - assertField: "a@b.c"\n', d)
    expect(result).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(result.failureMessage).toContain('did not hold the value "a@b.c" within 3s: it held the expected value with other capitals')
    expect(result.failureMessage).not.toContain('A@b.c')
    expect(d.elapsed()).toBe(3000)
  })

  // A failure reaches the run record the team reads, CI's log and a model; the field can hold what the flow never typed.
  it.each([
    ['', 'it was empty'],
    ['user@ex', 'it held only the first 7 of its 16 characters'],
    ['user@example.com.', 'it held the expected value and 1 characters more'],
    ['otp-918273', 'it held a value of 10 characters'],
  ])('never writes the field\'s value out: %j', async (held, says) => {
    const r = await run('steps:\n  - assertField: "user@example.com"\n', device([field(held)]))
    expect(r.failureMessage).toContain(says)
    // The expected value is the flow's own and is named; what the field held is not.
    if (held !== '') expect(r.failureMessage?.replaceAll('"user@example.com"', '')).not.toContain(held)
  })

  it('checks a part with exact: false', async () => {
    expect((await run('steps:\n  - assertField: { value: "@b", exact: false }\n', device([field('a@b.c')]))).status).toBe('passed')
    const r = await run('steps:\n  - assertField: { value: "@x", exact: false }\n', device([field('a@b.c')]))
    expect(r.failureMessage).toContain('a value containing "@x"')
  })

  it('reads a field with no value as empty', async () => {
    expect((await run('steps:\n  - assertField: ""\n', device([field(undefined)]))).status).toBe('passed')
  })

  it('checks only the field the id names', async () => {
    const r = await run('steps:\n  - assertField: { value: "a@b.c", id: password }\n', device([field('a@b.c')]))
    expect(r).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(r.failureMessage).toContain('the focused field is "email", not "password"')
  })

  // Its value never leaves the device, so no wait can change the answer.
  it('fails a secure field at once', async () => {
    const d = device([field(undefined, { identifier: 'pw', secure: true })])
    const r = await run('steps:\n  - assertField: "x"\n', d)
    expect(r).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(r.failureMessage).toContain('the focused field pw hides its text')
    expect(d.readField).toHaveBeenCalledTimes(1)
  })

  // A web view's field, Flutter, an app not yet in front: the screen may still change, so it keeps reading.
  it.each([
    ['no-focus', 'no field has focus'],
    ['secure', 'a web view, Flutter or a custom input'],
    ['no-app', 'the app is not in front'],
  ] as const)('keeps reading while %s, and names it at the timeout', async (reason, said) => {
    const d = device([{ field: null, reason }])
    const r = await run('steps:\n  - assertField: "x"\n', d)
    expect(r).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(r.failureMessage).toContain(said)
    expect(d.readField.mock.calls.length).toBeGreaterThan(1)
  })

  it.each([
    ['an agent that cannot read a field', [{ field: null, reason: 'unsupported' } as FieldRead], /agent cannot read a field.*update the agent/],
    ['a relay older than field reads', [{ field: null, reason: 'relay-predates' } as FieldRead], /relay predates field reads.*update the relay/],
    ['a host with no field read', [undefined], /this host cannot read the focused field/],
    ['only failed reads', [{ field: null, reason: 'failed' } as FieldRead], /could not be read within 3s/],
    ['only transient errors', [new TransientQueryError('agent busy')], /could not be read within 3s \(last query error: agent busy\)/],
    ['a refused read', [new RelayHttpError('Only the client holding this session can read its focused field', 403)], /reading the focused field failed: Only the client/],
  ])('fails as the environment for %s', async (_, reads, message) => {
    const r = await run('steps:\n  - assertField: "x"\n', device(reads as Array<FieldRead | Error | undefined>))
    expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(r.failureMessage).toMatch(message)
  })

  it('fails as the environment on a driver with no readField', async () => {
    const r = await run('steps:\n  - assertField: "x"\n', device([], { noReadField: true }))
    expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
  })

  it('gives what it saw only as a length in a flow that types a secret too', async () => {
    const r = await run('steps:\n  - inputText: { secret: PW }\n  - assertField: "x"\n', device([field('hunter2')]), { PW: 'hunter2' })
    expect(r.failureMessage).toContain('it held a value of 7 characters')
    expect(r.failureMessage).not.toContain('hunter2')
  })
})

describe('the field body', () => {
  it('keeps the four fields and drops a secure value', () => {
    expect(readFieldBody({ field: { identifier: 'pw', placeholder: '', secure: true, value: 'x', frame: {} } })).toEqual({ field: { identifier: 'pw', placeholder: '', secure: true } })
    expect(readFieldBody({ field: null, reason: 'no-focus' })).toEqual({ field: null, reason: 'no-focus' })
    expect(readFieldBody({ field: null, reason: 'teleported' })).toEqual({ field: null, reason: 'failed' })
    // No field and no reason says nothing about the field, so it can never fail the step as the product's.
    expect(readFieldBody({ field: null })).toEqual({ field: null, reason: 'failed' })
  })

  it.each([[null], [{}], [{ field: { identifier: 1, placeholder: '', secure: false } }], [{ field: [] }]])('refuses %j', (body) => {
    expect(() => readFieldBody(body)).toThrow(/invalid response shape/)
  })

  // ≤0.33 answers an unknown `/api/` GET with the dashboard's page; 0.34–0.35 with a bare 404.
  it('tells a relay older than the route from a session it does not have', () => {
    expect(predatesFieldRoute(new RelayHttpError('Not found', 404))).toBe(true)
    expect(predatesFieldRoute(new RelayHttpError('field query returned invalid JSON: Unexpected token <', 200, undefined, true))).toBe(true)
    expect(predatesFieldRoute(new RelayHttpError('Session not found', 404))).toBe(false)
    expect(predatesFieldRoute(new RelayHttpError('Agent offline', 502))).toBe(false)
  })
})
