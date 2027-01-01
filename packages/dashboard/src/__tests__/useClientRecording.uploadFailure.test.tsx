import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { useClientRecording } from '@/hooks/useClientRecording'

/**
 * A failed upload says why and keeps the recording until the tester saves or discards it (#202). The toaster is the
 * real one, because what is at stake is what it does: it stays, and its buttons work.
 */

const TITLE = 'The recording could not be uploaded'
const saved: { href: string; name: string }[] = []
const objectUrls = new Map<string, Blob>()
let supported = 'video/mp4;codecs=avc1'

beforeEach(() => {
  saved.length = 0
  objectUrls.clear()
  supported = 'video/mp4;codecs=avc1'
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported(type: string) { return type === supported }
    ondataavailable: ((e: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    start() {}
    stop() { this.ondataavailable?.({ data: new Blob(['frames']) }); this.onstop?.() }
  })
  HTMLCanvasElement.prototype.getContext =
    vi.fn(() => ({ fillStyle: '', fillRect: vi.fn() })) as unknown as HTMLCanvasElement['getContext']
  HTMLCanvasElement.prototype.captureStream =
    vi.fn(() => ({})) as unknown as HTMLCanvasElement['captureStream']
  let next = 0
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: (blob: Blob) => { const url = `blob:test/${next++}`; objectUrls.set(url, blob); return url },
    revokeObjectURL: (url: string) => { objectUrls.delete(url) },
  }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ href: this.href, name: this.download })
  })
})
afterEach(() => {
  act(() => { toast.dismiss() })
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const answer = (status: number, body: string) => async () => new Response(body, { status })

function mount() {
  const onRecordingUploaded = vi.fn()
  const hook = renderHook(() => useClientRecording({ sessionId: 's1', onRecordingUploaded }))
  const rc = document.createElement('canvas')
  ;(hook.result.current.recordCanvasRef as { current: HTMLCanvasElement | null }).current = rc
  return { hook, onRecordingUploaded }
}

async function recordAndStop(hook: ReturnType<typeof mount>['hook'], relay: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(relay))
  act(() => { hook.result.current.startClientRecording() })
  await act(async () => { await hook.result.current.stopClientRecording() })
}

async function failWith(relay: () => Promise<Response>) {
  render(<Toaster theme="light" />)
  const { hook, onRecordingUploaded } = mount()
  await recordAndStop(hook, relay)
  const notice = (await screen.findByText(TITLE)).closest('li')!
  return { hook, notice, onRecordingUploaded }
}

describe('useClientRecording — when the upload fails', () => {
  it.each([
    ['413 from the relay', answer(413, '{"error":"A recording is at most 10 bytes"}'), 'It is larger than this relay accepts.'],
    ['413 as a proxy’s HTML page', answer(413, '<html>Request Entity Too Large</html>'), 'It is larger than this relay accepts.'],
    ['507', answer(507, '{"error":"Not enough free disk space for this upload"}'), 'The relay is low on disk space.'],
    ['no response', async () => { throw new TypeError('Failed to fetch') }, 'The relay could not be reached.'],
    ['500', answer(500, 'Write failed'), 'The relay could not save it.'],
    ['a 200 that names no recording', answer(200, '{}'), 'The relay could not save it.'],
    ['a 200 that is not JSON', answer(200, '<html></html>'), 'The relay could not save it.'],
  ])('%s: says why', async (_case, relay, reason) => {
    const { hook, notice, onRecordingUploaded } = await failWith(relay)
    expect(notice).toHaveTextContent(`${reason} Save it to your computer, or it will be lost.`)
    expect(hook.result.current.recordState).toBe('idle')
    expect(onRecordingUploaded).not.toHaveBeenCalled()
  })

  it.each([
    ['video/mp4;codecs=avc1', /^tapflow-\d+\.mp4$/],
    ['video/webm;codecs=vp8', /^tapflow-\d+\.webm$/],
  ])('saves the %s recording the browser still holds, as often as asked', async (mime, name) => {
    supported = mime
    const { notice } = await failWith(answer(413, ''))
    const save = within(notice).getByRole('button', { name: 'Save recording' })
    expect(saved).toEqual([])

    await userEvent.click(save)
    expect(saved).toHaveLength(1)
    expect(saved[0]!.name).toMatch(name)
    const blob = objectUrls.get(saved[0]!.href)!
    expect(blob.type).toBe(mime)
    expect(blob.size).toBe('frames'.length)

    // The page cannot tell a finished download from a cancelled one, so the notice and the file stay.
    await userEvent.click(save)
    expect(saved[1]).toEqual(saved[0])
    expect(screen.getByText(TITLE)).toBeInTheDocument()
  })

  it('discards the recording on Discard', async () => {
    const { notice } = await failWith(answer(413, ''))
    expect(objectUrls.size).toBe(1)
    await userEvent.click(within(notice).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
    expect(objectUrls.size).toBe(0)
    expect(saved).toEqual([])
  })

  it('stays with no timer, and cannot be swiped away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { notice } = await failWith(answer(413, ''))
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * 60 * 1000) })
    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(notice).toHaveAttribute('data-dismissible', 'false')
  })

  it('outlives the viewer, and still appears when the tester left during the upload', async () => {
    render(<Toaster theme="light" />)
    const { hook } = mount()
    let respond!: (r: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { respond = r })))
    act(() => { hook.result.current.startClientRecording() })
    let stopped!: Promise<void>
    await act(async () => { stopped = hook.result.current.stopClientRecording() })
    hook.unmount()
    await act(async () => { respond(new Response('', { status: 507 })); await stopped })
    expect(await screen.findByText(TITLE)).toBeInTheDocument()
  })

  it('gives focus back on Discard while another notice is up', async () => {
    render(<button>Start recording</button>)
    const { hook } = await failWith(answer(413, ''))
    await recordAndStop(hook, answer(507, ''))
    await waitFor(() => expect(screen.getAllByText(TITLE)).toHaveLength(2))
    const from = screen.getByRole('button', { name: 'Start recording' })
    from.focus()
    const discard = within(screen.getByText(/low on disk space/).closest('li')!).getByRole('button', { name: 'Discard' })
    act(() => { discard.focus() })
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getAllByText(TITLE)).toHaveLength(1))
    expect(from).toHaveFocus()
  })

  it('gives focus back on Discard when the tester tabbed to it', async () => {
    render(<button>Start recording</button>)
    await failWith(answer(413, ''))
    const from = screen.getByRole('button', { name: 'Start recording' })
    from.focus()
    // Three stops: the toast itself, Save recording, Discard.
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
    expect(from).toHaveFocus()
  })

  it('gives focus back on Discard when the click did not move focus to it', async () => {
    render(<button>Start recording</button>)
    await failWith(answer(413, ''))
    const from = screen.getByRole('button', { name: 'Start recording' })
    from.focus()
    // Safari does not focus a button that is clicked.
    act(() => { screen.getByRole('button', { name: 'Save recording' }).focus() })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
    expect(from).toHaveFocus()
  })

  it('leaves focus alone on Discard when it is outside the notice', async () => {
    render(<><button>Start recording</button><button>Home</button></>)
    await failWith(answer(413, ''))
    screen.getByRole('button', { name: 'Start recording' }).focus()
    screen.getByRole('button', { name: 'Home' }).focus()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus()
  })

  it('keeps two failed recordings apart', async () => {
    const { hook } = await failWith(answer(413, ''))
    await recordAndStop(hook, answer(507, ''))
    await waitFor(() => expect(screen.getAllByText(TITLE)).toHaveLength(2))
    const first = screen.getByText(/larger than this relay accepts/).closest('li')!
    await userEvent.click(within(first).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.getAllByText(TITLE)).toHaveLength(1))
    expect(screen.getByText(/low on disk space/)).toBeInTheDocument()
    expect(objectUrls.size).toBe(1)
  })
})

describe('useClientRecording — when the upload succeeds', () => {
  it('downloads the relay’s copy and raises no notice', async () => {
    render(<Toaster theme="light" />)
    const { hook, onRecordingUploaded } = mount()
    await recordAndStop(hook, answer(200, '{"url":"/api/v1/recordings/a.mp4"}'))
    expect(saved.map((s) => new URL(s.href).pathname)).toEqual(['/api/v1/recordings/a.mp4'])
    expect(onRecordingUploaded).toHaveBeenCalledTimes(1)
    expect(hook.result.current.recordState).toBe('done')
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
    expect(objectUrls.size).toBe(0)
  })
})
