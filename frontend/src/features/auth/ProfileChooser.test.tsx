import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ProfileConfig } from '../../api'
import ProfileChooser from './ProfileChooser'

const profile = (slug: string, projects = 'PFIN'): ProfileConfig => ({
  slug,
  jira_cloud_url: 'https://acme.atlassian.net',
  jira_email: 'jira@example.com',
  jira_projects: projects,
  llm_provider: 'gemini',
  llm_model: '',
})

describe('ProfileChooser', () => {
  it('lists all owned profiles and selects the clicked one', () => {
    const onSelect = vi.fn()
    render(
      <ProfileChooser
        profiles={[profile('alpha'), profile('beta', 'MOS')]}
        email="me@example.com"
        onSelect={onSelect}
        onLogout={vi.fn()}
      />,
    )

    expect(screen.getByText('Choose a workspace')).toBeTruthy()
    expect(screen.getByText('alpha')).toBeTruthy()
    expect(screen.getByText('beta')).toBeTruthy()
    expect(screen.getByText('MOS')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /beta/ }))
    expect(onSelect).toHaveBeenCalledWith('beta')
  })


  it('shows unowned local profiles as explicit claim actions', () => {
    const onClaim = vi.fn()
    render(
      <ProfileChooser
        profiles={[profile('owned')]}
        claimableProfiles={[profile('local-legacy')]}
        email="me@example.com"
        onSelect={vi.fn()}
        onClaim={onClaim}
        onLogout={vi.fn()}
      />,
    )

    expect(screen.getByText('Local profiles not linked to this account')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /local-legacy/i }))
    expect(onClaim).toHaveBeenCalledWith('local-legacy')
  })

  it('lets the user log out from the chooser', () => {
    const onLogout = vi.fn()
    render(
      <ProfileChooser
        profiles={[profile('alpha'), profile('beta')]}
        email="me@example.com"
        onSelect={vi.fn()}
        onLogout={onLogout}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /log out/i }))
    expect(onLogout).toHaveBeenCalled()
  })
})
