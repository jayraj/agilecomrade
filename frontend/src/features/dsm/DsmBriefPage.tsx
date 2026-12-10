import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardCheck, Copy, Download, Printer } from 'lucide-react'
import { apiDsmReport, apiDsmReportHtml, type DsmBrief } from '../../api/endpoints'
import { useSync } from '../../context/SyncContext'
import { useSnapshot } from '../../hooks/useSnapshot'

export default function DsmBriefPage() {
  const { syncIntervalSeconds, refreshKey } = useSync()
  const { snapshot, loading, noProfile } = useSnapshot(syncIntervalSeconds, refreshKey)
  const [brief, setBrief] = useState<DsmBrief | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!snapshot) return
    apiDsmReport().then(setBrief).catch(() => setError('Could not load DSM brief.'))
  }, [snapshot?.last_sync])

  if (noProfile) return <div className="detail-shell"><div className="detail-shell-body"><div className="no-data"><p>No profile configured yet. <Link to="/settings">Go to Settings</Link></p></div></div></div>
  if ((loading && !snapshot) || (!brief && !error)) return <div className="detail-shell"><div className="detail-shell-body"><div className="loading">Loading DSM brief...</div></div></div>
  if (error || !brief) return <div className="detail-shell"><div className="detail-shell-body"><div className="no-data"><p>{error || 'No data'}</p></div></div></div>

  const copyText = async () => {
    const lines: string[] = []
    lines.push(`DSM Brief (${new Date().toISOString().slice(0, 10)})`)
    lines.push('')
    lines.push('Overall brief:')
    brief.overall_brief.forEach((b) => lines.push(`- ${b}`))
    lines.push('')
    lines.push('Questions to ask:')
    brief.questions.forEach((q) => lines.push(`- ${q.ticket_key || 'No ticket'} (${q.owner || 'Unassigned'}, ${q.severity || 'n/a'}) ${q.question}`))
    await navigator.clipboard.writeText(lines.join('\n'))
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  const downloadJson = async () => {
    const blob = new Blob([JSON.stringify(brief, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `dsm-brief-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const downloadHtml = async () => {
    const html = await apiDsmReportHtml()
    const blob = new Blob([html], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `dsm-brief-${new Date().toISOString().slice(0, 10)}.html`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="detail-shell">
      <div className="detail-shell-header">
        <div className="detail-shell-header-left">
          <div className="detail-shell-eyebrow">DAILY SCRUM</div>
          <h1 className="detail-shell-title"><ClipboardCheck size={20} style={{ verticalAlign: 'text-bottom' }} /> DSM Brief</h1>
          <p className="detail-shell-subtitle">Overall brief + ticket-linked questions for today’s standup. Generated from last sync: {brief.last_sync ? new Date(brief.last_sync).toLocaleString() : '—'}.</p>
        </div>
        <div className="detail-shell-header-right">
          <button type="button" className="copy-btn" onClick={() => void copyText()}><Copy size={14} /> {copied ? 'Copied' : 'Copy'}</button>
          <button type="button" className="copy-btn" onClick={() => void downloadJson()}><Download size={14} /> JSON</button>
          <button type="button" className="copy-btn" onClick={() => void downloadHtml()}><Download size={14} /> HTML</button>
          <button type="button" className="draft-btn" onClick={() => window.print()}><Printer size={14} /> Print</button>
        </div>
      </div>

      <div className="detail-shell-body">
        <section className="standup-card" style={{ marginBottom: 16 }}>
          <h2 className="standup-card-title">Overall brief</h2>
          <ul className="standup-list">
            {brief.overall_brief.length ? brief.overall_brief.map((line, i) => <li key={i} className="standup-list-item"><span className="standup-item-text">{line}</span></li>) : <li className="standup-list-item muted">No brief yet. Run Sync Now.</li>}
          </ul>
        </section>

        {brief.focus_items.length > 0 && (
          <section className="standup-card" style={{ marginBottom: 16 }}>
            <h2 className="standup-card-title">Top focus items</h2>
            <ul className="standup-list">
              {brief.focus_items.map((f, i) => (
                <li key={`${f.ticket_key || i}`} className="standup-list-item" style={{ alignItems: 'flex-start' }}>
                  <span className={`severity-badge ${(f.severity || 'medium').toLowerCase()}`}>{(f.severity || 'MEDIUM').toLowerCase()}</span>
                  <span className="standup-item-text"><strong>{f.ticket_key || 'No ticket'}</strong> — {f.summary} <span className="action-meta">({f.owner || 'Unassigned'})</span></span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="standup-card" style={{ marginBottom: 16 }}>
          <h2 className="standup-card-title">Questions to ask (ticket #)</h2>
          <ul className="standup-list">
            {brief.questions.map((q, i) => (
              <li key={`${q.ticket_key || 'none'}-${i}`} className="standup-list-item" style={{ alignItems: 'flex-start' }}>
                <span className={`severity-badge ${(q.severity || 'medium').toLowerCase()}`}>{(q.severity || 'MEDIUM').toLowerCase()}</span>
                <span className="standup-item-text">
                  <strong>{q.ticket_key || 'No ticket'}</strong> <span className="action-meta">· {q.owner || 'Unassigned'}{q.sprint_name ? ` · ${q.sprint_name}` : ''}{q.age_days != null ? ` · ${q.age_days}d` : ''}</span>
                  <div style={{ marginTop: 4 }}>{q.question}</div>
                  {q.reason && <div className="action-meta" style={{ marginTop: 4 }}>Why: {q.reason}</div>}
                </span>
              </li>
            ))}
            {!brief.questions.length && <li className="standup-list-item muted">No questions generated. Risks/actions will appear after sync.</li>}
          </ul>
        </section>

        {brief.open_actions && brief.open_actions.length > 0 && (
          <section className="standup-card">
            <h2 className="standup-card-title">Open actions to confirm</h2>
            <ul className="standup-list">
              {brief.open_actions.slice(0, 8).map((a, i) => (
                <li key={i} className="standup-list-item"><span className="standup-item-text"><strong>{a.issue_key || 'Sprint'}</strong> — {a.text} <span className="action-meta">({a.owner || 'Unassigned'}{a.due_date ? `, due ${a.due_date}` : ''})</span></span></li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
