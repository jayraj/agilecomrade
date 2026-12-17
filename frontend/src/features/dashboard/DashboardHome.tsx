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
  useSync()
  const { noProfile } = useSnapshot()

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
