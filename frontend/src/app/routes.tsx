import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom'
import DashboardHome from '../features/dashboard/DashboardHome'
import SprintDetailPanel from '../features/sprint-detail/SprintDetailPanel'
import Settings from '../features/settings/Settings'
import RiskRegister from '../features/risk-register/RiskRegister'
import LandingPage from '../features/auth/LandingPage'
import AuthPage from '../features/auth/AuthPage'
import NotFound from '../components/NotFound'
import type { DetailSelection } from '../features/sprint-detail/DetailSidebar'
import type { ProfileConfig } from '../api'

interface AppRoutesProps {
  activeProfile: string | null
  hasProfile: boolean
  isAuthed: boolean
  authRequired: boolean
  claimableProfiles?: ProfileConfig[]
  onClaimProfile?: (slug: string) => void | Promise<void>
  onSelectDetail: (selection: DetailSelection) => void
  onSelectProfile: (slug: string | null) => void
  onAuthed: (email: string) => Promise<void>
  onOpenBrief: () => void
}

function ActiveSprintRoute() {
  const { sprintKey } = useParams()
  return <SprintDetailPanel kind="active" sprintKey={decodeURIComponent(sprintKey ?? '')} />
}

function FutureSprintRoute() {
  const { projectKey } = useParams()
  return <SprintDetailPanel kind="future" sprintKey={decodeURIComponent(projectKey ?? '')} />
}

function EmptyProfileState() {
  return (
    <div className="empty-profile">
      <div className="empty-profile-icon">
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <circle cx="12" cy="12" r="6" />
          <circle cx="12" cy="12" r="2" />
        </svg>
      </div>
      <h2 className="empty-profile-title">No profile configured yet</h2>
      <p className="empty-profile-text">Connect your Jira Cloud account to start tracking sprint risks across current and future sprints.</p>
      <Link className="ai-scan-btn empty-profile-cta" to="/settings">Configure profile</Link>
    </div>
  )
}

export default function AppRoutes({ activeProfile, hasProfile, isAuthed, authRequired, claimableProfiles = [], onClaimProfile, onSelectDetail, onSelectProfile, onAuthed, onOpenBrief }: AppRoutesProps) {
  const gate = authRequired && !isAuthed

  // `/` is the home page: guests see the landing page, signed-in users land on
  // their dashboard, and accounts without a profile are sent to setup.
  const home = !authRequired
    ? (hasProfile ? <DashboardHome onSelectDetail={onSelectDetail} onOpenBrief={onOpenBrief} /> : <EmptyProfileState />)
    : !isAuthed
      ? <LandingPage />
      : hasProfile
        ? <DashboardHome onSelectDetail={onSelectDetail} onOpenBrief={onOpenBrief} />
        : <Navigate to="/settings" replace />

  return (
    <Routes>
      <Route path="/" element={home} />

      {/* Legacy aliases keep old links working now that `/` is the home page. */}
      <Route path="/welcome" element={<Navigate to="/" replace />} />
      <Route path="/login" element={isAuthed ? <Navigate to="/" replace /> : <AuthPage mode="login" onAuthed={onAuthed} />} />
      <Route path="/register" element={isAuthed ? <Navigate to="/" replace /> : <AuthPage mode="register" onAuthed={onAuthed} />} />

      <Route path="/sprint/:sprintKey" element={gate ? <Navigate to="/login" replace /> : <ActiveSprintRoute />} />
      <Route path="/future/:projectKey" element={gate ? <Navigate to="/login" replace /> : <FutureSprintRoute />} />
      <Route path="/raid-log" element={gate ? <Navigate to="/login" replace /> : <RiskRegister />} />
      {/* Legacy alias so old bookmarks and links keep working. */}
      <Route path="/risk-register" element={<Navigate to="/raid-log" replace />} />
      <Route
        path="/settings"
        element={
          gate ? (
            <Navigate to="/login" replace />
          ) : (
            <Settings
              key={activeProfile ?? 'no-profile'}
              onSelectProfile={onSelectProfile}
              claimableProfiles={claimableProfiles}
              onClaimProfile={onClaimProfile}
            />
          )
        }
      />
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
