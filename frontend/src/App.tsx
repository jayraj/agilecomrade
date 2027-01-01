import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { MessageSquare } from 'lucide-react'
import TopStrip from './components/TopStrip'
import DsmModal from './features/dsm/DsmModal'
import DetailSidebar, { type DetailSelection } from './features/sprint-detail/DetailSidebar'
import ProfileChooser from './features/auth/ProfileChooser'
import AppRoutes from './app/routes'
import AppProviders from './app/providers'
import { SYNC_INTERVAL_SECONDS } from './app/config'
import { apiClaimProfile, apiErrorMessage, apiSetActiveProfile, apiSyncNow, FEEDBACK_URL, profileApi, type ProfileConfig } from './api'
import { resolveProfileForUser, rememberProfileChoice } from './auth/profileSelection'
import { subscribeLastSync, useSnapshotPolling } from './hooks/useSnapshot'
import { formatLastSync } from './utils/format'
import { ensureSession, fetchCurrentUser, getUserEmail, hasStoredSession, logout, supabaseAuthConfigured } from './auth/supabaseAuth'

export default function App() {
  const [activeProfile, setActiveProfile] = useState(() =>
    !supabaseAuthConfigured() || hasStoredSession() ? profileApi.activeSlug() : null,
  )
  const [ownedProfiles, setOwnedProfiles] = useState<ProfileConfig[]>([])
  const [claimableProfiles, setClaimableProfiles] = useState<ProfileConfig[]>([])
  const [choosingProfile, setChoosingProfile] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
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
        // No signed-in account: drop any profile left from an expired session
        // so the next login can never inherit another account's selection.
        profileApi.setActiveSlug(null)
        setActiveProfile(null)
        setOwnedProfiles([])
        setClaimableProfiles([])
        setChoosingProfile(false)
        setUserId(null)
        setUserEmail(null)
        setIsAuthed(false)
        setProfileReady(true)
        return
      }
      const user = await fetchCurrentUser()
      if (cancelled) return
      if (user?.email) {
        setUserEmail(user.email)
        const userKey = user.id || user.email
        setUserId(userKey)
        const resolution = await resolveProfileForUser(userKey)
        if (cancelled) return
        setOwnedProfiles(resolution.profiles)
        setClaimableProfiles(resolution.claimable)
        setActiveProfile(resolution.slug)
        setChoosingProfile(resolution.needsChoice)
        setIsAuthed(true)
      } else {
        profileApi.setActiveSlug(null)
        setActiveProfile(null)
        setOwnedProfiles([])
        setClaimableProfiles([])
        setChoosingProfile(false)
        setUserId(null)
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
    if (slug) {
      const userKey = userId || userEmail || ''
      rememberProfileChoice(userKey, slug)
      if (authRequired && isAuthed) {
        void apiSetActiveProfile(slug).catch(() => {
          /* server-side preference is best-effort; local choice still applies */
        })
      }
    } else {
      profileApi.setActiveSlug(null)
    }
    setActiveProfile(slug)
    setChoosingProfile(false)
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

  const handleClaimProfile = async (slug: string) => {
    const userKey = userId || userEmail || ''
    const cred = profileApi.list().find((p) => p.slug === slug)
    if (!userKey || !cred?.token) {
      setSyncMessage({ kind: 'err', text: 'This local profile can no longer be claimed. Sign in again and retry.' })
      return
    }
    try {
      await apiClaimProfile(slug, cred.token)
      profileApi.bind(slug, userKey)
      profileApi.setPreferredActiveSlug(userKey, slug)
      profileApi.setActiveSlug(slug)
      const resolution = await resolveProfileForUser(userKey)
      setOwnedProfiles(resolution.profiles)
      setClaimableProfiles(resolution.claimable)
      setActiveProfile(resolution.slug)
      setChoosingProfile(resolution.needsChoice)
      setRefreshKey((k) => k + 1)
      setSyncMessage({ kind: 'ok', text: `Profile '${slug}' is now linked to this account.` })
    } catch (error) {
      setSyncMessage({ kind: 'err', text: apiErrorMessage(error) })
    }
  }

  const onAuthed = async (email: string) => {
    // Resolve the account's profile before marking the user signed in. Otherwise
    // `/login` redirects to `/` while the profile list is still loading and the
    // app flashes Settings or a profile left over from the previous account.
    setChoosingProfile(false)
    setActiveProfile(null)
    setOwnedProfiles([])
    setClaimableProfiles([])
    try {
      const user = await fetchCurrentUser()
      const userKey = user?.id || user?.email || email
      const resolution = await resolveProfileForUser(userKey)
      setUserId(userKey)
      setUserEmail(user?.email || email)
      setOwnedProfiles(resolution.profiles)
      setClaimableProfiles(resolution.claimable)
      setActiveProfile(resolution.slug)
      setChoosingProfile(resolution.needsChoice)
      setIsAuthed(true)
      setSyncMessage({ kind: 'ok', text: 'Logged in successfully.' })
      setRefreshKey((k) => k + 1)
    } finally {
      setProfileReady(true)
    }
  }

  const doLogout = async () => {
    await logout()
    // Never keep an active profile across accounts, token-backed or not; the
    // next login restores its own account-scoped preference.
    profileApi.setActiveSlug(null)
    setActiveProfile(null)
    setUserEmail(null)
    setUserId(null)
    setOwnedProfiles([])
    setClaimableProfiles([])
    setChoosingProfile(false)
    setProfileReady(true)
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
          profiles={ownedProfiles}
          onSelectProfile={handleSelectProfile}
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
            {choosingProfile && isAuthed ? (
              <ProfileChooser
                profiles={ownedProfiles}
                claimableProfiles={claimableProfiles}
                email={userEmail}
                onSelect={handleSelectProfile}
                onClaim={(slug) => void handleClaimProfile(slug)}
                onLogout={() => void doLogout()}
              />
            ) : profileReady ? (
              <AppRoutes
                activeProfile={activeProfile}
                hasProfile={!!activeProfile}
                isAuthed={isAuthed}
                authRequired={authRequired}
                claimableProfiles={claimableProfiles}
                onClaimProfile={handleClaimProfile}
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
