import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  CheckCircle2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react'
import AppBrand from '../../components/AppBrand'
import {
  AuthApiError,
  demoLogin,
  registerAndSignIn,
  sendOtp,
  sendPasswordResetOtp,
  setPending,
  signInWithPassword,
  supabaseAuthConfigured,
  verifyEmailOtp,
  verifyRecoveryOtpAndResetPassword,
} from '../../auth/supabaseAuth'

interface Props {
  mode: 'login' | 'register'
  onAuthed: (email: string) => Promise<void> | void
}

const RESEND_SECONDS = 60
const MIN_PASSWORD = 8

export default function AuthPage({ mode, onAuthed }: Props) {
  const navigate = useNavigate()
  const location = useLocation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [step, setStep] = useState<'password' | 'otp'>('password')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [resetMode, setResetMode] = useState(false)
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request')
  const [newPassword, setNewPassword] = useState('')
  const [cooldown, setCooldown] = useState(0)

  const isRegister = mode === 'register'
  const otpStep = !resetMode && step === 'otp'
  const resetConfirm = resetMode && resetStep === 'confirm'
  const otpReady = otp.length === 6
  const next = useMemo(() => new URLSearchParams(location.search).get('next') || '/', [location.search])

  useEffect(() => {
    if (cooldown <= 0) return
    const id = window.setTimeout(() => setCooldown((s) => s - 1), 1000)
    return () => window.clearTimeout(id)
  }, [cooldown])

  const startCooldown = () => setCooldown(RESEND_SECONDS)
  const resendLabel = (idle: string) => (cooldown > 0 ? `Resend in ${cooldown}s` : idle)

  const title = resetMode
    ? (resetConfirm ? 'Choose a new password' : 'Reset your password')
    : otpStep
      ? 'Verify your email'
      : isRegister
        ? 'Create your account'
        : 'Welcome back'

  const subtitle = resetMode
    ? (resetConfirm
        ? `Enter the code we sent to ${email || 'your email'} and choose a new password.`
        : 'Enter your email and we’ll send a reset code.')
    : otpStep
      ? `Enter the 6-digit code we emailed to ${email || 'your email'}.`
      : isRegister
        ? 'Start turning sprint signals into confident decisions.'
        : 'Sign in to continue to your sprint dashboard.'

  const StepIcon = resetMode || otpStep ? Mail : isRegister ? User : LockKeyhole
  const authReady = supabaseAuthConfigured()

  const sendCode = async (purpose: 'login' | 'register') => {
    try {
      await sendOtp(email.trim(), purpose)
      return isRegister
        ? 'Code sent. Enter it to verify your email and create the account.'
        : 'Password verified. Enter the code we emailed you.'
    } catch (e) {
      // A recent code is still valid; let the user enter it instead of
      // bouncing them back to the password step.
      if (e instanceof AuthApiError && e.status === 429) {
        return 'A code was sent recently. Enter the newest code from your inbox — you can resend once the timer ends.'
      }
      throw e
    }
  }

  const submitPassword = async () => {
    setBusy(true); setErr(null); setMsg(null)
    try {
      if (!email.trim() || !password.trim()) throw new Error('Email and password are required.')
      if (isRegister && password.length < MIN_PASSWORD) {
        throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`)
      }
      if (!isRegister) await signInWithPassword(email.trim(), password)
      setMsg(await sendCode(isRegister ? 'register' : 'login'))
      setStep('otp')
      startCooldown()
    } catch (e: any) {
      setErr(e?.message || 'Authentication failed.')
    } finally { setBusy(false) }
  }

  const submitOtp = async () => {
    setBusy(true); setErr(null)
    try {
      if (otp.length !== 6) throw new Error('Enter the 6-digit code from your email.')
      const session = isRegister
        ? await registerAndSignIn(email.trim(), password, otp, name.trim() || undefined)
        : await verifyEmailOtp(email.trim(), otp)
      await onAuthed(session.user?.email || email.trim())
      navigate(next, { replace: true })
    } catch (e: any) {
      setErr(e?.message || 'Invalid or expired code.')
    } finally { setBusy(false) }
  }

  const resend = async () => {
    setBusy(true); setErr(null); setMsg(null)
    try {
      await sendOtp(email.trim(), isRegister ? 'register' : 'login')
      setMsg('A new code was sent to your email.')
      startCooldown()
    } catch (e: any) {
      setErr(e?.message || 'Could not resend the code.')
    } finally { setBusy(false) }
  }

  const startReset = async () => {
    setBusy(true); setErr(null); setMsg(null)
    try {
      if (!email.trim()) throw new Error('Enter your email first.')
      await sendPasswordResetOtp(email.trim())
      setResetStep('confirm')
      setMsg('Reset code sent. It expires in 10 minutes.')
      startCooldown()
    } catch (e: any) {
      setErr(e?.message || 'Could not send the reset code.')
    } finally { setBusy(false) }
  }

  const confirmReset = async () => {
    setBusy(true); setErr(null); setMsg(null)
    try {
      if (!otp.trim() || !newPassword.trim()) throw new Error('Code and new password are required.')
      if (newPassword.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`)
      const session = await verifyRecoveryOtpAndResetPassword(email.trim(), otp.trim(), newPassword)
      await onAuthed(session.user?.email || email.trim())
      navigate(next, { replace: true })
    } catch (e: any) {
      setErr(e?.message || 'Could not reset the password.')
    } finally { setBusy(false) }
  }

  const leaveReset = () => {
    setResetMode(false)
    setResetStep('request')
    setOtp('')
    setNewPassword('')
    setErr(null)
    setMsg(null)
  }

  const runDemoLogin = async () => {
    setBusy(true); setErr(null); setMsg(null)
    try {
      const session = await demoLogin()
      await onAuthed(session.user?.email || 'demo@local')
      navigate(next, { replace: true })
    } catch (e: any) {
      const message = e?.message || 'Demo login is unavailable.'
      // When demo is not configured the endpoint returns 404; show a clear hint.
      if (/not available|404/i.test(message)) {
        setErr('Live demo is not available on this environment.')
      } else {
        setErr(message)
      }
    } finally { setBusy(false) }
  }

  return (
    <div className="auth-page">
      <header className="auth-page-header">
        <AppBrand to="/" />
        <Link to={isRegister ? '/login' : '/register'} className="auth-header-link">
          {isRegister ? 'Log in' : 'Create account'}
        </Link>
      </header>

      <div className="auth-layout">
        <section className="auth-panel">
          <div className="auth-form-area">
          <div className="auth-form-wrap">
            <span className="auth-icon-tile">
              <StepIcon size={19} />
            </span>
            <h1 className="auth-title">{title}</h1>
            <p className="auth-subtitle">{subtitle}</p>

            {!authReady && (
              <div className="auth-alert auth-alert--error">
                Supabase Auth is not configured. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>.
              </div>
            )}
            {err && <div className="auth-alert auth-alert--error">{err}</div>}
            {msg && <div className="auth-alert auth-alert--ok">{msg}</div>}

            {resetMode ? (
              resetConfirm ? (
                <form className="auth-form" onSubmit={(e) => { e.preventDefault(); void confirmReset() }}>
                  <label className="auth-field">
                    <span className="auth-label">Reset code</span>
                    <span className="auth-input-wrap">
                      <ShieldCheck size={14} className="auth-input-icon" />
                      <input
                        className="auth-input auth-input--code"
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="6-digit code from email"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={6}
                        autoComplete="one-time-code"
                        autoFocus
                        required
                      />
                    </span>
                    <span className="auth-hint">The code expires in 10 minutes. Check your spam folder if it has not arrived.</span>
                  </label>
                  <label className="auth-field">
                    <span className="auth-label">New password</span>
                    <span className="auth-input-wrap">
                      <LockKeyhole size={14} className="auth-input-icon" />
                      <input
                        className="auth-input"
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={`At least ${MIN_PASSWORD} characters`}
                        autoComplete="new-password"
                      />
                    </span>
                  </label>
                  <button
                    type="submit"
                    className="auth-submit"
                    disabled={busy || !authReady || !otpReady || newPassword.length < MIN_PASSWORD}
                  >
                    {busy ? 'Resetting…' : 'Verify & set new password'} {!busy && <ArrowRight size={14} />}
                  </button>
                  <div className="auth-form-actions">
                    <button
                      type="button"
                      className="auth-link"
                      onClick={() => { setResetStep('request'); setOtp(''); setNewPassword(''); setMsg(null); setErr(null) }}
                    >
                      Back
                    </button>
                    <button type="button" className="auth-link" disabled={busy || cooldown > 0} onClick={() => void startReset()}>
                      {resendLabel('Resend code')}
                    </button>
                  </div>
                </form>
              ) : (
                <form className="auth-form" onSubmit={(e) => { e.preventDefault(); void startReset() }}>
                  <label className="auth-field">
                    <span className="auth-label">Work email</span>
                    <span className="auth-input-wrap">
                      <Mail size={14} className="auth-input-icon" />
                      <input
                        className="auth-input"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@company.com"
                        autoComplete="email"
                        required
                      />
                    </span>
                  </label>
                  <button type="submit" className="auth-submit" disabled={busy || !authReady}>
                    {busy ? 'Sending…' : 'Send reset code'} {!busy && <ArrowRight size={14} />}
                  </button>
                  <div className="auth-form-actions">
                    <button type="button" className="auth-link" onClick={leaveReset}>
                      Back to log in
                    </button>
                  </div>
                </form>
              )
            ) : otpStep ? (
              <form className="auth-form" onSubmit={(e) => { e.preventDefault(); void submitOtp() }}>
                <label className="auth-field">
                  <span className="auth-label">One-time code</span>
                  <span className="auth-input-wrap">
                    <ShieldCheck size={14} className="auth-input-icon" />
                    <input
                      className="auth-input auth-input--code"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Enter 6-digit code"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      autoComplete="one-time-code"
                      autoFocus
                      required
                    />
                  </span>
                  <span className="auth-hint">The code expires in 10 minutes. Check your spam folder if it has not arrived.</span>
                </label>
                <button type="submit" className="auth-submit" disabled={busy || !otpReady}>
                  {busy ? 'Verifying…' : 'Verify & continue'} {!busy && <ArrowRight size={14} />}
                </button>
                <div className="auth-form-actions">
                  <button
                    type="button"
                    className="auth-link"
                    onClick={() => { setStep('password'); setOtp(''); setMsg(null); setErr(null); setPending(null) }}
                  >
                    Use a different email
                  </button>
                  <button type="button" className="auth-link" disabled={busy || cooldown > 0} onClick={() => void resend()}>
                    {resendLabel('Resend code')}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <form className="auth-form" onSubmit={(e) => { e.preventDefault(); void submitPassword() }}>
                  {isRegister && (
                    <label className="auth-field">
                      <span className="auth-label">Full name <span className="auth-optional">(optional)</span></span>
                      <span className="auth-input-wrap">
                        <User size={14} className="auth-input-icon" />
                        <input
                          className="auth-input"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Jordan Davis"
                          autoComplete="name"
                        />
                      </span>
                    </label>
                  )}
                  <label className="auth-field">
                    <span className="auth-label">Work email</span>
                    <span className="auth-input-wrap">
                      <Mail size={14} className="auth-input-icon" />
                      <input
                        className="auth-input"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@company.com"
                        autoComplete="email"
                        required
                      />
                    </span>
                  </label>
                  <label className="auth-field">
                    <span className="auth-label">Password</span>
                    <span className="auth-input-wrap">
                      <LockKeyhole size={14} className="auth-input-icon" />
                      <input
                        className="auth-input"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={isRegister ? `At least ${MIN_PASSWORD} characters` : 'Enter your password'}
                        autoComplete={isRegister ? 'new-password' : 'current-password'}
                        required
                      />
                    </span>
                  </label>
                  {!isRegister && (
                    <div className="auth-inline-end">
                      <button
                        type="button"
                        className="auth-link"
                        onClick={() => { setResetMode(true); setErr(null); setMsg(null); setOtp('') }}
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}
                  <button type="submit" className="auth-submit" disabled={busy || !authReady}>
                    {busy ? 'Please wait…' : (isRegister ? 'Create account' : 'Log in')} {!busy && <ArrowRight size={14} />}
                  </button>
                </form>

                <div className="auth-demo">
                  <div className="auth-demo-divider" role="separator" aria-label="or">
                    <span>or</span>
                  </div>
                  <button
                    type="button"
                    className="auth-demo-btn"
                    disabled={busy || !authReady}
                    onClick={() => void runDemoLogin()}
                  >
                    Explore the demo
                  </button>
                  <p className="auth-demo-note">Explore a real demo workspace — no account or setup needed.</p>
                </div>

                <p className="auth-switch">
                  {isRegister ? 'Already have an account?' : 'New to Agile Comrade?'}{' '}
                  <Link to={isRegister ? '/login' : '/register'}>
                    {isRegister ? 'Log in' : 'Create an account'}
                  </Link>
                </p>
                {isRegister && (
                  <p className="auth-terms">
                    By creating an account, you agree to our Terms of Service. Read how we handle data in our{' '}
                    <a href="/privacy.html" target="_blank" rel="noreferrer">Privacy Policy</a>.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      <aside className="auth-aside" aria-hidden="true">
        <div className="auth-aside-glow auth-aside-glow--sky" />
        <div className="auth-aside-glow auth-aside-glow--violet" />

        <div className="auth-aside-content">
          <span className="auth-aside-icon">
            <ShieldCheck size={22} />
          </span>
          <blockquote className="auth-quote">
            &ldquo;We stopped reacting to sprint risk and started seeing it coming.&rdquo;
          </blockquote>
          <div className="auth-person">
            <span className="auth-avatar">JD</span>
            <span className="auth-person-text">
              <span className="auth-person-name">Jordan Davis</span>
              <span className="auth-person-role">Engineering Lead · PFIN</span>
            </span>
          </div>
          <ul className="auth-perks">
            {['Early risk signals', 'Clear forecasts', 'Focused teams'].map((item) => (
              <li key={item}>
                <CheckCircle2 size={11} /> {item}
              </li>
            ))}
          </ul>
        </div>
      </aside>
      </div>
    </div>
  )
}
