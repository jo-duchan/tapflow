import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { TokenSettings } from '@/src/pages/settings/Tokens'
import type { ApiToken } from '@/lib/types'
import { withQuery } from './withQuery'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 1, email: 'a@test.local', displayName: null, avatarUrl: null, role: 'Admin' }, loading: false }) }))

const token: ApiToken = {
  id: 1, name: 'ci-deploy', scope: 'builds:write', last_used_at: null, expires_at: null, created_at: '2026-01-01T00:00:00Z',
}

function renderTokens({ revokeStatus = 200, initial = [token, { ...token, id: 2, name: 'nightly' }] }: { revokeStatus?: number; initial?: ApiToken[] } = {}) {
  let tokens = initial
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/v1/tokens/') && init?.method === 'DELETE') {
      if (revokeStatus === 200) tokens = tokens.filter((entry) => entry.id !== Number(url.split('/').at(-1)))
      return new Response('{}', { status: revokeStatus })
    }
    if (url === '/api/v1/tokens') return new Response(JSON.stringify(tokens), { status: 200 })
    throw new Error(`Unexpected request: ${url}`)
  }))
  render(withQuery(<MemoryRouter><TokenSettings /></MemoryRouter>))
}

// The second row, so that returning to "the first revoke button" cannot pass.
async function openRevoke() {
  const user = userEvent.setup()
  await screen.findByText('nightly')
  const trigger = screen.getByRole('button', { name: 'Revoke token nightly (ID 2)' })
  trigger.focus()
  await user.keyboard('{Enter}')
  await screen.findByRole('alertdialog')
  return { user, trigger }
}

afterEach(() => vi.unstubAllGlobals())

describe('Revoke token dialog focus', () => {
  it('returns focus to the row button on Cancel', async () => {
    renderTokens()
    const { user, trigger } = await openRevoke()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('returns focus to the row button on Escape', async () => {
    renderTokens()
    const { user, trigger } = await openRevoke()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('moves focus to New token once the revoked row is gone', async () => {
    renderTokens()
    const { user } = await openRevoke()
    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(screen.queryByText('nightly')).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /new token/i })).toHaveFocus())
  })

  it('tells same named tokens apart by ID in the row, the button and the confirmation', async () => {
    const user = userEvent.setup()
    renderTokens({ initial: [token, { ...token, id: 2 }] })
    // The ID value alone sits in TechLabel (font-mono); the ID word and the name stay outside it.
    expect(await screen.findByText('1')).toHaveClass('font-mono')
    expect(screen.getByText('2')).toHaveClass('font-mono')
    await user.click(screen.getByRole('button', { name: 'Revoke token ci-deploy (ID 2)' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('This revokes ci-deploy (ID 2).')
    expect(within(dialog).getByText('2')).toHaveClass('font-mono')
    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(screen.queryByText('2')).not.toBeInTheDocument())
    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revoke token ci-deploy (ID 1)' })).toBeInTheDocument()
  })

  it('returns focus to the row button when the dialog is cancelled after a failed revoke', async () => {
    renderTokens({ revokeStatus: 500 })
    const { user, trigger } = await openRevoke()
    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to revoke token'))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})
