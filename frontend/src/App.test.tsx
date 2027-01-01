import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProfileConfig } from './api'

const { apiListMyProfiles, auth } = vi.hoisted(() => ({
  apiListMyProfiles: vi.fn(),
  auth: {
    ensureSession: vi.fn(),
    fetchCurrentUser: vi.fn(),
    getUserEmail: vi.fn(),
    hasStoredSession: vi.fn(),
    logout: vi.fn(),
    supabaseAuthConfigured: vi.fn(),
  },
}))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>()
  return { ...actual, apiListMyProfiles }
})

vi.mock('./auth/supabaseAuth', () => ({
  ensureSession: auth.ensureSession,
  fetchCurrentUser: auth.fetchCurrentUser,
  getUserEmail: auth.getUserEmail,
  hasStoredSession: auth.hasStoredSession,
  logout: auth.logout,
  supabaseAuthConfigured: auth.supabaseAuthConfigured,
}))

vi.mock('./hooks/useSnapshot', () => ({
  subscribeLastSync: () => () => {},
  useSnapshotPolling: () => ({ offline: false }),
}))

vi.mock('./features/sprint-detail/DetailSidebar', () => ({ default: () => null }))
vi.mock('./features/dsm/DsmModal', () => ({ default: () => null }))

vi.mock('./app/routes', async () => {
  const { Navigate, useLocation, useNavigate } = await import('react-router-dom')
  function MockRoutes({
    hasProfile,
    isAuthed,
    onAuthed,
  }: {
    hasProfile: boolean
    isAuthed: boolean
    onAuthed: (email: string) => Promise<void>
  }) {
    const location = useLocation()
    const navigate = useNavigate()
    if (location.pathname === '/login') {
      if (isAuthed) return <Navigate to="/" replace />
      return (
        <button
          type="button"
          onClick={() => {
            void onAuthed('me@example.com').then(() => navigate('/', { replace: true }))
          }}
        >
          Mock login
        </button>
      )
    }
    if (location.pathname === '/') {
      if (!isAuthed) return <div>landing</div>
      return hasProfile ? <div>dashboard</div> : <Navigate to="/settings" replace />
    }
    if (location.pathname === '/settings') return <div>settings-screen</div>
    return null
  }
  return { default: MockRoutes }
})

import { profileApi } from './api'
import App from './App'

const profile = (slug: string) =>
  ({
    slug,
    jira_cloud_url: 'https://acme.atlassian.net',
    jira_email: 'jira@example.com',
    jira_projects: 'PFIN',
    llm_provider: 'gemini',
    llm_model: '',
  }) as ProfileConfig

const renderLogin = () =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <App />
    </MemoryRouter>,
  )

describe('App login profile resolution', () => {
  beforeEach(() => {
    auth.supabaseAuthConfigured.mockReturnValue(true)
    auth.hasStoredSession.mockReturnValue(false)
    auth.getUserEmail.mockReturnValue(null)
    auth.ensureSession.mockResolvedValue(null)
    auth.fetchCurrentUser.mockResolvedValue({ id: 'u1', email: 'me@example.com' })
    auth.logout.mockResolvedValue(undefined)
    apiListMyProfiles.mockReset()
  })

  it('does not redirect to Settings while an owned profile is still loading', async () => {
    let resolveList: (value: unknown) => void = () => {}
    apiListMyProfiles.mockReturnValue(new Promise((resolve) => { resolveList = resolve }))

    renderLogin()
    fireEvent.click(await screen.findByRole('button', { name: 'Mock login' }))

    await waitFor(() => expect(apiListMyProfiles).toHaveBeenCalled())
    expect(screen.queryByText('settings-screen')).toBeNull()

    resolveList({
      status: 'ok',
      profiles: [profile('beta')],
      active_profile_slug: null,
    })

    expect(await screen.findByText('dashboard')).toBeTruthy()
    expect(profileApi.activeSlug()).toBe('beta')
  })

  it('opens the owned profile instead of adopting an unclaimed local profile', async () => {
    profileApi.add({ slug: 'chosen', token: 'secret-token' })
    profileApi.setPreferredActiveSlug('u1', 'chosen')
    apiListMyProfiles.mockResolvedValue({
      status: 'ok',
      profiles: [profile('default-profile')],
      active_profile_slug: null,
    })

    renderLogin()
    fireEvent.click(await screen.findByRole('button', { name: 'Mock login' }))

    expect(await screen.findByText('dashboard')).toBeTruthy()
    expect(profileApi.activeSlug()).toBe('default-profile')
    expect(screen.queryByText('settings-screen')).toBeNull()
    expect(profileApi.list().find((p) => p.slug === 'chosen')?.accountKey).toBeUndefined()
  })
})
