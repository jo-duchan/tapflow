import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { UploadBuildDialog } from '@/components/UploadBuildDialog'

vi.mock('sonner', () => ({
  toast: {
    loading: vi.fn(() => 'upload-toast-1'),
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}))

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
  withCredentials = false
  status = 0
  responseText = ''
  aborted = false

  constructor() {
    super()
    FakeXMLHttpRequest.instances.push(this)
  }

  open(): void {}
  send(): void {}
  abort(): void {
    this.aborted = true
    this.emit('abort')
  }
}

function makeFile(name = 'app.apk') {
  return new File(['content'], name, { type: 'application/octet-stream' })
}

async function openAndAttachFile(file: File) {
  await userEvent.click(screen.getByRole('button', { name: /upload build/i }))
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await userEvent.upload(input, file)
}

type LoadingOptions = {
  id?: string | number
  description?: string
  dismissible?: boolean
  action?: { label: string; onClick: (event: { preventDefault: () => void }) => void }
  classNames?: { actionButton?: string }
}

function appendToastDom(toaster: HTMLElement, title: string, actionLabel: string, actionClass?: string) {
  const toastEl = document.createElement('li')
  toastEl.setAttribute('data-sonner-toast', '')
  toastEl.tabIndex = 0

  const titleEl = document.createElement('div')
  titleEl.setAttribute('data-title', '')
  titleEl.textContent = title
  toastEl.appendChild(titleEl)

  const actionBtn = document.createElement('button')
  actionBtn.type = 'button'
  actionBtn.setAttribute('data-button', 'true')
  actionBtn.setAttribute('data-action', 'true')
  if (actionClass) actionBtn.className = actionClass
  actionBtn.textContent = actionLabel
  toastEl.appendChild(actionBtn)

  toaster.appendChild(toastEl)
  return { toastEl, actionBtn }
}

