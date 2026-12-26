// Delete build now (#435): the row menu opens Delete build, a normal delete removes the row, a 409 lists the relay's
// blockers, and force delete needs a second confirmation. Fetch is dispatched by URL, as the page makes several
// requests at once and only the DELETE under test should be counted.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { App, Build } from '@/lib/types'
import { queryKeys } from '@/lib/queries'

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('sonner', () => ({
  toast: { success: toastSuccess, error: toastError, warning: vi.fn(), info: vi.fn() },
}))

import { AppCenter } from '@/src/pages/AppCenter'

const APP: App = {
  id: 1,
  name: 'Coffee',
  bundle_id_key: 'com.a.coffee',
  bundle_ids: { ios: 'com.a.coffee', android: null },
  build_platforms: ['ios'],
  platform: 'ios',
  latest_build_id: null,
  version_name: null,
  build_number: null,
  status_label: null,
  latest_uploaded_at: null,
}

function build(id: number, version: string, extra: Partial<Build> = {}): Build {
  return {
    id,
    app_id: 1,
    name: 'Coffee',
    version_name: version,
    build_number: String(id),
    version_label: null,
    binary: { version_name: version, build_number: String(id) },
    status_label: null,
    platform: 'ios',
    bundle_id: 'com.a.coffee',
    uploaded_at: '2026-09-21T00:00:00Z',
    completed_at: null,
    delete_after: null,
    uploader: `uploader-${id}`,
    ...extra,
  }
}

function respond(status: number, body?: unknown): Response {
  if (status === 204) return new Response(null, { status })
  return new Response(JSON.stringify(body ?? {}), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

type DeleteResponder = (id: number, force: boolean) => Response | Promise<Response>

let role = 'QA'
let rows: Build[] = []
let deleteCalls: string[] = []
let deleteResponder: DeleteResponder | null = null

function serve(next: Build[]) {
  rows = next
}

async function fetchImpl(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (method === 'DELETE' && url.startsWith('/api/v1/builds/')) {
    deleteCalls.push(url)
    const parsed = new URL(url, 'http://localhost')
    const id = Number(parsed.pathname.split('/').pop())
    const force = parsed.searchParams.get('force') === 'true'
    const response = await (deleteResponder ? deleteResponder(id, force) : respond(204))
    if (response.status === 204 || response.status === 404) rows = rows.filter((b) => b.id !== id)
    return response
  }
  if (url.startsWith('/api/v1/builds?')) {
    const parsed = new URL(url, 'http://localhost')
    const appId = Number(parsed.searchParams.get('app_id'))
    const q = parsed.searchParams.get('q') ?? ''
    const status = parsed.searchParams.get('status')
    const items = rows.filter((b) =>
      b.app_id === appId
      && (!q || [b.version_name, b.version_label].some((v) => v !== null && v.toLowerCase().includes(q.toLowerCase())))
      && (!status || b.status_label === status))
    return respond(200, { items })
  }
  if (url === '/api/v1/apps') return respond(200, { items: [APP] })
  if (url === '/api/v1/auth/me') {
    return respond(200, { id: 1, email: 'a@b.c', displayName: 'A', avatarUrl: null, role })
  }
  return respond(404, { error: 'not found' })
}

function renderAppCenter() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 0, gcTime: 0 }, mutations: { retry: 0 } },
  })
  const result = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app-center?appId=1']}>
        <Routes><Route path="/app-center" element={<AppCenter />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...result, client }
}

const menu = (id: number, version = '1.0.0') =>
  screen.getByRole('button', { name: `Actions for ios build ${id}, ${version}` })

async function openMenu(id: number, version = '1.0.0') {
  await userEvent.click(menu(id, version))
}

async function openDelete(id: number, version = '1.0.0') {
  await openMenu(id, version)
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete build…' }))
  return screen.findByRole('alertdialog', { name: 'Delete build?' })
}

function responseDeferred() {
  let resolve!: (res: Response) => void
  const promise = new Promise<Response>((res) => { resolve = res })
  return { promise, resolve }
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  rows = []
  deleteCalls = []
  deleteResponder = null
  role = 'QA'
  vi.stubGlobal('fetch', vi.fn(fetchImpl))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Delete build — entry point', () => {
  it.each([
    ['unscheduled', null],
    ['scheduled', new Date(Date.now() + 86_400_000).toISOString()],
  ])('offers Delete build… for a writer on a %s build', async (_state, deleteAfter) => {
    serve([build(1, '1.0.0', { delete_after: deleteAfter })])
    renderAppCenter()
    await screen.findByText('uploader-1')
    await openMenu(1)
    expect(await screen.findByRole('menuitem', { name: 'Delete build…' })).toBeInTheDocument()
  })

  it('draws no ⋯ menu or Delete build item for a Viewer', async () => {
    role = 'Viewer'
    serve([build(1, '1.0.0')])
    renderAppCenter()
    await screen.findByRole('button', { name: 'Start QA on ios build 1, 1.0.0' })
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Delete build…' })).toBeNull()
  })
})

