import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Check,
  ClipboardList,
  LogIn,
  LogOut,
  RefreshCw,
  Settings as SettingsIcon,
  WifiOff,
} from 'lucide-react'
import AppBrand from './AppBrand'
import { initialsFrom } from '../utils/format'

interface TopStripProps {
  lastSync: string
  syncing: boolean
  offline: boolean
  onSyncNow: () => void
  activeProfile: string | null
  userEmail?: string | null
  authConfigured?: boolean
  onLoginClick?: () => void
  onLogout?: () => void
  profiles?: Array<{ slug: string }>
  onSelectProfile?: (slug: string) => void
  showAppNav?: boolean
}

export default function TopStrip({
  lastSync,
  syncing,
  offline,
  onSyncNow,
  activeProfile,
  userEmail,
  authConfigured,
  onLoginClick,
  onLogout,
  profiles = [],
  onSelectProfile,
  showAppNav = true,
}: TopStripProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const firstItemRef = useRef<HTMLAnchorElement>(null)

  const closeMenu = (restoreFocus = false) => {
    setMenuOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  // Close on outside click and Escape; move focus into the menu on open.
  useEffect(() => {
    if (!menuOpen) return
    firstItemRef.current?.focus()

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        closeMenu(true)
      }
    }

    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const handleLogout = () => {
    closeMenu()
    onLogout?.()
  }

  return (
    <header className="top-strip">
      <AppBrand to="/" />

      <div className="top-strip-actions">
        {showAppNav && (
          <>
            {offline && (
              <span className="offline-badge" role="status">
                <WifiOff size={12} />
                Offline
              </span>
            )}
            <span className="last-sync">
              {offline ? 'Showing data from' : 'Last sync:'}{' '}
              <span className="last-sync-time">{lastSync}</span>
            </span>

            <button
              type="button"
              onClick={onSyncNow}
              className="strip-sync-btn"
              disabled={syncing || !activeProfile || offline}
              title={offline ? 'You are offline — reconnecting will sync automatically' : undefined}
            >
              <RefreshCw size={14} className={syncing ? 'spin strip-sync-icon' : 'strip-sync-icon'} />
              <span className="strip-sync-label">{syncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          </>
        )}

        {authConfigured && !userEmail && (
          <button type="button" className="strip-settings-btn" aria-label="Login" title="Login" onClick={onLoginClick}>
            <LogIn size={16} />
          </button>
        )}

        {userEmail && (
          <div className="strip-profile" ref={menuRef}>
            <button
              type="button"
              ref={triggerRef}
              className="strip-profile-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Account menu"
              title={userEmail}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span className="strip-profile-avatar" aria-hidden="true">
                {initialsFrom(activeProfile || userEmail)}
              </span>
            </button>

            {menuOpen && (
              <div className="strip-profile-menu" role="menu" aria-label="Account">
                <div className="strip-profile-head">
                  <span className="strip-profile-head-avatar" aria-hidden="true">
                    {initialsFrom(activeProfile || userEmail)}
                  </span>
                  <span className="strip-profile-head-text">
                    <span className="strip-profile-head-email" title={userEmail}>{userEmail}</span>
                    <span className="strip-profile-head-meta">
                      {activeProfile ? `Profile · ${activeProfile}` : 'No active profile'}
                    </span>
                  </span>
                </div>

                <div className="strip-profile-divider" role="separator" />

                <Link
                  to="/settings"
                  ref={firstItemRef}
                  className="strip-profile-item"
                  role="menuitem"
                  onClick={() => closeMenu()}
                >
                  <SettingsIcon size={16} strokeWidth={2} />
                  Settings
                </Link>
                <Link
                  to="/raid-log"
                  className="strip-profile-item"
                  role="menuitem"
                  onClick={() => closeMenu()}
                >
                  <ClipboardList size={16} strokeWidth={2} />
                  RAID log
                </Link>
                {profiles.length > 1 && onSelectProfile && (
                  <>
                    <div className="strip-profile-divider" role="separator" />
                    <span className="strip-profile-section-label">Switch profile</span>
                    {profiles.map((profile) => {
                      const selected = profile.slug === activeProfile
                      return (
                        <button
                          key={profile.slug}
                          type="button"
                          className={`strip-profile-item${selected ? ' strip-profile-item--active' : ''}`}
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => {
                            closeMenu()
                            onSelectProfile(profile.slug)
                          }}
                        >
                          <span className="strip-profile-item-label">{profile.slug}</span>
                          {selected && <Check size={14} strokeWidth={2} className="strip-profile-check" />}
                        </button>
                      )
                    })}
                  </>
                )}
                <div className="strip-profile-divider" role="separator" />
                <button
                  type="button"
                  className="strip-profile-item strip-profile-item--danger"
                  role="menuitem"
                  onClick={handleLogout}
                >
                  <LogOut size={16} strokeWidth={2} />
                  Log out
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  )
}
