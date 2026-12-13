import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useWorkspace } from '../context/WorkspaceContext';
import { getApiUrl, getAuthProviders, loginUser, registerUser } from '../services/api';

const AuthRobot = lazy(() => import('../components/auth/AuthRobot'));

export default function SignInPage() {
  const navigate = useNavigate();
  const robotFrameRef = useRef(null);
  const [searchParams] = useSearchParams();
  const { setUser } = useWorkspace();

  const [isSignUp, setIsSignUp] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [robotMood, setRobotMood] = useState('idle');
  const [robotVisible, setRobotVisible] = useState(true);
  const [errorMessage, setErrorMessage] = useState(
    () => searchParams.get('error') || ''
  );
  const [providers, setProviders] = useState({ google: true, github: true });

  useEffect(() => {
    getAuthProviders()
      .then((data) => {
        if (data && typeof data.google === 'boolean') {
          setProviders({ google: data.google, github: data.github });
        }
      })
      .catch(() => {
        // Keep buttons enabled so server error is surfaced on click if offline
      });
  }, []);

  useEffect(() => {
    const element = robotFrameRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setRobotVisible(entry.isIntersecting),
      { threshold: 0.05 }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const handleOAuth = (provider) => {
    setErrorMessage('');
    if (!providers[provider]) {
      setErrorMessage(
        `${provider === 'google' ? 'Google' : 'GitHub'} OAuth credentials are not configured on the backend.`
      );
      return;
    }
    window.location.href = getApiUrl(`/auth/${provider}/login`);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSubmitting(true);
    setRobotMood('thinking');

    try {
      const response = isSignUp
        ? await registerUser({ name, email, password })
        : await loginUser({ email, password });

      if (response?.user) {
        setRobotMood('success');
        await new Promise((resolve) => setTimeout(resolve, 420));
        setUser(response.user);
        navigate('/', { replace: true });
      }
    } catch (err) {
      setRobotMood('error');
      setErrorMessage(err.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-page min-h-screen text-on-background">
      <div className="auth-layout">
        <section className="auth-story" aria-label="About Elvar">
          <div className="flex items-center gap-2.5">
            <img src="/favicon.svg" alt="" width={34} height={34} className="shrink-0 rounded-md" />
            <span className="font-headline text-headline-md tracking-tight">Elvar</span>
            <span className="auth-brand-tag">VIDEO INTELLIGENCE</span>
          </div>
          <div ref={robotFrameRef} className="auth-robot-frame">
            <div className={`auth-robot-glow auth-robot-glow-${robotMood}`} />
            <Suspense fallback={<div className="auth-robot-loading" aria-hidden="true" />}>
              <AuthRobot mood={robotMood} isVisible={robotVisible} />
            </Suspense>
            <span className="auth-robot-caption">
              {robotMood === 'thinking' ? 'One moment, I’m checking…' :
                robotMood === 'success' ? 'Welcome back.' :
                  robotMood === 'error' ? 'Let’s try that again.' :
                    robotMood === 'shy' ? 'I’ll look away.' :
                      robotMood === 'attentive' ? 'Ready when you are.' : 'Your video research partner'}
            </span>
          </div>
          <div className="auth-story-copy">
            <p className="auth-kicker">MAKE EVERY MINUTE COUNT</p>
            <h1>Your videos.<br /><span>Understood.</span></h1>
            <p>Turn hours of video into knowledge you can actually use.</p>
          </div>
          <div className="auth-proof-row" aria-label="Workspace features">
            <span><i />Transcript search</span>
            <span><i />Actionable insights</span>
            <span><i />Grounded AI chat</span>
          </div>
        </section>

        <section className="auth-form-panel">
          <div className="auth-form-brand flex items-center justify-center gap-2.5">
            <img src="/favicon.svg" alt="" width={30} height={30} className="shrink-0 rounded-md" />
            <span className="font-headline text-title-sm tracking-tight">Elvar</span>
          </div>
          <div className="auth-form-card">
            <header className="flex flex-col gap-1.5 text-center">
              <h1 className="font-headline text-headline-md text-on-surface">
                {isSignUp ? 'Create your Elvar account' : 'Sign in to Elvar'}
              </h1>
              <p className="font-body text-body-sm text-on-surface-muted text-pretty">
                Access your video transcripts, summaries, and workspace knowledge base.
              </p>
            </header>

          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded bg-error-container border border-error/30 flex items-start gap-2 text-on-error-container font-body text-body-sm"
            >
              <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">
                error
              </span>
              <span>{errorMessage}</span>
            </div>
          )}

          {/* OAuth Providers */}
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => handleOAuth('google')}
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded bg-surface-elevated hover:bg-surface-hover disabled:opacity-50 text-on-surface border border-border-strong transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.9-5.4 3.9-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"
                />
              </svg>
              <span className="font-label text-label-lg">Continue with Google</span>
            </button>

            <button
              type="button"
              onClick={() => handleOAuth('github')}
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded bg-surface-elevated hover:bg-surface-hover disabled:opacity-50 text-on-surface border border-border-strong transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                />
              </svg>
              <span className="font-label text-label-lg">Continue with GitHub</span>
            </button>
          </div>

          {/* Divider */}
          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-border-subtle" />
            <span className="font-label text-label-sm text-on-surface-muted">OR</span>
            <div className="h-px flex-1 bg-border-subtle" />
          </div>

          {/* Email & Password Form */}
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {isSignUp && (
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-md text-on-surface">Full name</span>
                <input
                  type="text"
                  name="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onFocus={() => setRobotMood('attentive')}
                  onBlur={() => setRobotMood('idle')}
                  autoComplete="name"
                  placeholder="Your full name"
                  className="w-full px-3.5 py-2.5 rounded bg-background text-on-surface placeholder:text-on-surface-subtle border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none font-body text-body-md transition-colors duration-state-change"
                />
              </label>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-on-surface">Work email</span>
              <input
                type="email"
                name="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onFocus={() => setRobotMood('attentive')}
                onBlur={() => setRobotMood('idle')}
                autoComplete="email"
                placeholder="name@company.com"
                className="w-full px-3.5 py-2.5 rounded bg-background text-on-surface placeholder:text-on-surface-subtle border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none font-body text-body-md transition-colors duration-state-change"
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="auth-password"
                className="font-label text-label-md text-on-surface"
              >
                Password
              </label>
              <div className="relative flex items-center">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  required
                  minLength={isSignUp ? 8 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onFocus={() => setRobotMood('shy')}
                  onBlur={() => setRobotMood('idle')}
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                  placeholder={isSignUp ? 'At least 8 characters' : 'Enter your password'}
                  className="w-full pl-3.5 pr-10 py-2.5 rounded bg-background text-on-surface placeholder:text-on-surface-subtle border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none font-body text-body-md transition-colors duration-state-change"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 w-7 h-7 rounded flex items-center justify-center text-on-surface-muted hover:text-on-surface transition-colors"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full mt-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <span className="font-label text-label-lg">
                {submitting
                  ? isSignUp
                    ? 'Creating account...'
                    : 'Signing in...'
                  : isSignUp
                    ? 'Create account'
                    : 'Sign in'}
              </span>
            </button>
          </form>

          {/* Mode Switch */}
          <div className="pt-4 border-t border-border-subtle flex items-center justify-center gap-1.5 font-body text-body-sm text-on-surface-muted">
            <span>{isSignUp ? 'Already have an account?' : 'New to Elvar?'}</span>
            <button
              type="button"
              onClick={() => {
                setIsSignUp((prev) => !prev);
                setErrorMessage('');
              }}
              className="font-label text-label-md text-on-primary-container hover:underline"
            >
              {isSignUp ? 'Sign in' : 'Create an account'}
            </button>
          </div>
          </div>
          <p className="text-center font-body text-label-sm text-on-surface-muted text-pretty">
            By continuing, you agree to Elvar&apos;s Terms of Service and Privacy Policy.
          </p>
        </section>
      </div>
    </main>
  );
}
