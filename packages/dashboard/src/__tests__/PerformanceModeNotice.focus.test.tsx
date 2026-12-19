import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useRef, useState, type ComponentProps } from 'react'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SimulatorInfoCard } from '@/components/device/shared/SimulatorInfoCard'
import { AppLogFeed } from '@/lib/appLogs'
import { PERF_NOTICE_KEY } from '@/lib/perfNotice'

vi.mock('@/lib/decoders/pickDecoder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/decoders/pickDecoder')>()
  return {
    ...actual,
    performanceMode: () => 'standard' as const,
  }
})

type SimulatorInfoCardProps = ComponentProps<typeof SimulatorInfoCard>

function healthy(overrides: Partial<SimulatorInfoCardProps> = {}): SimulatorInfoCardProps {
  return {
    joined: true,
    fps: 0,
    appLogFeed: new AppLogFeed(),
    connected: true,
    deviceReady: true,
    bootError: null,
    installing: false,
    installError: null,
    decoderUnsupported: false,
    keyboardActive: false,
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
})

describe('PerformanceModeNotice focus return (#979)', () => {
  describe('opened from the Standard button', () => {
    beforeEach(() => {
      localStorage.setItem(PERF_NOTICE_KEY, '1')
    })

    it('returns focus to the Standard button when closed with Got it', async () => {
      const user = userEvent.setup()
      render(<SimulatorInfoCard {...healthy()} />)
      const standardButton = screen.getByRole('button', { name: 'Standard' })

      await user.click(standardButton)
      await user.click(await screen.findByRole('button', { name: 'Got it' }))

      expect(document.activeElement).toBe(standardButton)
    })

    it('returns focus to the Standard button when dismissed with Escape', async () => {
      const user = userEvent.setup()
      render(<SimulatorInfoCard {...healthy()} />)
      const standardButton = screen.getByRole('button', { name: 'Standard' })

      await user.click(standardButton)
      await screen.findByRole('dialog')
      await user.keyboard('{Escape}')

      expect(document.activeElement).toBe(standardButton)
    })

    it('returns focus to the Standard button when closed with the Close (X) button', async () => {
      const user = userEvent.setup()
      render(<SimulatorInfoCard {...healthy()} />)
      const standardButton = screen.getByRole('button', { name: 'Standard' })

      await user.click(standardButton)
      await user.click(await screen.findByRole('button', { name: 'Close' }))

      expect(document.activeElement).toBe(standardButton)
    })
  })

  describe('opened automatically on mount', () => {
    it('returns focus to the outside button that was focused before the card mounted', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<button type="button">Outside control</button>)
      const outside = screen.getByRole('button', { name: 'Outside control' })
      outside.focus()
      expect(document.activeElement).toBe(outside)

      rerender(
        <>
          <button type="button">Outside control</button>
          <SimulatorInfoCard {...healthy()} />
        </>,
      )

      await user.click(await screen.findByRole('button', { name: 'Got it' }))
      expect(document.activeElement).toBe(outside)
    })

    it('falls back to the Standard button when no element had focus before mount (body)', async () => {
      const user = userEvent.setup()
      expect(document.activeElement).toBe(document.body)

      render(<SimulatorInfoCard {...healthy()} />)
      await user.click(await screen.findByRole('button', { name: 'Got it' }))

      const standardButton = screen.getByRole('button', { name: 'Standard' })
      expect(document.activeElement).toBe(standardButton)
    })

    it('falls back to the Standard button when the previously focused element is removed before close', async () => {
      const user = userEvent.setup()
      const view = (showTemp: boolean, showCard: boolean) => (
        <>
          {showTemp && <button type="button">Temporary control</button>}
          {showCard && <SimulatorInfoCard {...healthy()} />}
        </>
      )
      const { rerender } = render(view(true, false))
      const temporary = screen.getByRole('button', { name: 'Temporary control' })
      temporary.focus()
      expect(document.activeElement).toBe(temporary)

      rerender(view(true, true))
      const dialogBefore = await screen.findByRole('dialog')

      rerender(view(false, true))
      expect(temporary.isConnected).toBe(false)
      expect(dialogBefore.isConnected).toBe(true)

      await user.click(screen.getByRole('button', { name: 'Got it' }))
      const standardButton = screen.getByRole('button', { name: 'Standard' })
      expect(document.activeElement).toBe(standardButton)
    })

    it('falls back to the Standard button when the previously focused element becomes disabled before close', async () => {
      const user = userEvent.setup()
      const view = (disabled: boolean, showCard: boolean) => (
        <>
          <button type="button" disabled={disabled}>Outside control</button>
          {showCard && <SimulatorInfoCard {...healthy()} />}
        </>
      )
      const { rerender } = render(view(false, false))
      const outside = screen.getByRole('button', { name: 'Outside control' })
      outside.focus()
      expect(document.activeElement).toBe(outside)

      rerender(view(false, true))
      const dialogBefore = await screen.findByRole('dialog')

      rerender(view(true, true))
      expect(outside).toBeDisabled()
      expect(dialogBefore.isConnected).toBe(true)

      await user.click(screen.getByRole('button', { name: 'Got it' }))
      const standardButton = screen.getByRole('button', { name: 'Standard' })
      expect(document.activeElement).toBe(standardButton)
    })

    it('does not focus an unrelated page element when no prior focus and Standard button is not mounted', async () => {
      const user = userEvent.setup()
      expect(document.activeElement).toBe(document.body)

      render(
        <>
          <button type="button">Unrelated control</button>
          <SimulatorInfoCard {...healthy({ joined: false })} />
        </>,
      )

      await user.click(await screen.findByRole('button', { name: 'Got it' }))
      expect(screen.queryByRole('button', { name: 'Standard' })).toBeNull()
      expect(document.activeElement).toBe(document.body)
    })

    it('persists dismissal in localStorage when closed', async () => {
      const user = userEvent.setup()
      expect(localStorage.getItem(PERF_NOTICE_KEY)).toBeNull()

      render(<SimulatorInfoCard {...healthy()} />)
      await user.click(await screen.findByRole('button', { name: 'Got it' }))

      expect(localStorage.getItem(PERF_NOTICE_KEY)).toBe('1')
    })
  })

  it('keeps focus on a control the page focused while unmounting the card, even when the opener is still connected', async () => {
    function ReplacingHarness({ show }: { show: boolean }) {
      const [removed, setRemoved] = useState(false)
      const replacement = useRef<HTMLButtonElement>(null)
      return (
        <>
          <button type="button">Outside opener</button>
          <button
            type="button"
            ref={replacement}
            onClick={() => {
              setRemoved(true)
              queueMicrotask(() => replacement.current?.focus())
            }}
          >
            Replacement
          </button>
          {show && !removed && <SimulatorInfoCard {...healthy()} />}
        </>
      )
    }

    // Same component type on both renders, so the opener stays the same element.
    const { rerender } = render(<ReplacingHarness show={false} />)
    const opener = screen.getByRole('button', { name: 'Outside opener' })
    const replacementButton = screen.getByRole('button', { name: 'Replacement' })
    opener.focus()
    rerender(<ReplacingHarness show />)
    await screen.findByRole('dialog')
    const openerFocus = vi.spyOn(opener, 'focus')

    // The page takes the card away and focuses another live control while the notice is open.
    act(() => {
      replacementButton.click()
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener.isConnected).toBe(true)
    expect(openerFocus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(replacementButton)
  })

  it('does not pull focus onto a disconnected element when the card unmounts while the dialog is open', async () => {
    localStorage.setItem(PERF_NOTICE_KEY, '1')
    const user = userEvent.setup()

    function UnmountingHarness() {
      const [mounted, setMounted] = useState(true)
      const fallback = useRef<HTMLButtonElement>(null)
      return (
        <>
          <button
            type="button"
            ref={fallback}
            onClick={() => {
              setMounted(false)
              queueMicrotask(() => fallback.current?.focus())
            }}
          >
            Unmount card
          </button>
          {mounted && <SimulatorInfoCard {...healthy()} />}
        </>
      )
    }

    render(<UnmountingHarness />)
    const fallbackButton = screen.getByRole('button', { name: 'Unmount card' })
    const standardButton = screen.getByRole('button', { name: 'Standard' })
    await user.click(standardButton)
    await screen.findByRole('dialog')

    const focusSpy = vi.spyOn(standardButton, 'focus')

    // Simulate the card unmounting while the dialog is open and another control taking focus.
    act(() => {
      fallbackButton.click()
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(standardButton.isConnected).toBe(false)
    expect(focusSpy).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(fallbackButton)
  })
})
