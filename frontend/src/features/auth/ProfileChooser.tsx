import { Layers, LogOut } from 'lucide-react'
import type { ProfileConfig } from '../../api'

interface Props {
  profiles: ProfileConfig[]
  claimableProfiles?: ProfileConfig[]
  email: string | null
  onSelect: (slug: string) => void
  onClaim?: (slug: string) => void
  onLogout: () => void
}

export default function ProfileChooser({
  profiles,
  claimableProfiles = [],
  email,
  onSelect,
  onClaim,
  onLogout,
}: Props) {
  return (
    <div className="profile-chooser">
      <div className="profile-chooser-card">
        <span className="profile-chooser-icon" aria-hidden="true">
          <Layers size={22} />
        </span>
        <h1 className="profile-chooser-title">Choose a workspace</h1>
        <p className="profile-chooser-subtitle">
          {email ? `Signed in as ${email}. ` : ''}
          This account has {profiles.length} profiles — pick one to open. You can switch again
          anytime from the account menu.
        </p>

        <ul className="profile-chooser-list">
          {profiles.map((profile) => {
            const meta = profile.jira_projects?.trim()
            return (
              <li key={profile.slug}>
                <button
                  type="button"
                  className="profile-chooser-option"
                  onClick={() => onSelect(profile.slug)}
                >
                  <span className="profile-chooser-option-icon" aria-hidden="true">
                    <Layers size={18} />
                  </span>
                  <span className="profile-chooser-option-text">
                    <span className="profile-chooser-option-slug">{profile.slug}</span>
                    {meta && <span className="profile-chooser-option-meta">{meta}</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>

        {claimableProfiles.length > 0 && onClaim && (
          <div className="profile-chooser-claimable">
            <p className="profile-chooser-claimable-title">Local profiles not linked to this account</p>
            <ul className="profile-chooser-list">
              {claimableProfiles.map((profile) => (
                <li key={profile.slug}>
                  <button
                    type="button"
                    className="profile-chooser-option profile-chooser-option--claim"
                    onClick={() => onClaim(profile.slug)}
                  >
                    <span className="profile-chooser-option-icon" aria-hidden="true">
                      <Layers size={18} />
                    </span>
                    <span className="profile-chooser-option-text">
                      <span className="profile-chooser-option-slug">{profile.slug}</span>
                      <span className="profile-chooser-option-meta">
                        Local profile — claim to this account
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <button type="button" className="profile-chooser-logout" onClick={onLogout}>
          <LogOut size={14} strokeWidth={2} />
          Log out
        </button>
      </div>
    </div>
  )
}