describe('Delete build — normal delete', () => {
  it('names the build and its losses, sends one DELETE without force, removes the row and invalidates', async () => {
    serve([build(1, '1.0.0'), build(2, '1.0.0'), build(3, '1.0.0')])
    const { client } = renderAppCenter()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await screen.findByText('uploader-1')

    const dialog = await openDelete(2)
    expect(within(dialog).getByText(/ios build 2, 1\.0\.0/)).toBeInTheDocument()
    expect(within(dialog).getByText(/comments, recordings and run history/)).toBeInTheDocument()
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    await waitFor(() => expect(cancel).toHaveFocus())

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await waitFor(() => expect(deleteCalls).toEqual(['/api/v1/builds/2']))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(screen.queryByText('uploader-2')).toBeNull())
    expect(screen.getByText('uploader-1')).toBeInTheDocument()
    expect(screen.getByText('uploader-3')).toBeInTheDocument()
    expect(deleteCalls).toHaveLength(1)
    expect(toastSuccess).toHaveBeenCalledWith('Deleted ios build 2, 1.0.0')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['builds'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.apps })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['runs'] })
  })

  it('moves focus to the ranked neighbour after the deleted row leaves', async () => {
    serve([build(1, '1.0.0'), build(2, '1.0.0'), build(3, '1.0.0')])
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(2)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await waitFor(() => expect(screen.queryByText('uploader-2')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Status for ios build 3, 1.0.0' }),
    ))
  })

  it('moves focus to the neighbour when a refetch dropped the row while the request ran', async () => {
    serve([build(1, '1.0.0'), build(2, '1.0.0'), build(3, '1.0.0')])
    const pending = responseDeferred()
    deleteResponder = () => pending.promise
    const { client } = renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(2)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))
    // Another tab deleted it: the background refetch lands while this dialog is still open.
    serve([build(1, '1.0.0'), build(3, '1.0.0')])
    await client.refetchQueries({ queryKey: ['builds'] })
    await waitFor(() => expect(screen.queryByText('uploader-2')).toBeNull())
    pending.resolve(respond(404, { error: 'Build not found' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Status for ios build 3, 1.0.0' }),
    ))
    expect(toastSuccess).toHaveBeenCalledTimes(1)
  })

  it('falls back to the search box when the last row is deleted', async () => {
    serve([build(1, '1.0.0')])
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await screen.findByText('No builds yet')
    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByLabelText('Search versions and labels'),
    ))
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
  })

  it('treats a 404 as already removed, closes and clears the row', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => respond(404, { error: 'Build not found' })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(screen.queryByText('uploader-1')).toBeNull())
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
    expect(toastSuccess).toHaveBeenCalledWith('ios build 1, 1.0.0 was already deleted')
  })
})

describe('Delete build — in use and force', () => {
  const blockers = [
    { reason: 'session-active', message: 'A QA session is using this build.' },
    { reason: 'run-active', message: 'A flow run is using this build.' },
  ]

  it('shows every blocker on a 409 and sends no second request', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => respond(409, {
      error: 'Build is in use',
      reason: 'build-in-use',
      blockers,
    })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await screen.findByRole('alertdialog', { name: 'This build is in use.' })
    for (const blocker of blockers) {
      expect(within(dialog).getByText(blocker.message)).toBeInTheDocument()
    }
    expect(within(dialog).getByText(/Active installs, launches, QA sessions, flow runs/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Apps already installed on devices keep running/)).toBeInTheDocument()
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
    expect(screen.getByText('uploader-1')).toBeInTheDocument()
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    await waitFor(() => expect(cancel).toHaveFocus())
  })

  it('needs both force confirmations and sends exactly one ?force=true', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = (_id, force) => force
      ? respond(204)
      : respond(409, {
        error: 'Build is in use',
        reason: 'build-in-use',
        blockers: [{ reason: 'video-upload', message: 'A video upload is still running.' }],
      })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))
    await screen.findByRole('alertdialog', { name: 'This build is in use.' })
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])

    await userEvent.click(within(dialog).getByRole('button', { name: 'Force delete…' }))
    const forceDialog = await screen.findByRole('alertdialog', { name: 'Force delete this build?' })
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
    expect(within(forceDialog).getByText(/cannot be undone/)).toBeInTheDocument()
    expect(within(forceDialog).getByText(/may fail/)).toBeInTheDocument()
    const cancel = within(forceDialog).getByRole('button', { name: 'Cancel' })
    await waitFor(() => expect(cancel).toHaveFocus())

    await userEvent.click(within(forceDialog).getByRole('button', { name: 'Force delete build' }))

    await waitFor(() => expect(deleteCalls).toEqual(['/api/v1/builds/1', '/api/v1/builds/1?force=true']))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(screen.queryByText('uploader-1')).toBeNull())
    expect(toastSuccess).toHaveBeenCalledWith('Deleted ios build 1, 1.0.0')
  })

  it('sends one request when a submit is double-clicked', async () => {
    serve([build(1, '1.0.0')])
    const answer = responseDeferred()
    deleteResponder = () => answer.promise
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    expect(within(dialog).getByRole('status')).toBeInTheDocument()
    const submit = within(dialog).getByRole('button', { name: 'Delete build' })
    await userEvent.dblClick(submit)
    await waitFor(() => expect(submit).toHaveAttribute('aria-disabled', 'true'))
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])

    answer.resolve(respond(204))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteCalls).toHaveLength(1)
  })
})

