import { useState, type FormEvent } from 'react';
import { LegalFooter } from './LegalFooter';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { authErrorMessage } from '../lib/firebase.ts';

type AuthMode = 'signin' | 'signup';
type BusyAction = 'email' | 'google' | 'reset' | null;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="w-5 h-5" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function SignInScreen() {
  const { handleSignIn, handleEmailSignIn, handleEmailSignUp, handlePasswordReset } = useWorkspace();
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
    setPassword('');
  };

  const submitEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);

    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError('Enter a valid email address.');
      return;
    }
    if (mode === 'signup' && password.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }
    if (mode === 'signin' && password.length < 6) {
      setError('Enter your password.');
      return;
    }

    setBusy('email');
    try {
      if (mode === 'signin') {
        await handleEmailSignIn(address, password);
      } else {
        await handleEmailSignUp(address, password, displayName);
      }
      // The provider swaps this screen out once the Firebase session lands.
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const requestReset = async () => {
    if (busy) return;
    setError(null);
    setNotice(null);

    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError('Type your email above first, then request the reset link.');
      return;
    }

    setBusy('reset');
    try {
      await handlePasswordReset(address);
      setNotice(`Reset link sent to ${address}. Check your inbox and spam folder.`);
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const signInWithGoogle = async () => {
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy('google');
    try {
      await handleSignIn();
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const isSignUp = mode === 'signup';

  return (
    <div className="min-h-screen bg-[#F5F5F7] flex flex-col items-center justify-center p-6">
      <div className="max-w-md w-full bg-white rounded-[28px] border border-black/[0.06] shadow-xl p-8 space-y-6">
        <div className="text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#18181B] text-white flex items-center justify-center mx-auto">
            <svg viewBox="0 0 32 32" className="w-6 h-6" fill="none" aria-hidden="true">
              <path
                d="M16 4V28M5.6 10L26.4 22M26.4 10L5.6 22"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
              {isSignUp ? 'Create your workspace' : 'Sign in to PulseFlow AI'}
            </h1>
            <p className="mt-2 text-xs text-zinc-500 leading-relaxed">
              {isSignUp
                ? 'Your lead lists, sender accounts, campaigns, and inbox threads stay private to this account.'
                : 'Pick up your lead lists, WhatsApp & Gmail senders, live campaigns, and inbox threads where you left off.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#F5F5F7]" role="tablist" aria-label="Authentication mode">
          {([
            { id: 'signin', label: 'Sign in' },
            { id: 'signup', label: 'Create account' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mode === tab.id}
              onClick={() => switchMode(tab.id)}
              className={`h-9 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                mode === tab.id
                  ? 'bg-white text-[#18181B] shadow-sm'
                  : 'text-zinc-500 hover:text-[#18181B]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form onSubmit={submitEmail} className="space-y-3">
          {isSignUp && (
            <label className="block">
              <span className="block mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                Your name
              </span>
              <input
                type="text"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                autoComplete="name"
                placeholder="Alex Rivera"
                className="w-full h-11 px-3.5 rounded-xl bg-[#F5F5F7] text-sm text-[#18181B] placeholder:text-zinc-400 border border-transparent focus:border-[#5B5CE6]/40 focus:bg-white outline-none transition-all"
              />
            </label>
          )}

          <label className="block">
            <span className="block mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
              Email
            </span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
              placeholder="you@company.com"
              className="w-full h-11 px-3.5 rounded-xl bg-[#F5F5F7] text-sm text-[#18181B] placeholder:text-zinc-400 border border-transparent focus:border-[#5B5CE6]/40 focus:bg-white outline-none transition-all"
            />
          </label>

          <label className="block">
            <span className="block mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
              Password
            </span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              required
              placeholder={isSignUp ? 'At least 8 characters' : 'Your password'}
              className="w-full h-11 px-3.5 rounded-xl bg-[#F5F5F7] text-sm text-[#18181B] placeholder:text-zinc-400 border border-transparent focus:border-[#5B5CE6]/40 focus:bg-white outline-none transition-all"
            />
          </label>

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="rounded-xl bg-zinc-900 px-3 py-2 text-xs font-medium text-white">
              {notice}
            </p>
          )}

          <button
            type="submit"
            disabled={busy !== null}
            className="w-full h-11 rounded-xl bg-[#18181B] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy === 'email'
              ? isSignUp
                ? 'Creating account...'
                : 'Signing in...'
              : isSignUp
                ? 'Create account'
                : 'Sign in'}
          </button>

          {!isSignUp && (
            <button
              type="button"
              onClick={requestReset}
              disabled={busy !== null}
              className="w-full text-[11px] font-medium text-zinc-500 hover:text-[#18181B] transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy === 'reset' ? 'Sending reset link...' : 'Forgot password?'}
            </button>
          )}
        </form>

        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-black/10" />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">or</span>
          <span className="h-px flex-1 bg-black/10" />
        </div>

        <button
          onClick={signInWithGoogle}
          disabled={busy !== null}
          className="w-full h-11 rounded-xl border border-black/15 bg-white hover:bg-zinc-50 transition-colors flex items-center justify-center gap-3 text-sm font-medium text-[#18181B] cursor-pointer disabled:opacity-50"
        >
          <GoogleMark />
          <span>{busy === 'google' ? 'Opening Google...' : 'Continue with Google'}</span>
        </button>
      </div>
      <LegalFooter />
    </div>
  );
}
