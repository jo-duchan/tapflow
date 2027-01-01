import type { MouseEvent } from 'react'
import { toast } from 'sonner'

/** `status` is the relay's answer, or a proxy's in front of it. Undefined when none came. */
function failureReason(status: number | undefined): string {
  if (status === undefined) return 'The relay could not be reached.'
  if (status === 413) return 'It is larger than this relay accepts.'
  if (status === 507) return 'The relay is low on disk space.'
  return 'The relay could not save it.'
}

// Sonner's own ring is black at 40%, which disappears on the dark error fill.
const FOCUS_RING = 'focus-visible:!shadow-[0_0_0_2px_hsl(var(--ring))]'

/**
 * Says why a recording was not uploaded and keeps it until the tester discards it.
 *
 * A toast rather than something in the viewer: the toaster sits at the app root, so the recording survives the
 * session ending, or the tester leaving the page, while the upload runs.
 */
export function showRecordingUploadFailure(recording: Blob, fileName: string, status: number | undefined): void {
  // The buttons hold this URL, never the Blob: sonner keeps dismissed toasts in its history, and a recording can
  // be 2 GB. Revoking the URL is what frees it.
  const url = URL.createObjectURL(recording)

  // Where focus goes back to. Sonner forgets it when the tester tabs in through a toast that cannot be dismissed.
  let outside = document.activeElement
  const remember = ({ target }: FocusEvent) => {
    if (target instanceof HTMLElement && !target.closest('[data-sonner-toaster]')) outside = target
  }
  document.addEventListener('focusin', remember)

  // Saving leaves the toast up, because the page cannot tell a finished download from a cancelled one.
  const save = () => {
    const a = document.createElement('a'); a.href = url; a.download = fileName; a.click()
  }
  const discard = (event: MouseEvent<HTMLButtonElement>) => {
    document.removeEventListener('focusin', remember)
    // Anywhere in the toast, not just this button: Safari does not focus a button that is clicked.
    const focused = document.activeElement
    if (focused instanceof HTMLElement && event.currentTarget.closest('[data-sonner-toast]')?.contains(focused)) {
      // Blur first: sonner answers focus leaving the toasts by moving it itself.
      focused.blur()
      if (outside instanceof HTMLElement) outside.focus({ preventScroll: true })
    }
    // Sonner's history keeps this closure, which would keep the page's element with it.
    outside = null
    toast.dismiss(id)
    URL.revokeObjectURL(url)
  }

  const id = toast.error('The recording could not be uploaded', {
    description: `${failureReason(status)} Save it to your computer, or it will be lost.`,
    duration: Infinity,
    // No swipe to dismiss: it would throw the recording away by accident. It also turns off sonner's own `cancel`
    // button, so both buttons are drawn here, with the attributes sonner styles its buttons by.
    dismissible: false,
    // An open modal dialog turns pointer events off for the page, and this toast can still be up when one opens.
    className: 'pointer-events-auto flex-wrap',
    action: (
      // Sonner pushes a button to the far side with an auto margin, which would pull these two apart.
      <div className="flex basis-full justify-end gap-2 [--toast-button-margin-end:0] [--toast-button-margin-start:0]">
        <button type="button" data-button data-action className={FOCUS_RING} onClick={save}>Save recording</button>
        <button type="button" data-button data-cancel className={FOCUS_RING} onClick={discard}>Discard</button>
      </div>
    ),
  })
}
