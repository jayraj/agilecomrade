import { useEffect } from 'react'
import RiskRadar from './RiskRadar'
import VelocityTrend from './VelocityTrend'
import NextSprintOverview from './NextSprintOverview'
import EmptyDashboard from './EmptyDashboard'
import { useSnapshot } from '../../hooks/useSnapshot'
import { useSync } from '../../context/SyncContext'
import { profileApi } from '../../api'

interface DashboardHomeProps {
  onSelectDetail?: (selection: { kind: 'active' | 'future'; key: string }) => void
  onOpenBrief?: () => void
}

export default function DashboardHome({ onSelectDetail, onOpenBrief }: DashboardHomeProps) {
  useSync()
  const { snapshot, noProfile } = useSnapshot()

  const radarData = snapshot?.radar_data ?? []
  const hasRisks = radarData.some((r) => (r.risk_types?.length ?? 0) > 0 || (r.risk_score ?? 0) > 0)

  // Auto-open the brief once for a first-time profile (so the user sees the
  // "Generate brief" action), and once per sync when risks are detected.
  // This only opens the modal; AI generation remains manual unless opted in.
  useEffect(() => {
    if (!snapshot) return
    const profileKey = profileApi.activeSlug() || 'default'
    const firstSeenKey = `srr_dsm_seen_${profileKey}`
    const riskKey = `srr_dsm_popup_${snapshot.last_sync || 'nosync'}`

    let firstTime = false
    try {
      firstTime = localStorage.getItem(firstSeenKey) !== '1'
    } catch {
      firstTime = false
    }

    if (firstTime) {
      try {
        localStorage.setItem(firstSeenKey, '1')
      } catch {
        // ignore storage failures
      }
      onOpenBrief?.()
      return
    }

    if (!hasRisks) return
    if (sessionStorage.getItem(riskKey) === '1') return
    sessionStorage.setItem(riskKey, '1')
    onOpenBrief?.()
  }, [snapshot, hasRisks, onOpenBrief])

  if (noProfile) {
    return <EmptyDashboard />
  }

  return (
    <div className="dashboard-home">
      <RiskRadar onSelectDetail={onSelectDetail} onOpenBrief={onOpenBrief} />
      <NextSprintOverview onSelectDetail={onSelectDetail} />
      <VelocityTrend />
    </div>
  )
}
