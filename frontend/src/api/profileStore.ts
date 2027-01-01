export interface ProfileCred {
  slug: string
  token: string
  label?: string
  /** Supabase account this local credential belongs to (blocks cross-account reuse). */
  accountKey?: string
}

const PROFILES_KEY = 'srr2_profiles'
const ACTIVE_KEY = 'srr2_active_profile'
const PREFERRED_PREFIX = 'srr2_preferred_profile:'

export const profileApi = {
  list(): ProfileCred[] {
    try {
      const raw = localStorage.getItem(PROFILES_KEY)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  },

  save(list: ProfileCred[]) {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(list))
  },

  activeSlug(): string | null {
    return localStorage.getItem(ACTIVE_KEY)
  },

  setActiveSlug(slug: string | null) {
    if (slug) {
      localStorage.setItem(ACTIVE_KEY, slug)
    } else {
      localStorage.removeItem(ACTIVE_KEY)
    }
  },

  /** Last profile the signed-in account chose (scoped per Supabase user id). */
  preferredActiveSlug(userKey: string | null | undefined): string | null {
    const key = (userKey || '').trim()
    if (!key) return null
    try {
      return localStorage.getItem(`${PREFERRED_PREFIX}${key}`)
    } catch {
      return null
    }
  },

  setPreferredActiveSlug(userKey: string | null | undefined, slug: string | null) {
    const key = (userKey || '').trim()
    if (!key) return
    try {
      if (slug) {
        localStorage.setItem(`${PREFERRED_PREFIX}${key}`, slug)
      } else {
        localStorage.removeItem(`${PREFERRED_PREFIX}${key}`)
      }
    } catch {
      /* storage unavailable — selection still works for this session */
    }
  },

  active(): ProfileCred | null {
    const slug = this.activeSlug()
    if (!slug) return null
    return this.list().find((p) => p.slug === slug) || { slug, token: '' }
  },

  add(cred: ProfileCred): boolean {
    const existing = this.list().find((p) => p.slug === cred.slug)
    // A local credential bound to another account is never silently reused or
    // re-assigned by this account.
    if (existing?.accountKey && cred.accountKey && existing.accountKey !== cred.accountKey) {
      return false
    }
    const next =
      existing?.accountKey && cred.accountKey === undefined
        ? { ...cred, accountKey: existing.accountKey }
        : cred
    const list = this.list().filter((p) => p.slug !== cred.slug)
    list.push(next)
    this.save(list)
    return true
  },

  /** Associate a local credential with an account (preserving any stored token).
   *  Refuses to move a credential already bound to a different account. */
  bind(slug: string, accountKey: string | null | undefined): boolean {
    const key = (accountKey || '').trim()
    if (!slug || !key) return false
    const list = this.list()
    const index = list.findIndex((p) => p.slug === slug)
    if (index >= 0) {
      if (list[index].accountKey === key) return true
      if (list[index].accountKey) return false
      const next = list.slice()
      next[index] = { ...list[index], accountKey: key }
      this.save(next)
      return true
    }
    return this.add({ slug, token: '', label: slug, accountKey: key })
  },

  remove(slug: string) {
    this.save(this.list().filter((p) => p.slug !== slug))
    if (this.activeSlug() === slug) {
      this.setActiveSlug(null)
    }
  },

  generateToken(): string {
    const c: Crypto | undefined = globalThis.crypto
    if (c && typeof c.randomUUID === 'function') {
      return c.randomUUID()
    }
    if (c) {
      const bytes = new Uint8Array(16)
      c.getRandomValues(bytes)
      return 'srr-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    }
    throw new Error('Secure random number generation is not available in this browser.')
  },
}