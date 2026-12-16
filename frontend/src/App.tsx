import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { MessageSquare } from 'lucide-react'
import TopStrip from './components/TopStrip'
import DsmModal from './features/dsm/DsmModal'
import DetailSidebar, { type DetailSelection } from './features/sprint-detail/DetailSidebar'
import AppRoutes from './app/routes'
import AppProviders from './app/providers'
import { SYNC_INTERVAL_SECONDS } from './app/config'
import { apiListMyProfiles, apiSyncNow, FEEDBACK_URL, profileApi } from './api'
import { subscribeLastSync, useSnapshotPolling } from './hooks/useSnapshot'
import { formatLastSync } from './utils/format'
import { ensureSession, fetchCurrentUser, getUserEmail, hasStoredSession, logout, supabaseAuthConfigured } from './auth/supabaseAuth'

/**
 * Pick the profile to use for the signed-in account. A stored profile stays
 * active when the server lists it as owned or it still has a local token;
 * otherwise adopt the first owned profile as a JWT-only credential.
 */
async function resolveOwnedProfile(): Promise<string | null> {
  const storedSlug = profileApi.activeSlug()
  const localCred = storedSlug ? profileApi.list().find((p) => p.slug === storedSlug) ?? null : null
  try {
    const { profiles } = await apiListMyProfiles()
    const owned = (profiles || [])
      .map((p: any) => p.slug)
      .filter((slug: unknown): slug is string => Boolean(slug))

    if (storedSlug && (owned.includes(storedSlug) || localCred?.token)) {
      if (owned.includes(storedSlug) && !localCred) {
        profileApi.add({ slug: storedSlug, token: '', label: storedSlug })
      }
      return storedSlug
    }

    if (owned.length > 0) {
      const first = owned[0]
      if (!profileApi.list().some((p) => p.slug === first)) {
        profileApi.add({ slug: first, token: '', label: first })
      }
      profileApi.setActiveSlug(first)
      return first
    }

    // No owned profiles: keep a legacy token-based profile if one is stored.
    if (localCred?.token) return storedSlug
    profileApi.setActiveSlug(null)
    return null
  } catch {
    // The ownership lookup is best-effort — fall back to the stored profile.
    return storedSlug
  }
}

