import { Link } from 'react-router-dom'
import { Activity, ArrowRight, BarChart3, BrainCircuit, Layers, Sparkles, TrendingUp } from 'lucide-react'
import AppBrand from '../../components/AppBrand'

const FEATURES = [
  {
    icon: Activity,
    title: 'Live sprint health',
    text: 'See risk, progress, blockers, and delivery confidence in one calm view.',
  },
  {
    icon: BrainCircuit,
    title: 'AI risk scanning',
    text: 'Surface hidden dependencies and scope pressure before they derail delivery.',
  },
  {
    icon: BarChart3,
    title: 'Velocity forecasting',
    text: 'Plan the next sprint with team-specific trends instead of guesswork.',
  },
]

const BOARD_CARDS = [
  { team: 'BACKEND', sprint: 'PFIN Sprint 6', risk: 12, tone: 'amber' },
  { team: 'FRONTEND', sprint: 'PFIN Sprint 6', risk: 45, tone: 'orange' },
]

const VELOCITY_BARS = [40, 62, 52, 78, 66, 84]

export default function LandingPage() {
  return (
    <div className="welcome-page">
      <header className="welcome-header">
        <AppBrand to="/" />

        <div className="welcome-header-actions">
          <Link to="/login" className="welcome-header-login">
            Log in
          </Link>
          <Link to="/register" className="welcome-header-cta">
            Sign up
          </Link>
        </div>
      </header>

      <main className="welcome-main">
        <div className="welcome-glow welcome-glow--hero" aria-hidden="true" />

        <section className="welcome-hero">
          <span className="welcome-badge">
            <Sparkles size={11} />
            Built for teams that ship
          </span>

          <h1 className="welcome-title">
            Know your sprint.
            <br />
            <span>Before it slips.</span>
          </h1>

          <p className="welcome-subtitle">
            Agile Comrade turns sprint signals into clear, actionable insight&mdash;so product and
            engineering teams can spot risk early and deliver with confidence.
          </p>

          <div className="welcome-cta-row">
            <Link to="/register" className="welcome-cta-primary">
              Start for free <ArrowRight size={14} />
            </Link>
            <Link to="/login" className="welcome-cta-secondary">
              Login
            </Link>
          </div>

          <div className="welcome-features">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <div key={title} className="welcome-feature">
                <Icon size={15} className="welcome-feature-icon" />
                <h2 className="welcome-feature-title">{title}</h2>
                <p className="welcome-feature-text">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="welcome-board" aria-label="Sprint board preview">
          <div className="welcome-glow welcome-glow--board" aria-hidden="true" />

          <div className="welcome-board-frame">
            <div className="welcome-board-inner">
              <div className="welcome-board-bar">
                <div className="welcome-board-bar-title">
                  <span className="welcome-board-bar-icon">
                    <Layers size={9} />
                  </span>
                  <span>Sprint Board</span>
                </div>
                <span className="welcome-board-chip">Agile Comrade &middot; Q3 2026</span>
              </div>

              <div className="welcome-board-grid">
                <div className="welcome-board-board">
                  <div className="welcome-board-section-head">
                    <span>Current Sprint</span>
                    <span className="welcome-board-count">2</span>
                  </div>

                  <div className="welcome-board-cards">
                    {BOARD_CARDS.map((card) => (
                      <article key={card.team} className="welcome-mini-card">
                        <header className="welcome-mini-head">
                          <div className="welcome-mini-heading">
                            <p className="welcome-mini-team">{card.team}</p>
                            <p className="welcome-mini-sprint">{card.sprint}</p>
                          </div>
                          <span className="welcome-mini-day">Day 4/5</span>
                        </header>

                        <div className="welcome-mini-metrics">
                          <div className={`welcome-mini-ring welcome-mini-ring--${card.tone}`}>
                            {card.risk}%
                          </div>
                          <div className="welcome-mini-tiles">
                            <div className="welcome-mini-tile">6 work items</div>
                            <div className="welcome-mini-tile">21 points</div>
                          </div>
                        </div>

                        <div className="welcome-mini-progress">
                          <span />
                        </div>
                      </article>
                    ))}
                  </div>

                  <div className="welcome-board-upcoming-head">
                    <span>Upcoming Sprint</span>
                    <span className="welcome-board-rule" />
                  </div>

                  <div className="welcome-board-upcoming">
                    {[1, 2].map((item) => (
                      <div key={item} className="welcome-skeleton">
                        <span className="welcome-skeleton-line" />
                        <span className="welcome-skeleton-bar" />
                      </div>
                    ))}
                  </div>
                </div>

                <aside className="welcome-velocity">
                  <p className="welcome-velocity-title">
                    <TrendingUp size={10} /> Velocity Trend
                  </p>

                  <div className="welcome-velocity-chart" aria-hidden="true">
                    {VELOCITY_BARS.map((height, index) => (
                      <span
                        key={index}
                        className={index === VELOCITY_BARS.length - 1 ? 'is-current' : undefined}
                        style={{ height: `${height}%` }}
                      />
                    ))}
                  </div>

                  <div className="welcome-forecast">
                    <p className="welcome-forecast-label">Sprint 7 forecast</p>
                    <p className="welcome-forecast-value">
                      21<span> pts</span>
                    </p>
                    <p className="welcome-forecast-trend">
                      <TrendingUp size={8} /> Above team average
                    </p>
                  </div>
                </aside>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
