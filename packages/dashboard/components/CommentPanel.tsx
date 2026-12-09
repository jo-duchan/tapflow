import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getComments, queryKeys } from '@/lib/queries'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Link2, ImagePlus, ArrowUp } from 'lucide-react'
import { toast } from 'sonner'
import type { Comment } from '@/lib/types'
import { UserAvatar } from '@/components/UserAvatar'
import { joinPath, loadTeammateBases } from '@/lib/publicLink'

// SQLite datetime('now') returns "YYYY-MM-DD HH:MM:SS" (UTC, no timezone marker).
// Normalize to unambiguous ISO 8601 UTC so all browsers parse it correctly.
function parseUTCDate(ts: string): Date {
  if (/[Zz]|[+-]\d{2}/.test(ts)) return new Date(ts)
  return new Date(ts.replace(' ', 'T') + 'Z')
}

function groupByDate(comments: Comment[]) {
  const map = new Map<string, Comment[]>()
  for (const c of comments) {
    const key = parseUTCDate(c.created_at).toDateString()
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(c)
  }
  const today = new Date().toDateString()
  const yesterday = new Date(Date.now() - 86_400_000).toDateString()
  return Array.from(map.entries()).map(([key, items]) => {
    let label: string
    if (key === today) label = 'Today'
    else if (key === yesterday) label = 'Yesterday'
    else {
      const d = new Date(key)
      label = d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
      })
    }
    return { label, items }
  })
}

