import { Cpu, Globe2, LockKeyhole, Mail, PenLine, Trash2 } from 'lucide-react'
import { initialsFrom } from '../../utils/format'
import type { FormState } from './settingsForm'

interface SavedProfileCardProps {
  slug: string
  form: FormState
  loading?: boolean
  defaultModel?: string
  confirmDelete: boolean
  deleting: boolean
  onStartDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
  onEdit: () => void
}

const providerLabel = (provider: string) =>
  provider === 'gemini' ? 'Gemini' : provider === 'openrouter' ? 'OpenRouter' : provider || 'AI'

export default function SavedProfileCard({
  slug,
  form,
  loading = false,
  defaultModel = '',
  confirmDelete,
  deleting,
  onStartDelete,
  onCancelDelete,
  onConfirmDelete,
  onEdit,
}: SavedProfileCardProps) {
  const projects = form.jira_projects
    .split(',')
    .map((project) => project.trim())
    .filter(Boolean)
  const model = form.llm_model || defaultModel

  const value = (text: string) =>
    loading ? <span className="saved-profile-skeleton" aria-label="Loading" /> : (text || '—')

  return (
    <div className="saved-profile-card">
      <div className="saved-profile-header">
        <div className="saved-profile-heading">
          <span className="saved-profile-eyebrow">Saved profile</span>
          <span className="saved-profile-subtext">This browser</span>
        </div>
        <button
          type="button"
          className="saved-profile-edit"
          onClick={onEdit}
          disabled={deleting || loading}
        >
          <PenLine size={14} strokeWidth={2} />
          Edit
        </button>
      </div>

      <div className="saved-profile-identity">
        <div className="saved-profile-avatar" aria-hidden="true">{initialsFrom(slug)}</div>
        <div className="saved-profile-identity-text">
          <div className="saved-profile-name-row">
            <span className="saved-profile-slug">{slug}</span>
            <span className="saved-profile-active">Active</span>
          </div>
          {loading ? (
            <span className="saved-profile-skeleton saved-profile-skeleton--short" aria-label="Loading" />
          ) : projects.length > 0 ? (
            <div className="saved-profile-projects">
              {projects.map((project) => (
                <span key={project} className="saved-profile-project">{project}</span>
              ))}
            </div>
          ) : (
            <span className="saved-profile-projects-empty">No projects</span>
          )}
        </div>
      </div>

      <div className="saved-profile-details">
        <div className="saved-profile-detail">
          <span className="saved-profile-detail-icon"><Mail size={16} strokeWidth={2} /></span>
          <div className="saved-profile-detail-text">
            <span className="saved-profile-detail-label">Jira email</span>
            <span className="saved-profile-detail-value">{value(form.jira_email)}</span>
          </div>
        </div>
        <div className="saved-profile-detail">
          <span className="saved-profile-detail-icon"><Globe2 size={16} strokeWidth={2} /></span>
          <div className="saved-profile-detail-text">
            <span className="saved-profile-detail-label">Jira workspace</span>
            <span className="saved-profile-detail-value">{value(form.jira_cloud_url)}</span>
          </div>
        </div>
        <div className="saved-profile-detail">
          <span className="saved-profile-detail-icon"><Cpu size={16} strokeWidth={2} /></span>
          <div className="saved-profile-detail-text">
            <span className="saved-profile-detail-label">AI model</span>
            <span className="saved-profile-detail-value">
              {value(model ? `${providerLabel(form.llm_provider)} · ${model}` : '')}
            </span>
          </div>
        </div>
      </div>

      <div className="saved-profile-lock">
        <LockKeyhole size={14} strokeWidth={2} />
        <span>Your Jira token and LLM key are never shown after saving.</span>
      </div>

      <button
        type="button"
        className="saved-profile-delete-link"
        aria-expanded={confirmDelete}
        onClick={onStartDelete}
        disabled={deleting || loading}
      >
        <Trash2 size={12} strokeWidth={2} />
        Delete profile
      </button>

      {confirmDelete && (
        <div className="saved-profile-confirm" role="group" aria-label="Confirm delete">
          <span className="saved-profile-confirm-text">
            Delete <strong>{slug}</strong>? This erases the profile and its data completely from the server.
          </span>
          <button
            type="button"
            className="saved-profile-confirm-danger"
            onClick={onConfirmDelete}
            disabled={deleting}
          >
            {deleting ? 'Deleting…' : 'Delete'}
          </button>
          <button
            type="button"
            className="saved-profile-confirm-cancel"
            onClick={onCancelDelete}
            disabled={deleting}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}
