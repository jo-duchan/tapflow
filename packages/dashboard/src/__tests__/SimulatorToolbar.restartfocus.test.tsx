import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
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
})
