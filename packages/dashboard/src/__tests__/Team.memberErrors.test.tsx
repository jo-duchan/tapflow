import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { TeamSettings } from '@/src/pages/settings/Team'
import type { TeamMember } from '@/lib/types'
import { withQuery } from './withQuery'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const member: TeamMember = {
  id: 11, display_name: 'Ann', email: 'ann@example.test', role: 'QA', joined_at: '2026-11-01T00:00:00Z',
}

// `mutation` answers the PATCH or DELETE; the list request counts how often the page reloaded.
function renderMembers(mutation: () => Response | Promise<Response>) {
  const counts = { list: 0 }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/v1/team/members/') && (init?.method === 'PATCH' || init?.method === 'DELETE')) return mutation()
    if (url === '/api/v1/team/members') {
      counts.list += 1
      return new Response(JSON.stringify([member]), { status: 200 })
    }
    if (url === '/api/v1/team/invitations') return new Response(JSON.stringify([]), { status: 200 })
    throw new Error(`Unexpected request: ${url}`)
  }))
  render(withQuery(<TeamSettings />))
  return counts
}

async function removeMember() {
  const user = userEvent.setup()
  const row = (await screen.findByText('ann@example.test')).closest('tr')!
  await user.click(within(row).getByRole('button', { name: 'Remove' }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
}

async function changeRole() {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('combobox'))
  await user.click(await screen.findByRole('option', { name: 'Developer' }))
}

beforeEach(() => vi.mocked(toast.error).mockClear())
afterEach(() => vi.unstubAllGlobals())

describe('Removing a member', () => {
  it('shows the relay error and still reloads the list', async () => {
    const counts = renderMembers(() => new Response(JSON.stringify({ error: 'Cannot remove yourself' }), { status: 400 }))
    await screen.findByText('ann@example.test')
    const before = counts.list
    await removeMember()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Cannot remove yourself'))
    await waitFor(() => expect(counts.list).toBeGreaterThan(before))
  })

  it('names the status when the answer has no JSON body', async () => {
    renderMembers(() => new Response('Bad Gateway', { status: 502 }))
    await removeMember()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to remove member (HTTP 502)'))
  })

  it('shows a message when the request itself fails', async () => {
    renderMembers(() => { throw new TypeError('network down') })
    await removeMember()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to remove member'))
  })

  it('shows no error when the relay removes the member', async () => {
    const counts = renderMembers(() => new Response(null, { status: 204 }))
    await screen.findByText('ann@example.test')
    const before = counts.list
    await removeMember()
    await waitFor(() => expect(counts.list).toBeGreaterThan(before))
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('Changing a member role', () => {
  it('shows the relay error and still reloads the list', async () => {
    const counts = renderMembers(() => new Response(JSON.stringify({ error: 'Member not found' }), { status: 404 }))
    await screen.findByRole('combobox')
    const before = counts.list
    await changeRole()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Member not found'))
    await waitFor(() => expect(counts.list).toBeGreaterThan(before))
  })

  it('names the status when the relay answers 500 without a body', async () => {
    renderMembers(() => new Response('', { status: 500 }))
    await changeRole()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to change role (HTTP 500)'))
  })

  it('shows no error when the relay accepts the change', async () => {
    const counts = renderMembers(() => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await screen.findByRole('combobox')
    const before = counts.list
    await changeRole()
    await waitFor(() => expect(counts.list).toBeGreaterThan(before))
    expect(toast.error).not.toHaveBeenCalled()
  })
})
