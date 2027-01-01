import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from 'sonner'
import { ChevronRight, Upload } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useFocusAfterSwap } from '@/hooks/useFocusAfterSwap'
import { cn } from '@/lib/utils'
import { UploadCancelledError, formatUploadBytes, uploadBuild } from '@/lib/uploadBuild'

/** The relay's bound on each text field (`MAX_BUILD_TEXT`), so this dialog cannot send what it refuses. The dialog
 *  closes on submit and the answer arrives as a toast; holding a large upload's dialog open for a 400 is not worth it. */
const MAX = 100
const UPLOAD_TOAST_TITLE = 'Uploading build…'
let nextUploadToastId = 0

const FALLBACK_CONTROL_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function isHiddenOrDisabledSubtree(el: HTMLElement): boolean {
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return true

  let fieldset = el.closest('fieldset[disabled]')
  while (fieldset) {
    const firstLegend = Array.from(fieldset.children).find((child) => child.tagName === 'LEGEND')
    if (!firstLegend || !firstLegend.contains(el)) return true
    fieldset = fieldset.parentElement?.closest('fieldset[disabled]') ?? null
  }

  let details = el.closest('details:not([open])')
  while (details) {
    const firstSummary = Array.from(details.children).find((child) => child.tagName === 'SUMMARY')
    if (!firstSummary || !firstSummary.contains(el)) return true
    details = details.parentElement?.closest('details:not([open])') ?? null
  }

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const ownStyle = window.getComputedStyle(el)
    if (ownStyle.visibility === 'hidden' || ownStyle.visibility === 'collapse') return true
    for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
      if (window.getComputedStyle(cur).display === 'none') return true
    }
  }

  return false
}

function isLivePageControl(el: HTMLElement, removedAction: HTMLElement): boolean {
  if (el === removedAction || !el.isConnected) return false
  if (el.tabIndex < 0) return false
  if (el.closest('[data-sonner-toaster], [data-sonner-toast]')) return false
  return !isHiddenOrDisabledSubtree(el)
}

function focusFirstLiveControl(root: ParentNode | null, removedAction: HTMLElement): boolean {
  if (!root) return false
  for (const candidate of root.querySelectorAll<HTMLElement>(FALLBACK_CONTROL_SELECTOR)) {
    if (!isLivePageControl(candidate, removedAction)) continue
    candidate.focus({ preventScroll: true })
    if (document.activeElement === candidate) return true
  }
  return false
}

/**
 * Return keyboard focus to the "Upload build" trigger button before removing this upload
 * toast's `Cancel` or `Retry` action so unmounting the focused button does not drop focus onto
 * `document.body` (and does not leave focus on an auto-dismissing toast). When the trigger
 * is no longer connected (e.g. the user navigated away from App Center while the upload ran),
 * fall back to a live focusable control in the current page (`main`, then `document.body`
 * outside the toaster). Scoped to `actionMarker` so concurrent uploads never move focus off
 * another upload's still-mounted `Cancel` button or any unrelated control.
 */
function moveFocusOffRemovedToastAction(
  actionMarker: string,
  trigger: HTMLButtonElement | null,
) {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !active.matches('button[data-action]')) return
  if (!active.classList.contains(actionMarker)) return
  if (trigger?.isConnected && !trigger.disabled && !isHiddenOrDisabledSubtree(trigger)) {
    trigger.focus({ preventScroll: true })
    if (document.activeElement === trigger) return
  }
  if (focusFirstLiveControl(document.querySelector('main'), active)) return
  focusFirstLiveControl(document.body, active)
}

type UploadProps = { onSuccess: () => void; appId?: number | null }
type UploadDetails = { statusLabel: string; label: string; version: string; buildNumber: string; overrideOpen: boolean }

export function UploadBuildDialog({ canWrite, ...props }: UploadProps & { canWrite: boolean }) {
  // Browser history can change the selected app even with a modal open. Never submit its draft to another app.
  const focus = useFocusAfterSwap<HTMLDivElement>(canWrite ? String(props.appId) : 'viewer')
  return (
    <div className="contents" {...focus}>
      {canWrite ? <AppUploadDialog key={props.appId} {...props} /> : (
        <Button size="sm" onClick={() => toast.error("Viewers can't upload builds. Ask an Admin for QA or Developer access.")}>
          <Upload className="mr-2 h-4 w-4" />Upload build
        </Button>
      )}
    </div>
  )
}

