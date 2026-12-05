import { useState, type FormEvent } from 'react';
import { LogIn } from 'lucide-react';
import { useAuth } from '@/providers/auth';
import { getUserMessage } from '@/lib/errors';
import { makeT } from '@/lib/i18n';
import { useOrgSettings } from '@/lib/org-settings';

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  no_account: 'No account found for this Google email. Contact your HR admin.',
  account_disabled: 'Your account has been disabled.',
  google_auth_failed: 'Google authentication failed. Please try again.',
  google_auth_cancelled: 'Google sign-in was cancelled.',
};

export function LoginScreen() {
  const t = makeT('en');
  const { signIn } = useAuth();
  const { data: orgSettings } = useOrgSettings();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const searchParams = new URLSearchParams(window.location.search);
  const googleErrorKey = searchParams.get('error') ?? '';
  const googleError = GOOGLE_ERROR_MESSAGES[googleErrorKey] ?? null;
  const passwordChanged = searchParams.get('reason') === 'password_changed';

  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(getUserMessage(err, t, t('errorLoginFailed')));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-sm">
        <div className="text-center">
          {orgSettings?.logoUrl && (
            <img
              src={orgSettings.logoUrl}
              alt={orgSettings.companyName ?? 'Logo'}
              className="mx-auto h-16 w-16 rounded-full object-contain"
            />
          )}
          <p className="mt-4 text-[11px] font-semibold uppercase tracking-widest text-neutral-400">
            HR Portal
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-green-700">
            {orgSettings?.companyName ?? 'Your Company'}
          </h1>
          <p className="mt-1 text-sm text-neutral-500">Sign in to continue</p>
        </div>

        <form
          onSubmit={onSubmit}
          className="mt-8 space-y-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"
        >
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
              Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
              Password
            </label>
            <input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
            />
          </div>
          {passwordChanged && !error && !googleError && (
            <p className="rounded-md border border-success-border bg-success-bg px-3 py-2 text-xs text-success-strong">
              {t('passwordChangedRelogin')}
            </p>
          )}
          {(error ?? googleError) && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error ?? googleError}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-green-700 text-sm font-semibold text-white disabled:opacity-50 enabled:hover:bg-green-800"
          >
            <LogIn size={16} /> {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        {orgSettings?.allowGoogleLogin && (
          <div className="mt-4">
            <div className="relative my-4">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-neutral-200" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-neutral-50 px-2 text-neutral-400">or</span>
              </div>
            </div>
            <a
              href="/api/auth/google"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white text-sm font-medium text-neutral-700 hover:bg-neutral-50"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
              Sign in with Google
            </a>
          </div>
        )}

        <p className="mt-4 text-center text-xs text-neutral-400">
          Demo: admin@example.com / changeme12345
        </p>
      </div>
    </main>
  );
}
