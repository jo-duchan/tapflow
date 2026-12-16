import { useCallback, useEffect, useRef, type FocusEvent } from 'react'

/**
 * **Remembers that focus was lost inside a region whose content can disappear well before the region itself** (#1234).
 *
 * The QA page's device viewer is the case. A session rarely ends at once: when the agent's socket closes the relay
 * sends `session:agent-away`, the viewer drops its toolbar and focus falls to `body`, and only after the relay's grace
 * period does `session:terminated` take the viewer away. `useFocusAfterSwap` decides at the page's first commit after
 * the removal, and the page's device poll commits within that wait, so by the end there is nothing left to restore.
 * This keeps the record until the caller asks, with `has()`, at the moment it knows where focus should go.
 *
 * Spread `onFocus` onto the region. `has()` is true while focus is in it, and while the element that last had focus in
 * it has left the document and focus is still on `body`: a session that ends while its toolbar is up is the first, one
 * that ends after the agent went away is the second.
 *
 * **Held across commits, so what clears it matters.** As in `useFocusAfterSwap`: React's `onFocus` follows the React
 * tree, so a menu the viewer opened in a portal counts as inside, and a capture-phase `focusin` on the document clears
 * the record before React's listener sets it again, so focus moving anywhere else forgets it. A `focusout` with
 * nowhere to go clears it as well, but only while the element is still in the document: that is a user leaving it
 * (Safari and Firefox on macOS focus nothing on a click), where an element that was removed was not left by anyone.
 * Chrome fires that `focusout` for a removal too, which is why the check is there.
 *
 * **Nothing clears it when the removed content comes back.** An agent that returns within the grace period brings the
 * toolbar back without moving focus, and a tester who then only uses the mouse in Safari leaves the record standing: a
 * much later end still moves focus off `body`. That takes nothing from anyone, focus being on `body`. A record does not
 * outlive the session, though: call `forget()` when the region's content stops being that session's.
 */
export function useFocusWithin() {
  const lastFocused = useRef<Element | null>(null)

  useEffect(() => {
    const clearOnMove = () => { lastFocused.current = null }
    const clearOnLeave = (e: globalThis.FocusEvent) => {
      if (e.relatedTarget !== null) return
      const left = e.target
      queueMicrotask(() => {
        if (lastFocused.current === left && (left as Element).isConnected && document.activeElement === document.body) {
          lastFocused.current = null
        }
      })
    }
    document.addEventListener('focusin', clearOnMove, true)
    document.addEventListener('focusout', clearOnLeave, true)
    return () => {
      document.removeEventListener('focusin', clearOnMove, true)
      document.removeEventListener('focusout', clearOnLeave, true)
    }
  }, [])

  const onFocus = useCallback((e: FocusEvent) => { lastFocused.current = e.target }, [])

  const has = useCallback(() => {
    const last = lastFocused.current
    if (last === null) return false
    return document.activeElement === last || (!last.isConnected && document.activeElement === document.body)
  }, [])

  const forget = useCallback(() => { lastFocused.current = null }, [])

  return { onFocus, has, forget }
}
