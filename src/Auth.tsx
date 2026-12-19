import { useRef, useState, type FormEvent } from 'react'
import './Auth.css'
import { supabase } from './lib/supabase'
import { trackEvent } from './analytics'

export type AuthView =
  | 'welcome'
  | 'login'
  | 'signup'
  | 'guest'
  | 'forgot-password'
  | 'reset-password'
  | 'upgrade'

type AuthScreenProps = {
  view: AuthView
  hasSession: boolean
  onNavigate: (view: AuthView) => void
}

function AuthBrand() {
  return (
    <a className="auth-brand" href="/" aria-label="Trackaa home">
      <img src="/trackaa-logo.png" alt="TRACKAA logo" />
    </a>
  )
}

const AUTH_TIMEOUT_MESSAGE = 'This is taking too long. Check your connection and try again.'

function isInAppBrowser(): boolean {
  try {
    return /(WhatsApp|Instagram|FBAN|FBAV|Facebook|Telegram|Twitter)/i.test(window.navigator.userAgent)
  } catch {
    return false
  }
}

function withAuthTimeout<T>(request: PromiseLike<T>): Promise<T> {
  let timeout: number
  const timedOut = new Promise<never>((_, reject) => {
    timeout = window.setTimeout(() => reject(new Error(AUTH_TIMEOUT_MESSAGE)), 15_000)
  })
  return Promise.race([Promise.resolve(request), timedOut]).finally(() => window.clearTimeout(timeout))
}

