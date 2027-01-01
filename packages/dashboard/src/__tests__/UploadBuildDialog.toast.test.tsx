import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { UploadBuildDialog } from '@/components/UploadBuildDialog'

vi.mock('sonner', () => ({
  toast: {
    loading: vi.fn(() => 'upload-toast-1'),
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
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
  send = vi.fn<(form: FormData) => void>()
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
      expect(toast.error).toHaveBeenCalledWith('Unsupported file format', expect.objectContaining({
        id: 'upload-toast-1',
        action: { label: 'Retry', onClick: expect.any(Function) },
        duration: Infinity,
        closeButton: true,
        dismissible: true,
      }))
    })
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('shows a fallback error toast on network failure', async () => {
    render(<UploadBuildDialog onSuccess={vi.fn()} canWrite />)
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    FakeXMLHttpRequest.instances[0]!.emit('error')

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to upload build', expect.objectContaining({
        id: 'upload-toast-1',
        action: { label: 'Retry', onClick: expect.any(Function) },
        duration: Infinity,
        closeButton: true,
        dismissible: true,
      }))
    })
  })

  it('retries only the failed upload with its details and a replacement file, then starts fresh', async () => {
    const onSuccess = vi.fn()
    render(<UploadBuildDialog onSuccess={onSuccess} appId={7} canWrite />)
    await openAndAttachFile(makeFile('wrong.zip'))
    await userEvent.click(screen.getByRole('combobox', { name: /Status/ }))
    await userEvent.click(screen.getByRole('option', { name: 'In Progress' }))
    await userEvent.type(screen.getByLabelText(/^Label/), 'staging')
    await userEvent.click(screen.getByRole('button', { name: 'Override version' }))
    await userEvent.type(screen.getByLabelText('Version'), '1.2.0')
    await userEvent.type(screen.getByLabelText('Build number'), '42')
    // A folded override is still sent. Show it on retry so it can be checked before sending another file.
    await userEvent.click(screen.getByRole('button', { name: 'Override version' }))
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))

    const first = FakeXMLHttpRequest.instances[0]!
    first.upload.emit('load')
    first.status = 400
    first.responseText = JSON.stringify({ error: 'No .app directory found' })
    first.emit('load')
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    const retry = vi.mocked(toast.error).mock.calls[0]![1] as LoadingOptions
    expect(retry.action?.label).toBe('Retry')
    act(() => retry.action!.onClick({ preventDefault: vi.fn() }))

    expect(screen.getByRole('button', { name: 'File' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled()
    expect(screen.getByRole('combobox')).toHaveTextContent('In Progress')
    expect(screen.getByLabelText(/^Label/)).toHaveValue('staging')
    expect(screen.getByLabelText('Version')).toHaveValue('1.2.0')
    expect(screen.getByLabelText('Build number')).toHaveValue('42')
    expect(FakeXMLHttpRequest.instances).toHaveLength(1)
    const replacement = makeFile('fixed.zip')
    await userEvent.upload(document.querySelector('input[type="file"]') as HTMLInputElement, replacement)
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    const second = FakeXMLHttpRequest.instances[1]!
    const form = second.send.mock.calls[0]![0]
    expect(form.get('file')).toBe(replacement)
    expect(Object.fromEntries(form)).toMatchObject({
      app_id: '7', status: 'In Progress', label: 'staging', version_name: '1.2.0', build_number: '42',
    })
    second.status = 201
    second.emit('load')
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())

    await userEvent.click(screen.getByRole('button', { name: 'Upload build' }))
    expect(screen.getByRole('combobox')).toHaveTextContent('None')
    expect(screen.getByLabelText(/^Label/)).toHaveValue('')
    const toggle = screen.getByRole('button', { name: 'Override version' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(screen.getByLabelText('Version')).toHaveValue('')
    expect(screen.getByLabelText('Build number')).toHaveValue('')
  })

  it('keeps concurrent retries separate even when the second upload fails first', async () => {
    render(<UploadBuildDialog onSuccess={vi.fn()} canWrite />)
    for (const name of ['alpha', 'beta']) {
      vi.mocked(toast.loading).mockReturnValueOnce(name)
      await openAndAttachFile(makeFile(name + '.apk'))
      await userEvent.type(screen.getByLabelText(/^Label/), name)
      await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    }
    FakeXMLHttpRequest.instances[1]!.emit('error')
    FakeXMLHttpRequest.instances[0]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    for (const [index, name] of ['beta', 'alpha'].entries()) {
      const opts = vi.mocked(toast.error).mock.calls[index]![1] as LoadingOptions
      expect(opts.id).toBe(name)
      expect(opts.description).toBe(name + '.apk')
      act(() => opts.action!.onClick({ preventDefault: vi.fn() }))
      expect(screen.getByLabelText(/^Label/)).toHaveValue(name)
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    }
  })

  it('does not replace a fresh draft when the previous upload fails', async () => {
    render(<UploadBuildDialog onSuccess={vi.fn()} canWrite />)
    await openAndAttachFile(makeFile('previous.apk'))
    await userEvent.type(screen.getByLabelText(/^Label/), 'previous')
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    await openAndAttachFile(makeFile('new.apk'))
    expect(screen.getByLabelText(/^Label/)).toHaveValue('')
    await userEvent.type(screen.getByLabelText(/^Label/), 'new')
    FakeXMLHttpRequest.instances[0]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    const opts = vi.mocked(toast.error).mock.calls[0]![1] as LoadingOptions
    const preventDefault = vi.fn()
    act(() => opts.action!.onClick({ preventDefault }))
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(screen.getByLabelText(/^Label/)).toHaveValue('new')
    expect(screen.getByRole('button', { name: 'File' })).toHaveAttribute('title', 'new.apk')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    act(() => opts.action!.onClick({ preventDefault: vi.fn() }))
    expect(screen.getByLabelText(/^Label/)).toHaveValue('previous')
  })

  it('retires retries on app change and still reports a late failure without a stale action', async () => {
    const onSuccess = vi.fn()
    const { rerender } = render(<UploadBuildDialog onSuccess={onSuccess} appId={7} canWrite />)
    for (const id of ['first', 'late']) {
      vi.mocked(toast.loading).mockReturnValueOnce(id)
      await openAndAttachFile(makeFile(id + '.apk'))
      await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    }
    FakeXMLHttpRequest.instances[0]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    const first = vi.mocked(toast.error).mock.calls[0]![1] as LoadingOptions
    expect(first.action?.label).toBe('Retry')
    rerender(<UploadBuildDialog onSuccess={onSuccess} appId={8} canWrite />)
    expect(toast.dismiss).toHaveBeenCalledWith('first')
    FakeXMLHttpRequest.instances[1]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('Failed to upload build',
      expect.objectContaining({ id: 'late', action: undefined })))
    const late = vi.mocked(toast.error).mock.calls[1]![1]
    expect(late?.duration).toBeUndefined()
    expect(late?.closeButton).toBeFalsy()
    act(() => first.action!.onClick({ preventDefault: vi.fn() }))
    expect(screen.getByRole('button', { name: 'Upload build' })).toHaveAttribute('aria-expanded', 'false')
  })

  it.each(['switch apps', 'lose write access'])('discards an open retry when you %s', async change => {
    const onSuccess = vi.fn()
    const dialog = (appId: number, canWrite = true) => <UploadBuildDialog {...{ appId, canWrite, onSuccess }} />
    const { rerender } = render(dialog(7))
    await openAndAttachFile(makeFile('wrong.apk'))
    await userEvent.type(screen.getByLabelText(/^Label/), 'only for app 7')
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    FakeXMLHttpRequest.instances[0]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    const opts = vi.mocked(toast.error).mock.calls[0]![1] as LoadingOptions
    act(() => opts.action!.onClick({ preventDefault: vi.fn() }))
    await userEvent.upload(document.querySelector('input[type="file"]') as HTMLInputElement, makeFile('fixed.apk'))
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()

    rerender(change === 'switch apps' ? dialog(8) : dialog(7, false))
    expect(screen.getByRole('button', { name: 'Upload build' })).toHaveFocus()
    if (change === 'lose write access') rerender(dialog(7))
    const trigger = screen.getByRole('button', { name: 'Upload build' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(trigger)
    expect(screen.getByLabelText(/^Label/)).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled()
  })

  it.each(['Retry', 'Close', 'Toast'] as const)('returns focus only when dismissing the toast with %s focused', async target => {
    const { unmount } = render(<><UploadBuildDialog onSuccess={vi.fn()} canWrite /><ol data-sonner-toaster /></>)
    const trigger = screen.getByRole('button', { name: 'Upload build' })
    for (const id of ['pending', 'first', 'second']) {
      vi.mocked(toast.loading).mockReturnValueOnce(id)
      await openAndAttachFile(makeFile(id + '.apk'))
      await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    }

    // A remaining upload keeps the toaster mounted, so its own unmount focus restoration won't run.
    FakeXMLHttpRequest.instances[1]!.emit('error')
    FakeXMLHttpRequest.instances[2]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    const toaster = screen.getByRole('list')
    const marker = (i: number) => vi.mocked(toast.loading).mock.calls[i]![1]!.classNames?.actionButton
    appendToastDom(toaster, 'Uploading build…', 'Cancel', marker(0))
    const [first, second] = vi.mocked(toast.error).mock.calls.map(([, opts], i) => {
      const { id, action, onDismiss } = opts ?? {}
      if (!onDismiss || id === undefined) throw new Error('Missing toast ID or onDismiss')
      expect(action).toMatchObject({ label: 'Retry' })
      const { toastEl, actionBtn } = appendToastDom(toaster, 'Upload failed', 'Retry', marker(i + 1))
      toastEl.className = opts?.className ?? ''
      const closeBtn = document.createElement('button')
      closeBtn.setAttribute('data-close-button', 'true')
      toastEl.appendChild(closeBtn)
      const focused = { Retry: actionBtn, Close: closeBtn, Toast: toastEl }[target]
      return { focused, remove: () => { onDismiss({ id }); toastEl.remove() } }
    })
    second.focused.focus()
    first.remove()
    expect(second.focused).toHaveFocus()
    second.remove()
    expect(trigger).toHaveFocus()

    // Only the third failure still offers Retry when the user leaves App Center.
    FakeXMLHttpRequest.instances[0]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(3))
    unmount()
    expect(vi.mocked(toast.dismiss).mock.calls).toEqual([['pending']])
  })

  it('hands focus to the next page before dismissing a focused Retry', async () => {
    const { rerender } = render(<><main><UploadBuildDialog onSuccess={vi.fn()} canWrite /></main><ol data-sonner-toaster /></>)
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    FakeXMLHttpRequest.instances[0]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    const opts = vi.mocked(toast.loading).mock.calls[0]![1] as LoadingOptions
    const { actionBtn } = appendToastDom(screen.getByRole('list'), 'Upload failed', 'Retry', opts.classNames?.actionButton)
    actionBtn.focus()
    vi.mocked(toast.dismiss).mockImplementationOnce(() => {
      actionBtn.remove()
      return 'upload-toast-1'
    })
    rerender(<><main><button>Refresh</button></main><ol data-sonner-toaster /></>)
    expect(toast.dismiss).toHaveBeenCalledWith('upload-toast-1')
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveFocus()
  })

  it('returns focus to the Upload build button when Cancel has focus and processing removes it', async () => {
    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true" />
      </>,
    )
    const uploadBuildBtn = screen.getByRole('button', { name: /upload build/i })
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
    expect(document.activeElement).toBe(uploadBuildBtn)

    // Auto-dismissing the settled toast later leaves focus undisturbed on the trigger button.
    toastEl.remove()
    expect(document.activeElement).toBe(uploadBuildBtn)
  })

  it('returns focus to the Upload build button when Cancel has focus and the upload fails', async () => {
    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true" />
      </>,
    )
    const uploadBuildBtn = screen.getByRole('button', { name: /upload build/i })
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const initialOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions
    const actionClass = initialOpts.classNames?.actionButton
    expect(actionClass).toBeTruthy()

    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { toastEl, actionBtn: cancelBtn } = appendToastDom(toaster, 'Uploading build…', 'Cancel', actionClass)
    cancelBtn.focus()

    vi.mocked(toast.error).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action?.label === 'Retry') cancelBtn.remove()
      return 'upload-toast-1'
    })

    FakeXMLHttpRequest.instances[0]!.emit('error')

    await waitFor(() => {
      expect(cancelBtn.isConnected).toBe(false)
      expect(document.activeElement).toBe(uploadBuildBtn)
    })

    // Dismissing the error toast later does not drop focus onto document.body.
    toastEl.remove()
    expect(document.activeElement).toBe(uploadBuildBtn)
  })

  it('returns focus to the Upload build button when Cancel has focus and the upload is cancelled', async () => {
    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true" />
      </>,
    )
    const uploadBuildBtn = screen.getByRole('button', { name: /upload build/i })
    await openAndAttachFile(makeFile())
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const initialOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions
    const actionClass = initialOpts.classNames?.actionButton
    expect(actionClass).toBeTruthy()

    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { toastEl, actionBtn: cancelBtn } = appendToastDom(toaster, 'Uploading build…', 'Cancel', actionClass)
    cancelBtn.focus()
    expect(document.activeElement).toBe(cancelBtn)

    vi.mocked(toast.info).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancelBtn.remove()
      return 'upload-toast-1'
    })

    initialOpts.action!.onClick({ preventDefault: vi.fn() })

    await waitFor(() => {
      expect(cancelBtn.isConnected).toBe(false)
      expect(document.activeElement).toBe(uploadBuildBtn)
    })

    // Auto-dismissing the cancelled info toast later does not drop focus onto document.body.
    toastEl.remove()
    expect(document.activeElement).toBe(uploadBuildBtn)
  })

  it('keeps focus on upload A Cancel when concurrent uploads with identical titles enter processing, error, or cancel', async () => {
    let nextToastId = 0
    vi.mocked(toast.loading).mockImplementation((_title, opts) => (opts as LoadingOptions | undefined)?.id ?? `upload-toast-${++nextToastId}`)

    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <ol data-sonner-toaster="true" />
      </>,
    )
    const uploadBuildBtn = screen.getByRole('button', { name: /upload build/i })

    await openAndAttachFile(makeFile('first.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('second.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('third.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('fourth.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const loadingCalls = (toast.loading as ReturnType<typeof vi.fn>).mock.calls
    const optsA = loadingCalls[0]![1] as LoadingOptions
    const optsB = loadingCalls[1]![1] as LoadingOptions
    const optsC = loadingCalls[2]![1] as LoadingOptions
    const optsD = loadingCalls[3]![1] as LoadingOptions
    const markerA = optsA.classNames?.actionButton
    const markerB = optsB.classNames?.actionButton
    const markerC = optsC.classNames?.actionButton
    const markerD = optsD.classNames?.actionButton
    expect(markerA).toBeTruthy()
    expect(new Set([markerA, markerB, markerC, markerD]).size).toBe(4)

    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { actionBtn: cancelA } = appendToastDom(toaster, 'Uploading build…', 'Cancel', markerA)
    const { actionBtn: cancelB } = appendToastDom(toaster, 'Uploading build…', 'Cancel', markerB)
    const { actionBtn: cancelC } = appendToastDom(toaster, 'Uploading build…', 'Cancel', markerC)
    const { actionBtn: cancelD } = appendToastDom(toaster, 'Uploading build…', 'Cancel', markerD)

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
      if (errorOpts?.action?.label === 'Retry' && errorOpts.id === 'upload-toast-3') cancelC.remove()
      return errorOpts?.id ?? 'upload-toast-3'
    })
    FakeXMLHttpRequest.instances[2]!.emit('error')
    await waitFor(() => expect(cancelC.isConnected).toBe(false))
    expect(document.activeElement).toBe(cancelA)

    // Upload D is cancelled while Upload A's Cancel has focus: D must not steal focus off A.
    vi.mocked(toast.info).mockImplementationOnce((_title, opts) => {
      const infoOpts = opts as LoadingOptions | undefined
      if (infoOpts?.action === undefined && infoOpts?.id === 'upload-toast-4') cancelD.remove()
      return infoOpts?.id ?? 'upload-toast-4'
    })
    optsD.action!.onClick({ preventDefault: vi.fn() })
    await waitFor(() => expect(cancelD.isConnected).toBe(false))
    expect(document.activeElement).toBe(cancelA)

    // When Upload A itself fails, focus returns cleanly to the Upload build trigger button.
    vi.mocked(toast.error).mockImplementationOnce((_title, opts) => {
      const errorOpts = opts as LoadingOptions | undefined
      if (errorOpts?.action?.label === 'Retry' && errorOpts.id === 'upload-toast-1') cancelA.remove()
      return errorOpts?.id ?? 'upload-toast-1'
    })
    FakeXMLHttpRequest.instances[0]!.emit('error')
    await waitFor(() => {
      expect(cancelA.isConnected).toBe(false)
      expect(document.activeElement).toBe(uploadBuildBtn)
    })
  })

  it('leaves focus untouched when another element or another toast action holds focus on processing, failure, or cancel', async () => {
    render(
      <>
        <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        <button type="button">Other control</button>
        <ol data-sonner-toaster="true">
          <li data-sonner-toast="" tabIndex={0}>
            <div data-title="">Something else</div>
            <button type="button" data-button="true" data-action="true">Undo</button>
          </li>
        </ol>
      </>,
    )
    await openAndAttachFile(makeFile('first.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const otherAction = screen.getByRole('button', { name: 'Undo' })
    otherAction.focus()
    expect(document.activeElement).toBe(otherAction)

    FakeXMLHttpRequest.instances[0]!.upload.emit('load')
    expect(document.activeElement).toBe(otherAction)

    // Failure while another page control holds focus must not steal focus either.
    await openAndAttachFile(makeFile('second.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const otherControl = screen.getByRole('button', { name: 'Other control' })
    otherControl.focus()
    expect(document.activeElement).toBe(otherControl)

    FakeXMLHttpRequest.instances[1]!.emit('error')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(document.activeElement).toBe(otherControl)

    // Cancellation while another page control holds focus must not steal focus either.
    await openAndAttachFile(makeFile('third.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    const thirdOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1] as LoadingOptions

    otherControl.focus()
    expect(document.activeElement).toBe(otherControl)

    thirdOpts.action!.onClick({ preventDefault: vi.fn() })
    await waitFor(() => expect(toast.info).toHaveBeenCalled())
    expect(document.activeElement).toBe(otherControl)
  })

  it('moves focus to a live control in main when Cancel has focus and the user navigated away before processing, failure, or cancel', async () => {
    let nextToastId = 0
    vi.mocked(toast.loading).mockImplementation((_title, opts) => (opts as LoadingOptions | undefined)?.id ?? `upload-toast-${++nextToastId}`)

    const { rerender } = render(
      <>
        <header>
          <button type="button">Toggle sidebar</button>
        </header>
        <main>
          <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        </main>
        <ol data-sonner-toaster="true" />
      </>,
    )

    // Start 4 concurrent uploads from App Center, then navigate away to Mac Resources.
    await openAndAttachFile(makeFile('first.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('second.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('third.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await openAndAttachFile(makeFile('fourth.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    const calls = (toast.loading as ReturnType<typeof vi.fn>).mock.calls
    const opts1 = calls[0]![1] as LoadingOptions
    const opts2 = calls[1]![1] as LoadingOptions
    const opts3 = calls[2]![1] as LoadingOptions
    const opts4 = calls[3]![1] as LoadingOptions

    // Navigate away: UploadBuildDialog and its trigger unmount; a new route mounts inside <main>.
    rerender(
      <>
        <header>
          <button type="button">Toggle sidebar</button>
        </header>
        <main>
          <button type="button">Refresh Mac resources</button>
        </main>
        <ol data-sonner-toaster="true" />
      </>,
    )

    const macResourcesBtn = screen.getByRole('button', { name: 'Refresh Mac resources' })
    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { toastEl: toast1, actionBtn: cancel1 } = appendToastDom(toaster, 'Uploading build…', 'Cancel', opts1.classNames?.actionButton)
    const { toastEl: toast2, actionBtn: cancel2 } = appendToastDom(toaster, 'Uploading build…', 'Cancel', opts2.classNames?.actionButton)
    const { toastEl: toast3, actionBtn: cancel3 } = appendToastDom(toaster, 'Uploading build…', 'Cancel', opts3.classNames?.actionButton)
    const { toastEl: toast4, actionBtn: cancel4 } = appendToastDom(toaster, 'Uploading build…', 'Cancel', opts4.classNames?.actionButton)

    // 1. Upload 1 enters processing while its Cancel has focus -> moves to main's live control.
    cancel1.focus()
    expect(document.activeElement).toBe(cancel1)
    vi.mocked(toast.loading).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancel1.remove()
      return 'upload-toast-1'
    })
    FakeXMLHttpRequest.instances[0]!.upload.emit('load')
    expect(cancel1.isConnected).toBe(false)
    expect(document.activeElement).toBe(macResourcesBtn)
    toast1.remove()
    expect(document.activeElement).toBe(macResourcesBtn)

    // 2. Upload 2 fails while Upload 3's Cancel has focus -> must NOT steal focus off Upload 3.
    cancel3.focus()
    expect(document.activeElement).toBe(cancel3)
    vi.mocked(toast.error).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancel2.remove()
      return 'upload-toast-2'
    })
    FakeXMLHttpRequest.instances[1]!.emit('error')
    await waitFor(() => expect(cancel2.isConnected).toBe(false))
    expect(document.activeElement).toBe(cancel3)
    toast2.remove()

    // 3. Upload 3 is cancelled while its Cancel has focus -> moves to main's live control.
    vi.mocked(toast.info).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancel3.remove()
      return 'upload-toast-3'
    })
    opts3.action!.onClick({ preventDefault: vi.fn() })
    await waitFor(() => {
      expect(cancel3.isConnected).toBe(false)
      expect(document.activeElement).toBe(macResourcesBtn)
    })
    toast3.remove()
    expect(document.activeElement).toBe(macResourcesBtn)

    // 4. Upload 4 succeeds directly (without a prior processing event) while Cancel has focus -> moves to main's live control.
    cancel4.focus()
    expect(document.activeElement).toBe(cancel4)
    vi.mocked(toast.success).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancel4.remove()
      return 'upload-toast-4'
    })
    FakeXMLHttpRequest.instances[3]!.status = 201
    FakeXMLHttpRequest.instances[3]!.emit('load')
    await waitFor(() => {
      expect(cancel4.isConnected).toBe(false)
      expect(document.activeElement).toBe(macResourcesBtn)
    })
    toast4.remove()
    expect(document.activeElement).toBe(macResourcesBtn)
  })

  it('skips hidden, disabled, closed-details, aria-hidden, and toaster elements to focus a live shell or dialog control after navigating away', async () => {
    const { rerender } = render(
      <>
        <header>
          <button type="button">Toggle sidebar</button>
        </header>
        <main>
          <UploadBuildDialog onSuccess={vi.fn()} canWrite />
        </main>
        <ol data-sonner-toaster="true" />
      </>,
    )

    await openAndAttachFile(makeFile('first.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    const initialOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions

    // Navigate to a route whose <main> has no live focusable controls (only disabled/hidden/closed ones).
    rerender(
      <>
        <header>
          <button type="button">Toggle sidebar</button>
        </header>
        <main>
          <button type="button" disabled>Disabled action</button>
          <input type="hidden" value="secret" />
          <button type="button" hidden>Hidden action</button>
          <div style={{ display: 'none' }}>
            <button type="button">Display-none action</button>
          </div>
          <div aria-hidden="true">
            <button type="button">Aria-hidden action</button>
          </div>
          <div inert>
            <button type="button">Inert action</button>
          </div>
          <fieldset disabled>
            <button type="button">Disabled fieldset action</button>
          </fieldset>
          <details>
            <summary style={{ display: 'none' }}>Hidden summary</summary>
            <button type="button">Inside closed details</button>
          </details>
          <div tabIndex={-1}>Non-tabbable container</div>
          <div>Loading…</div>
        </main>
        <ol data-sonner-toaster="true" />
      </>,
    )

    const sidebarToggle = screen.getByRole('button', { name: 'Toggle sidebar' })
    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    appendToastDom(toaster, 'Other toast', 'Dismiss')
    const { toastEl, actionBtn: cancelBtn } = appendToastDom(toaster, 'Uploading build…', 'Cancel', initialOpts.classNames?.actionButton)
    cancelBtn.focus()
    expect(document.activeElement).toBe(cancelBtn)

    vi.mocked(toast.loading).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancelBtn.remove()
      return 'upload-toast-1'
    })
    FakeXMLHttpRequest.instances[0]!.upload.emit('load')

    expect(cancelBtn.isConnected).toBe(false)
    expect(document.activeElement).toBe(sidebarToggle)
    toastEl.remove()
    expect(document.activeElement).toBe(sidebarToggle)
  })

  it('focuses a live control inside an open modal dialog when the background shell is aria-hidden', async () => {
    const { rerender } = render(
      <>
        <div id="app-shell">
          <header>
            <button type="button">Toggle sidebar</button>
          </header>
          <main>
            <UploadBuildDialog onSuccess={vi.fn()} canWrite />
          </main>
        </div>
        <ol data-sonner-toaster="true" />
      </>,
    )

    await openAndAttachFile(makeFile('modal.apk'))
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    const initialOpts = (toast.loading as ReturnType<typeof vi.fn>).mock.calls[0]![1] as LoadingOptions

    // User navigated away and opened a Radix-style modal dialog that sets aria-hidden="true" on the app shell.
    rerender(
      <>
        <div id="app-shell" aria-hidden="true">
          <header>
            <button type="button">Toggle sidebar</button>
          </header>
          <main>
            <button type="button">Background page button</button>
          </main>
        </div>
        <div role="dialog" aria-modal="true">
          <button type="button">Close modal</button>
        </div>
        <ol data-sonner-toaster="true" />
      </>,
    )

    const closeModalBtn = screen.getByRole('button', { name: 'Close modal' })
    const toaster = document.querySelector<HTMLElement>('[data-sonner-toaster]')!
    const { actionBtn: cancelBtn } = appendToastDom(toaster, 'Uploading build…', 'Cancel', initialOpts.classNames?.actionButton)
    cancelBtn.focus()
    expect(document.activeElement).toBe(cancelBtn)

    vi.mocked(toast.error).mockImplementationOnce((_title, opts) => {
      if ((opts as LoadingOptions | undefined)?.action === undefined) cancelBtn.remove()
      return 'upload-toast-1'
    })
    FakeXMLHttpRequest.instances[0]!.emit('error')

    await waitFor(() => {
      expect(cancelBtn.isConnected).toBe(false)
      expect(document.activeElement).toBe(closeModalBtn)
    })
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
