import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Copy,
  FileSpreadsheet,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react'
import {
  apiCreateRaidItem,
  apiErrorMessage,
  apiExportRaidExcel,
  apiGenerateFollowup,
  apiSetRiskDecision,
  apiUpdateRaidItem,
  type RaidDuplicateCandidate,
  type RaidExportRow,
  type RaidItem,
  type RaidItemInput,
  type RaidKind,
} from '../../api'
import { refreshSnapshot, useSnapshot } from '../../hooks/useSnapshot'
import { describeAiFallback, draftToPlainText, cleanRiskOwner, riskOwner } from '../../utils/format'
import { severityOf, SEVERITY_RANK } from '../../utils/severity'
import type { Blocker, RiskDecision, RiskDecisionStatus } from '../../api'
import RaidItemModal from './RaidItemModal'

type StatusFilter = 'active' | 'pending' | 'owned' | 'accepted' | 'mitigated' | 'resolved' | 'all'

interface RegisterRow {
  riskId: string
  raidId: string
  title: string
  description: string
  type: string
  raid: RaidKind
  sprintKey: string
  sprintName: string
  issueKey: string
  assignee: string
  severity: string
  score: number | null
  status: RiskDecisionStatus | 'pending'
  owner: string
  note: string
  dueDate: string
  followUpDate: string
  outcome: string
  detected: boolean
  cleared: boolean
  manual: boolean
  source: 'detected' | 'manual' | 'linked'
  raidItemId?: string
  suggestedAction: string
}

interface DraftState {
  loading?: boolean
  text?: string
  generatedBy?: string
  fallbackReason?: string
  error?: string
  copied?: boolean
}

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'pending', label: 'Needs decision' },
  { value: 'owned', label: 'Owned' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'mitigated', label: 'Mitigated' },
  { value: 'resolved', label: 'Resolved/Cleared' },
  { value: 'all', label: 'All' },
]

const STATUS_LABELS: Record<RiskDecisionStatus | 'pending', string> = {
  pending: 'Needs decision',
  owned: 'Owned',
  accepted: 'Accepted',
  mitigated: 'Mitigated',
  resolved: 'Resolved',
}

const isResolvedRow = (row: RegisterRow): boolean =>
  row.cleared || row.outcome === 'cleared' || row.status === 'resolved'

const effectiveStatus = (row: RegisterRow): RiskDecisionStatus | 'pending' =>
  isResolvedRow(row) ? 'resolved' : row.status

const asText = (value: unknown): string => (typeof value === 'string' ? value : '')

function raidKind(type: string): RaidKind {
  const t = type.toUpperCase()
  if (t.includes('DEPENDENCY')) return 'Dependency'
  if (t.includes('BUG') || t.includes('OVERDUE') || t.includes('DUE_DATE') || t.includes('NOT_STARTED') || t.includes('STALLED') || t.includes('BOTTLENECK') || t.includes('UNASSIGNED')) return 'Issue'
  return 'Risk'
}

function raidPrefix(raid: RaidKind): string {
  switch (raid) {
    case 'Assumption':
      return 'A'
    case 'Issue':
      return 'I'
    case 'Dependency':
      return 'D'
    default:
      return 'R'
  }
}

function rowFromRisk(risk: Blocker): Omit<RegisterRow, 'raidId'> {
  const decision = risk.decision
  const status = (decision?.status || 'pending') as RiskDecisionStatus | 'pending'
  const raid = raidKind(risk.type || '')
  const riskId = risk.risk_id || `${risk.type || 'risk'}-${risk.sprint_key || ''}-${risk.issue_key || ''}-${risk.summary || ''}`
  const sprintKey = risk.sprint_key || ''
  const issueKey = risk.issue_key || ''
  const title = risk.summary || risk.issue_key || risk.type || 'Risk'
  const type = risk.type || '—'
  const assignee = cleanRiskOwner(risk.assignee)
  return {
    riskId,
    title,
    description: '',
    type,
    raid,
    sprintKey,
    sprintName: '',
    issueKey,
    assignee,
    severity: severityOf(risk),
    score: typeof risk.risk_score === 'number' ? Math.round(risk.risk_score) : null,
    status,
    owner: riskOwner(decision?.owner, assignee),
    note: asText(decision?.note),
    dueDate: asText(risk.due_date),
    followUpDate: asText(decision?.follow_up_date),
    outcome: asText(decision?.outcome),
    detected: true,
    cleared: false,
    manual: false,
    source: 'detected',
    suggestedAction: asText(risk.suggested_action) || asText(risk.recommendation),
  }
}

