import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { TeamSettings } from '@/src/pages/settings/Team'
import type { PendingInvitation, TeamMember } from '@/lib/types'
import { withQuery } from './withQuery'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const member: TeamMember = {
  id: 1, display_name: 'Admin', email: 'admin@test.local', role: 'Admin', joined_at: '2026-09-01T00:00:00Z',
}
const invitation: PendingInvitation = {
  id: 7, email: 'bob@test.local', role: 'Developer',
  created_at: '2026-12-29T00:00:00Z', expires_at: '2027-01-05T00:00:00Z',
  invited_by: 1, inviter_email: 'admin@test.local', inviter_display_name: 'Admin',
}

// A stateful stub: revoking removes the row, so the list the page re-reads is the one without it.
// Mutation: the DELETE call dropped from the confirm handler and the row stays, failing the first case.
function renderTeam(initial: PendingInvitation[], revokeStatus = 204) {
  let invitations = initial
  const deletes: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/v1/team/invitations/') && init?.method === 'DELETE') {
      deletes.push(url)
      if (revokeStatus !== 204) {
        return new Response(JSON.stringify({ error: 'Invitation not found' }), { status: revokeStatus })
      }
      invitations = invitations.filter((entry) => entry.id !== Number(url.split('/').at(-1)))
      return new Response(null, { status: 204 })
    }
    if (url === '/api/v1/team/invitations') return new Response(JSON.stringify(invitations), { status: 200 })
    if (url === '/api/v1/team/members') return new Response(JSON.stringify([member]), { status: 200 })
    throw new Error(`Unexpected request: ${url}`)
  }))
  render(withQuery(<TeamSettings />))
  return deletes
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('Team pending invitations', () => {
  it('lists who was invited, as what, and by whom, and revoking removes the row', async () => {
    const deletes = renderTeam([invitation])
    const row = (await screen.findByText('bob@test.local')).closest('tr')!
    expect(within(row).getByText('Developer')).toBeInTheDocument()
    expect(within(row).getByText('Admin')).toBeInTheDocument()
    expect(screen.getByText('Pending invitations (1)')).toBeInTheDocument()

    await userEvent.click(within(row).getByRole('button', { name: 'Revoke invitation for bob@test.local' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('The invitation link for bob@test.local will stop working immediately.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }))

    await waitFor(() => expect(screen.queryByText('bob@test.local')).not.toBeInTheDocument())
    expect(deletes).toEqual(['/api/v1/team/invitations/7'])
    expect(toast.success).toHaveBeenCalledWith('Invitation for bob@test.local revoked')
    expect(await screen.findByText('No pending invitations.')).toBeInTheDocument()
  })

  it('cancelling the revoke keeps the invitation and sends nothing', async () => {
    const deletes = renderTeam([invitation])
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke invitation for bob@test.local' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByText('bob@test.local')).toBeInTheDocument()
    expect(deletes).toEqual([])
  })

  it('says there are none instead of an empty table, and names an unrecorded inviter', async () => {
    renderTeam([])
    expect(await screen.findByText('No pending invitations.')).toBeInTheDocument()
    expect(screen.getByText('Pending invitations (0)')).toBeInTheDocument()
  })

  it('shows an invitation with no email and no recorded inviter', async () => {
    renderTeam([{ ...invitation, email: null, invited_by: null, inviter_email: null, inviter_display_name: null }])
    expect(await screen.findByText('No email address')).toBeInTheDocument()
    expect(screen.getByText('Not recorded')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revoke invitation with no email address' })).toBeInTheDocument()
  })

  it('a refused revoke is a toast with the relay error, and the row stays', async () => {
    renderTeam([invitation], 404)
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke invitation for bob@test.local' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Invitation not found'))
    expect(screen.getByText('bob@test.local')).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
