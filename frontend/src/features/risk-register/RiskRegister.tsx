import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ClipboardList, Copy, Filter, MessageSquareText } from 'lucide-react'
import { apiGenerateFollowup, apiSetRiskDecision } from '../../api'
import { refreshSnapshot, useSnapshot } from '../../hooks/useSnapshot'
import { describeAiFallback, draftToPlainText, formatDate } from '../../utils/format'
import { severityOf, SEVERITY_RANK } from '../../utils/severity'
import type { Blocker, RiskDecision, RiskDecisionStatus } from '../../api'

type StatusFilter = 'active' | 'pending' | 'owned' | 'accepted' | 'mitigated' | 'resolved' | 'all'
type RaidKind = 'Risk' | 'Assumption' | 'Issue' | 'Dependency'

interface RegisterRow {
  riskId: string
  raidId: string
  title: string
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
  return {
    riskId,
    title,
    type,
    raid,
    sprintKey,
    sprintName: '',
    issueKey,
    assignee: asText(risk.assignee),
    severity: severityOf(risk),
    score: typeof risk.risk_score === 'number' ? Math.round(risk.risk_score) : null,
    status,
    owner: asText(decision?.owner) || asText(risk.assignee),
    note: asText(decision?.note),
    dueDate: asText(risk.due_date),
    followUpDate: asText(decision?.follow_up_date),
    outcome: asText(decision?.outcome),
    detected: true,
    suggestedAction: asText(risk.suggested_action) || asText(risk.recommendation),
  }
}

function rowFromLedger(riskId: string, decision: RiskDecision): Omit<RegisterRow, 'raidId'> {
  const status = (decision.status || 'pending') as RiskDecisionStatus | 'pending'
  return {
    riskId,
    title: `Risk ${riskId}`,
    type: '—',
    raid: 'Risk',
    sprintKey: '',
    sprintName: '',
    issueKey: '',
    assignee: '',
    severity: '—',
    score: null,
    status,
    owner: asText(decision.owner),
    note: asText(decision.note),
    dueDate: '',
    followUpDate: asText(decision.follow_up_date),
    outcome: asText(decision.outcome) || 'cleared',
    detected: false,
    suggestedAction: '',
  }
}

