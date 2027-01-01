import { apiListMyProfiles, profileApi, type ProfileConfig, type ProfileCred } from '../api'

export interface ProfileResolution {
  /** The profile to open, or null when the user must choose one. */
  slug: string | null
  /** All profiles available to the signed-in account (owned + local tokens). */
  profiles: ProfileConfig[]
  /** True when the account has several profiles and none was remembered. */
  needsChoice: boolean
}

function ensureLocalCredential(slug: string, userKey: string) {
  profileApi.bind(slug, userKey)
}

function activateOwnedProfile(slug: string, userKey: string) {
  ensureLocalCredential(slug, userKey)
  profileApi.setActiveSlug(slug)
}

/** Token credentials that can safely be used by this account. Unbound
 *  credentials come from pre-account browsers and are bound on first use. */
function tokenUsableBy(cred: ProfileCred | null | undefined, userKey: string): cred is ProfileCred {
  return Boolean(cred?.token && (!cred.accountKey || cred.accountKey === userKey))
}

function localProfile(cred: ProfileCred): ProfileConfig {
  return {
    slug: cred.slug,
    jira_cloud_url: '',
    jira_email: '',
    jira_projects: cred.label && cred.label !== cred.slug ? cred.label : '',
    llm_provider: '',
    llm_model: '',
  }
}

/**
 * Choose which profile to open for a signed-in account.
 *
 * Precedence:
 * 1. The active profile already stored in this browser (if still owned or backed
 *    by a local token that is not bound to another account).
 * 2. The profile remembered for this account locally (owned or a locally saved
 *    token profile), then the server-saved preference (owned only).
 * 3. The only owned profile.
 * 4. With several profiles and no remembered choice, stop and ask the user
 *    instead of silently loading an arbitrary (e.g. last-saved) row.
 * 5. Locally configured token-only profiles when the account owns nothing.
 */
export async function resolveProfileForUser(userKey: string): Promise<ProfileResolution> {
  const storedSlug = profileApi.activeSlug()
  const creds = profileApi.list()
  const localStored = storedSlug ? creds.find((p) => p.slug === storedSlug) ?? null : null

  let profiles: ProfileConfig[]
  let serverPreferred: string | null
  try {
    const data = await apiListMyProfiles()
    profiles = (data.profiles || []).filter(
      (p): p is ProfileConfig => Boolean(p && typeof p.slug === 'string' && p.slug),
    )
    serverPreferred = data.active_profile_slug || null
  } catch {
    // Ownership lookup failed. Never fall back to a local token that belongs
    // to a different signed-in account.
    if (localStored?.token && localStored.accountKey && localStored.accountKey !== userKey) {
      return { slug: null, profiles: [], needsChoice: false }
    }
    return { slug: storedSlug, profiles: [], needsChoice: false }
  }

  const owned = new Set(profiles.map((p) => p.slug))

  // 1. A profile owned by this account always wins, even if a local token exists.
  if (storedSlug && owned.has(storedSlug)) {
    ensureLocalCredential(storedSlug, userKey)
    profileApi.setPreferredActiveSlug(userKey, storedSlug)
    return { slug: storedSlug, profiles, needsChoice: false }
  }

  // A stored token profile is eligible when it is bound to this account, or is
  // an unbound legacy credential from before account ownership was recorded.
  if (storedSlug && localStored?.token && !localStored.accountKey) {
    profileApi.bind(storedSlug, userKey)
    profileApi.setPreferredActiveSlug(userKey, storedSlug)
    return { slug: storedSlug, profiles, needsChoice: false }
  }
  if (storedSlug && localStored?.token && localStored.accountKey === userKey) {
    return { slug: storedSlug, profiles, needsChoice: false }
  }

  // 2. Account-scoped local preference (owned profile or a profile token saved
  //    for this same account), then the server-saved preference (owned only).
  const localPreferred = profileApi.preferredActiveSlug(userKey)
  if (localPreferred && owned.has(localPreferred)) {
    activateOwnedProfile(localPreferred, userKey)
    profileApi.setPreferredActiveSlug(userKey, localPreferred)
    return { slug: localPreferred, profiles, needsChoice: false }
  }
  if (localPreferred) {
    const cred = creds.find((p) => p.slug === localPreferred)
    if (tokenUsableBy(cred, userKey)) {
      // A preferred key is scoped to this user key, so an unbound legacy token
      // remembered here can safely be attributed to this account now.
      ensureLocalCredential(localPreferred, userKey)
      profileApi.setActiveSlug(localPreferred)
      return { slug: localPreferred, profiles, needsChoice: false }
    }
  }
  if (serverPreferred && owned.has(serverPreferred)) {
    activateOwnedProfile(serverPreferred, userKey)
    profileApi.setPreferredActiveSlug(userKey, serverPreferred)
    return { slug: serverPreferred, profiles, needsChoice: false }
  }

  // 3. Only one owned profile: unambiguous.
  if (profiles.length === 1) {
    const only = profiles[0].slug
    activateOwnedProfile(only, userKey)
    profileApi.setPreferredActiveSlug(userKey, only)
    return { slug: only, profiles, needsChoice: false }
  }

  // 4. Several owned profiles and no remembered choice: ask the user instead of
  //    silently picking an arbitrary row (e.g. the last one saved).
  if (profiles.length > 1) {
    profileApi.setActiveSlug(null)
    return { slug: null, profiles, needsChoice: true }
  }

  // 5. The account owns no server profiles. Fall back to locally saved token
  //    profiles that are not bound to a different account.
  const localTokens = creds.filter(
    (cred) => Boolean(cred.slug && cred.token) && (!cred.accountKey || cred.accountKey === userKey),
  )
  if (localTokens.length === 1) {
    const only = localTokens[0]
    ensureLocalCredential(only.slug, userKey)
    profileApi.setActiveSlug(only.slug)
    profileApi.setPreferredActiveSlug(userKey, only.slug)
    return { slug: only.slug, profiles: [localProfile(only)], needsChoice: false }
  }
  if (localTokens.length > 1) {
    profileApi.setActiveSlug(null)
    return {
      slug: null,
      profiles: localTokens.map(localProfile),
      needsChoice: true,
    }
  }

  profileApi.setActiveSlug(null)
  return { slug: null, profiles: [], needsChoice: false }
}

/** Persist the user's explicit choice locally and mark it active immediately. */
export function rememberProfileChoice(userKey: string, slug: string) {
  ensureLocalCredential(slug, userKey)
  profileApi.setActiveSlug(slug)
  profileApi.setPreferredActiveSlug(userKey, slug)
}
