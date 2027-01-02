import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TeamSettings } from '@/src/pages/settings/Team'
import type { TeamMember } from '@/lib/types'
import { withQuery } from './withQuery'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const member: TeamMember = {
  id: 11, display_name: 'Ann', email: 'ann@example.test', role: 'QA', joined_at: '2026-11-01T00:00:00Z',
}

function renderMembers() {
  let members = [member, { ...member, id: 12, email: 'second@example.test' }]
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/v1/team/members/') && init?.method === 'DELETE') {
      members = members.filter((entry) => entry.id !== Number(url.split('/').at(-1)))
      return new Response('{}', { status: 200 })
    }
    if (url === '/api/v1/team/members') return new Response(JSON.stringify(members), { status: 200 })
    if (url === '/api/v1/team/invitations') return new Response(JSON.stringify([]), { status: 200 })
    throw new Error(`Unexpected request: ${url}`)
  }))
  render(withQuery(<TeamSettings />))
}

// The second row, so that returning to "the first Remove button" cannot pass.
async function openRemove() {
  const user = userEvent.setup()
  const row = (await screen.findByText('second@example.test')).closest('tr')!
  const trigger = within(row).getByRole('button', { name: 'Remove' })
  trigger.focus()
  await user.keyboard('{Enter}')
  const dialog = await screen.findByRole('alertdialog')
  return { user, trigger, dialog }
}

afterEach(() => vi.unstubAllGlobals())

describe('Remove member dialog focus', () => {
  it('returns focus to the row button on Cancel', async () => {
    renderMembers()
    const { user, trigger } = await openRemove()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('returns focus to the row button on Escape', async () => {
    renderMembers()
    const { user, trigger } = await openRemove()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('moves focus to Invite member on removal, and it stays once the row is gone', async () => {
    renderMembers()
    const { user, dialog } = await openRemove()
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('second@example.test')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: /invite member/i })).toHaveFocus())
  })
})