export default function RiskRegister() {
  const { snapshot, loading, error, noProfile } = useSnapshot()
  const [filter, setFilter] = useState<StatusFilter>('active')
  const [query, setQuery] = useState('')
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({})
  const [saving, setSaving] = useState<Record<string, string>>({})
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({})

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

    const allBase = [...detected, ...cleared]

    const sprintNameByKey = new Map<string, string>()
    const sprintData = snapshot?.sprint_data
    if (sprintData) {
      for (const [key, value] of Object.entries(sprintData)) {
        const name = value?.sprint?.name
        if (key && name) sprintNameByKey.set(key, name)
      }
    }
    for (const project of snapshot?.sprint_overview?.projects ?? []) {
      // sprint_overview has no sprint key; map project key to sprint name as fallback
      if (project.project_key && project.sprint_name && !sprintNameByKey.has(project.project_key)) {
        sprintNameByKey.set(project.project_key, project.sprint_name)
      }
    }

    const counters: Record<RaidKind, number> = { Risk: 0, Assumption: 0, Issue: 0, Dependency: 0 }
    const idByRisk = new Map<string, string>()
    const orderedForIds = [...allBase].sort((a, b) => a.riskId.localeCompare(b.riskId))
    for (const row of orderedForIds) {
      counters[row.raid] += 1
      idByRisk.set(row.riskId, `${raidPrefix(row.raid)}-${String(counters[row.raid]).padStart(3, '0')}`)
    }

    const all: RegisterRow[] = allBase.map((row) => ({
      ...row,
      raidId: idByRisk.get(row.riskId) || `${raidPrefix(row.raid)}-001`,
      sprintName: row.sprintKey ? (sprintNameByKey.get(row.sprintKey) || row.sprintKey) : '—',
    }))

    all.sort((a, b) => {
      const aActive = a.detected && a.status !== 'resolved' && a.outcome !== 'cleared' ? 1 : 0
      const bActive = b.detected && b.status !== 'resolved' && b.outcome !== 'cleared' ? 1 : 0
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
      const s = row.status
      if (s === 'pending') c.pending += 1
      if (s === 'owned') c.owned += 1
      if (s === 'accepted') c.accepted += 1
      if (s === 'mitigated') c.mitigated += 1
      if (s === 'resolved' || row.outcome === 'cleared') c.resolved += 1
      if (row.detected && s !== 'resolved' && row.outcome !== 'cleared') c.active += 1
    }
    return c
  }, [rows])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((row) => {
      const statusMatch =
        filter === 'all'
          ? true
          : filter === 'active'
            ? row.detected && row.status !== 'resolved' && row.outcome !== 'cleared'
            : filter === 'resolved'
              ? row.status === 'resolved' || row.outcome === 'cleared'
              : row.status === filter
      if (!statusMatch) return false
      if (!q) return true
      return [row.title, row.type, row.raid, row.sprintName, row.sprintKey, row.issueKey, row.owner, row.assignee, row.note, row.riskId, row.raidId, row.severity, row.suggestedAction]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [rows, filter, query])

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
      await apiSetRiskDecision(row.riskId, {
        status,
        owner: row.owner || row.assignee || undefined,
        note: row.note || undefined,
        follow_up_date: patch.follow_up_date ?? row.followUpDate,
      })
      await refreshSnapshot()
      setSaving((prev) => ({ ...prev, [row.riskId]: '' }))
    } catch (e) {
      setSaving((prev) => ({ ...prev, [row.riskId]: '' }))
      setSaveErrors((prev) => ({ ...prev, [row.riskId]: e instanceof Error ? e.message : 'Failed to save decision.' }))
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
    <div className="risk-register-page">
      <div className="risk-register-top">
        <Link to="/" className="settings-breadcrumb" aria-label="Navigation">
          <ArrowLeft size={16} strokeWidth={2} />
          Go to Dashboard
        </Link>
        <div>
          <h2 className="settings-title">RAID log</h2>
          <p className="settings-intro">
            Track detected sprint Risks, Assumptions, Issues, and Dependencies with human ROAM decisions. Resolved/cleared items leave the active radar but remain recorded here.
          </p>
        </div>
      </div>

      {noProfile && <div className="no-data">No profile configured yet.</div>}
      {error && <div className="loading">⚠️ {error}</div>}

      {!noProfile && !error && (
        <>
          <div className="risk-register-summary">
            <div className="risk-register-stat"><span className="risk-register-stat-value">{counts.active}</span><span className="risk-register-stat-label">Active</span></div>
            <div className="risk-register-stat"><span className="risk-register-stat-value">{counts.pending}</span><span className="risk-register-stat-label">Needs decision</span></div>
            <div className="risk-register-stat"><span className="risk-register-stat-value">{counts.mitigated}</span><span className="risk-register-stat-label">Mitigated</span></div>
            <div className="risk-register-stat"><span className="risk-register-stat-value">{counts.resolved}</span><span className="risk-register-stat-label">Resolved/Cleared</span></div>
          </div>

          <div className="risk-register-toolbar">
            <div className="risk-register-filters" role="tablist" aria-label="RAID status filter">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="tab"
                  aria-selected={filter === opt.value}
                  className={`risk-register-filter ${filter === opt.value ? 'is-active' : ''}`}
                  onClick={() => setFilter(opt.value)}
                >
                  {opt.label}
                  <span className="risk-register-filter-count">{counts[opt.value]}</span>
                </button>
              ))}
            </div>
            <label className="risk-register-search">
              <Filter size={14} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter RAID log..." aria-label="Filter RAID log" />
            </label>
          </div>

          {loading && rows.length === 0 ? (
            <div className="no-data no-data-soft">Loading RAID log...</div>
          ) : visible.length === 0 ? (
            <div className="no-data no-data-soft">
              <ClipboardList size={18} />
              <p>No RAID items match this view.</p>
            </div>
          ) : (
            <div className="risk-register-table-wrap">
              <table className="risk-register-table risk-register-table--raid">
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
                    const status = row.outcome === 'cleared' && row.status !== 'resolved' ? 'resolved' : row.status
                    const draft = drafts[row.riskId]
                    return (
                      <tr key={row.riskId} className={!row.detected ? 'is-cleared' : ''}>
                        <td className="risk-register-id-cell">
                          <span className="risk-register-id">{row.raidId}</span>
                        </td>
                        <td>
                          {row.sprintName && row.sprintName !== '—' ? (
                            <Link className="risk-register-link-action" to="/">{row.sprintName}</Link>
                          ) : '—'}
                        </td>
                        <td>
                          <span className={`risk-register-raid risk-register-raid--${row.raid.toLowerCase()}`}>{row.raid.toUpperCase()}</span>
                        </td>
                        <td className="risk-register-desc">
                          <div className="risk-register-title">{row.title}</div>
                          {row.type !== '—' && <div className="risk-register-sub">{row.type.replaceAll('_', ' ')}</div>}
                        </td>
                        <td>
                          {row.severity !== '—' ? (
                            <span className={`risk-register-sev risk-register-sev--${row.severity.toLowerCase()}`}>
                              {row.severity}{row.score !== null ? ` (${row.score})` : ''}
                            </span>
                          ) : '—'}
                        </td>
                        <td>
                          <div className="risk-register-context">
                            <select
                              className="risk-register-status-select"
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
                            {!row.detected && <span className="risk-register-type">No longer detected</span>}
                          </div>
                        </td>
                        <td className="risk-register-response">
                          {row.suggestedAction && <div className="risk-register-sub">{row.suggestedAction}</div>}
                          {row.note && <div className="risk-register-sub"><strong>Note:</strong> {row.note}</div>}
                          {!row.suggestedAction && !row.note && '—'}
                          {draft?.text && (
                            <div className="risk-register-draft">
                              <div className="risk-register-draft-head">
                                <span>Follow-up draft</span>
                                <button type="button" className="copy-btn" onClick={() => void copyDraft(row)}>
                                  <Copy size={12} /> {draft.copied ? 'Copied' : 'Copy'}
                                </button>
                              </div>
                              <pre className="risk-register-draft-text">{draftToPlainText(draft.text)}</pre>
                              {draft.generatedBy === 'rule-based' && (
                                <div className="fallback-note">{describeAiFallback(draft.fallbackReason || '')}</div>
                              )}
                            </div>
                          )}
                          {draft?.error && <div className="fallback-note">⚠️ {draft.error}</div>}
                        </td>
                        <td>
                          <div className="risk-register-owner-cell">
                            <span>{row.owner || row.assignee || '—'}</span>
                            <button
                              type="button"
                              className="settings-btn risk-register-action-btn"
                              disabled={!row.issueKey || draft?.loading}
                              onClick={() => void followUp(row)}
                              title={row.issueKey ? 'Generate a follow-up message' : 'No issue key available'}
                            >
                              <MessageSquareText size={14} />
                              {draft?.loading ? 'Drafting…' : 'Follow up'}
                            </button>
                          </div>
                        </td>
                        <td>
                          <div className="risk-register-due-cell">
                            <span>{row.dueDate ? formatDate(row.dueDate) : '—'}</span>
                            <label className="risk-register-followup">
                              <span className="risk-register-type">Follow-up</span>
                              <input
                                type="date"
                                className="risk-register-date-input"
                                value={row.followUpDate}
                                onChange={(e) => void saveDecision(row, { follow_up_date: e.target.value })}
                                aria-label={`Follow-up date for ${row.raidId}`}
                              />
                            </label>
                            {saving[row.riskId] && <span className="risk-register-type">{saving[row.riskId]}</span>}
                            {saveErrors[row.riskId] && <span className="fallback-note">{saveErrors[row.riskId]}</span>}
                          </div>
                        </td>
                        <td>
                          <div className="risk-register-context">
                            <span>{row.sprintName || '—'}</span>
                            <span className="risk-register-type">Release: —</span>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
