import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Link2 } from 'lucide-react'
import type { ProfileConfig } from '../../api'
import SavedProfileCard from './SavedProfileCard'
import ProfileForm from './ProfileForm'
import { useProfileSettings } from './useProfileSettings'

interface SettingsProps {
  onSelectProfile: (slug: string | null) => void
  claimableProfiles?: ProfileConfig[]
  onClaimProfile?: (slug: string) => void | Promise<void>
}

export default function Settings({
  onSelectProfile,
  claimableProfiles = [],
  onClaimProfile,
}: SettingsProps) {
  const [claimingSlug, setClaimingSlug] = useState<string | null>(null)
  const {
    form,
    currentSlug,
    confirmDelete,
    deleting,
    loading,
    isCreate,
    isView,
    isEdit,
    readOnly,
    defaultModels,
    fieldErrors,
    fieldErrorList,
    message,
    testing,
    saving,
    testResult,
    set,
    switchProvider,
    enterEdit,
    cancelEdit,
    testConnection,
    saveProfile,
    startDelete,
    cancelDelete,
    confirmDeleteNow,
  } = useProfileSettings(onSelectProfile)

  const handleClaim = async (slug: string) => {
    if (!onClaimProfile || claimingSlug) return
    setClaimingSlug(slug)
    try {
      await onClaimProfile(slug)
    } finally {
      setClaimingSlug(null)
    }
  }

  return (
    <div className="settings-page">
      <Link to="/" className="settings-breadcrumb" aria-label="Navigation">
        <ArrowLeft size={16} strokeWidth={2} />
        Go to Dashboard
      </Link>
      <h2 className="settings-title">Settings</h2>
      <p className="settings-intro">
        Configure your Jira Cloud workspace and LLM provider. Profile data is stored in Supabase; Jira API token and LLM API key are encrypted at rest. Your access token stays only in this browser; the server stores only its SHA-256 hash.
      </p>

      <p className="token-note settings-guide-link">
        New to Agile Comrade?{' '}
        <a href="/user-guide.html" target="_blank" rel="noreferrer">Read the User Guide →</a>
      </p>

      {claimableProfiles.length > 0 && onClaimProfile && (
        <div className="settings-claimable">
          <h3 className="settings-claimable-title">Local profiles on this browser</h3>
          <p className="settings-claimable-text">
            These profiles are saved only in this browser and are not linked to your account yet. Claim one to sync it with the signed-in account.
          </p>
          <ul className="settings-claimable-list">
            {claimableProfiles.map((profile) => (
              <li key={profile.slug} className="settings-claimable-item">
                <span className="settings-claimable-slug">{profile.slug}</span>
                <button
                  type="button"
                  className="settings-claimable-btn"
                  onClick={() => void handleClaim(profile.slug)}
                  disabled={claimingSlug !== null}
                >
                  <Link2 size={14} strokeWidth={2} />
                  {claimingSlug === profile.slug ? 'Claiming…' : 'Claim to this account'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {currentSlug && !isCreate && (
        <>
          {message?.kind === 'ok' && (
            <div className={`form-message ${message.kind}`}>{message.text}</div>
          )}
          {message?.kind === 'err' && isView && (
            <div className={`form-message ${message.kind}`}>{message.text}</div>
          )}
          <SavedProfileCard
            slug={currentSlug}
            form={form}
            loading={loading}
            defaultModel={defaultModels[form.llm_provider] || ''}
            confirmDelete={confirmDelete}
            deleting={deleting}
            onStartDelete={startDelete}
            onCancelDelete={cancelDelete}
            onConfirmDelete={() => void confirmDeleteNow(currentSlug)}
            onEdit={enterEdit}
          />
        </>
      )}

      {isCreate && (
        <div className="no-data">
          <p>No profile saved in this browser yet. Create your first one below.</p>
        </div>
      )}

      {isCreate && message?.kind === 'ok' && (
        <div className={`form-message ${message.kind}`}>{message.text}</div>
      )}

      {!isView && (
        <ProfileForm
          form={form}
          currentSlug={currentSlug}
          isCreate={isCreate}
          isEdit={isEdit}
          isView={isView}
          readOnly={readOnly}
          defaultModels={defaultModels}
          fieldErrors={fieldErrors}
          fieldErrorList={fieldErrorList}
          message={message}
          testing={testing}
          saving={saving}
          testResult={testResult}
          onFieldChange={set}
          onSwitchProvider={switchProvider}
          onTestConnection={testConnection}
          onSave={saveProfile}
          onCancelEdit={cancelEdit}
        />
      )}
    </div>
  )
}