function timeOnly(ts: string): string {
  return parseUTCDate(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

const MAX_SIZE_BYTES = 5 * 1024 * 1024
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp']

type Props = { buildId: number }

export function CommentPanel({ buildId }: Props) {
  const fileErrorId = useId()
  const [body, setBody] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [fileError, setFileError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const commentRefs = useRef<Record<number, HTMLDivElement | null>>({})

  // Read through Query like every other list here (#845); a failure is its own line, not "No comments yet".
  const queryClient = useQueryClient()
  const commentsQuery = useQuery({ queryKey: queryKeys.comments(buildId), queryFn: () => getComments(buildId) })
  const comments: Comment[] = commentsQuery.data ?? []
  const load = () => { void queryClient.invalidateQueries({ queryKey: queryKeys.comments(buildId) }) }

  useEffect(() => {
    const hash = window.location.hash
    if (!hash.startsWith('#comment-')) return
    const id = Number(hash.replace('#comment-', ''))
    const el = commentRefs.current[id]
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth' })
    const isDark = document.documentElement.classList.contains('dark')
    el.style.backgroundColor = isDark ? 'rgb(0 112 243 / 0.18)' : '#d3e5ff'
    setTimeout(() => { el.style.backgroundColor = '' }, 2000)
  }, [commentsQuery.data])

  // Started on mount so a click usually copies without waiting on the network.
  useEffect(() => { void loadTeammateBases() }, [])

  // A link to a comment is for someone else, so its origin is the teammate base and its path is this
  // page's. It waits for the lookup rather than copying the browser's own address in the meantime.
  async function copyLink(id: number) {
    const { linkBase } = await loadTeammateBases()
    const url = joinPath(linkBase, `${location.pathname}${location.search}#comment-${id}`)
    try {
      // Absent on a plain-HTTP page.
      if (!navigator.clipboard) throw new Error('no clipboard')
      await navigator.clipboard.writeText(url)
      toast.success('Link copied')
    } catch {
      toast.error('Could not copy link')
    }
  }

  function handleFileChange(f: File) {
    setFileError('')
    // A rejected pick replaces the earlier one rather than leaving it to be posted under the error.
    if (!ALLOWED_TYPES.includes(f.type)) { setFile(null); setFileError('Only png, jpg, webp allowed'); return }
    if (f.size > MAX_SIZE_BYTES) { setFile(null); setFileError('Max 5MB'); return }
    setFile(f)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting || (!body.trim() && !file)) return
    setSubmitting(true)
    const form = new FormData()
    form.append('build_id', String(buildId))
    form.append('body', body)
    if (file) form.append('attachment', file)
    let refusal = ''
    // `finally`, because a fetch that throws (the relay restarting, the network gone) would otherwise leave Post
    // disabled until the panel remounts. What was written stays in the field either way, to try again.
    try {
      const res = await fetch('/api/v1/comments', { method: 'POST', credentials: 'include', body: form })
      if (!res.ok) {
        // A refusal (4xx) comes back the same however often it is sent, and so does a relay out of disk space (507)
        // until someone frees it: both are reported with the relay's reason rather than as something to try again
        // (#1306). A signed-out session's reason is a protocol word, so it is said plainly. Anything else may pass on a
        // second try.
        const final = res.status < 500 || res.status === 507
        const said = final ? ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error : undefined
        if (res.status === 401) refusal = 'sign in again to post it'
        else if (typeof said === 'string' && said) refusal = said
        throw new Error(String(res.status))
      }
      setBody(''); setFile(null); setFileError(''); load()
      // The field is empty now, so Post becomes disabled and would drop a keyboard user's focus on <body>; the
      // field is where the next comment starts. Only from the composer, though: someone who clicked into the
      // device while an image uploaded keeps typing there.
      const active = document.activeElement
      if (active === document.body || formRef.current?.contains(active)) bodyRef.current?.focus()
    } catch {
      toast.error(refusal ? `Could not post the comment: ${refusal}` : 'Could not post the comment. Try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const groups = groupByDate(comments)

  return (
    <div className="flex h-full flex-col gap-3 px-1">
      <ScrollArea className="flex-1 rounded-md border">
        <div className="p-3">
          {/* The same states and order as `listView`: rows held through a failed refresh — an empty
              answer included — are still the answer, so only a failure with nothing to show says so. */}
          {commentsQuery.isPending ? (
            <p className="text-sm text-muted-foreground text-center py-8">Loading comments…</p>
          ) : commentsQuery.isError && !commentsQuery.data ? (
            <p className="text-sm text-muted-foreground text-center py-8">Couldn&apos;t load comments.</p>
          ) : comments.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No comments yet.</p>
          ) : (
            <div className="flex flex-col">
              {groups.map(({ label, items }) => (
                <div key={label}>
                  {/* Date divider */}
                  <div className="flex items-center gap-2 py-3">
                    <div className="h-px flex-1 bg-border" />
                    <span className="text-[11px] font-medium text-muted-foreground px-1 select-none">
                      {label}
                    </span>
                    <div className="h-px flex-1 bg-border" />
                  </div>

                  <div className="flex flex-col gap-4">
                    {items.map((c) => (
                      <div
                        key={c.id}
                        id={`comment-${c.id}`}
                        ref={(el) => { commentRefs.current[c.id] = el }}
                        className="group flex gap-2.5 rounded-md px-2 py-1.5 transition-all"
                      >
                        <div className="mt-0.5 shrink-0">
                          <UserAvatar name={c.author} avatarUrl={c.authorAvatarUrl} size={28} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-semibold leading-none">{c.author}</span>
                            <span className="text-[11px] text-muted-foreground leading-none">
                              {timeOnly(c.created_at)}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-4 w-4 ml-0.5 opacity-0 group-hover:opacity-50 hover:!opacity-100 group-focus-within:opacity-50 focus-visible:!opacity-100 transition-opacity"
                              aria-label="Copy link to comment"
                              onClick={() => void copyLink(c.id)}
                            >
                              <Link2 className="h-3 w-3" aria-hidden="true" />
                            </Button>
                          </div>
                          {/* A comment may be an image alone (#1306): no empty paragraph above it. */}
                          {c.body && <p className="text-sm leading-relaxed whitespace-pre-wrap mt-1">{c.body}</p>}
                          {c.attachments.map((a) => {
                            // The stored name, not the word "attachment": the image is the link's only
                            // content and therefore its whole accessible name, so several attachments on
                            // one comment all announced identically. `CommentAttachment` carries no
                            // filename field, so the path's last segment is the description available.
                            const name = decodeURIComponent(a.file_path.split('/').pop() ?? 'image')
                            return (
                              <a
                                key={a.id}
                                href={a.file_path}
                                target="_blank"
                                rel="noreferrer"
                                className="mt-1.5 block"
                                aria-label={`Open ${name} in a new tab`}
                              >
                                <img src={a.file_path} alt={name} className="max-h-48 rounded border object-contain" />
                              </a>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </ScrollArea>

      <div className="pb-1">
      <form ref={formRef} onSubmit={handleSubmit}>
        {/* `rounded-md` (6px), the same as the list above it — `rounded-xl` is 12px and is not on this
          scale at all, so the two boxes in one column disagreed by 6px. DESIGN.md's md is the form radius. */}
      <div className="rounded-md border border-input bg-background ring-offset-background transition-shadow focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
          <Textarea
            ref={bodyRef}
            // The placeholder is a hint, not a name: it is gone the moment anyone types, leaving an edit
            // box a screen reader can only call "text area".
            aria-label="Comment"
            placeholder="Leave a comment…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="min-h-16 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 text-sm"
          />
          {(file || fileError) && (
            <div className="px-3 -mt-1 pb-1">
              {file && <p className="text-xs text-muted-foreground">{file.name}</p>}
              {fileError && (
                <p id={fileErrorId} role="alert" className="text-xs text-destructive">
                  {fileError}
                </p>
              )}
            </div>
          )}
          <div className="flex items-center gap-2 px-2 py-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground"
              aria-label="Attach image"
              aria-describedby={fileError ? fileErrorId : undefined}
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              // Cleared after each pick, or picking the same image again fires no change.
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleFileChange(f) }}
            />
            <div className="flex-1" />
            <Button
              type="submit"
              size="icon"
              // Busy is `aria-disabled`, not `disabled`: a focused button that becomes disabled drops focus on
              // <body>, so a failed post would leave a keyboard user nowhere to try again from.
              className="h-7 w-7 rounded-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-label="Post comment"
              aria-disabled={submitting}
              disabled={!submitting && !body.trim() && !file}
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </form>
      </div>
    </div>
  )
}
