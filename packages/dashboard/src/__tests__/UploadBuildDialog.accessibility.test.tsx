import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from '@/components/ui/sonner'
import { UploadBuildDialog } from '@/components/UploadBuildDialog'

function fileInput() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')
  if (!input) throw new Error('File input missing')
  return input
}

class FakeUploadXhr {
  static forms: FormData[] = []
  readonly upload = { addEventListener: () => {} }
  private loadListeners: Array<() => void> = []
  withCredentials = false
  status = 201
  responseText = ''

  addEventListener(type: string, fn: () => void): void {
    if (type === 'load') this.loadListeners.push(fn)
  }

  open(): void {}

  send(body: FormData): void {
    FakeUploadXhr.forms.push(body)
    for (const fn of this.loadListeners) fn()
  }

  abort(): void {}
}

describe('UploadBuildDialog file and status accessibility', () => {
  beforeEach(() => {
    FakeUploadXhr.forms = []
    vi.stubGlobal('XMLHttpRequest', FakeUploadXhr)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function open() {
    const user = userEvent.setup()
    const onSuccess = vi.fn()
    render(<UploadBuildDialog onSuccess={onSuccess} appId={7} canWrite />)
    await user.tab()
    await user.keyboard('{Enter}')
    return { user, onSuccess }
  }

  it('moves focus from the error toast to File on Retry, and back to Upload build on Escape', async () => {
    vi.stubGlobal('XMLHttpRequest', class extends FakeUploadXhr { override status = 400 })
    const user = userEvent.setup()
    render(<><UploadBuildDialog onSuccess={vi.fn()} canWrite /><Toaster theme="light" /></>)
    const trigger = screen.getByRole('button', { name: 'Upload build' })
    await user.click(trigger)
    await user.upload(fileInput(), new File(['bad'], 'app.zip'))
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    await waitFor(() => expect(trigger).toHaveFocus())
    // In Chrome, leaving Sonner after the dialog has opened can pull focus back out of it.
    const expandedOnBlur: (string | null)[] = []
    retry.addEventListener('blur', () => expandedOnBlur.push(trigger.getAttribute('aria-expanded')))
    retry.focus()
    expect(retry).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(expandedOnBlur).toEqual(['false'])
    expect(screen.getByRole('button', { name: 'File' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it.each(['{Enter}', ' '])('chooses and uploads a file using %j', async (key) => {
    const { user, onSuccess } = await open()
    const picker = screen.getByRole('button', { name: 'File' })
    expect(picker).toHaveFocus()
    expect(picker).toHaveAccessibleDescription('Click or drag to upload')
    const input = fileInput()
    const chooseFile = vi.spyOn(input, 'click')

    await user.keyboard(key)
    expect(chooseFile).toHaveBeenCalledOnce()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    const file = new File(['build'], 'app.apk', { type: 'application/octet-stream' })
    await user.upload(input, file)
    expect(picker).toHaveAccessibleDescription('app.apk')
    // jsdom has no native chooser to return focus to its trigger.
    picker.focus()
    await user.keyboard(key)
    expect(chooseFile).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.tab()
    expect(screen.getByRole('combobox', { name: 'Status (optional)' })).toHaveFocus()
    await user.tab()
    await user.tab()
    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Upload' })).toHaveFocus()
    await user.keyboard('{Enter}')

    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
    const form = FakeUploadXhr.forms[0]!
    expect(form.get('file')).toBe(file)
    expect(form.get('app_id')).toBe('7')
  })

  it('names the Status field and submits a keyboard-selected status', async () => {
    const { user, onSuccess } = await open()
    const file = new File(['build'], 'app.apk')
    await user.upload(fileInput(), file)
    await user.tab()
    const status = screen.getByRole('combobox', { name: 'Status (optional)' })
    expect(status).toHaveFocus()
    await user.keyboard('{Enter}{ArrowDown}{Enter}')
    expect(status).toHaveTextContent('Backlog')
    await user.click(screen.getByRole('button', { name: 'Upload' }))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
    const form = FakeUploadXhr.forms[0]!
    expect(form.get('status')).toBe('Backlog')
    expect(form.get('file')).toBe(file)
  })

  it.each(['app.apk', `${'MyApp-staging-'.repeat(15)}1.4.2-build-1873.apk`])(
    'keeps the complete filename accessible and submits it when displaying %s',
    async (name) => {
      const { user, onSuccess } = await open()
      const file = new File(['build'], name)
      await user.upload(fileInput(), file)
      const picker = screen.getByRole('button', { name: 'File' })

      expect(picker).toHaveAccessibleDescription(name)
      expect(picker).toHaveAttribute('title', name)
      // jsdom draws no ellipsis, so pin the split instead: the end that tells builds apart never shrinks.
      const [head, tail] = Array.from(picker.querySelectorAll(':scope > [aria-hidden="true"] > span'))
      expect(head).toHaveClass('truncate')
      expect(tail).toHaveClass('shrink-0')
      expect(tail).toHaveTextContent(name.slice(-16))
      expect(`${head!.textContent}${tail!.textContent}`).toBe(name)

      await user.click(screen.getByRole('button', { name: 'Upload' }))
      await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
      const form = FakeUploadXhr.forms[0]!
      expect(form.get('file')).toBe(file)
    },
  )

  it('activates the File and Status controls from their visible labels', async () => {
    const { user } = await open()
    const status = screen.getByRole('combobox', { name: 'Status (optional)' })
    await user.click(screen.getByText('Status', { exact: false, selector: 'label' }))
    expect(status).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')
    expect(status).toHaveFocus()
    const chooseFile = vi.spyOn(fileInput(), 'click')
    await user.click(screen.getByText('File', { selector: 'label' }))
    expect(screen.getByRole('button', { name: 'File' })).toHaveFocus()
    expect(chooseFile).toHaveBeenCalledOnce()
  })

  it('uploads a file dropped on the file chooser', async () => {
    const { user, onSuccess } = await open()
    const file = new File(['build'], 'dropped.apk')
    fireEvent.drop(screen.getByRole('button', { name: 'File' }), { dataTransfer: { files: [file] } })
    expect(screen.getByRole('button', { name: 'File' })).toHaveAccessibleDescription('dropped.apk')
    await user.click(screen.getByRole('button', { name: 'Upload' }))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
    const form = FakeUploadXhr.forms[0]!
    expect(form.get('file')).toBe(file)
  })
})
