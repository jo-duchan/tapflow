import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import type http from 'http'
import { Router, json, readJson, BodyTooLargeError, InvalidJsonError, MAX_JSON_BODY_BYTES } from '../router.js'

// --- 헬퍼 ---

function makeReq(method: string, url: string, body?: string): http.IncomingMessage {
  const em = new EventEmitter() as http.IncomingMessage
  em.method = method
  em.url = url
  em.headers = {}

  if (body !== undefined) {
    process.nextTick(() => {
      em.emit('data', Buffer.from(body))
      em.emit('end')
    })
  }
  return em
}

function makeRes() {
  const written: { status: number; headers: Record<string, string>; body: string }[] = []
  const res = {
    writeHead: vi.fn((status: number, headers: Record<string, string>) => {
      written.push({ status, headers, body: '' })
    }),
    end: vi.fn((body: string) => {
      if (written.length > 0) written[written.length - 1].body = body
    }),
    _written: written,
  }
  return res as unknown as http.ServerResponse & { _written: typeof written }
}

// --- Router ---

describe('Router', () => {
  describe('경로 매칭', () => {
    it('정확히 일치하는 경로를 처리하고 true 반환', async () => {
      const router = new Router()
      const handler = vi.fn()
      router.get('/api/ping', handler)
      const res = makeRes()
      const matched = await router.handle(makeReq('GET', '/api/ping'), res)
      expect(matched).toBe(true)
      expect(handler).toHaveBeenCalledOnce()
    })

    it('등록되지 않은 경로는 false 반환', async () => {
      const router = new Router()
      router.get('/api/ping', vi.fn())
      const matched = await router.handle(makeReq('GET', '/api/unknown'), makeRes())
      expect(matched).toBe(false)
    })

    it('메서드 불일치 시 false 반환', async () => {
      const router = new Router()
      const handler = vi.fn()
      router.post('/api/data', handler)
      const matched = await router.handle(makeReq('GET', '/api/data'), makeRes())
      expect(matched).toBe(false)
      expect(handler).not.toHaveBeenCalled()
    })
  })

  describe('path param 추출', () => {
    it(':id 하나 추출', async () => {
      const router = new Router()
      let captured: Record<string, string> = {}
      router.get('/builds/:id', (_req, _res, params) => { captured = params })
      await router.handle(makeReq('GET', '/builds/42'), makeRes())
      expect(captured).toEqual({ id: '42' })
    })

    it('복수 param 추출', async () => {
      const router = new Router()
      let captured: Record<string, string> = {}
      router.get('/orgs/:org/repos/:repo', (_req, _res, params) => { captured = params })
      await router.handle(makeReq('GET', '/orgs/tapflow/repos/core'), makeRes())
      expect(captured).toEqual({ org: 'tapflow', repo: 'core' })
    })

    it('query string은 매칭에서 제외', async () => {
      const router = new Router()
      const handler = vi.fn()
      router.get('/api/users', handler)
      const matched = await router.handle(makeReq('GET', '/api/users?page=2'), makeRes())
      expect(matched).toBe(true)
      expect(handler).toHaveBeenCalledOnce()
    })
  })

  describe('HTTP 메서드 shortcuts', () => {
    it.each([
      ['GET', 'get'],
      ['POST', 'post'],
      ['PATCH', 'patch'],
      ['DELETE', 'delete'],
    ] as const)('%s %s로 등록한 경로 처리', async (method, shortcut) => {
      const router = new Router()
      const handler = vi.fn()
      router[shortcut]('/path', handler)
      const matched = await router.handle(makeReq(method, '/path'), makeRes())
      expect(matched).toBe(true)
      expect(handler).toHaveBeenCalledOnce()
    })
  })

  describe('핸들러 예외 처리', () => {
    it('핸들러가 throw하면 500 응답 후 true 반환', async () => {
      const router = new Router()
      router.get('/boom', () => { throw new Error('boom') })
      const res = makeRes()
      const matched = await router.handle(makeReq('GET', '/boom'), res)
      expect(matched).toBe(true)
      expect(res._written[0]?.status).toBe(500)
      const body = JSON.parse(res._written[0]?.body ?? '{}')
      expect(body.error).toBe('Internal server error')
    })

    it('async 핸들러가 reject해도 500 응답', async () => {
      const router = new Router()
      router.get('/async-boom', async () => { throw new Error('async') })
      const res = makeRes()
      await router.handle(makeReq('GET', '/async-boom'), res)
      expect(res._written[0]?.status).toBe(500)
    })
  })
})

