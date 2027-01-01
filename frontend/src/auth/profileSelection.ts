import { apiListMyProfiles, profileApi, type ProfileConfig, type ProfileCred } from '../api'

export interface ProfileResolution {
  /** The profile to open, or null when the user must choose/claim one. */
  slug: string | null
  /** Profiles available to this account (server-owned + bound local tokens). */
  profiles: ProfileConfig[]
  /** Legacy unowned local profiles the user can explicitly claim. */
  claimable: ProfileConfig[]
  /** True when the account has several profiles and none was remembered. */
  needsChoice: boolean
}

function ensureLocalCredential(slug: string, userKey: string) {
  profileApi.bind(slug, userKey)
}

function localProfile(cred: ProfileCred): ProfileConfig {
  return {
    slug: cred.slug,
    jira_cloud_url: '',
    jira_email: '',
    jira_projects: cred.label && cred.label !== cred.slug ? cred.label : '',
    llm_provider: '',
    llm_model: '',
    local_only: true,
  }
}

/**
 * Choose which profile to open for a signed-in account.
 *
 * Ownership is server-authoritative. Only profiles owned by this account, or
 * local token profiles explicitly bound to this account, are selectable:
 * 1. The active profile already stored in this browser (if selectable).
 * 2. The profile remembered for this account locally, then on the server.
 * 3. The only selectable profile.
 * 4. With several selectable profiles and no remembered choice, stop and ask
 *    the user instead of silently loading an arbitrary (e.g. last-saved) row.
 *
 * Unbound legacy local profiles are NOT adopted automatically; they are
 * returned in `claimable` so the user can explicitly claim them. Demo accounts
 * ignore local browser credentials entirely and only resolve owned profiles.
 */
export async function resolveProfileForUser(userKey: string): Promise<ProfileResolution> {
  const storedSlug = profileApi.activeSlug()
  const creds = profileApi.list()
  const localStored = storedSlug ? creds.find((p) => p.slug === storedSlug) ?? null : null

  let profiles: ProfileConfig[]
  let serverPreferred: string | null
  let isDemo = false
  try {
    const data = await apiListMyProfiles()
    profiles = (data.profiles || []).filter(
      (p): p is ProfileConfig => Boolean(p && typeof p.slug === 'string' && p.slug),
    )
    serverPreferred = data.active_profile_slug || null
    isDemo = Boolean(data.user?.is_demo)
  } catch {
    // Ownership lookup failed. Never fall back to a local token that belongs
    // to a different signed-in account.
    if (localStored?.token && localStored.accountKey && localStored.accountKey !== userKey) {
      return { slug: null, profiles: [], claimable: [], needsChoice: false }
    }
    return { slug: storedSlug, profiles: [], claimable: [], needsChoice: false }
  }

  const owned = new Set(profiles.map((p) => p.slug))

  // Demo users only ever see profiles explicitly owned by the demo account.
  const boundLocal = isDemo
    ? []
    : creds
        .filter((cred) => Boolean(cred.slug && cred.token) && cred.accountKey === userKey && !owned.has(cred.slug))
        .map(localProfile)
  const claimable = isDemo
    ? []
    : creds
        .filter((cred) => Boolean(cred.slug && cred.token) && !cred.accountKey && !owned.has(cred.slug))
        .map(localProfile)

  const selectable = [...profiles, ...boundLocal]
  const selectableSlugs = new Set(selectable.map((p) => p.slug))

  const activate = (slug: string) => {
    if (owned.has(slug)) ensureLocalCredential(slug, userKey)
    profileApi.setActiveSlug(slug)
    profileApi.setPreferredActiveSlug(userKey, slug)
  }

  // 1. Currently stored active profile, if it is still available to this account.
  if (storedSlug && selectableSlugs.has(storedSlug)) {
    activate(storedSlug)
    return { slug: storedSlug, profiles: selectable, claimable, needsChoice: false }
  }

  // 2. Account-scoped local preference, then the server-saved preference.
  const localPreferred = profileApi.preferredActiveSlug(userKey)
  if (localPreferred && selectableSlugs.has(localPreferred)) {
    activate(localPreferred)
    return { slug: localPreferred, profiles: selectable, claimable, needsChoice: false }
  }
  if (serverPreferred && owned.has(serverPreferred)) {
    activate(serverPreferred)
    return { slug: serverPreferred, profiles: selectable, claimable, needsChoice: false }
  }

  // 3. A single selectable profile is unambiguous.
  if (selectable.length === 1) {
    const only = selectable[0].slug
    activate(only)
    return { slug: only, profiles: selectable, claimable, needsChoice: false }
  }

  // 4. Several profiles and no remembered choice: ask the user.
  if (selectable.length > 1) {
    profileApi.setActiveSlug(null)
    return { slug: null, profiles: selectable, claimable, needsChoice: true }
  }

  // 5. No selectable profile. Unbound local credentials are surfaced as
  //    explicit claim candidates (not loaded silently); Settings handles them.
  profileApi.setActiveSlug(null)
  return { slug: null, profiles: [], claimable, needsChoice: false }
}

/** Persist the user's explicit choice locally and mark it active immediately. */
export function rememberProfileChoice(userKey: string, slug: string) {
  ensureLocalCredential(slug, userKey)
  profileApi.setActiveSlug(slug)
  profileApi.setPreferredActiveSlug(userKey, slug)
}
