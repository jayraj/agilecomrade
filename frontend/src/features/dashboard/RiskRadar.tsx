import EmptyDashboard from './EmptyDashboard'
import { CircleCheck, Coffee, RefreshCw, ShieldAlert } from 'lucide-react'
import { useSnapshot } from '../../hooks/useSnapshot'
import { useSync } from '../../context/SyncContext'
import SprintCard from './SprintCard'
import SectionHeader from '../../components/SectionHeader'
import type { Blocker } from '../../api'

interface RiskRadarProps {
  onSelectDetail?: (selection: { kind: 'active' | 'future'; key: string }) => void
  onOpenBrief?: () => void
}

export default function RiskRadar({ onSelectDetail, onOpenBrief }: RiskRadarProps) {
  useSync()
  const { snapshot, loading, error, noProfile } = useSnapshot()

  const radarData = snapshot?.radar_data ?? []
  const blockers = snapshot?.blockers ?? []
  // Resolved/cleared risks stay in the Risk Register, but not on the active radar.
  const activeBlockers = blockers.filter((b) => b.decision?.status !== 'resolved' && b.decision?.outcome !== 'cleared')

  const riskySprints = radarData.filter((r) => (r.risk_types?.length ?? 0) > 0 || (r.risk_score ?? 0) > 0)
  const hasRisks = riskySprints.length > 0 || activeBlockers.length > 0
  const peakRisk = Math.max(0, ...riskySprints.map((r) => Math.round(r.risk_score ?? 0)))

  if (noProfile) {
    return <EmptyDashboard />
  }

  if (error) {
    return <div className="loading">⚠️ {error} — check Settings → profile configuration.</div>
  }

  return (
    <div className="risk-radar">
      <SectionHeader
        title="Active Sprint(s) Health"
        count={radarData.length}
        status={{ label: `${snapshot?.total_risks ?? 0} risks`, tone: 'amber' }}
      />
      <p className="component-subtitle">Live risk scores for your active sprints — spot stalled tickets, burndown gaps, and fresh bugs early enough to act.</p>
      {radarData.length > 0 && (
        <div className="portfolio-meta">
          {new Set(radarData.map((r) => r.project_key).filter(Boolean)).size} projects ·{' '}
          {radarData.length} teams · {snapshot?.total_risks ?? 0} risks flagged
        </div>
      )}

      {loading ? (
        <div className="no-data no-data-soft loading-callout">
          <RefreshCw size={16} className="spin" /> Loading active sprint data...
        </div>
      ) : (
        <>
          {radarData.length > 0 && !hasRisks && (
            <div className="smooth-banner smooth-banner--ok">
              <div className="smooth-banner-main">
                <span className="smooth-banner-icon" aria-hidden="true">
                  <CircleCheck size={14} strokeWidth={2} />
                </span>
                <div className="smooth-banner-copy">
                  <p className="smooth-banner-title">Hey there, everything is on track</p>
                  <p className="smooth-banner-body">
                    Live risk scores for your active sprints show no current concerns. Continue monitoring stalled tickets,
                    burndown gaps, and fresh bugs; address emerging risks proactively and follow through on every mitigation action.
                  </p>
                </div>
              </div>
              <button type="button" className="smooth-banner-action" onClick={onOpenBrief}>
                <Coffee size={12} strokeWidth={2} />
                Morning brief
              </button>
            </div>
          )}
          {radarData.length > 0 && hasRisks && (
            <div className="smooth-banner smooth-banner--risk" role="status">
              <div className="smooth-banner-main">
                <span className="smooth-banner-icon" aria-hidden="true">
                  <ShieldAlert size={14} strokeWidth={2} />
                </span>
                <div className="smooth-banner-copy">
                  <p className="smooth-banner-title">Attention needed — delivery risk detected</p>
                  <p className="smooth-banner-body">
                    {riskySprints.length} active sprint stream{riskySprints.length === 1 ? '' : 's'} {riskySprints.length === 1 ? 'is' : 'are'} showing
                    elevated risk{peakRisk > 0 ? `, peaking at ${peakRisk}%` : ''}. Review stalled work, burndown gaps, and fresh bugs now;
                    assign clear mitigation owners and confirm follow-up in today’s standup.
                  </p>
                </div>
              </div>
              <button type="button" className="smooth-banner-action" onClick={onOpenBrief}>
                <Coffee size={12} strokeWidth={2} />
                Morning brief
              </button>
            </div>
          )}

          <div className="sprint-card-grid">
            {radarData.map((risk) => {
              const cardBlockers: Blocker[] = activeBlockers.filter((b) => b.sprint_key === risk.sprint_key)
              return (
                <SprintCard
                  key={risk.sprint_key}
                  data={risk}
                  blockers={cardBlockers}
                  onDetails={onSelectDetail ? () => onSelectDetail({ kind: 'active', key: risk.sprint_key }) : undefined}
                />
              )
            })}
          </div>
        </>
      )}

      {radarData.length === 0 && !loading && (
        <div className="no-data no-data-soft">
          ✅ There are currently no active sprints running in Jira. Once you start a sprint, it will appear here.
        </div>
      )}
    </div>
  )
}