// --- json 헬퍼 ---

describe('json', () => {
  it('지정한 status와 JSON body를 전송한다', () => {
    const res = makeRes()
    json(res, 200, { ok: true })
    expect(res._written[0]?.status).toBe(200)
    expect(JSON.parse(res._written[0]?.body ?? '{}')).toEqual({ ok: true })
  })

  it('Content-Type: application/json 헤더 포함', () => {
    const res = makeRes()
    json(res, 404, { error: 'Not found' })
    expect(res._written[0]?.headers['Content-Type']).toBe('application/json')
  })
})

// --- readBody / readJson ---

describe('readJson', () => {
  it('rejects when the request errors', async () => {
    const req = makeReq('POST', '/')
    const promise = readJson(req)
    process.nextTick(() => req.emit('error', new Error('read error')))
    await expect(promise).rejects.toThrow('read error')
  })

  it('JSON 바디를 파싱해 객체로 반환', async () => {
    const req = makeReq('POST', '/', JSON.stringify({ key: 'value' }))
    const data = await readJson<{ key: string }>(req)
    expect(data).toEqual({ key: 'value' })
  })

  it('잘못된 JSON이면 SyntaxError throw', async () => {
    const req = makeReq('POST', '/', 'not json')
    await expect(readJson(req)).rejects.toThrow(SyntaxError)
  })

  it('accepts a body of exactly MAX_JSON_BODY_BYTES', async () => {
    const pad = 'x'.repeat(MAX_JSON_BODY_BYTES - JSON.stringify({ k: '' }).length)
    const req = makeReq('POST', '/', JSON.stringify({ k: pad }))
    const data = await readJson<{ k: string }>(req)
    expect(data.k.length).toBe(pad.length)
  })

  it('rejects a body one byte over MAX_JSON_BODY_BYTES without parsing it', async () => {
    const pad = 'x'.repeat(MAX_JSON_BODY_BYTES - JSON.stringify({ k: '' }).length + 1)
    const req = makeReq('POST', '/', JSON.stringify({ k: pad }))
    await expect(readJson(req)).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it('stops holding chunks once the limit is passed', async () => {
    // Fed in pieces, as a socket would: the body as a whole is several times the limit.
    const em = new EventEmitter() as http.IncomingMessage
    em.method = 'POST'; em.url = '/'; em.headers = {}
    const promise = readJson(em)
    const piece = Buffer.alloc(256 * 1024, 0x20)
    for (let i = 0; i < 16; i++) em.emit('data', piece)
    em.emit('end')
    await expect(promise).rejects.toBeInstanceOf(BodyTooLargeError)
  })
})

describe('Router — an oversized JSON body', () => {
  it('answers 413, not 500, when a handler reads a body over the limit', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    const after = vi.fn()
    router.post('/big', async (req, res) => {
      await readJson(req)
      after()
      json(res, 200, { ok: true })
    })
    const res = makeRes()
    await router.handle(makeReq('POST', '/big', 'x'.repeat(MAX_JSON_BODY_BYTES + 1)), res)
    expect(res._written[0]?.status).toBe(413)
    expect(JSON.parse(res._written[0]!.body)).toEqual({ error: 'Body too large' })
    expect(after).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('Router — a malformed JSON body', () => {
  it('answers 400 Invalid JSON without logging a handler error when readJson fails to parse', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    const after = vi.fn()
    router.post('/login', async (req, res) => {
      await readJson(req)
      after()
      json(res, 200, { ok: true })
    })
    const res = makeRes()
    const handled = await router.handle(makeReq('POST', '/login', '{bad'), res)
    expect(handled).toBe(true)
    expect(res._written[0]?.status).toBe(400)
    expect(JSON.parse(res._written[0]!.body)).toEqual({ error: 'Invalid JSON' })
    expect(after).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('throws InvalidJsonError (an instance of SyntaxError) from readJson on invalid JSON', async () => {
    await expect(readJson(makeReq('POST', '/', '{bad'))).rejects.toBeInstanceOf(InvalidJsonError)
  })

  it.each(['null', '[]', '5'])('throws InvalidJsonError from readJson when JSON body is %s rather than an object', async (raw) => {
    await expect(readJson(makeReq('POST', '/', raw))).rejects.toBeInstanceOf(InvalidJsonError)
  })

  it.each(['null', '[]', '5'])('answers 400 Invalid JSON without logging when JSON body is %s rather than an object', async (raw) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    const after = vi.fn()
    router.post('/login', async (req, res) => {
      await readJson(req)
      after()
      json(res, 200, { ok: true })
    })
    const res = makeRes()
    const handled = await router.handle(makeReq('POST', '/login', raw), res)
    expect(handled).toBe(true)
    expect(res._written[0]?.status).toBe(400)
    expect(JSON.parse(res._written[0]!.body)).toEqual({ error: 'Invalid JSON' })
    expect(after).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('still answers 500 when a handler throws a non-request SyntaxError internally', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    router.post('/internal', async (req, res) => {
      await readJson(req)
      JSON.parse('{corrupt-stored-json')
      json(res, 200, { ok: true })
    })
    const res = makeRes()
    await router.handle(makeReq('POST', '/internal', '{}'), res)
    expect(res._written[0]?.status).toBe(500)
    expect(JSON.parse(res._written[0]!.body)).toEqual({ error: 'Internal server error' })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

// #11 — 라우터가 핸들러 예외 스택을 삼키지 않고 기록 (응답엔 상세 비노출, PAT 마스킹)
describe('핸들러 예외 관측성', () => {
  it('핸들러 throw → 500 + 본문엔 상세 없음 + logger.error 기록 + PAT 마스킹', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    router.get('/boom', () => { throw new Error('failure leaking tflw_pat_secret123') })
    const req = makeReq('GET', '/boom')
    const res = makeRes()

    const handled = await router.handle(req, res)
    expect(handled).toBe(true)
    expect(res._written[0]?.status).toBe(500)
    expect(JSON.parse(res._written[0]?.body)).toEqual({ error: 'Internal server error' })

    expect(errorSpy).toHaveBeenCalled()
    const logged = errorSpy.mock.calls.flat().map(String).join(' ')
    expect(logged).toContain('GET /boom')
    expect(logged).not.toContain('tflw_pat_secret123') // 마스킹됨
    expect(logged).toContain('tflw_pat_***')
    errorSpy.mockRestore()
  })

  it('async 핸들러 reject도 500 + 로깅', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    router.post('/boom', () => Promise.reject(new Error('async boom')))
    const req = makeReq('POST', '/boom')
    const res = makeRes()

    await router.handle(req, res)
    expect(res._written[0]?.status).toBe(500)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('경로 파라미터에 섞인 PAT도 마스킹 (전체 로그 라인 redact)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    router.get('/api/:x', () => { throw new Error('boom') })
    const req = makeReq('GET', '/api/tflw_pat_inpath')
    const res = makeRes()

    await router.handle(req, res)
    const logged = errorSpy.mock.calls.flat().map(String).join(' ')
    expect(logged).not.toContain('tflw_pat_inpath')
    expect(logged).toContain('tflw_pat_***')
    errorSpy.mockRestore()
  })

  it('세션 JWT도 마스킹', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const router = new Router()
    router.get('/x', () => { throw new Error('verify failed: eyJhbGciOiJIUzI1.eyJzdWIiOiIxIn0.s1gnatur3') })
    const req = makeReq('GET', '/x')
    const res = makeRes()

    await router.handle(req, res)
    const logged = errorSpy.mock.calls.flat().map(String).join(' ')
    expect(logged).not.toContain('eyJhbGciOiJIUzI1.eyJzdWIiOiIxIn0.s1gnatur3')
    expect(logged).toContain('[jwt]')
    errorSpy.mockRestore()
  })
})
