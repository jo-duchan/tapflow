import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Build } from '@/lib/types'
import { BuildInUseError, ForbiddenError, deleteBuild, queryKeys, type BuildBlocker } from '@/lib/queries'
import { buildRowName } from '@/lib/build-format'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

type Step = 'confirm' | 'in-use' | 'force-confirm'

/** What the warning says on both force steps: the operations still pointing at this build will fail, but installed apps stay. */
const FORCE_WARNING =
  'Active installs, launches, QA sessions, flow runs, and recording or video uploads for this build may fail. ' +
  'Apps already installed on devices keep running.'

interface Props {
  /** The build being deleted, or null when closed. */
  build: Build | null
  onClose: () => void
  /**
   * Called once the relay answers 204 or 404, before the dialog closes. The page ranks where focus goes while the row
   * is still in the list, and removes it only after the dialog has handed focus back.
   */
  onDeleted: (build: Build, outcome: 'deleted' | 'missing') => void
  /** After the dialog has closed and handed focus back. */
  onClosed?: () => void
}

/**
 * Delete build now (#435): a plain delete, the relay's 409 blockers, and a two-confirmation force delete.
 *
 * The dialog lives on App Center rather than in the row because a delete removes the row the dialog was opened from;
 * like Edit build, its focus return looks the row's ⋯ up by id when it closes.
 */
export function DeleteBuildDialog({ build, onClose, onDeleted, onClosed }: Props) {
  // Kept after `build` clears, so the closing frame still names the build and finds the row's ⋯.
  const [shown, setShown] = useState<Build | null>(null)
  const [opened, setOpened] = useState(false)
  const [step, setStep] = useState<Step>('confirm')
  const [blockers, setBlockers] = useState<BuildBlocker[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const queryClient = useQueryClient()

  // Set up on each opening, during render rather than in an effect (dashboard AGENTS.md, set-state-in-effect).
  if (!build && opened) setOpened(false)
  if (build && !opened) {
    setOpened(true)
    setShown(build)
    setStep('confirm')
    setBlockers([])
    setError(null)
  }

  // Every step starts on its Cancel. The submit guard is a ref too, so a double click before the busy render
  // still sends one request.
  useEffect(() => {
    cancelRef.current?.focus()
  }, [step])

  async function submit(force: boolean) {
    if (inFlight.current || !shown) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const outcome = await deleteBuild(shown.id, { force })
      onDeleted(shown, outcome)
      onClose()
    } catch (err) {
      if (err instanceof BuildInUseError && !force) {
        setBlockers(err.blockers)
        setStep('in-use')
      } else if (err instanceof ForbiddenError) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.me })
        setError(err.message)
      } else {
        setError(err instanceof Error ? err.message : 'Could not delete the build')
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const submitClass = 'aria-disabled:opacity-50 aria-disabled:cursor-not-allowed'
  const name = shown ? buildRowName(shown) : 'the build'

  return (
    <AlertDialog open={build !== null} onOpenChange={(open) => { if (!open && !busy && !inFlight.current) onClose() }}>
      <AlertDialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          cancelRef.current?.focus()
        }}
        onCloseAutoFocus={(e) => {
          // Opened from a menu item, not a trigger: focus returns to the row's ⋯, found by id in case the row moved.
          e.preventDefault()
          if (shown) document.querySelector<HTMLElement>(`[data-row-menu="${shown.id}"]`)?.focus()
          onClosed?.()
        }}
      >
        {step === 'confirm' && (
          <AlertDialogHeader>
            <AlertDialogTitle>Delete build?</AlertDialogTitle>
            <AlertDialogDescription>
              {name} and its comments, recordings and run history will be permanently deleted. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
        )}

        {step === 'in-use' && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>This build is in use.</AlertDialogTitle>
              <AlertDialogDescription>{FORCE_WARNING}</AlertDialogDescription>
            </AlertDialogHeader>
            {blockers.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
                {blockers.map((blocker, index) => (
                  <li key={`${blocker.reason}-${index}`}>{blocker.message}</li>
                ))}
              </ul>
            )}
          </>
        )}

        {step === 'force-confirm' && (
          <AlertDialogHeader>
            <AlertDialogTitle>Force delete this build?</AlertDialogTitle>
            <AlertDialogDescription>
              {name} and its comments, recordings and run history will be permanently deleted. This cannot be undone.{' '}
              {FORCE_WARNING}
            </AlertDialogDescription>
          </AlertDialogHeader>
        )}

        <p role="status" className="text-sm text-destructive">{error}</p>

        <AlertDialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            className={submitClass}
            aria-disabled={busy}
            onClick={() => { if (!busy && !inFlight.current) onClose() }}
          >
            Cancel
          </Button>
          {step === 'confirm' && (
            <Button
              type="button"
              variant="destructive"
              className={submitClass}
              aria-disabled={busy}
              onClick={() => { if (!busy) void submit(false) }}
            >
              Delete build
            </Button>
          )}
          {step === 'in-use' && (
            <Button
              type="button"
              variant="destructive"
              className={submitClass}
              onClick={() => { setError(null); setStep('force-confirm') }}
            >
              Force delete…
            </Button>
          )}
          {step === 'force-confirm' && (
            <Button
              type="button"
              variant="destructive"
              className={submitClass}
              aria-disabled={busy}
              onClick={() => { if (!busy) void submit(true) }}
            >
              Force delete build
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
