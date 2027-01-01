import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProfileConfig } from '../api'

const { apiListMyProfiles } = vi.hoisted(() => ({
  apiListMyProfiles: vi.fn(),
}))

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return { ...actual, apiListMyProfiles }
})

import { profileApi } from '../api'
import { rememberProfileChoice, resolveProfileForUser } from './profileSelection'

const profile = (slug: string) =>
  ({
    slug,
    jira_cloud_url: 'https://acme.atlassian.net',
    jira_email: 'jira@example.com',
    jira_projects: 'PFIN',
    llm_provider: 'gemini',
    llm_model: '',
  }) as ProfileConfig

const listed = (slugs: string[], active_profile_slug: string | null = null) => ({
  status: 'ok',
  profiles: slugs.map(profile),
  active_profile_slug,
})

describe('resolveProfileForUser', () => {
  beforeEach(() => {
    apiListMyProfiles.mockReset()
  })

  it('keeps a stored profile that is still owned and remembers it for the account', async () => {
    profileApi.setActiveSlug('beta')
    apiListMyProfiles.mockResolvedValue(listed(['alpha', 'beta']))

    const res = await resolveProfileForUser('user-1')

    expect(res).toMatchObject({ slug: 'beta', needsChoice: false })
    expect(profileApi.preferredActiveSlug('user-1')).toBe('beta')
    expect(profileApi.list().some((p) => p.slug === 'beta')).toBe(true)
  })

  it('restores the account-scoped preferred profile on a fresh browser', async () => {
    profileApi.setPreferredActiveSlug('user-1', 'gamma')
    apiListMyProfiles.mockResolvedValue(listed(['alpha', 'beta', 'gamma']))

    const res = await resolveProfileForUser('user-1')

    expect(res.slug).toBe('gamma')
    expect(profileApi.activeSlug()).toBe('gamma')
  })

  it('restores the server-saved preference across devices', async () => {
    apiListMyProfiles.mockResolvedValue(listed(['alpha', 'beta'], 'beta'))

    const res = await resolveProfileForUser('user-1')

    expect(res.slug).toBe('beta')
    expect(profileApi.activeSlug()).toBe('beta')
  })

  it('asks the user to choose instead of auto-loading an arbitrary profile', async () => {
    profileApi.setActiveSlug('stale')
    apiListMyProfiles.mockResolvedValue(listed(['alpha', 'beta', 'gamma']))

    const res = await resolveProfileForUser('user-1')

    expect(res.needsChoice).toBe(true)
    expect(res.slug).toBeNull()
    expect(res.profiles.map((p) => p.slug)).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('auto-selects when the account owns exactly one profile', async () => {
    apiListMyProfiles.mockResolvedValue(listed(['solo']))

    const res = await resolveProfileForUser('user-1')

    expect(res).toMatchObject({ slug: 'solo', needsChoice: false })
    expect(profileApi.activeSlug()).toBe('solo')
  })

  it('does not activate a stored legacy token profile until the user claims it', async () => {
    profileApi.add({ slug: 'legacy', token: 'secret-token' })
    profileApi.setActiveSlug('legacy')
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-1')

    expect(res).toMatchObject({ slug: null, needsChoice: false })
    expect(res.claimable.map((p) => p.slug)).toEqual(['legacy'])
    expect(profileApi.activeSlug()).toBeNull()
    expect(profileApi.list().find((p) => p.slug === 'legacy')?.accountKey).toBeUndefined()
  })

  it('falls back to the stored active profile when the lookup fails', async () => {
    profileApi.setActiveSlug('alpha')
    apiListMyProfiles.mockRejectedValue(new Error('offline'))

    const res = await resolveProfileForUser('user-1')

    expect(res).toMatchObject({ slug: 'alpha', needsChoice: false })
  })

  it('never loads a previous account token profile when another user logs in', async () => {
    profileApi.add({ slug: 'alpha', token: 'user-a-secret', accountKey: 'user-a' })
    profileApi.setActiveSlug('alpha')
    profileApi.setPreferredActiveSlug('user-a', 'alpha')
    apiListMyProfiles.mockResolvedValue(listed(['beta']))

    const res = await resolveProfileForUser('user-b')

    expect(res).toMatchObject({ slug: 'beta', needsChoice: false })
    expect(profileApi.activeSlug()).toBe('beta')
  })

  it('returns no profile instead of another account token profile when the user owns none', async () => {
    profileApi.add({ slug: 'alpha', token: 'user-a-secret', accountKey: 'user-a' })
    profileApi.setActiveSlug('alpha')
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-b')

    expect(res).toMatchObject({ slug: null, needsChoice: false })
    expect(profileApi.activeSlug()).toBeNull()
  })

  it('restores a token profile bound to the same account after active slug is cleared', async () => {
    profileApi.add({ slug: 'legacy', token: 'secret-token', accountKey: 'user-1' })
    profileApi.setPreferredActiveSlug('user-1', 'legacy')
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-1')

    expect(res).toMatchObject({ slug: 'legacy', needsChoice: false })
    expect(profileApi.activeSlug()).toBe('legacy')
  })

  it('does not auto-adopt an unbound legacy profile over an owned profile', async () => {
    profileApi.add({ slug: 'chosen', token: 'secret-token' })
    profileApi.setPreferredActiveSlug('user-1', 'chosen')
    apiListMyProfiles.mockResolvedValue(listed(['default-profile']))

    const res = await resolveProfileForUser('user-1')

    expect(res).toMatchObject({ slug: 'default-profile', needsChoice: false })
    expect(res.profiles.map((p) => p.slug)).toEqual(['default-profile'])
    expect(res.claimable.map((p) => p.slug)).toEqual(['chosen'])
    expect(profileApi.activeSlug()).toBe('default-profile')
    expect(profileApi.list().find((p) => p.slug === 'chosen')?.accountKey).toBeUndefined()
  })

  it('does not auto-adopt a single unbound local profile; lists it as claimable', async () => {
    profileApi.add({ slug: 'legacy', token: 'secret-token' })
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-1')

    expect(res).toMatchObject({ slug: null, needsChoice: false })
    expect(res.profiles).toEqual([])
    expect(res.claimable.map((p) => p.slug)).toEqual(['legacy'])
    expect(profileApi.activeSlug()).toBeNull()
    expect(profileApi.preferredActiveSlug('user-1')).toBeNull()
    expect(profileApi.list().find((p) => p.slug === 'legacy')?.accountKey).toBeUndefined()
  })

  it('lists several unbound local profiles as claimable without picking one', async () => {
    profileApi.add({ slug: 'alpha', token: 'token-a' })
    profileApi.add({ slug: 'beta', token: 'token-b' })
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-1')

    expect(res.needsChoice).toBe(false)
    expect(res.slug).toBeNull()
    expect(res.profiles).toEqual([])
    expect(res.claimable.map((p) => p.slug)).toEqual(['alpha', 'beta'])
    expect(profileApi.activeSlug()).toBeNull()
  })

  it('asks the user to choose between several local profiles bound to this account', async () => {
    profileApi.add({ slug: 'alpha', token: 'token-a', accountKey: 'user-1' })
    profileApi.add({ slug: 'beta', token: 'token-b', accountKey: 'user-1' })
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-1')

    expect(res.needsChoice).toBe(true)
    expect(res.slug).toBeNull()
    expect(res.profiles.map((p) => p.slug)).toEqual(['alpha', 'beta'])
    expect(profileApi.activeSlug()).toBeNull()
  })

  it('shows created token profiles as claimable to other accounts after logout', async () => {
    profileApi.add({ slug: 'legacy', token: 'secret-token' })
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-2')

    expect(res).toMatchObject({ slug: null, needsChoice: false })
    expect(res.claimable.map((p) => p.slug)).toEqual(['legacy'])
    expect(profileApi.list().find((p) => p.slug === 'legacy')?.accountKey).toBeUndefined()
  })

  it('never adopts local browser profiles for the demo account', async () => {
    profileApi.add({ slug: 'xxx', token: 'secret-token', accountKey: 'demo-user' })
    profileApi.add({ slug: 'loose', token: 'other-token' })
    apiListMyProfiles.mockResolvedValue({
      ...listed(['demo']),
      user: { id: 'demo-user', email: 'demouser@demo.com', is_demo: true },
    })

    const res = await resolveProfileForUser('demo-user')

    expect(res).toMatchObject({ slug: 'demo', needsChoice: false })
    expect(res.profiles.map((p) => p.slug)).toEqual(['demo'])
    expect(res.claimable).toEqual([])
  })

  it('ignores local token profiles bound to a different account', async () => {
    profileApi.add({ slug: 'other', token: 'user-a-secret', accountKey: 'user-a' })
    apiListMyProfiles.mockResolvedValue(listed([]))

    const res = await resolveProfileForUser('user-b')

    expect(res).toMatchObject({ slug: null, needsChoice: false })
    expect(res.profiles).toEqual([])
  })

  it('does not restore a different account token profile when the ownership lookup fails', async () => {
    profileApi.add({ slug: 'alpha', token: 'user-a-secret', accountKey: 'user-a' })
    profileApi.setActiveSlug('alpha')
    apiListMyProfiles.mockRejectedValue(new Error('offline'))

    const res = await resolveProfileForUser('user-b')

    expect(res).toMatchObject({ slug: null, needsChoice: false })
  })
})

describe('rememberProfileChoice', () => {
  it('updates active and account-scoped preferred slugs and binds token creds', () => {
    profileApi.add({ slug: 'beta', token: 'secret' })
    rememberProfileChoice('user-1', 'beta')
    expect(profileApi.activeSlug()).toBe('beta')
    expect(profileApi.preferredActiveSlug('user-1')).toBe('beta')
    expect(profileApi.preferredActiveSlug('user-2')).toBeNull()
    expect(profileApi.list().find((p) => p.slug === 'beta')?.accountKey).toBe('user-1')
  })
})

describe('profileApi account binding', () => {
  it('never overwrites a credential bound to another account', () => {
    profileApi.add({ slug: 'xxx', token: 'token', accountKey: 'account-a' })

    expect(profileApi.bind('xxx', 'account-b')).toBe(false)
    expect(profileApi.add({ slug: 'xxx', token: 'new-token', accountKey: 'account-b' })).toBe(false)
    expect(profileApi.list().find((p) => p.slug === 'xxx')).toMatchObject({
      token: 'token',
      accountKey: 'account-a',
    })
  })
})
