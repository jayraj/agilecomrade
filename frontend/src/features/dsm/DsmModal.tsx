import { useEffect, useState } from 'react'
import {
  CircleCheck,
  Coffee,
  Copy,
  Layers,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react'
import { apiDsmReportAi, type DsmAiBrief } from '../../api/endpoints'
import { profileApi } from '../../api'
import { useSnapshot } from '../../hooks/useSnapshot'
import { useSync } from '../../context/SyncContext'
import { describeAiFallback } from '../../utils/format'
import { briefToText, structureBrief } from './briefContent'

interface Props {
  open: boolean
  onClose: () => void
}

export default function DsmModal({ open, onClose }: Props) {
  // Mount the dialog only while open, and reuse the same AI brief for the day.
  if (!open) return null
  return <SprintBriefDialog onClose={onClose} />
}

function SprintBriefDialog({ onClose }: { onClose: () => void }) {
  const { syncIntervalSeconds, refreshKey } = useSync()
  const { snapshot } = useSnapshot(syncIntervalSeconds, refreshKey)
  const activeProfile = profileApi.activeSlug() || 'Sprint'
  const cacheKey = `srr_dsm_ai_${profileApi.activeSlug() || 'default'}_${new Date().toISOString().slice(0, 10)}`

  const [brief, setBrief] = useState<DsmAiBrief | null>(() => {
    try {
      const cached = sessionStorage.getItem(cacheKey)
      return cached ? (JSON.parse(cached) as DsmAiBrief) : null
    } catch {
      return null
    }
  })
  const [loading, setLoading] = useState(() => brief === null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const generate = async (force = false) => {
    setLoading(true)
    setError(null)
    try {
      if (!force) {
        const cached = sessionStorage.getItem(cacheKey)
        if (cached) {
          setBrief(JSON.parse(cached) as DsmAiBrief)
          return
        }
      }
      const data = await apiDsmReportAi()
      setBrief(data)
      try {
        sessionStorage.setItem(cacheKey, JSON.stringify(data))
      } catch {
        // Storage is best-effort only — the brief is still displayed.
      }
    } catch {
      setError('Could not generate the AI brief. Check your AI provider in Settings and try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!loading) return
    void generate()
    // Generate once per mount; Regenerate is the explicit refresh path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const structured = brief ? structureBrief(brief) : null
  const fallbackNote = structured && !structured.isAi
    ? describeAiFallback(structured.fallbackReason || '')
    : null

  const streams = (snapshot?.radar_data ?? []).map((card) => {
    const riskScore = Math.max(0, Math.round(card.risk_score ?? 0))
    const atRisk = (card.risk_types?.length ?? 0) > 0 || riskScore > 0
    const totalSp = card.total_sp ?? 0
    const completedSp = card.completed_sp ?? 0
    const progress = totalSp > 0 ? Math.round((completedSp / totalSp) * 100) : 0
    return {
      key: card.sprint_key,
      name: card.sprint_key,
      project: card.project_key || 'Sprint stream',
      atRisk,
      riskScore,
      progress,
    }
  })
  const hasRiskyStreams = streams.some((s) => s.atRisk)

  const copyBrief = async () => {
    if (!structured) return
    await navigator.clipboard?.writeText(briefToText(structured, 'Morning brief'))
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="modal-overlay morning-brief-overlay" role="dialog" aria-modal="true" aria-label="Morning brief" onClick={onClose}>
      <div className="modal-panel morning-brief-panel" onClick={(event) => event.stopPropagation()}>
        <div className="morning-brief-header">
          <div className="morning-brief-header-main">
            <span className="morning-brief-icon" aria-hidden="true">
              <Coffee size={16} strokeWidth={2} />
            </span>
            <div className="morning-brief-heading">
              <h2 className="morning-brief-title">Morning brief</h2>
              <p className="morning-brief-meta">{activeProfile} · CURRENT SPRINT · TODAY</p>
            </div>
          </div>
          <div className="morning-brief-header-actions">
            <button
              type="button"
              className="morning-brief-icon-btn"
              onClick={() => void generate(true)}
              disabled={loading}
              aria-label="Regenerate brief"
              title="Regenerate brief"
            >
              {loading ? <RefreshCw size={14} strokeWidth={2} className="spin" /> : <Sparkles size={14} strokeWidth={2} />}
            </button>
            <button
              type="button"
              className="morning-brief-icon-btn"
              onClick={() => void copyBrief()}
              disabled={!structured}
              aria-label={copied ? 'Copied' : 'Copy brief'}
              title={copied ? 'Copied' : 'Copy brief'}
            >
              <Copy size={14} strokeWidth={2} />
            </button>
            <button type="button" className="morning-brief-close" onClick={onClose} aria-label="Close morning brief">
              <X size={14} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="morning-brief-body">
          {loading && !structured && (
            <div className="brief-loading" role="status">
              <span className="app-loading-spinner" aria-hidden="true" />
              Generating your brief with AI…
            </div>
          )}

          {error && (
            <div className="brief-fallback-note brief-fallback-note--error" role="alert">
              <TriangleAlert size={15} strokeWidth={2} />
              <span>{error}</span>
              <button type="button" className="copy-btn" onClick={() => void generate(true)}>Try again</button>
            </div>
          )}

          {fallbackNote && (
            <div className="brief-fallback-note" role="status">
              <TriangleAlert size={15} strokeWidth={2} />
              <span>{fallbackNote} Showing the rule-based brief instead.</span>
              <button type="button" className="copy-btn" onClick={() => void generate(true)}>Try again</button>
            </div>
          )}

          {structured && (
            <>
              <section className={`morning-brief-summary ${hasRiskyStreams ? 'is-risk' : 'is-ok'}`}>
                <div className="morning-brief-section-head">
                  {hasRiskyStreams ? <ShieldAlert size={13} strokeWidth={2} /> : <CircleCheck size={13} strokeWidth={2} />}
                  <h3 className="morning-brief-section-title">Sprint health summary</h3>
                  {structured.isAi && <span className="brief-ai-badge">AI</span>}
                </div>
                <p className="morning-brief-summary-text">{structured.health}</p>
                {structured.closing && <p className="morning-brief-summary-closing">{structured.closing}</p>}
              </section>

              <section className="morning-brief-section">
                <div className="morning-brief-section-row">
                  <div className="morning-brief-section-head">
                    <Layers size={13} strokeWidth={2} className="morning-brief-section-icon" />
                    <h3 className="morning-brief-section-title morning-brief-section-title--dark">Current sprint breakdown</h3>
                  </div>
                  <span className="morning-brief-section-meta">
                    {streams.length} active stream{streams.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="morning-brief-streams">
                  {streams.map((stream) => (
                    <article key={stream.key} className={`morning-brief-stream ${stream.atRisk ? 'is-risk' : 'is-ok'}`}>
                      <div className="morning-brief-stream-top">
                        <div className="morning-brief-stream-main">
                          <div className="morning-brief-stream-name-row">
                            <p className="morning-brief-stream-name">{stream.name}</p>
                            <span className="morning-brief-stream-tag">{stream.project}</span>
                          </div>
                          <p className="morning-brief-stream-status">
                            {stream.atRisk ? `At risk · ${stream.riskScore}% risk score` : 'On track · no active delivery risks'}
                          </p>
                        </div>
                        <div className="morning-brief-stream-metrics">
                          <div className="morning-brief-stream-progress">
                            <p className="morning-brief-stream-label">Progress</p>
                            <p className="morning-brief-stream-value">{stream.progress}%</p>
                          </div>
                          <div className={`morning-brief-stream-ring ${stream.atRisk ? 'is-risk' : 'is-ok'}`} aria-label={`Risk ${stream.riskScore}%`}>
                            {stream.riskScore}%
                          </div>
                        </div>
                      </div>
                      <div className="morning-brief-stream-foot">
                        {stream.atRisk ? <ShieldAlert size={11} strokeWidth={2} /> : <CircleCheck size={11} strokeWidth={2} />}
                        <p>
                          {stream.atRisk
                            ? 'Review this sprint in the dashboard and assign a clear owner for each mitigation.'
                            : 'No tickets require escalation. Continue routine monitoring.'}
                        </p>
                      </div>
                    </article>
                  ))}
                  {!streams.length && (
                    <div className="morning-brief-empty">No active sprint streams found yet. Run Sync Now to load sprint data.</div>
                  )}
                </div>
              </section>

              <section className="morning-brief-section">
                <div className="morning-brief-section-head">
                  <MessageSquareText size={13} strokeWidth={2} className="morning-brief-section-icon" />
                  <h3 className="morning-brief-section-title morning-brief-section-title--dark">Questions for daily standup</h3>
                </div>
                <div className="morning-brief-questions">
                  {structured.meetingQuestions.map((question, index) => (
                    <div key={index} className="morning-brief-question">
                      <span className="morning-brief-question-num">{index + 1}</span>
                      <p className="morning-brief-question-text">{question}</p>
                    </div>
                  ))}
                  {!structured.meetingQuestions.length && (
                    <div className="morning-brief-empty">No standup questions generated.</div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>

        <div className="morning-brief-footer">
          <div className="morning-brief-footer-note">
            <Users size={11} strokeWidth={2} />
            <span>Prepared for the {activeProfile} daily standup</span>
          </div>
          <button type="button" className="morning-brief-primary" onClick={onClose}>Got it</button>
        </div>
      </div>
    </div>
  )
}
