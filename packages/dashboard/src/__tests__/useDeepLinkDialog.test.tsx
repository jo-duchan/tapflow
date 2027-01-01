import { describe, it, expect } from 'vitest'
import { useRef } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useDeepLinkDialog } from '@/hooks/useDeepLinkDialog'
import { DeepLinkDialog } from '@/components/device/DeepLinkDialog'

// The dialog opens from the toolbar button and from Cmd+K, neither of which is a Radix trigger, so
// the hook remembers the opener and hands focus back on close (#979). Cmd+K can be pressed with
// focus on `body` (after clicking the device screen), and an opener can leave while the dialog is
// open; both used to drop focus on `body`. The toolbar's deeplink button is the fallback.
function Harness() {
  const toolbarRef = useRef<HTMLDivElement>(null)
  const { open, setOpen, openFrom, restoreFocus } = useDeepLinkDialog(
    () => toolbarRef.current?.querySelector<HTMLElement>('[data-deeplink-trigger]') ?? null,
  )
  return (
    <div ref={toolbarRef}>
      <button aria-label="Open a deeplink" data-deeplink-trigger onClick={(e) => openFrom(e.currentTarget)}>Deeplink</button>
      <button onClick={() => openFrom(document.body)}>Open from body</button>
      <button onClick={(e) => openFrom(e.currentTarget)}>Open from here</button>
      <DeepLinkDialog open={open} onOpenChange={setOpen} onCloseAutoFocus={restoreFocus} openUrl={() => {}} />
    </div>
  )
}

describe('useDeepLinkDialog focus return', () => {
  it('returns focus to the element that opened it', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open from here' })
    await user.click(opener)
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    expect(opener).toHaveFocus()
  })

  it('falls back to the toolbar deeplink button when Cmd+K opened it from body', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Open from body' }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Open a deeplink' })).toHaveFocus()
  })

  it('falls back to the toolbar deeplink button when the opener has left', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open from here' })
    await user.click(opener)
    await screen.findByRole('dialog')
    opener.remove()
    rerender(<Harness />)
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Open a deeplink' })).toHaveFocus()
  })
})