describe('Delete build — cancel at each step', () => {
  const blockers = [{ reason: 'session-active', message: 'A QA session is using this build.' }]

  it('at the first step sends nothing and returns focus to the row\'s ⋯', async () => {
    serve([build(1, '1.0.0')])
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(menu(1)))
    expect(deleteCalls).toEqual([])
    expect(screen.getByText('uploader-1')).toBeInTheDocument()
  })

  it('at the in-use step sends nothing more and returns focus to the row\'s ⋯', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => respond(409, { error: 'Build is in use', reason: 'build-in-use', blockers })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))
    await screen.findByRole('alertdialog', { name: 'This build is in use.' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(menu(1)))
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
    expect(screen.getByText('uploader-1')).toBeInTheDocument()
  })

  it('at the force-confirm step sends nothing more and returns focus to the row\'s ⋯', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => respond(409, { error: 'Build is in use', reason: 'build-in-use', blockers })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))
    await screen.findByRole('alertdialog', { name: 'This build is in use.' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Force delete…' }))
    await screen.findByRole('alertdialog', { name: 'Force delete this build?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(menu(1)))
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
    expect(screen.getByText('uploader-1')).toBeInTheDocument()
  })

  it('closes on Escape at the in-use step and returns focus to the row\'s ⋯', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => respond(409, { error: 'Build is in use', reason: 'build-in-use', blockers })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))
    await screen.findByRole('alertdialog', { name: 'This build is in use.' })
    await userEvent.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(menu(1)))
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
  })
})

describe('Delete build — other failures', () => {
  it('shows a 403 in the dialog and re-reads the role', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => respond(403, { error: 'Viewers have read-only access' })
    const { client } = renderAppCenter()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent('Viewers have read-only access'))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.me })
    expect(deleteCalls).toEqual(['/api/v1/builds/1'])
    expect(screen.getByText('uploader-1')).toBeInTheDocument()
  })

  it('puts focus on the search box when a 403 took the row menu away and the dialog is cancelled', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => {
      role = 'Viewer'
      return respond(403, { error: 'Viewers have read-only access' })
    }
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))
    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent('Viewers have read-only access'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Actions for/, hidden: true })).toBeNull())

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Search versions and labels')))
  })

  it('shows the 403 copy when the forbidden answer is not JSON', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => new Response('<html>Forbidden</html>', { status: 403, headers: { 'Content-Type': 'text/html' } })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent('You do not have permission to delete builds'))
  })

  it('treats a 409 without the relay\'s in-use reasons as a plain failure and offers no force step', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => respond(409, { error: 'Conflict', reason: 'build-in-use', blockers: [{ reason: 'run-active', message: '  ' }] })
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent('Conflict'))
    expect(screen.queryByRole('alertdialog', { name: 'This build is in use.' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Force delete…' })).toBeNull()
  })

  it('shows a network failure in the status region and keeps the dialog open', async () => {
    serve([build(1, '1.0.0')])
    deleteResponder = () => Promise.reject(new TypeError('Failed to fetch'))
    renderAppCenter()
    await screen.findByText('uploader-1')

    const dialog = await openDelete(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete build' }))

    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent('Failed to fetch'))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(screen.getByText('uploader-1')).toBeInTheDocument()
  })
})
