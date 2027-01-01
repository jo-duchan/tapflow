import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AppSidebar } from '@/components/AppSidebar'
import { SidebarProvider } from '@/components/ui/sidebar'
import { withQuery } from './withQuery'

// The account button is a dropdown trigger holding an avatar, a name and an email, so its name was read from
// those: "A Ann ann@test.local" without a photo, and only "A" with the sidebar collapsed to its icon rail.
// #979 lists that as an accessible-name gap: the button now carries its own name, and the avatar's initial is
// decoration, which is what stops it from joining the name.

const auth = vi.hoisted(() => ({ avatarUrl: null as string | null }))
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 1, email: 'ann@test.local', displayName: 'Ann', avatarUrl: auth.avatarUrl, role: 'Admin' }, loading: false }),
}))
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))

function mount() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }))
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })))
  return render(withQuery(
    <MemoryRouter>
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>
    </MemoryRouter>,
  ))
}

describe('the sidebar account button', () => {
  afterEach(() => { auth.avatarUrl = null; vi.unstubAllGlobals() })

  it('is named for the person rather than for what its contents spell out', () => {
    mount()
    expect(screen.getByRole('button', { name: 'Account menu for Ann' })).toBeInTheDocument()
  })

  it('keeps a photo avatar out of that name too', () => {
    auth.avatarUrl = '/avatars/ann.png'
    const { container } = mount()
    expect(screen.getByRole('button', { name: 'Account menu for Ann' })).toBeInTheDocument()
    // The name beside the photo already says who it is, so the picture itself is decoration.
    expect(container.querySelector('img[src="/avatars/ann.png"]')?.getAttribute('alt')).toBe('')
    expect(screen.queryByRole('img', { name: 'Ann' })).toBeNull()
  })

  it('keeps the avatar letter out of that name', () => {
    const { container } = mount()
    const hidden = [...container.querySelectorAll('[aria-hidden="true"]')].map((el) => el.textContent)
    expect(hidden).toContain('A')
  })
})