function rowFromLedger(riskId: string, decision: RiskDecision): Omit<RegisterRow, 'raidId'> {
  const status = (decision.status || 'pending') as RiskDecisionStatus | 'pending'
  return {
    riskId,
    title: `Risk ${riskId}`,
    description: '',
    type: '—',
    raid: 'Risk',
    sprintKey: '',
    sprintName: '',
    issueKey: '',
    assignee: '',
    severity: '—',
    score: null,
    status,
    owner: riskOwner(decision.owner),
    note: asText(decision.note),
    dueDate: '',
    followUpDate: asText(decision.follow_up_date),
    outcome: asText(decision.outcome) || 'cleared',
    detected: false,
    cleared: true,
    manual: false,
    source: 'detected',
    suggestedAction: '',
  }
}

function rowFromManual(item: RaidItem): Omit<RegisterRow, 'raidId'> {
  const status = (item.status || 'owned') as RiskDecisionStatus | 'pending'
  return {
    riskId: item.id,
    title: item.title || 'RAID item',
    description: item.description || '',
    type: '—',
    raid: item.raid_type,
    sprintKey: item.sprint_key || '',
    sprintName: '',
    issueKey: item.jira_key || '',
    assignee: '',
    severity: item.severity || '—',
    score: null,
    status,
    owner: riskOwner(item.owner),
    note: '',
    dueDate: item.due_date || '',
    followUpDate: item.due_date || '',
    outcome: '',
    detected: false,
    cleared: false,
    manual: true,
    source: item.source === 'linked' ? 'linked' : 'manual',
    raidItemId: item.id,
    suggestedAction: item.response || '',
  }
}

