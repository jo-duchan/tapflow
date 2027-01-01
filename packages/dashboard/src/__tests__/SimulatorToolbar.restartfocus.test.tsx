import { describe, it, expect } from 'vitest'
import { useRef, useState } from 'react'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SimulatorToolbar } from '@/components/device/shared/SimulatorToolbar'

function toolbar() {
  return render(
    <SimulatorToolbar
      joined
      onScreenshot={() => {}}
      onRecordToggle={() => {}}
      recordState="idle"
      onRotate={() => {}}
      onDeepLink={() => {}}
      reboot={{ pending: false, onReboot: () => {} }}
    />,
  )
}

// Simulates the toolbar unmounting while the dialog closes, which the real Restart does not do (the
// toolbar goes later, on `device:booting`). It covers the `isConnected` branch: focus goes to a control
// that is still there.
function RestartUnmounts() {
  const [mounted, setMounted] = useState(true)
  const status = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={status}>Device status</button>
      {mounted && (
        <SimulatorToolbar
          joined
          onScreenshot={() => {}}
          onRecordToggle={() => {}}
          recordState="idle"
          onRotate={() => {}}
          onDeepLink={() => {}}
          reboot={{
            pending: false,
            onReboot: () => {
              setMounted(false)
              queueMicrotask(() => status.current?.focus())
            },
          }}
        />
      )}
    </>
  )
}

describe('SimulatorToolbar restart dialog focus', () => {
  it('returns focus to the restart button when the dialog is cancelled', async () => {
    const user = userEvent.setup()
    toolbar()
    const button = screen.getByRole('button', { name: 'Restart the device' })
    await user.click(button)
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(document.activeElement).toBe(button)
  })

  it('returns focus to the restart button when the dialog is dismissed with Escape', async () => {
    const user = userEvent.setup()
    toolbar()
    const button = screen.getByRole('button', { name: 'Restart the device' })
    await user.click(button)
    await screen.findByRole('alertdialog')
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(button)
  })

  it('returns focus to the restart button when the restart is confirmed', async () => {
    const user = userEvent.setup()
    toolbar()
    const button = screen.getByRole('button', { name: 'Restart the device' })
    await user.click(button)
    await user.click(await screen.findByRole('button', { name: 'Restart' }))
    expect(document.activeElement).toBe(button)
  })

  it('leaves focus where the viewer put it when the toolbar unmounts as the dialog closes (simulated)', async () => {
    const user = userEvent.setup()
    render(<RestartUnmounts />)
    await user.click(screen.getByRole('button', { name: 'Restart the device' }))
    await user.click(await screen.findByRole('button', { name: 'Restart' }))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.queryByRole('button', { name: 'Restart the device' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Device status' }))
  })
})