function AppUploadDialog({ onSuccess, appId }: UploadProps) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [statusLabel, setStatusLabel] = useState('none')
  const [label, setLabel] = useState('')
  // Overriding what the file says is rare, so it is folded away until asked for (#1084).
  const [overrideOpen, setOverrideOpen] = useState(false)
  const [version, setVersion] = useState('')
  const [buildNumber, setBuildNumber] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const retries = useRef(new Map<string | number, string>())
  const fileId = useId()
  const statusId = useId()
  const fileNameCharacters = Array.from(file?.name ?? '')

  // The toaster outlives the dialog. Wait until the next page is mounted to hand off focus.
  useEffect(() => {
    const actions = retries.current
    return () => {
      for (const [id, marker] of actions) {
        moveFocusOffRemovedToastAction(marker, null)
        toast.dismiss(id)
      }
      actions.clear()
    }
  }, [])

  function openDialog(details?: UploadDetails) {
    // Reset on entry: clearing on close would flash an empty form during the exit animation.
    setFile(null)
    setStatusLabel(details?.statusLabel ?? 'none')
    setLabel(details?.label ?? '')
    setVersion(details?.version ?? '')
    setBuildNumber(details?.buildNumber ?? '')
    setOverrideOpen(Boolean(details?.overrideOpen || details?.version || details?.buildNumber))
    setOpen(true)
  }

  function handleUpload(e: FormEvent) {
    e.preventDefault()
    if (!file) return

    const details = { statusLabel, label, version, buildNumber, overrideOpen }
    const fileName = file.name
    const form = new FormData()
    form.append('file', file)
    if (statusLabel !== 'none') form.append('status', statusLabel)
    if (appId) form.append('app_id', String(appId))
    // Empty fields are not sent: the relay reads the file's own values for them.
    if (label.trim()) form.append('label', label.trim())
    if (version.trim()) form.append('version_name', version.trim())
    if (buildNumber.trim()) form.append('build_number', buildNumber.trim())

    // Keep the loading toast non-dismissible by swipe while bytes are in flight so a slow
    // upload (up to 500 MB) cannot silently disappear, and offer an explicit Cancel action
    // while bytes are still transferring (`event.preventDefault()` keeps the toast mounted so
    // it transitions in place to "Upload cancelled"). Once the body finishes uploading and
    // server-side processing starts, remove Cancel so the user waits for the relay's result
    // instead of falsely cancelling a build that may still be saved.
    let settled = false
    let processing = false
    let lastDescription = '0%'
    let lastCanCancel = true
    let abortUpload = () => {}
    const actionMarker = `upload-build-action-${++nextUploadToastId}`
    const cancelAction = {
      label: 'Cancel',
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault()
        if (settled || processing) return
        abortUpload()
      },
    }
    const toastId = toast.loading(UPLOAD_TOAST_TITLE, {
      description: lastDescription,
      dismissible: false,
      action: cancelAction,
      classNames: { actionButton: actionMarker },
    })

    const updateToast = (description: string, canCancel: boolean) => {
      if (settled || (description === lastDescription && canCancel === lastCanCancel)) return
      if (lastCanCancel && !canCancel) moveFocusOffRemovedToastAction(actionMarker, triggerRef.current)
      lastDescription = description
      lastCanCancel = canCancel
      toast.loading(UPLOAD_TOAST_TITLE, {
        id: toastId,
        description,
        dismissible: false,
        action: canCancel ? cancelAction : undefined,
      })
    }

    const enterProcessing = () => {
      processing = true
      updateToast('Processing build…', false)
    }

    const upload = uploadBuild(form, {
      onProgress: ({ loaded, total, percent }) => {
        if (processing) return
        if (percent !== null) {
          if (percent >= 100) {
            enterProcessing()
          } else {
            updateToast(`${percent}% (${formatUploadBytes(loaded)} / ${formatUploadBytes(total)})`, true)
          }
        } else if (loaded > 0) {
          updateToast(`${formatUploadBytes(loaded)} uploaded`, true)
        }
      },
      onProcessing: enterProcessing,
    })
    abortUpload = upload.abort

    const settleToast = () => {
      settled = true
      if (lastCanCancel) {
        moveFocusOffRemovedToastAction(actionMarker, triggerRef.current)
        lastCanCancel = false
      }
    }

    void upload.promise.then(
      () => {
        settleToast()
        onSuccess()
        toast.success('Build uploaded', {
          id: toastId,
          description: undefined,
          action: undefined,
          dismissible: true,
        })
      },
      (err: unknown) => {
        settleToast()
        if (err instanceof UploadCancelledError) {
          toast.info('Upload cancelled', {
            id: toastId,
            description: undefined,
            action: undefined,
            dismissible: true,
          })
          return
        }
        const canRetry = triggerRef.current?.isConnected
        if (canRetry) retries.current.set(toastId, actionMarker)
        const forget = () => retries.current.delete(toastId)
        // Sonner's unmount cleanup won't restore focus while another upload keeps the toaster mounted.
        const closeRetry = () => {
          moveFocusOffRemovedToastAction(actionMarker, triggerRef.current)
          forget()
        }
        toast.error(err instanceof Error ? err.message : 'Failed to upload build', {
          id: toastId,
          description: fileName,
          action: canRetry ? {
            label: 'Retry',
            onClick: (event) => {
              // An older notification must never overwrite a form already being edited.
              if (triggerRef.current?.getAttribute('aria-expanded') === 'true') {
                event.preventDefault()
                return
              }
              if (!forget()) return
              // Let Sonner restore focus on blur before Radix moves it into the dialog.
              triggerRef.current?.focus({ preventScroll: true })
              openDialog(details)
            },
          } : undefined,
          onAutoClose: closeRetry,
          onDismiss: closeRetry,
          dismissible: true,
        })
      },
    )

    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={next => next ? openDialog() : setOpen(false)}>
      <DialogTrigger asChild>
        <Button ref={triggerRef} size="sm"><Upload className="mr-2 h-4 w-4" />Upload build</Button>
      </DialogTrigger>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Upload build</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleUpload} className="flex flex-col gap-4 pt-2">
          <div className="grid gap-2">
            <Label htmlFor={fileId}>File</Label>
            <Button
              id={fileId}
              type="button"
              variant="outline"
              title={file?.name}
              aria-describedby={`${fileId}-name`}
              className="h-24 min-w-0 w-full border-2 border-dashed font-normal text-muted-foreground hover:border-primary hover:bg-background hover:text-muted-foreground"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setFile(f) }}
            >
              <span id={`${fileId}-name`} className="sr-only">{file ? file.name : 'Click or drag to upload'}</span>
              {file ? (
                <span aria-hidden="true" className="flex min-w-0 max-w-full">
                  <span className="truncate">{fileNameCharacters.slice(0, -16).join('')}</span>
                  <span className="shrink-0">{fileNameCharacters.slice(-16).join('')}</span>
                </span>
              ) : <span aria-hidden="true">Click or drag to upload</span>}
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept=".zip,.apk,.tgz,.tar.gz,application/gzip,application/x-gzip"
              hidden
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <p className="text-xs text-muted-foreground">
              iOS: <code>.app.zip</code> or <code>.tar.gz</code> / <code>.tgz</code> (e.g. an EAS simulator build)
              &nbsp;·&nbsp;Android: <code>.apk</code>
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={statusId}>Status <span className="text-muted-foreground">(optional)</span></Label>
            <Select value={statusLabel} onValueChange={setStatusLabel}>
              <SelectTrigger id={statusId}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="Backlog">Backlog</SelectItem>
                <SelectItem value="In Progress">In Progress</SelectItem>
                <SelectItem value="Done">Done</SelectItem>
                <SelectItem value="Rejected">Rejected</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="upload-label">Label <span className="text-muted-foreground">(optional)</span></Label>
            <Input id="upload-label" value={label} maxLength={MAX} placeholder="e.g. staging, feature X"
              onChange={(e) => setLabel(e.target.value)} />
          </div>
          {/* A Collapsible: the fields grow into place rather than appearing. Closed, they are not in the DOM; what was
              typed in them is kept by this dialog's state. */}
          <Collapsible open={overrideOpen} onOpenChange={setOverrideOpen} className="grid gap-2">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="w-fit px-0 hover:bg-transparent"
                aria-controls={overrideOpen ? 'upload-override' : undefined}>
                <ChevronRight className={cn('mr-1 h-4 w-4 transition-transform motion-reduce:transition-none', overrideOpen && 'rotate-90')} aria-hidden />
                Override version
              </Button>
            </CollapsibleTrigger>
            {/* Room past the panel's edges: it clips while it animates, and a field's focus ring is drawn outside it. */}
            <CollapsibleContent id="upload-override" className="-mx-1 px-1 pb-1">
              <div className="grid gap-3">
                <p className="text-xs text-muted-foreground">
                  Leave a field empty to use what the build file says. This changes how tapflow shows and groups the build,
                  not the app installed on the device.
                </p>
                <div className="grid gap-2">
                  <Label htmlFor="upload-version">Version</Label>
                  <Input id="upload-version" value={version} maxLength={MAX} onChange={(e) => setVersion(e.target.value)} />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="upload-build-number">Build number</Label>
                  <Input id="upload-build-number" value={buildNumber} maxLength={MAX} onChange={(e) => setBuildNumber(e.target.value)} />
                </div>
              </div>
            </CollapsibleContent>
          </Collapsible>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" className="w-24" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" className="w-24" disabled={!file}>Upload</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
