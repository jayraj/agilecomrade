import { useEffect } from 'react'
import RiskRadar from './RiskRadar'
import VelocityTrend from './VelocityTrend'
import NextSprintOverview from './NextSprintOverview'
import EmptyDashboard from './EmptyDashboard'
import { useSnapshot } from '../../hooks/useSnapshot'
import { useSync } from '../../context/SyncContext'

interface DashboardHomeProps {
  onSelectDetail?: (selection: { kind: 'active' | 'future'; key: string }) => void
  onOpenBrief?: () => void
}

export default function DashboardHome({ onSelectDetail, onOpenBrief }: DashboardHomeProps) {
  const { syncIntervalSeconds, refreshKey } = useSync()
  const { snapshot, noProfile } = useSnapshot(syncIntervalSeconds, refreshKey)

  const radarData = snapshot?.radar_data ?? []
  const hasRisks = radarData.some((r) => (r.risk_types?.length ?? 0) > 0 || (r.risk_score ?? 0) > 0)

  // Auto-open the brief once per sync when the dashboard finds risks; the
  // session flag keeps it dismissed after the first appearance.
  useEffect(() => {
    if (!snapshot || !hasRisks) return
    const key = `srr_dsm_popup_${snapshot.last_sync || 'nosync'}`
    if (sessionStorage.getItem(key) === '1') return
    sessionStorage.setItem(key, '1')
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