export default function App() {
  const [activeProfile, setActiveProfile] = useState(() => profileApi.activeSlug())
  const [lastSync, setLastSync] = useState('Never')
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [syncIntervalSeconds] = useState(SYNC_INTERVAL_SECONDS)
  const [refreshKey, setRefreshKey] = useState(0)
  const [detail, setDetail] = useState<DetailSelection | null>(null)
  const [briefOpen, setBriefOpen] = useState(false)
  const [disclaimerDismissed, setDisclaimerDismissed] = useState(() => localStorage.getItem('srr_disclaimer_dismissed') === '1')
  const [userEmail, setUserEmail] = useState<string | null>(() => (hasStoredSession() ? getUserEmail() : null))
  const [isAuthed, setIsAuthed] = useState<boolean>(() => !supabaseAuthConfigured() || hasStoredSession())
  // Stay on a loading state until the signed-in account's profile is resolved,
  // so `/` cannot flash "no profile" before the server list returns.
  const [profileReady, setProfileReady] = useState<boolean>(
    () => !supabaseAuthConfigured() || !hasStoredSession(),
  )
  const location = useLocation()
  const navigate = useNavigate()
  const detailOpen = detail !== null && location.pathname === '/'
  const authRequired = supabaseAuthConfigured()
  // The landing page doubles as the guest home at `/`; auth pages carry their
  // own sticky header, so the dashboard chrome stays hidden there too.
  const isGuestHome = location.pathname === '/' && !isAuthed
  const immersivePage = isGuestHome || ['/welcome', '/login', '/register'].includes(location.pathname)
  // Single polling owner for the whole app (read-only consumers use useSnapshot()).
  const { offline } = useSnapshotPolling(syncIntervalSeconds, refreshKey, !immersivePage)

  useEffect(() => {
    if (!supabaseAuthConfigured()) return
    let cancelled = false
    void (async () => {
      // Refresh an expired token before deciding whether the user is signed in.
      const session = await ensureSession()
      if (cancelled) return
      if (!session) {
        setUserEmail(null)
        setIsAuthed(false)
        setProfileReady(true)
        return
      }
      const user = await fetchCurrentUser()
      if (cancelled) return
      if (user?.email) {
        setUserEmail(user.email)
        setIsAuthed(true)
        const slug = await resolveOwnedProfile()
        if (cancelled) return
        setActiveProfile(slug)
      } else {
        setUserEmail(null)
        setIsAuthed(false)
      }
      setProfileReady(true)
    })()
    return () => { cancelled = true }
  }, [])

  const dismissDisclaimer = () => { localStorage.setItem('srr_disclaimer_dismissed', '1'); setDisclaimerDismissed(true) }

  useEffect(() => {
    const unsubscribe = subscribeLastSync((value) => { if (value) setLastSync(formatLastSync(value)) })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!syncMessage) return
    const id = setTimeout(() => setSyncMessage(null), 4000)
    return () => clearTimeout(id)
  }, [syncMessage])

  const handleSelectProfile = (slug: string | null) => {
    profileApi.setActiveSlug(slug)
    setActiveProfile(slug)
    setRefreshKey((k) => k + 1)
  }

  const syncNow = async () => {
    setSyncing(true)
    try {
      const response = await apiSyncNow()
      setLastSync(formatLastSync(response.last_sync))
      setRefreshKey((k) => k + 1)
      setSyncMessage({ kind: 'ok', text: 'Sync completed!' })
    } catch (error) {
      console.error('Error syncing:', error)
      setSyncMessage({ kind: 'err', text: 'Sync failed. Check the profile configuration.' })
    } finally {
      setSyncing(false)
    }
  }

  const onAuthed = async (email: string) => {
    setUserEmail(email)
    setIsAuthed(true)
    setSyncMessage({ kind: 'ok', text: 'Logged in successfully.' })
    setRefreshKey((k) => k + 1)
    const slug = await resolveOwnedProfile()
    setActiveProfile(slug)
    setProfileReady(true)
  }

  const doLogout = async () => {
    await logout()
    setUserEmail(null)
    setIsAuthed(!supabaseAuthConfigured())
    setSyncMessage({ kind: 'ok', text: 'Logged out.' })
    navigate('/')
    setRefreshKey((k) => k + 1)
  }

  return (
    <div className={`app-container${detailOpen ? ' with-sidebar' : ''}${immersivePage ? ' app-container--immersive' : ''}`}>
      {!immersivePage && (
        <TopStrip
          lastSync={lastSync}
          syncing={syncing}
          offline={offline}
          onSyncNow={syncNow}
          activeProfile={activeProfile}
          userEmail={userEmail}
          authConfigured={supabaseAuthConfigured()}
          onLoginClick={() => navigate('/login')}
          onLogout={() => void doLogout()}
        />
      )}

      {!immersivePage && syncMessage && <div className={`form-message ${syncMessage.kind}`} role="status">{syncMessage.text}</div>}

      {!immersivePage && !disclaimerDismissed && (
        <div className="disclaimer-banner" role="note">
          <span>
            ⚠️ MVP demo — this app stores your sprint data on the server, and sends pseudonymized data (assignee names replaced with per-call pseudonyms, emails stripped) to third-party AI (Gemini/OpenRouter) only when you explicitly use an AI feature (Mitigate / Scan / Draft). Never in normal sync. Avoid connecting sensitive or production Jira workspaces.{' '}
            <a href="/privacy.html" target="_blank" rel="noreferrer">Learn more →</a>
          </span>
          <button type="button" className="disclaimer-dismiss" onClick={dismissDisclaimer} aria-label="Dismiss disclaimer">✕</button>
        </div>
      )}

      <AppProviders syncIntervalSeconds={syncIntervalSeconds} refreshKey={refreshKey}>
        <div className="app-body">
          <main className="app-main">
            {profileReady ? (
              <AppRoutes
                hasProfile={!!activeProfile}
                isAuthed={isAuthed}
                authRequired={authRequired}
                onSelectDetail={setDetail}
                onSelectProfile={handleSelectProfile}
                onAuthed={onAuthed}
                onOpenBrief={() => setBriefOpen(true)}
              />
            ) : (
              <div className="app-loading" role="status" aria-live="polite">
                <span className="app-loading-spinner" aria-hidden="true" />
                Loading your workspace…
              </div>
            )}
          </main>

          {detailOpen && (
            <>
              <div className="sidebar-backdrop" onClick={() => setDetail(null)} aria-hidden="true" />
              <DetailSidebar selection={detail} onClose={() => setDetail(null)} />
            </>
          )}
        </div>

        <DsmModal open={briefOpen} onClose={() => setBriefOpen(false)} />
      </AppProviders>

      {!immersivePage && (
        <footer className="app-footer">
          {FEEDBACK_URL && (
            <a href={FEEDBACK_URL} target="_blank" rel="noreferrer" className="footer-feedback" title="Please leave your valuable feedback here">
              <MessageSquare size={14} className="footer-feedback-icon" strokeWidth={2} />
              <span>Please leave your valuable feedback here.</span>
            </a>
          )}
        </footer>
      )}
    </div>
  )
}
