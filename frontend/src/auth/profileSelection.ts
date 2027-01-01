import { apiListMyProfiles, profileApi, type ProfileConfig } from '../api'

export interface ProfileResolution {
  /** The profile to open, or null when the user must choose one. */
  slug: string | null
  /** All profiles owned by the signed-in account (empty for token-only). */
  profiles: ProfileConfig[]
  /** True when the account owns several profiles and none was remembered. */
  needsChoice: boolean
}

function ensureLocalCredential(slug: string, userKey: string) {
  profileApi.bind(slug, userKey)
}

function activateOwnedProfile(slug: string, userKey: string) {
  ensureLocalCredential(slug, userKey)
  profileApi.setActiveSlug(slug)
}

/**
 * Choose which profile to open for a signed-in account.
 *
 * Precedence:
 * 1. The active profile already stored in this browser (if still owned or backed
 *    by a local token).
 * 2. The profile remembered for this account locally, then on the server.
 * 3. The only owned profile.
 * 4. With several owned profiles and no remembered choice, stop and ask the
 *    user instead of silently loading an arbitrary (e.g. last-saved) row.
 * 5. A legacy token-only profile when the account owns nothing.
 */
export async function resolveProfileForUser(userKey: string): Promise<ProfileResolution> {
  const storedSlug = profileApi.activeSlug()
  const localStored = storedSlug ? profileApi.list().find((p) => p.slug === storedSlug) ?? null : null

  let profiles: ProfileConfig[]
  let serverPreferred: string | null
  try {
    const data = await apiListMyProfiles()
    profiles = (data.profiles || []).filter(
      (p): p is ProfileConfig => Boolean(p && typeof p.slug === 'string' && p.slug),
    )
    serverPreferred = data.active_profile_slug || null
  } catch {
    // Ownership lookup is best-effort — fall back to whatever this browser has.
    return { slug: storedSlug, profiles: [], needsChoice: false }
  }

  const owned = new Set(profiles.map((p) => p.slug))

  // 1. A profile owned by this account always wins, even if a local token exists.
  if (storedSlug && owned.has(storedSlug)) {
    ensureLocalCredential(storedSlug, userKey)
    profileApi.setPreferredActiveSlug(userKey, storedSlug)
    return { slug: storedSlug, profiles, needsChoice: false }
  }

  // Token-backed profiles are only eligible for the account they are bound to.
  if (storedSlug && localStored?.token && localStored.accountKey === userKey) {
    return { slug: storedSlug, profiles, needsChoice: false }
  }

  // One-time legacy migration: an unbound token profile may only be adopted
  // when the account owns no profiles at all, then it is bound to this account.
  if (
    storedSlug &&
    localStored?.token &&
    !localStored.accountKey &&
    profiles.length === 0
  ) {
    profileApi.bind(storedSlug, userKey)
    profileApi.setPreferredActiveSlug(userKey, storedSlug)
    return { slug: storedSlug, profiles, needsChoice: false }
  }

  // 2. Account-scoped local preference (owned profile or a profile token bound
  //    to this same account), then the server-saved preference (owned only).
  const localPreferred = profileApi.preferredActiveSlug(userKey)
  if (localPreferred && owned.has(localPreferred)) {
    activateOwnedProfile(localPreferred, userKey)
    profileApi.setPreferredActiveSlug(userKey, localPreferred)
    return { slug: localPreferred, profiles, needsChoice: false }
  }
  if (localPreferred) {
    const cred = profileApi.list().find((p) => p.slug === localPreferred)
    if (cred?.token && cred.accountKey === userKey) {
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

  profileApi.setActiveSlug(null)
  return { slug: null, profiles: [], needsChoice: false }
}

/** Persist the user's explicit choice locally and mark it active immediately. */
export function rememberProfileChoice(userKey: string, slug: string) {
  ensureLocalCredential(slug, userKey)
  profileApi.setActiveSlug(slug)
  profileApi.setPreferredActiveSlug(userKey, slug)
}
