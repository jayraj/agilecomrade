import { apiListMyProfiles, profileApi, type ProfileConfig } from '../api'

export interface ProfileResolution {
  /** The profile to open, or null when the user must choose one. */
  slug: string | null
  /** All profiles owned by the signed-in account (empty for token-only). */
  profiles: ProfileConfig[]
  /** True when the account owns several profiles and none was remembered. */
  needsChoice: boolean
}

function ensureLocalCredential(slug: string) {
  if (!profileApi.list().some((p) => p.slug === slug)) {
    profileApi.add({ slug, token: '', label: slug })
  }
}

function activateOwnedProfile(slug: string) {
  ensureLocalCredential(slug)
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

  if (storedSlug && (owned.has(storedSlug) || localStored?.token)) {
    if (owned.has(storedSlug)) {
      ensureLocalCredential(storedSlug)
      profileApi.setPreferredActiveSlug(userKey, storedSlug)
    }
    return { slug: storedSlug, profiles, needsChoice: false }
  }

  for (const candidate of [profileApi.preferredActiveSlug(userKey), serverPreferred]) {
    if (candidate && owned.has(candidate)) {
      activateOwnedProfile(candidate)
      profileApi.setPreferredActiveSlug(userKey, candidate)
      return { slug: candidate, profiles, needsChoice: false }
    }
  }

  if (profiles.length === 1) {
    const only = profiles[0].slug
    activateOwnedProfile(only)
    profileApi.setPreferredActiveSlug(userKey, only)
    return { slug: only, profiles, needsChoice: false }
  }

  if (profiles.length > 1) {
    // Don't leave a stale active slug from another account visible while choosing.
    if (storedSlug && !localStored?.token) profileApi.setActiveSlug(null)
    return { slug: null, profiles, needsChoice: true }
  }

  if (localStored?.token) {
    return { slug: storedSlug, profiles: [], needsChoice: false }
  }

  profileApi.setActiveSlug(null)
  return { slug: null, profiles: [], needsChoice: false }
}

/** Persist the user's explicit choice locally and mark it active immediately. */
export function rememberProfileChoice(userKey: string, slug: string) {
  ensureLocalCredential(slug)
  profileApi.setActiveSlug(slug)
  profileApi.setPreferredActiveSlug(userKey, slug)
}