describe('UploadBuildDialog — upload progress and cancel feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(toast.loading).mockImplementation(() => 'upload-toast-1')
    FakeXMLHttpRequest.instances = []
    vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('closes the dialog immediately, streams progress + processing updates, and resolves with success toast', async () => {
    const onSuccess = vi.fn()
    render(<UploadBuildDialog onSuccess={onSuccess} canWrite />)
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(toast.loading).toHaveBeenCalledWith(
      'Uploading build…',
      expect.objectContaining({
        description: '0%',
        dismissible: false,
        action: expect.objectContaining({ label: 'Cancel' }),
      }),
    )

    const xhr = FakeXMLHttpRequest.instances[0]!
    const total = 200 * 1024 * 1024
    xhr.upload.emit('progress', { lengthComputable: true, loaded: total / 2, total })
    expect(toast.loading).toHaveBeenCalledWith(
      'Uploading build…',
      expect.objectContaining({
        id: 'upload-toast-1',
        description: '50% (100.0 MB / 200.0 MB)',
        dismissible: false,
        action: expect.objectContaining({ label: 'Cancel' }),
      }),
    )

    xhr.upload.emit('progress', { lengthComputable: true, loaded: total, total })
    expect(toast.loading).toHaveBeenCalledWith(
      'Uploading build…',
      expect.objectContaining({
        id: 'upload-toast-1',
        description: 'Processing build…',
        dismissible: false,
        action: undefined,
      }),
    )

    xhr.status = 201
    xhr.emit('load')

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledOnce()
      expect(toast.success).toHaveBeenCalledWith('Build uploaded', {
        id: 'upload-toast-1',
        description: undefined,
        action: undefined,
        dismissible: true,
      })
    })
  })

  it('removes the Cancel action once onProcessing starts and waits for the relay result', async () => {
    const onSuccess = vi.fn()
    render(<UploadBuildDialog onSuccess={onSuccess} canWrite />)
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const xhr = FakeXMLHttpRequest.instances[0]!
    const initialLoadingOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions

    // Transfer finishes (no 100% progress event needed) and relay begins validating/saving.
    xhr.upload.emit('load')

    const lastCall = (toast.loading as ReturnType<typeof vi.fn>).mock.calls.at(-1)!
    expect(lastCall).toEqual([
      'Uploading build…',
      {
        id: 'upload-toast-1',
        description: 'Processing build…',
        dismissible: false,
        action: undefined,
      },
    ])

    // Even if a stale Cancel handler fires after processing starts, do not abort or report cancellation.
    const preventDefault = vi.fn()
    initialLoadingOpts.action!.onClick({ preventDefault })
    expect(xhr.aborted).toBe(false)
    expect(toast.info).not.toHaveBeenCalled()

    // Relay finishes saving the build: onSuccess refreshes AppCenter and success toast appears.
    xhr.status = 201
    xhr.emit('load')

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledOnce()
      expect(toast.success).toHaveBeenCalledWith('Build uploaded', {
        id: 'upload-toast-1',
        description: undefined,
        action: undefined,
        dismissible: true,
      })
    })
  })

  it('aborts the in-flight upload and shows an info toast when Cancel is clicked', async () => {
    const onSuccess = vi.fn()
    render(<UploadBuildDialog onSuccess={onSuccess} canWrite />)
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const xhr = FakeXMLHttpRequest.instances[0]!
    const loadingOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions
    const preventDefault = vi.fn()
    loadingOpts.action!.onClick({ preventDefault })

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(xhr.aborted).toBe(true)

    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith('Upload cancelled', {
        id: 'upload-toast-1',
        description: undefined,
        action: undefined,
        dismissible: true,
      })
    })
    expect(onSuccess).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('shows the server error message in place when the relay rejects the upload', async () => {
    const onSuccess = vi.fn()
    render(<UploadBuildDialog onSuccess={onSuccess} canWrite />)
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const xhr = FakeXMLHttpRequest.instances[0]!
    xhr.status = 400
    xhr.responseText = JSON.stringify({ error: 'Unsupported file format' })
    xhr.emit('load')

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Unsupported file format', {
        id: 'upload-toast-1',
        description: undefined,
        action: undefined,
        dismissible: true,
      })
    })
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('shows a fallback error toast on network failure', async () => {
    render(<UploadBuildDialog onSuccess={vi.fn()} canWrite />)
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    FakeXMLHttpRequest.instances[0]!.emit('error')

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to upload build', {
        id: 'upload-toast-1',
        description: undefined,
        action: undefined,
        dismissible: true,
      })
    })
  })

  it('moves focus to the toast item when Cancel has focus and processing removes it', async () => {
    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true" />
      </>,
    )
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const initialOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions
    const actionClass = initialOpts.classNames?.actionButton
    expect(actionClass).toBeTruthy()

    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { toastEl, actionBtn: cancelBtn } = appendToastDom(toaster, 'Uploading build…', 'Cancel', actionClass)
    cancelBtn.focus()
    expect(document.activeElement).toBe(cancelBtn)

    // Simulate Sonner unmounting the action button when updateToast passes action: undefined.
    vi.mocked(toast.loading).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancelBtn.remove()
      return 'upload-toast-1'
    })

    FakeXMLHttpRequest.instances[0]!.upload.emit('load')

    expect(cancelBtn.isConnected).toBe(false)
    expect(document.activeElement).toBe(toastEl)
  })

  it('moves focus to the toast item when Cancel has focus and the upload settles before processing', async () => {
    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true" />
      </>,
    )
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const initialOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions
    const actionClass = initialOpts.classNames?.actionButton
    expect(actionClass).toBeTruthy()

    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { toastEl, actionBtn: cancelBtn } = appendToastDom(toaster, 'Uploading build…', 'Cancel', actionClass)
    cancelBtn.focus()

    vi.mocked(toast.error).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancelBtn.remove()
      return 'upload-toast-1'
    })

    FakeXMLHttpRequest.instances[0]!.emit('error')

    await waitFor(() => {
      expect(cancelBtn.isConnected).toBe(false)
      expect(document.activeElement).toBe(toastEl)
    })
  })

  it('keeps focus on upload A Cancel when concurrent uploads with identical titles enter processing or error', async () => {
    let nextToastId = 0
    vi.mocked(toast.loading).mockImplementation((_title, opts) => (opts as LoadingOptions | undefined)?.id ?? `upload-toast-${++nextToastId}`)

    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true" />
      </>,
    )

    await openAndAttachFile(makeFile('first.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('second.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('third.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const loadingCalls = (toast.loading as ReturnType<typeof vi.fn>).mock.calls
    const markerA = (loadingCalls[0]![1] as LoadingOptions).classNames?.actionButton
    const markerB = (loadingCalls[1]![1] as LoadingOptions).classNames?.actionButton
    const markerC = (loadingCalls[2]![1] as LoadingOptions).classNames?.actionButton
    expect(markerA).toBeTruthy()
    expect(new Set([markerA, markerB, markerC]).size).toBe(3)

    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { toastEl: toastA, actionBtn: cancelA } = appendToastDom(toaster, 'Uploading build…', 'Cancel', markerA)
    const { actionBtn: cancelB } = appendToastDom(toaster, 'Uploading build…', 'Cancel', markerB)
    const { actionBtn: cancelC } = appendToastDom(toaster, 'Uploading build…', 'Cancel', markerC)

    cancelA.focus()
    expect(document.activeElement).toBe(cancelA)

    // Upload B enters processing while Upload A's Cancel has focus: B must not steal focus off A.
    vi.mocked(toast.loading).mockImplementationOnce((_title, opts) => {
      const loadingOpts = opts as LoadingOptions | undefined
      if (loadingOpts?.action === undefined && loadingOpts?.id === 'upload-toast-2') cancelB.remove()
      return loadingOpts?.id ?? 'upload-toast-2'
    })
    FakeXMLHttpRequest.instances[1]!.upload.emit('load')
    expect(cancelB.isConnected).toBe(false)
    expect(cancelA.isConnected).toBe(true)
    expect(document.activeElement).toBe(cancelA)

    // Upload C errors before processing while Upload A's Cancel has focus: C must not steal focus off A.
    vi.mocked(toast.error).mockImplementationOnce((_title, opts) => {
      const errorOpts = opts as LoadingOptions | undefined
      if (errorOpts?.action === undefined && errorOpts?.id === 'upload-toast-3') cancelC.remove()
      return errorOpts?.id ?? 'upload-toast-3'
    })
    FakeXMLHttpRequest.instances[2]!.emit('error')
    await waitFor(() => expect(cancelC.isConnected).toBe(false))
    expect(document.activeElement).toBe(cancelA)

    // When Upload A itself enters processing, focus moves cleanly to Upload A's toast item.
    vi.mocked(toast.loading).mockImplementationOnce((_title, opts) => {
      const loadingOpts = opts as LoadingOptions | undefined
      if (loadingOpts?.action === undefined && loadingOpts?.id === 'upload-toast-1') cancelA.remove()
      return loadingOpts?.id ?? 'upload-toast-1'
    })
    FakeXMLHttpRequest.instances[0]!.upload.emit('load')
    expect(cancelA.isConnected).toBe(false)
    expect(document.activeElement).toBe(toastA)
  })

  it('leaves focus untouched when another element or another toast action holds focus', async () => {
    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true">
          <li data-sonner-toast="" tabIndex={0}>
            <div data-title="">Something else</div>
            <button type="button" data-button="true" data-action="true">Undo</button>
          </li>
        </ol>
      </>,
    )
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const otherAction = screen.getByRole('button', { name: 'Undo' })
    otherAction.focus()
    expect(document.activeElement).toBe(otherAction)

    FakeXMLHttpRequest.instances[0]!.upload.emit('load')

    expect(document.activeElement).toBe(otherAction)
  })
})

// Mutation: drop the `!canWrite` branch → the dialog opens and the toast is never raised.
describe('UploadBuildDialog — Viewer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    FakeXMLHttpRequest.instances = []
    vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows a toast on click, opens no dialog and sends nothing', async () => {
    render(<UploadBuildDialog onSuccess={vi.fn()} canWrite={false} />)
    const button = screen.getByRole('button', { name: /upload build/i })
    expect(button).not.toBeDisabled()
    await userEvent.click(button)
    expect(toast.error).toHaveBeenCalledWith("Viewers can't upload builds. Ask an Admin for QA or Developer access.")
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.querySelector('input[type="file"]')).toBeNull()
    expect(FakeXMLHttpRequest.instances).toHaveLength(0)
  })
})