export function AuthScreen({ view, hasSession, onNavigate }: AuthScreenProps) {
  const formRef = useRef<HTMLFormElement>(null)
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [showInAppBrowserBanner, setShowInAppBrowserBanner] = useState(isInAppBrowser)

  const isSignup = view === 'signup'
  const isGuest = view === 'guest'
  const isLogin = view === 'login'
  const isForgotPassword = view === 'forgot-password'
  const isResetPassword = view === 'reset-password'
  const isUpgrade = view === 'upgrade'
  const isWelcome = view === 'welcome'

  async function submitAuthForm() {
    if (busy) return
    setError('')
    setMessage('')

    const formData = formRef.current ? new FormData(formRef.current) : null
    const submittedName = String(formData?.get('full_name') ?? fullName)
    const submittedEmail = String(formData?.get('email') ?? email)
    const submittedPassword = String(formData?.get('password') ?? password)
    const submittedConfirmPassword = String(formData?.get('confirm_password') ?? confirmPassword)

    if ((isSignup || isResetPassword || isUpgrade) && submittedPassword !== submittedConfirmPassword) {
      setError('Your passwords do not match.')
      return
    }

    if (isResetPassword && !hasSession) {
      setError('This password reset link is invalid or expired. Request a new reset link.')
      return
    }

    setBusy(true)
    try {
      if (isSignup) {
        const { data, error: authError } = await withAuthTimeout(supabase.auth.signUp({
          email: submittedEmail.trim(),
          password: submittedPassword,
          options: {
            data: { full_name: submittedName.trim() },
            emailRedirectTo: `${window.location.origin}/login`,
          },
        }))
        if (authError) throw authError
        trackEvent('signup')
        if (data.session) {
          onNavigate('welcome')
        } else {
          setMessage('Check your email for a confirmation link, then come back to log in.')
        }
      } else if (isLogin) {
        const { error: authError } = await withAuthTimeout(
          supabase.auth.signInWithPassword({
            email: submittedEmail.trim(),
            password: submittedPassword,
          }),
        )
        if (authError) throw authError
        onNavigate('welcome')
      } else if (isGuest) {
        const { error: authError } = await supabase.auth.signInAnonymously({
          options: { data: { full_name: submittedName.trim() } },
        })
        if (authError) throw authError
        trackEvent('guest_start')
        onNavigate('welcome')
      } else if (isForgotPassword) {
        const { error: authError } = await supabase.auth.resetPasswordForEmail(submittedEmail.trim(), {
          redirectTo: `${window.location.origin}/reset-password`,
        })
        if (authError) throw authError
        setMessage('If an account exists for this email, we’ve sent a password reset link.')
      } else if (isResetPassword) {
        const { error: authError } = await supabase.auth.updateUser({ password: submittedPassword })
        if (authError) throw authError
        setMessage('Your password has been updated.')
      } else if (isUpgrade) {
        const { error: authError } = await supabase.auth.updateUser({
          email: submittedEmail.trim(),
          password: submittedPassword,
        })
        if (authError) throw authError
        setMessage('Your account is upgraded. Check your email to confirm the new address if prompted.')
      }
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submitAuthForm()
  }

  function handleAuthButtonClick() {
    if (!formRef.current || formRef.current.reportValidity()) {
      void submitAuthForm()
    }
  }

  async function continueWithGoogle() {
    setError('')
    setBusy(true)
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/dashboard` },
    })
    if (authError) {
      setError(authError.message)
      setBusy(false)
    }
  }

  const title = isWelcome
    ? 'Your money, with more clarity.'
    : isSignup
      ? 'Create your account'
      : isGuest
        ? 'Start with a guest account'
        : isForgotPassword
          ? 'Reset your password'
          : isResetPassword
            ? 'Choose a new password'
            : isUpgrade
              ? 'Keep your progress'
              : 'Welcome back'

  const subtitle = isWelcome
    ? 'A calmer way to know where every naira goes.'
    : isSignup
      ? 'A few details and you’re on your way.'
      : isGuest
        ? 'Add your name to create a private guest account.'
        : isForgotPassword
          ? 'We’ll email you a secure link to reset it.'
          : isResetPassword
            ? 'Choose a strong password for your account.'
            : isUpgrade
              ? 'Add an email and password to secure your guest account.'
              : 'Log in to pick up where you left off.'

  return (
    <main className="auth-page">
      <section className="auth-story">
        <AuthBrand />
        <div className="auth-story-copy">
          <span className="auth-story-mark">✳</span>
          <p>Small steps.<br />Better money habits.</p>
          <span>Know where every naira goes.</span>
        </div>
        <span className="auth-story-footer">Your money journey, made clearer.</span>
      </section>

      <section className="auth-content">
        <div className="auth-card">
          <AuthBrand />
          <p className="auth-eyebrow">WELCOME TO TRACKAA</p>
          <h1>{title}</h1>
          <p className="auth-subtitle">{subtitle}</p>

          {isWelcome && showInAppBrowserBanner && (
            <aside className="auth-browser-banner" role="status">
              <button
                type="button"
                className="auth-browser-banner-close"
                aria-label="Dismiss browser tip"
                onClick={() => setShowInAppBrowserBanner(false)}
              >
                ×
              </button>
              <strong>For the best experience, open this link in Safari or Chrome.</strong>
              <ol>
                <li>Tap the browser menu or share icon.</li>
                <li>Choose “Open in Safari” or “Open in Chrome”.</li>
              </ol>
            </aside>
          )}

          {error && <div className="auth-alert auth-error" role="alert">{error}</div>}
          {message && <div className="auth-alert auth-success" role="status">{message}</div>}

          {isWelcome ? (
            <div className="auth-actions">
              <button className="auth-button auth-primary" onClick={() => onNavigate('signup')}>Create an account</button>
              <button className="auth-button auth-secondary" onClick={() => onNavigate('login')}>Log in</button>
              <button className="auth-button auth-google-button" onClick={() => void continueWithGoogle()} disabled={busy}>Continue with Google</button>
              <button className="auth-guest-link" onClick={() => onNavigate('guest')}>Continue as Guest <span>→</span></button>
            </div>
          ) : (
            <>
              {isResetPassword && !hasSession && !error && (
                <div className="auth-alert auth-error" role="status">Open the password reset link from your email to continue.</div>
              )}
              {(!isResetPassword || hasSession) && !message.includes('password has been updated') && (
                <form className="auth-form" ref={formRef} onSubmit={handleSubmit}>
                  {(isSignup || isGuest) && (
                    <>
                      <label htmlFor="full-name">Full name</label>
                      <input id="full-name" name="full_name" autoComplete="name" required maxLength={80} value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="e.g. Ada Okafor" />
                    </>
                  )}

                  {(isLogin || isSignup || isForgotPassword || isUpgrade) && (
                    <>
                      <label htmlFor="email">Email address</label>
                      <input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
                    </>
                  )}

                  {(isLogin || isSignup || isResetPassword || isUpgrade) && (
                    <>
                      <label htmlFor="password">{isResetPassword ? 'New password' : 'Password'}</label>
                      <input id="password" name="password" type="password" autoComplete={isLogin ? 'current-password' : 'new-password'} minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" />
                    </>
                  )}

                  {(isSignup || isResetPassword || isUpgrade) && (
                    <>
                      <label htmlFor="confirm-password">Confirm password</label>
                      <input id="confirm-password" name="confirm_password" type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter your password again" />
                    </>
                  )}

                  {isLogin && (
                    <button className="auth-inline-link forgot-link" type="button" onClick={() => onNavigate('forgot-password')}>Forgot password?</button>
                  )}

                  <button className="auth-button auth-primary" type="button" onClick={handleAuthButtonClick} disabled={busy}>
                    {busy ? 'Please wait…' : isSignup ? 'Create account' : isGuest ? 'Continue as Guest' : isForgotPassword ? 'Send reset link' : isResetPassword ? 'Save new password' : isUpgrade ? 'Upgrade account' : 'Log in'}
                  </button>
                </form>
              )}

              {isLogin && (
                <>
                  <button className="auth-button auth-google-button" onClick={() => void continueWithGoogle()} disabled={busy}>Continue with Google</button>
                  <button className="auth-button auth-guest-button" onClick={() => onNavigate('guest')}>Continue as Guest</button>
                </>
              )}
              {isForgotPassword && message && (
                <button className="auth-button auth-primary auth-return-button" onClick={() => onNavigate('login')}>Back to log in</button>
              )}
              {isResetPassword && message.includes('password has been updated') && (
                <button className="auth-button auth-primary auth-return-button" onClick={() => onNavigate('login')}>Continue to log in</button>
              )}
              {isSignup && <p className="auth-switch">Already have an account? <button className="auth-inline-link" onClick={() => onNavigate('login')}>Log in</button></p>}
              {isLogin && <p className="auth-switch">New to Trackaa? <button className="auth-inline-link" onClick={() => onNavigate('signup')}>Create an account</button></p>}
              {isUpgrade && message && <button className="auth-button auth-primary auth-return-button" onClick={() => onNavigate('welcome')}>Return to dashboard</button>}
              {!isSignup && !isLogin && !isUpgrade && (
                <p className="auth-switch"><button className="auth-inline-link" onClick={() => onNavigate('login')}>← Back to log in</button></p>
              )}
            </>
          )}

          {isWelcome && <p className="auth-legal">By continuing, you agree to use Trackaa responsibly.</p>}
        </div>
      </section>
    </main>
  )
}
