import { useState } from 'react'
import { AlertTriangle, Link2, Plus, X } from 'lucide-react'
import type {
  RaidDuplicateCandidate,
  RaidItem,
  RaidItemInput,
  RaidKind,
  RiskDecisionStatus,
} from '../../api'

const RAID_TYPES: RaidKind[] = ['Risk', 'Assumption', 'Issue', 'Dependency']

const STATUS_OPTIONS: { value: RiskDecisionStatus; label: string }[] = [
  { value: 'owned', label: 'Owned' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'mitigated', label: 'Mitigated' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'pending', label: 'Needs decision' },
]

const SEVERITY_OPTIONS = ['', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']

const EMPTY_FORM: RaidItemInput = {
  raid_type: 'Risk',
  title: '',
  description: '',
  sprint_key: '',
  severity: '',
  status: 'owned',
  response: '',
  owner: 'Scrum Master',
  due_date: '',
  jira_key: '',
}

interface RaidItemModalProps {
  initial?: RaidItem | null
  sprints: string[]
  saving: boolean
  error: string
  candidates: RaidDuplicateCandidate[]
  onSubmit: (values: RaidItemInput, allowDuplicate: boolean) => void
  onLinkExisting: (candidate: RaidDuplicateCandidate) => void
  onClose: () => void
}

export default function RaidItemModal({
  initial,
  sprints,
  saving,
  error,
  candidates,
  onSubmit,
  onLinkExisting,
  onClose,
}: RaidItemModalProps) {
  const [form, setForm] = useState<RaidItemInput>(() =>
    initial
      ? {
          raid_type: initial.raid_type,
          title: initial.title,
          description: initial.description || '',
          sprint_key: initial.sprint_key || '',
          severity: initial.severity || '',
          status: initial.status,
          response: initial.response || '',
          owner: initial.owner || 'Scrum Master',
          due_date: initial.due_date || '',
          jira_key: initial.jira_key || '',
          linked_risk_id: initial.linked_risk_id || '',
        }
      : EMPTY_FORM,
  )

  const set = <K extends keyof RaidItemInput>(key: K, value: RaidItemInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const sprintOptions = [...new Set([...sprints, form.sprint_key || ''].filter(Boolean))]

  return (
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="modal-panel raid-item-modal"
        role="dialog"
        aria-modal="true"
        aria-label={initial ? 'Edit RAID item' : 'Add RAID item'}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 className="modal-title">{initial ? 'Edit RAID item' : 'Add RAID item'}</h2>
            <p className="brief-modal-subtitle">
              Capture readiness, standup, or external risks the Jira signal engine cannot see.
            </p>
          </div>
          <button type="button" className="settings-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form
          className="raid-item-form"
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit(form, candidates.length > 0)
          }}
        >
          <div className="form-grid">
            <label>
              Type
              <select value={form.raid_type} onChange={(e) => set('raid_type', e.target.value as RaidKind)}>
                {RAID_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select
                value={form.status}
                onChange={(e) => set('status', e.target.value as RiskDecisionStatus)}
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="form-full">
              Title
              <input
                value={form.title}
                onChange={(e) => set('title', e.target.value)}
                placeholder="e.g. Vendor API access not confirmed for sprint start"
                required
              />
            </label>

            <label className="form-full">
              Description
              <textarea
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
                rows={2}
                placeholder="What could block delivery? Add evidence or context."
              />
            </label>

            <label>
              Sprint / Release
              <select value={form.sprint_key} onChange={(e) => set('sprint_key', e.target.value)}>
                <option value="">Readiness / backlog</option>
                {sprintOptions.map((sprint) => (
                  <option key={sprint} value={sprint}>
                    {sprint}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Severity
              <select value={form.severity} onChange={(e) => set('severity', e.target.value)}>
                {SEVERITY_OPTIONS.map((severity) => (
                  <option key={severity || 'none'} value={severity}>
                    {severity || 'Not set'}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Owner
              <input
                value={form.owner}
                onChange={(e) => set('owner', e.target.value)}
                placeholder="Ticket owner or Scrum Master"
              />
            </label>
            <label>
              Due date
              <input
                type="date"
                value={form.due_date}
                onChange={(e) => set('due_date', e.target.value)}
              />
            </label>

            <label>
              Jira key (optional)
              <input
                value={form.jira_key}
                onChange={(e) => set('jira_key', e.target.value)}
                placeholder="e.g. AP-123"
              />
            </label>
            <label>
              Linked detected risk (optional)
              <input
                value={form.linked_risk_id || ''}
                onChange={(e) => set('linked_risk_id', e.target.value)}
                placeholder="risk_id from a detected risk"
              />
            </label>

            <label className="form-full">
              Response / mitigation plan
              <textarea
                value={form.response}
                onChange={(e) => set('response', e.target.value)}
                rows={3}
                placeholder="What will we do about it? Who acts, by when?"
              />
            </label>
          </div>

          {error && <div className="form-error-banner">⚠️ {error}</div>}

          {candidates.length > 0 && (
            <div className="raid-item-candidates" role="alert">
              <div className="raid-item-candidates-title">
                <AlertTriangle size={15} /> Possible duplicates
              </div>
              <p>Link an existing item or confirm that this is a separate RAID entry.</p>
              <ul>
                {candidates.map((candidate) => (
                  <li key={`${candidate.source}-${candidate.id}`}>
                    <span className={`raid-chip raid-chip--${candidate.raid_type.toLowerCase()}`}>
                      {candidate.raid_type.toUpperCase()}
                    </span>
                    <span className="raid-item-candidate-main">
                      <span className="raid-item-candidate-title">{candidate.title}</span>
                      <span className="raid-meta">
                        {candidate.source === 'detected' ? 'Detected' : 'Manual'} · {candidate.id}
                        {candidate.sprint_key ? ` · ${candidate.sprint_key}` : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="raid-action-btn"
                      disabled={saving}
                      onClick={() => onLinkExisting(candidate)}
                    >
                      <Link2 size={13} />
                      Link existing
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="form-actions">
            <button type="submit" className="settings-btn-primary" disabled={saving}>
              <Plus size={15} />
              {saving
                ? 'Saving…'
                : candidates.length > 0
                  ? initial
                    ? 'Save anyway'
                    : 'Create anyway'
                  : initial
                    ? 'Save changes'
                    : 'Add RAID item'}
            </button>
            <button type="button" className="settings-btn" onClick={onClose} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
