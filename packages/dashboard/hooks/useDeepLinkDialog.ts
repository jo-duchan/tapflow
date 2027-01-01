import { useCallback, useRef, useState } from 'react'

/**
 * The deeplink dialog opens from the toolbar button and from Cmd+K, neither of which is a Radix
 * trigger, so where focus goes on close is remembered here: the element that opened it, or the
 * caller's fallback (the toolbar's deeplink button) when there is no such element to return to.
 * Cmd+K can be pressed with focus on `body`, and an opener can leave or be disabled while the
 * dialog is open; returning to either drops focus on `body` (#979).
 */
export function useDeepLinkDialog(fallback?: () => HTMLElement | null) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLElement | null>(null)

  const openFrom = useCallback((element: Element | null) => {
    if (open) return
    // During the exit animation a dialog button can still have focus when Cmd+K reopens it.
    if (!element?.closest('[data-deeplink-dialog]')) {
      opener.current =
        element instanceof HTMLElement && element !== document.body && element !== document.documentElement
          ? element
          : null
    }
    setOpen(true)
  }, [open])

  const restoreFocus = useCallback((event: Event) => {
    const element = opener.current
    opener.current = null
    // Radix runs this a tick after the content unmounts. If the page focused another control in
    // that tick, that focus is newer than the opener: keep it.
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement &&
      !(event.currentTarget instanceof Node && event.currentTarget.contains(active))
    ) {
      event.preventDefault()
      return
    }
    for (const target of [element, fallback?.()]) {
      if (!target?.isConnected) continue
      target.focus({ preventScroll: true })
      if (document.activeElement === target) {
        event.preventDefault()
        return
      }
    }
    // Nothing to return to: leave Radix's own restore to run rather than prevent it into `body`.
  }, [fallback])

  return { open, setOpen, openFrom, restoreFocus }
}
