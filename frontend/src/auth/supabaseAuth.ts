export interface SupaUser { id?: string; email?: string; user_metadata?: Record<string, any> }
export interface SupaSession {
  access_token: string
  refresh_token?: string
  expires_at?: number
  user?: SupaUser
}

export type OtpPurpose = 'login' | 'register' | 'reset'

interface PendingAuth { email: string; session?: SupaSession }

const SESSION_KEY = 'srr_supabase_session'
const PENDING_KEY = 'srr_supabase_pending'

/** Refresh the access token this long before it actually expires. */
const EXPIRY_SKEW_MS = 30_000

const base = () => (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '')
const anon = () => import.meta.env.VITE_SUPABASE_ANON_KEY || ''

export const supabaseAuthConfigured = () => Boolean(base() && anon())

/** Backend origin for the app-owned OTP endpoints (same-origin in production). */
const apiOrigin = () => {
  const raw = (import.meta.env.VITE_API_BASE || '').trim().replace(/\/+$/, '')
  if (!raw) return import.meta.env.DEV ? 'http://127.0.0.1:5002' : ''
  // VITE_API_BASE may already include the /api prefix used by the axios client.
  return raw.endsWith('/api') ? raw.slice(0, -4) : raw
}

/** Error carrying the HTTP status so the UI can treat 429 (cooldown) specially. */
export class AuthApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'AuthApiError'
    this.status = status
  }
}

async function appFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${apiOrigin()}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    })
  } catch {
    throw new Error('The server is unreachable. Check your connection and try again.')
  }
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const detail = data && (data.error || data.msg || data.message || (typeof data.detail === 'string' ? data.detail : ''))
    throw new AuthApiError(detail ? String(detail) : `Request failed (${res.status})`, res.status)
  }
  return data as T
}

async function supaFetch(path: string, init: RequestInit = {}) {
  let res: Response
  try {
    res = await fetch(`${base()}${path}`, {
      ...init,
      headers: {
        apikey: anon(),
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    })
  } catch {
    throw new Error('Auth server is unreachable. Check your connection and try again.')
  }
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const msg = (data && (data.msg || data.error_description || data.error || data.message)) || `Auth failed (${res.status})`
    throw new AuthApiError(String(msg), res.status)
  }
  return data
}

export function getSession(): SupaSession | null {
  try { const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null } catch { return null }
}
export function setSession(session: SupaSession | null) {
  if (!session) localStorage.removeItem(SESSION_KEY)
  else localStorage.setItem(SESSION_KEY, JSON.stringify(session))
}
/**
 * Password grant result held in sessionStorage until the emailed code is
 * verified. Nothing is promoted to the persistent session before that.
 */
export function getPending(): PendingAuth | null {
  try { const raw = sessionStorage.getItem(PENDING_KEY); return raw ? JSON.parse(raw) : null } catch { return null }
}
export function setPending(v: PendingAuth | null) {
  if (!v) sessionStorage.removeItem(PENDING_KEY); else sessionStorage.setItem(PENDING_KEY, JSON.stringify(v))
}

export function getAccessToken(): string | null { return getSession()?.access_token || null }
export function getUserEmail(): string | null { return getSession()?.user?.email || null }
/** True when a verified session is stored (the token may still need a refresh). */
export function isOtpVerified(): boolean { return Boolean(getSession()?.access_token) }
/** True when any session material exists, so boot can try to restore it. */
export function hasStoredSession(): boolean {
  const session = getSession()
  return Boolean(session?.access_token || session?.refresh_token)
}

const isFresh = (session: SupaSession | null) =>
  Boolean(session?.access_token) &&
  (!session?.expires_at || session.expires_at * 1000 > Date.now() + EXPIRY_SKEW_MS)

function toSession(data: any, previous?: SupaSession | null): SupaSession {
  const session: SupaSession = {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? previous?.refresh_token,
    expires_at: data.expires_at,
    user: data.user
      ? { id: data.user.id, email: data.user.email, user_metadata: data.user.user_metadata }
      : previous?.user,
  }
  if (!session.access_token) throw new Error('Login failed: no access token returned.')
  return session
}

let refreshing: Promise<SupaSession | null> | null = null

/**
 * Return a usable session, refreshing the access token when it is missing or
 * close to expiry. Invalidates the local session when the refresh is rejected.
 */
export async function ensureSession(force = false): Promise<SupaSession | null> {
  const current = getSession()
  if (!current?.access_token && !current?.refresh_token) return null
  if (!force && isFresh(current)) return current
  if (!current?.refresh_token) { setSession(null); return null }

  if (!refreshing) {
    refreshing = (async () => {
      try {
        const data = await supaFetch('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          body: JSON.stringify({ refresh_token: current.refresh_token }),
        })
        const next = toSession(data, current)
        setSession(next)
        return next
      } catch {
        setSession(null)
        return null
      } finally {
        refreshing = null
      }
    })()
  }
  return refreshing
}

