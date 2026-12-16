import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadCancelledError, formatUploadBytes, uploadBuild } from '@/lib/uploadBuild'

type Listener = (event: unknown) => void

class FakeEventTarget {
  private listeners = new Map<string, Listener[]>()

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? []
    list.push(fn)
    this.listeners.set(type, list)
  }

  emit(type: string, event: unknown = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn(event)
  }
}

class FakeXMLHttpRequest extends FakeEventTarget {
  static instances: FakeXMLHttpRequest[] = []

  readonly upload = new FakeEventTarget()
  method = ''
  url = ''
  withCredentials = false
  sentBody: FormData | null = null
  status = 0
  responseText = ''
  abortCount = 0

  constructor() {
    super()
    FakeXMLHttpRequest.instances.push(this)
  }

  open(method: string, url: string): void {
    this.method = method
    this.url = url
  }

  send(body: FormData): void {
    this.sentBody = body
  }

  abort(): void {
    this.abortCount += 1
    this.emit('abort')
  }
}

describe('formatUploadBytes', () => {
  it('formats bytes across units and clamps negative inputs', () => {
    expect(formatUploadBytes(-5)).toBe('0 B')
    expect(formatUploadBytes(512)).toBe('512 B')
    expect(formatUploadBytes(1536)).toBe('1.5 KB')
    expect(formatUploadBytes(250 * 1024 * 1024)).toBe('250.0 MB')
    expect(formatUploadBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB')
  })
})

describe('uploadBuild', () => {
  beforeEach(() => {
    FakeXMLHttpRequest.instances = []
    vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('POSTs FormData with credentials, streams progress + processing, and resolves on 2xx', async () => {
    const onProgress = vi.fn()
    const onProcessing = vi.fn()
    const form = new FormData()
    form.append('file', new File(['x'], 'app.apk'))

    const handle = uploadBuild(form, { onProgress, onProcessing })
    const xhr = FakeXMLHttpRequest.instances[0]!

    expect(xhr.method).toBe('POST')
    expect(xhr.url).toBe('/api/v1/builds')
    expect(xhr.withCredentials).toBe(true)
    expect(xhr.sentBody).toBe(form)

    xhr.upload.emit('progress', { lengthComputable: true, loaded: 50, total: 200 })
    xhr.upload.emit('progress', { lengthComputable: true, loaded: 199, total: 200 })
    xhr.upload.emit('progress', { lengthComputable: false, loaded: 75, total: 0 })
    xhr.upload.emit('load')

    expect(onProgress).toHaveBeenNthCalledWith(1, { loaded: 50, total: 200, percent: 25 })
    expect(onProgress).toHaveBeenNthCalledWith(2, { loaded: 199, total: 200, percent: 99 })
    expect(onProgress).toHaveBeenNthCalledWith(3, { loaded: 75, total: 0, percent: null })
    expect(onProcessing).toHaveBeenCalledOnce()

    // Abort after the upload body has finished transferring is ignored so the relay result is awaited.
    handle.abort()
    expect(xhr.abortCount).toBe(0)

    xhr.status = 201
    xhr.emit('load')
    await expect(handle.promise).resolves.toBeUndefined()

    // Late events and abort after settle are ignored.
    xhr.upload.emit('progress', { lengthComputable: true, loaded: 200, total: 200 })
    handle.abort()
    expect(onProgress).toHaveBeenCalledTimes(3)
    expect(xhr.abortCount).toBe(0)
  })

  it('rejects with server JSON error message on non-2xx responses', async () => {
    const handle = uploadBuild(new FormData())
    const xhr = FakeXMLHttpRequest.instances[0]!
    xhr.status = 400
    xhr.responseText = JSON.stringify({ error: 'File exceeds the upload size limit' })
    xhr.emit('load')

    await expect(handle.promise).rejects.toThrow('File exceeds the upload size limit')
  })

  it('falls back to a generic error when non-2xx response is not valid JSON', async () => {
    const handle = uploadBuild(new FormData())
    const xhr = FakeXMLHttpRequest.instances[0]!
    xhr.status = 502
    xhr.responseText = '<html>Bad Gateway</html>'
    xhr.emit('load')

    await expect(handle.promise).rejects.toThrow('Upload failed. Check the file format.')
  })

  it('rejects with a network error on XHR error event', async () => {
    const handle = uploadBuild(new FormData())
    const xhr = FakeXMLHttpRequest.instances[0]!
    xhr.emit('error')

    await expect(handle.promise).rejects.toThrow('Failed to upload build')
  })

  it('aborts the XHR and rejects with UploadCancelledError when cancelled', async () => {
    const handle = uploadBuild(new FormData())
    const xhr = FakeXMLHttpRequest.instances[0]!

    handle.abort()
    expect(xhr.abortCount).toBe(1)
    await expect(handle.promise).rejects.toBeInstanceOf(UploadCancelledError)
  })
})