export default function RiskRegister() {
  const { snapshot, loading, error, noProfile } = useSnapshot()
  const [filter, setFilter] = useState<StatusFilter>('active')
  const [query, setQuery] = useState('')
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({})
  const [saving, setSaving] = useState<Record<string, string>>({})
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({})
  const [modalOpen, setModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<RaidItem | null>(null)
  const [formSaving, setFormSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [duplicateCandidates, setDuplicateCandidates] = useState<RaidDuplicateCandidate[]>([])
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null)
  const [exporting, setExporting] = useState(false)

  const sprintOptions = useMemo(() => {
    const names = new Set<string>()
    for (const value of Object.values(snapshot?.sprint_data ?? {})) {
      if (value?.sprint?.name) names.add(value.sprint.name)
    }
    for (const project of snapshot?.sprint_overview?.projects ?? []) {
      if (project.sprint_name) names.add(project.sprint_name)
    }
    for (const project of snapshot?.next_sprint_overview?.projects ?? []) {
      if (project.sprint_key) names.add(project.sprint_key)
    }
    for (const card of snapshot?.radar_data ?? []) {
      if (card.sprint_key) names.add(card.sprint_key)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [snapshot])

  const closeModal = () => {
    if (formSaving) return
    setModalOpen(false)
    setEditingItem(null)
    setFormError('')
    setDuplicateCandidates([])
  }

  const openCreate = () => {
    setEditingItem(null)
    setFormError('')
    setDuplicateCandidates([])
    setNotice(null)
    setModalOpen(true)
  }

  const openEdit = (row: RegisterRow) => {
    const item = (snapshot?.raid_items ?? []).find((entry) => entry.id === row.raidItemId)
    if (!item) return
    setEditingItem(item)
    setFormError('')
    setDuplicateCandidates([])
    setNotice(null)
    setModalOpen(true)
  }

  const linkExisting = (candidate: RaidDuplicateCandidate) => {
    const label = `${candidate.source === 'detected' ? 'detected ' : ''}${candidate.raid_type} ${candidate.id}: ${candidate.title}`
    setNotice({ text: `Already tracked as ${label}. No duplicate RAID item was created.`, tone: 'ok' })
    setModalOpen(false)
    setEditingItem(null)
    setDuplicateCandidates([])
    setFormError('')
  }

  const submitRaidItem = async (values: RaidItemInput, allowDuplicate: boolean) => {
    setFormSaving(true)
    setFormError('')
    try {
      if (editingItem) {
        const response = await apiUpdateRaidItem(editingItem.id, { ...values, allow_duplicate: allowDuplicate })
        if (response.status === 'possible_duplicate') {
          setDuplicateCandidates(response.candidates ?? [])
          return
        }
        setNotice({ text: 'RAID item updated.', tone: 'ok' })
        setModalOpen(false)
        setEditingItem(null)
        setDuplicateCandidates([])
        await refreshSnapshot()
      } else {
        const response = await apiCreateRaidItem({ ...values, allow_duplicate: allowDuplicate })
        if (response.status === 'possible_duplicate') {
          setDuplicateCandidates(response.candidates ?? [])
          return
        }
        if (response.status === 'linked') {
          const duplicate = response.duplicate_of
          setNotice({
            text: duplicate
              ? `Linked to existing ${duplicate.raid_type} ${duplicate.id}: ${duplicate.title}`
              : response.message || 'Linked to an existing RAID item.',
            tone: 'ok',
          })
        } else {
          setNotice({ text: 'RAID item added.', tone: 'ok' })
        }
        setModalOpen(false)
        setDuplicateCandidates([])
        await refreshSnapshot()
      }
    } catch (e) {
      setFormError(apiErrorMessage(e))
    } finally {
      setFormSaving(false)
    }
  }

  const rows = useMemo(() => {
    const risks = (snapshot?.risks ?? []) as Blocker[]
    const detectedIds = new Set<string>()
    const detected = risks.map((risk) => {
      if (risk.risk_id) detectedIds.add(risk.risk_id)
      return rowFromRisk(risk)
    })

    const ledger = snapshot?.risk_decisions ?? {}
    const cleared = Object.entries(ledger)
      .filter(([riskId, decision]) => !detectedIds.has(riskId) && (!!decision?.outcome || decision?.status === 'resolved'))
      .map(([riskId, decision]) => rowFromLedger(riskId, decision))

    const manual = (snapshot?.raid_items ?? []).map((item) => rowFromManual(item))
    const detectedBase = [...detected, ...cleared]
    const allBase = [...detectedBase, ...manual]

    const sprintNameByKey = new Map<string, string>()
    const sprintData = snapshot?.sprint_data
    if (sprintData) {
      for (const [key, value] of Object.entries(sprintData)) {
        const name = value?.sprint?.name
        if (key && name) sprintNameByKey.set(key, name)
        if (name) sprintNameByKey.set(name, name)
      }
    }
    for (const project of snapshot?.sprint_overview?.projects ?? []) {
      // sprint_overview has no sprint key; map project key to sprint name as fallback
      if (project.project_key && project.sprint_name && !sprintNameByKey.has(project.project_key)) {
        sprintNameByKey.set(project.project_key, project.sprint_name)
      }
      if (project.sprint_name) sprintNameByKey.set(project.sprint_name, project.sprint_name)
    }
    for (const project of snapshot?.next_sprint_overview?.projects ?? []) {
      if (project.sprint_key) sprintNameByKey.set(project.sprint_key, project.sprint_key)
    }

    const counters: Record<RaidKind, number> = { Risk: 0, Assumption: 0, Issue: 0, Dependency: 0 }
    const idByRisk = new Map<string, string>()
    const orderedForIds = [...detectedBase].sort((a, b) => a.riskId.localeCompare(b.riskId))
    for (const row of orderedForIds) {
      counters[row.raid] += 1
      idByRisk.set(row.riskId, `${raidPrefix(row.raid)}-${String(counters[row.raid]).padStart(3, '0')}`)
    }

    const all: RegisterRow[] = allBase.map((row) => ({
      ...row,
      raidId: row.manual ? row.riskId : idByRisk.get(row.riskId) || `${raidPrefix(row.raid)}-001`,
      sprintName: row.sprintKey ? (sprintNameByKey.get(row.sprintKey) || row.sprintKey) : '—',
    }))

    all.sort((a, b) => {
      const aActive = !a.cleared && a.status !== 'resolved' && a.outcome !== 'cleared' ? 1 : 0
      const bActive = !b.cleared && b.status !== 'resolved' && b.outcome !== 'cleared' ? 1 : 0
      if (aActive !== bActive) return bActive - aActive
      const sev = (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0)
      if (sev !== 0) return sev
      return (b.score ?? -1) - (a.score ?? -1)
    })
    return all
  }, [snapshot])

  const counts = useMemo(() => {
    const c = { active: 0, pending: 0, owned: 0, accepted: 0, mitigated: 0, resolved: 0, all: rows.length }
    for (const row of rows) {
      const status = effectiveStatus(row)
      if (status === 'pending') c.pending += 1
      if (status === 'owned') c.owned += 1
      if (status === 'accepted') c.accepted += 1
      if (status === 'mitigated') c.mitigated += 1
      if (status === 'resolved') c.resolved += 1
      if (!isResolvedRow(row)) c.active += 1
    }
    return c
  }, [rows])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((row) => {
      const status = effectiveStatus(row)
      const statusMatch =
        filter === 'all' ? true : filter === 'active' ? status !== 'resolved' : status === filter
      if (!statusMatch) return false
      if (!q) return true
      return [row.title, row.description, row.type, row.raid, row.source, row.sprintName, row.sprintKey, row.issueKey, row.owner, row.assignee, row.note, row.riskId, row.raidId, row.severity, row.suggestedAction]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [rows, filter, query])

  const toExportRow = (row: RegisterRow): RaidExportRow => {
    const status = effectiveStatus(row)
    const statusLabel = STATUS_LABELS[status]
    const detectionContext = row.cleared
      ? ' (No longer detected)'
      : !row.manual && status === 'resolved'
        ? ' (Still detected)'
        : ''
    const titleParts = [
      row.title,
      row.description,
      row.type !== '—' ? row.type.replaceAll('_', ' ') : '',
    ].filter(Boolean)
    const responseParts = [
      row.suggestedAction,
      row.note ? `Note: ${row.note}` : '',
    ].filter(Boolean)
    const sprintName = row.sprintName && row.sprintName !== '—' ? row.sprintName : ''
    return {
      raidId: row.raidId,
      sprintName,
      raid: row.raid,
      titleText: titleParts.join('\n'),
      severity: row.severity !== '—' ? row.severity : '',
      score: row.score,
      statusText: `${statusLabel}${detectionContext}`,
      responseText: responseParts.join('\n'),
      owner: row.owner,
      dueDate: (row.followUpDate || row.dueDate || '').slice(0, 10),
      sprintRelease: sprintName,
    }
  }

  const exportExcel = async () => {
    if (!visible.length || exporting) return
    setExporting(true)
    setNotice(null)
    try {
      const blob = await apiExportRaidExcel(visible.map(toExportRow))
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `raid-log-${new Date().toISOString().slice(0, 10)}.xlsx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      setNotice({
        text: `Exported ${visible.length} RAID item${visible.length === 1 ? '' : 's'} to Excel.`,
        tone: 'ok',
      })
    } catch (e) {
      setNotice({ text: `Failed to export RAID log: ${apiErrorMessage(e)}`, tone: 'err' })
    } finally {
      setExporting(false)
    }
  }

  const setDraft = (riskId: string, patch: Partial<DraftState>) => {
    setDrafts((prev) => ({ ...prev, [riskId]: { ...prev[riskId], ...patch } }))
  }

  const saveDecision = async (
    row: RegisterRow,
    patch: { status?: RiskDecisionStatus; follow_up_date?: string },
  ) => {
    const status = patch.status ?? (row.status === 'pending' ? 'owned' : row.status)
    if (status === 'pending') return
    setSaving((prev) => ({ ...prev, [row.riskId]: 'Saving…' }))
    setSaveErrors((prev) => ({ ...prev, [row.riskId]: '' }))
    try {
      if (row.manual && row.raidItemId) {
        await apiUpdateRaidItem(row.raidItemId, {
          status,
          owner: riskOwner(row.owner, row.assignee),
          due_date: patch.follow_up_date ?? row.followUpDate,
        })
      } else {
        await apiSetRiskDecision(row.riskId, {
          status,
          owner: riskOwner(row.owner, row.assignee),
          note: row.note || undefined,
          follow_up_date: patch.follow_up_date ?? row.followUpDate,
        })
      }
      await refreshSnapshot()
      setSaving((prev) => ({ ...prev, [row.riskId]: '' }))
    } catch (e) {
      setSaving((prev) => ({ ...prev, [row.riskId]: '' }))
      setSaveErrors((prev) => ({ ...prev, [row.riskId]: apiErrorMessage(e) || 'Failed to save decision.' }))
    }
  }

  const followUp = async (row: RegisterRow) => {
    if (!row.issueKey) return
    setDraft(row.riskId, { loading: true, error: '' })
    try {
      const payload: Partial<Blocker> = { summary: row.title }
      const assignee = row.assignee || row.owner
      if (assignee) payload.assignee = assignee
      if (row.type !== '—') payload.type = row.type
      if (row.severity !== '—') payload.severity = row.severity
      const recommendation = row.suggestedAction || row.note
      if (recommendation) payload.recommendation = recommendation
      const result = await apiGenerateFollowup(row.issueKey, payload as Blocker)
      setDrafts((prev) => ({
        ...prev,
        [row.riskId]: {
          loading: false,
          text: result.message || '',
          generatedBy: result.generated_by || '',
          fallbackReason: result.fallback_reason || '',
          copied: false,
          error: '',
        },
      }))
    } catch (e) {
      setDraft(row.riskId, {
        loading: false,
        error: e instanceof Error ? e.message : 'Failed to generate follow-up.',
      })
    }
  }

  const copyDraft = async (row: RegisterRow) => {
    const text = drafts[row.riskId]?.text
    if (!text) return
    const plain = draftToPlainText(text)
    try {
      await navigator.clipboard.writeText(plain)
      setDraft(row.riskId, { copied: true })
      setTimeout(() => setDraft(row.riskId, { copied: false }), 1500)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = plain
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
      setDraft(row.riskId, { copied: true })
      setTimeout(() => setDraft(row.riskId, { copied: false }), 1500)
    }
  }

  return (
    <div className="raid-page">
      <header className="raid-header">
        <div className="raid-header-top">
          <Link to="/" className="raid-breadcrumb" aria-label="Go to Dashboard">
            <ArrowLeft size={14} strokeWidth={2} />
            Go to Dashboard
          </Link>
          {!noProfile && !error && (
            <div className="raid-header-actions">
              <button
                type="button"
                className="raid-btn"
                onClick={() => void exportExcel()}
                disabled={exporting || visible.length === 0}
                title="Export the rows currently shown to an Excel workbook (.xlsx)"
              >
                <FileSpreadsheet size={15} />
                {exporting ? 'Exporting…' : 'Export Excel'}
              </button>
              <button type="button" className="raid-btn raid-btn--primary" onClick={openCreate}>
                <Plus size={15} />
                Add RAID item
              </button>
            </div>
          )}
        </div>
        <div className="raid-header-main">
          <span className="raid-eyebrow">
            <ClipboardList size={13} strokeWidth={2} />
            Delivery governance
          </span>
          <h1 className="raid-title">RAID log</h1>
          <p className="raid-subtitle">
            Track detected sprint Risks, Assumptions, Issues, and Dependencies alongside readiness/standup items you add yourself. Resolved/cleared items leave the active radar and sprint details but remain recorded here.
          </p>
        </div>
      </header>

      {noProfile && <div className="no-data no-data-soft">No profile configured yet.</div>}
      {error && <div className="loading">⚠️ {error}</div>}
      {notice && (
        <div
          className={`form-message ${notice.tone} raid-notice`}
          role={notice.tone === 'err' ? 'alert' : 'status'}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            className="raid-notice-close"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {!noProfile && !error && (
        <>
          <div className="raid-summary" aria-label="RAID log summary">
            <div className="raid-stat raid-stat--active">
              <span className="raid-stat-icon" aria-hidden="true">
                <ShieldAlert size={16} />
              </span>
              <span className="raid-stat-body">
                <span className="raid-stat-value">{counts.active}</span>
                <span className="raid-stat-label">Active</span>
              </span>
            </div>
            <div className="raid-stat raid-stat--pending">
              <span className="raid-stat-icon" aria-hidden="true">
                <AlertTriangle size={16} />
              </span>
              <span className="raid-stat-body">
                <span className="raid-stat-value">{counts.pending}</span>
                <span className="raid-stat-label">Needs decision</span>
              </span>
            </div>
            <div className="raid-stat raid-stat--mitigated">
              <span className="raid-stat-icon" aria-hidden="true">
                <Wrench size={16} />
              </span>
              <span className="raid-stat-body">
                <span className="raid-stat-value">{counts.mitigated}</span>
                <span className="raid-stat-label">Mitigated</span>
              </span>
            </div>
            <div className="raid-stat raid-stat--resolved">
              <span className="raid-stat-icon" aria-hidden="true">
                <CheckCircle2 size={16} />
              </span>
              <span className="raid-stat-body">
                <span className="raid-stat-value">{counts.resolved}</span>
                <span className="raid-stat-label">Resolved/Cleared</span>
              </span>
            </div>
          </div>

          <section className="raid-board" aria-label="RAID log items">
            <div className="raid-toolbar">
              <div className="raid-filters" role="tablist" aria-label="RAID status filter">
                {STATUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="tab"
                    aria-selected={filter === opt.value}
                    className={`raid-filter${filter === opt.value ? ' is-active' : ''}`}
                    onClick={() => setFilter(opt.value)}
                  >
                    {opt.label}
                    <span className="raid-filter-count">{counts[opt.value]}</span>
                  </button>
                ))}
              </div>
              <label className="raid-search">
                <Search size={14} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search RAID log..."
                  aria-label="Search RAID log"
                />
              </label>
            </div>

            {loading && rows.length === 0 ? (
              <div className="raid-empty">Loading RAID log...</div>
            ) : visible.length === 0 ? (
              <div className="raid-empty">
                <ClipboardList size={20} />
                <p>No RAID items match this view.</p>
              </div>
            ) : (
              <div className="raid-table-wrap">
                <table className="raid-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Sprint</th>
                      <th>Type</th>
                      <th>Title / Description</th>
                      <th>Severity / Score</th>
                      <th>Status</th>
                      <th>Response</th>
                      <th>Owner</th>
                      <th>Due</th>
                      <th>Sprint / Release</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => {
                      const status = effectiveStatus(row)
                      const draft = drafts[row.riskId]
                      const resolved = isResolvedRow(row)
                      return (
                        <tr key={row.riskId} className={resolved ? 'raid-row--resolved' : undefined}>
                          <td className="raid-cell-id">
                            <span className="raid-id">{row.raidId}</span>
                            {row.manual && (
                              <span className="raid-id-meta">
                                {row.source === 'linked' ? 'Linked' : 'Manual'}
                              </span>
                            )}
                          </td>
                          <td>
                            {row.sprintName && row.sprintName !== '—' ? (
                              <Link className="raid-sprint-link" to="/">
                                {row.sprintName}
                              </Link>
                            ) : (
                              <span className="raid-muted">—</span>
                            )}
                          </td>
                          <td>
                            <span className={`raid-chip raid-chip--${row.raid.toLowerCase()}`}>
                              {row.raid.toUpperCase()}
                            </span>
                          </td>
                          <td className="raid-cell-desc">
                            <div className="raid-row-title">{row.title}</div>
                            {row.description && <div className="raid-row-desc">{row.description}</div>}
                            {row.type !== '—' && <div className="raid-row-kind">{row.type.replaceAll('_', ' ')}</div>}
                          </td>
                          <td>
                            {row.severity !== '—' ? (
                              <span className={`raid-sev raid-sev--${row.severity.toLowerCase()}`}>
                                <span>{row.severity}</span>
                                {row.score !== null && <span className="raid-sev-score">({row.score})</span>}
                              </span>
                            ) : (
                              <span className="raid-muted">—</span>
                            )}
                          </td>
                          <td>
                            <div className="raid-status-cell">
                              <select
                                className={`raid-status-select raid-status-select--${status}`}
                                value={status}
                                aria-label={`Status for ${row.raidId}`}
                                disabled={!!saving[row.riskId]}
                                onChange={(e) => {
                                  const next = e.target.value as RiskDecisionStatus | 'pending'
                                  if (next === 'pending') return
                                  void saveDecision(row, { status: next })
                                }}
                              >
                                <option value="pending">Needs decision</option>
                                <option value="owned">Owned</option>
                                <option value="accepted">Accepted</option>
                                <option value="mitigated">Mitigated</option>
                                <option value="resolved">Resolved</option>
                              </select>
                              {row.cleared && <span className="raid-flag raid-flag--cleared">No longer detected</span>}
                              {!row.cleared && !row.manual && status === 'resolved' && (
                                <span className="raid-flag">Still detected</span>
                              )}
                            </div>
                          </td>
                          <td className="raid-cell-response">
                            {row.suggestedAction && <div className="raid-response-text">{row.suggestedAction}</div>}
                            {row.note && (
                              <div className="raid-response-note">
                                <strong>Note:</strong> {row.note}
                              </div>
                            )}
                            {!row.suggestedAction && !row.note && <span className="raid-muted">—</span>}
                            {draft?.text && (
                              <div className="raid-draft">
                                <div className="raid-draft-head">
                                  <span>Follow-up draft</span>
                                  <button type="button" className="copy-btn" onClick={() => void copyDraft(row)}>
                                    <Copy size={12} /> {draft.copied ? 'Copied' : 'Copy'}
                                  </button>
                                </div>
                                <pre className="raid-draft-text">{draftToPlainText(draft.text)}</pre>
                                {draft.generatedBy === 'rule-based' && (
                                  <div className="fallback-note">{describeAiFallback(draft.fallbackReason || '')}</div>
                                )}
                              </div>
                            )}
                            {draft?.error && <div className="fallback-note">⚠️ {draft.error}</div>}
                          </td>
                          <td>
                            <div className="raid-owner-cell">
                              <span className="raid-owner-name">{row.owner}</span>
                              <div className="raid-owner-actions">
                                {row.manual && row.raidItemId && (
                                  <button
                                    type="button"
                                    className="raid-action-btn"
                                    onClick={() => openEdit(row)}
                                  >
                                    <Pencil size={12} />
                                    Edit
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="raid-action-btn"
                                  disabled={!row.issueKey || draft?.loading}
                                  onClick={() => void followUp(row)}
                                  title={row.issueKey ? 'Generate a follow-up message' : 'No issue key available'}
                                >
                                  <MessageSquareText size={13} />
                                  {draft?.loading ? 'Drafting…' : 'Follow up'}
                                </button>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="raid-due-cell">
                              <input
                                type="date"
                                className="raid-date-input"
                                value={(row.followUpDate || row.dueDate || '').slice(0, 10)}
                                onChange={(e) => void saveDecision(row, { follow_up_date: e.target.value })}
                                disabled={!!saving[row.riskId]}
                                aria-label={`Due date for ${row.raidId}`}
                              />
                              {saveErrors[row.riskId] && (
                                <span className="raid-save-error">{saveErrors[row.riskId]}</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="raid-release-cell">
                              <span className="raid-release-name">{row.sprintName || '—'}</span>
                              <span className="raid-meta">Release: —</span>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {modalOpen && (
        <RaidItemModal
          key={editingItem?.id ?? 'new-raid-item'}
          initial={editingItem}
          sprints={sprintOptions}
          saving={formSaving}
          error={formError}
          candidates={duplicateCandidates}
          onSubmit={(values, allowDuplicate) => void submitRaidItem(values, allowDuplicate)}
          onLinkExisting={linkExisting}
          onClose={closeModal}
        />
      )}
    </div>
  )
}