// --------------------------------------------------------------------------- //
// Password step (Supabase Auth keeps hashing + session issuance)
// --------------------------------------------------------------------------- //
export async function signInWithPassword(email: string, password: string) {
  if (!supabaseAuthConfigured()) throw new Error('Supabase Auth is not configured (missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).')
  const data = await supaFetch('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
  const session = toSession(data)
  // Do NOT persist the session yet — the email code must be verified first.
  setPending({ email: session.user?.email || email, session })
  return { email: session.user?.email || email }
}

// --------------------------------------------------------------------------- //
// App-owned OTP (generated + delivered by the backend through Brevo)
// --------------------------------------------------------------------------- //
export async function sendOtp(email: string, purpose: OtpPurpose) {
  await appFetch<{ status: string }>('/api/auth/otp/send', {
    method: 'POST',
    body: JSON.stringify({ email, purpose }),
  })
}

export async function verifyOtp(email: string, code: string, purpose: OtpPurpose): Promise<string> {
  const data = await appFetch<{ status: string; ticket: string }>('/api/auth/otp/verify', {
    method: 'POST',
    body: JSON.stringify({ email, code, purpose }),
  })
  if (!data?.ticket) throw new Error('Verification failed. Request a new code.')
  return data.ticket
}

export async function completeRegistration(ticket: string, password: string, name?: string) {
  await appFetch<{ status: string }>('/api/auth/register/complete', {
    method: 'POST',
    body: JSON.stringify({ ticket, password, name: name || undefined }),
  })
}

export async function completePasswordReset(ticket: string, newPassword: string) {
  await appFetch<{ status: string }>('/api/auth/reset/complete', {
    method: 'POST',
    body: JSON.stringify({ ticket, new_password: newPassword }),
  })
}

/** Verify the login code and promote the held password session. */
export async function verifyEmailOtp(email: string, code: string): Promise<SupaSession> {
  await verifyOtp(email, code, 'login')
  const pending = getPending()
  if (!pending?.session) throw new Error('Your password session expired. Please log in again.')
  if (pending.email && pending.email.toLowerCase() !== email.trim().toLowerCase()) {
    throw new Error('That code belongs to a different email. Please log in again.')
  }
  setSession(pending.session)
  setPending(null)
  return pending.session
}

/** Register: code verified -> account created -> password sign-in. */
export async function registerAndSignIn(email: string, password: string, code: string, name?: string): Promise<SupaSession> {
  const ticket = await verifyOtp(email, code, 'register')
  await completeRegistration(ticket, password, name)
  let data: any
  try {
    data = await supaFetch('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
  } catch (e) {
    // The account exists now; make the next step obvious instead of leaving a
    // confusing Supabase error on screen.
    const msg = e instanceof Error ? e.message : ''
    throw new Error(
      msg && /confirm/i.test(msg)
        ? 'Your account was created, but the email still needs confirming. Try logging in — you will get a fresh code.'
        : 'Your account was created, but automatic sign-in failed. Please log in with your new password.',
    )
  }
  const session = toSession(data)
  setSession(session)
  setPending(null)
  return session
}

/** Forgot password: code verified -> password replaced -> signed in. */
export async function verifyRecoveryOtpAndResetPassword(email: string, code: string, newPassword: string): Promise<SupaSession> {
  const ticket = await verifyOtp(email, code, 'reset')
  await completePasswordReset(ticket, newPassword)
  const data = await supaFetch('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email, password: newPassword }),
  })
  const session = toSession(data)
  setSession(session)
  setPending(null)
  return session
}

export async function sendPasswordResetOtp(email: string) {
  await sendOtp(email, 'reset')
}

/**
 * "Try demo" login: the backend signs into a pre-provisioned demo user and
 * returns a normal Supabase session. Bypasses OTP for that demo account only.
 */
export async function demoLogin(): Promise<SupaSession> {
  const data = await appFetch<{ status: string; session: SupaSession }>('/api/auth/demo-login', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  const session = toSession(data?.session)
  setSession(session)
  setPending(null)
  return session
}

export async function logout() {
  const token = getAccessToken()
  setSession(null)
  setPending(null)
  if (token && supabaseAuthConfigured()) {
    try { await fetch(`${base()}/auth/v1/logout`, { method: 'POST', headers: { apikey: anon(), Authorization: `Bearer ${token}` } }) } catch { /* local logout is enough */ }
  }
}

export async function fetchCurrentUser() {
  if (!supabaseAuthConfigured()) return null
  let session = await ensureSession()
  if (!session) return null

  const readUser = async (token: string) =>
    fetch(`${base()}/auth/v1/user`, { headers: { apikey: anon(), Authorization: `Bearer ${token}` } })

  let res = await readUser(session.access_token)
  if (res.status === 401) {
    session = await ensureSession(true)
    if (!session) return null
    res = await readUser(session.access_token)
  }
  if (!res.ok) return null
  const data = await res.json()
  const latest = getSession()
  if (latest) {
    latest.user = { id: data.id, email: data.email, user_metadata: data.user_metadata }
    setSession(latest)
  }
  return { id: data.id as string, email: data.email as string }
}
