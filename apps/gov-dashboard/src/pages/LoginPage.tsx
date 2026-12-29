import { ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ApiError } from '../api/client';
import { auth as authApi } from '../api/endpoints';
import { useAuth } from '../auth/AuthContext';
import { Button, Field, Input } from '../components/ui';

export function LoginPage() {
  const { status, login, notice } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof ApiError ? (err.code === 'AUTH_INVALID_CREDENTIALS' ? 'Incorrect e-mail or password.' : err.code === 'RATE_LIMITED' ? 'Too many attempts. Please wait a few minutes.' : err.message) : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-full items-center justify-center bg-navy-900 p-4">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-sm space-y-5 rounded-xl bg-white p-8 shadow-xl" aria-label="Sign in">
        <div className="text-center">
          <ShieldCheck className="mx-auto size-10 text-navy-800" aria-hidden />
          <p className="mt-3 text-xs tracking-widest text-slate-500 uppercase">Government of Nepal</p>
          <h1 className="text-xl font-semibold text-navy-900">SafeAlert Administration</h1>
          <p className="mt-1 text-sm text-slate-600">Authorised government staff only. Activity is logged.</p>
        </div>
        {import.meta.env.VITE_API_NOT_CONFIGURED === 'true' && (
          <p role="note" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">This preview is not connected to a SafeAlert server yet, so signing in will not work.</p>
        )}
        {(notice || error) && <p role="alert" className="rounded-md bg-crimson-50 p-3 text-sm text-crimson-700">{error ?? notice}</p>}
        <Field label="Official e-mail" htmlFor="email"><Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password" htmlFor="password"><Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy}>Sign in</Button>
      </form>
    </div>
  );
}

/** First sign-in with a temporary password: nothing else is reachable until it is changed. */
export function ChangePasswordPage() {
  const { logout, completePasswordChange } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && next !== again;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.changePassword(current, next);
      await completePasswordChange();
    } catch (err) {
      setError(err instanceof ApiError ? [err.message, ...err.issues].join(' — ') : 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-full items-center justify-center bg-navy-900 p-4">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-sm space-y-4 rounded-xl bg-white p-8 shadow-xl" aria-label="Change password">
        <h1 className="text-xl font-semibold text-navy-900">Set a new password</h1>
        <p className="text-sm text-slate-600">You signed in with a temporary password. Choose a new one (at least 12 characters) to continue.</p>
        {error && <p role="alert" className="rounded-md bg-crimson-50 p-3 text-sm text-crimson-700">{error}</p>}
        <Field label="Temporary password" htmlFor="cur"><Input id="cur" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
        <Field label="New password" htmlFor="new" hint="At least 12 characters; not a common password."><Input id="new" type="password" autoComplete="new-password" required minLength={12} value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Field label="Repeat new password" htmlFor="again" error={mismatch ? 'The passwords do not match.' : undefined}><Input id="again" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" className="flex-1" loading={busy} disabled={mismatch || next.length < 12 || !current}>Change password</Button>
          <Button onClick={() => void logout()}>Sign out</Button>
        </div>
      </form>
    </div>
  );
}
