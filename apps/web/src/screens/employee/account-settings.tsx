import { useEffect, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, CheckCircle2, KeyRound, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useAuth } from '@/providers/auth';
import { useT } from '@/providers/ui-prefs';

interface TotpStatus {
  enabled: boolean;
}

interface TotpSetup {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
}

interface TotpEnableResponse {
  recoveryCodes: string[];
}

export function AccountSettings() {
  const t = useT();
  const navigate = useNavigate();

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('accountSettings')}</h1>
      </div>

      <PasswordCard />
      <TotpCard />
    </div>
  );
}

function PasswordCard() {
  const t = useT();
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const mutate = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      apiFetch('/auth/change-password', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setDone(true);
      await signOut();
      await navigate({ to: '/login', search: { reason: 'password_changed' } });
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorChangePwFailed'))),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (next.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    if (next !== confirm) {
      setError('New password and confirmation do not match');
      return;
    }
    if (next === current) {
      setError('New password must differ from current');
      return;
    }
    mutate.mutate({ currentPassword: current, newPassword: next });
  };

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-50 text-green-700">
          <KeyRound size={20} />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-neutral-900">{t('changePassword')}</h2>
          <p className="text-xs text-neutral-500">{t('changePasswordHint')}</p>
        </div>
      </div>

      {done ? (
        <div className="rounded-lg border border-success-border bg-success-bg p-4 text-sm text-success-strong">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 size={18} />
            {t('passwordChangedSuccess')}
          </div>
          <button
            onClick={() => void signOut()}
            className="mt-4 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            Sign in again
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Current password">
            <input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoComplete="current-password"
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </Field>
          <Field label="New password">
            <input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </Field>
          <Field label="Confirm new password">
            <input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </Field>
          {error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={mutate.isPending}
              className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              <KeyRound size={16} />
              {mutate.isPending ? t('submitting') : t('changePassword')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function TotpCard() {
  const t = useT();
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [showDisable, setShowDisable] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    apiFetch<TotpStatus>('/auth/totp/status')
      .then((data) => {
        if (mounted) setEnabled(data.enabled);
      })
      .catch((e) => {
        if (mounted) setError(getUserMessage(e, t, 'Could not load 2FA status'));
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [t]);

  const setupMutation = useMutation({
    mutationFn: () => apiFetch<TotpSetup>('/auth/totp/setup', { method: 'POST' }),
    onSuccess: (data) => {
      setError(null);
      setSetup(data);
      setCode('');
    },
    onError: (e) => setError(getUserMessage(e, t, 'Could not start 2FA setup')),
  });

  const enableMutation = useMutation({
    mutationFn: (body: { secret: string; code: string }) =>
      apiFetch<TotpEnableResponse>('/auth/totp/enable', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (data) => {
      setRecoveryCodes(data.recoveryCodes);
      setEnabled(true);
      setSetup(null);
      setCode('');
      setError(null);
    },
    onError: (e) => setError(getUserMessage(e, t, t('totpInvalidCode'))),
  });

  const disableMutation = useMutation({
    mutationFn: (body: { currentPassword: string }) =>
      apiFetch('/auth/totp/disable', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      setEnabled(false);
      setShowDisable(false);
      setDisablePassword('');
      setError(null);
    },
    onError: (e) => setError(getUserMessage(e, t, 'Could not disable 2FA')),
  });

  const submitEnable = (event: FormEvent) => {
    event.preventDefault();
    if (!setup) return;
    enableMutation.mutate({ secret: setup.secret, code });
  };

  const submitDisable = (event: FormEvent) => {
    event.preventDefault();
    disableMutation.mutate({ currentPassword: disablePassword });
  };

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-50 text-green-700">
            <ShieldCheck size={20} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-neutral-900">{t('twoFactorAuth')}</h2>
            <p className="text-xs text-neutral-500">
              {enabled ? t('twoFactorEnabled') : t('twoFactorDisabled')}
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
            enabled ? 'bg-success-bg text-success' : 'bg-neutral-100 text-neutral-600'
          }`}
        >
          {enabled ? t('twoFactorEnabled') : t('twoFactorDisabled')}
        </span>
      </div>

      {loading ? <p className="text-sm text-neutral-500">{t('loading')}</p> : null}

      {error && (
        <p className="mb-4 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {!loading && !enabled && !setup && (
        <button
          onClick={() => setupMutation.mutate()}
          disabled={setupMutation.isPending}
          className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          {setupMutation.isPending ? t('submitting') : t('twoFactorSetup')}
        </button>
      )}

      {!loading && !enabled && setup && (
        <form onSubmit={submitEnable} className="space-y-4">
          <p className="text-sm text-neutral-600">{t('twoFactorSetupHint')}</p>
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-center">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              {t('scanQrCode')}
            </p>
            <img
              src={setup.qrDataUrl}
              alt={t('scanQrCode')}
              className="mx-auto h-48 w-48 rounded-lg bg-white p-2"
            />
            <p className="mt-3 break-all font-mono text-xs text-neutral-500">{setup.secret}</p>
          </div>
          <Field label={t('enterCode')}>
            <input
              inputMode="numeric"
              pattern="[0-9]{6}"
              required
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={t('totpPlaceholder')}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSetup(null)}
              disabled={enableMutation.isPending}
              className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold hover:bg-neutral-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={enableMutation.isPending || code.length !== 6}
              className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              {enableMutation.isPending ? t('submitting') : t('submit')}
            </button>
          </div>
        </form>
      )}

      {!loading && enabled && !showDisable && (
        <button
          onClick={() => setShowDisable(true)}
          className="rounded-lg border border-danger-border bg-white px-5 py-2.5 text-sm font-semibold text-danger hover:bg-danger-bg"
        >
          {t('twoFactorDisableBtn')}
        </button>
      )}

      {!loading && enabled && showDisable && (
        <form onSubmit={submitDisable} className="space-y-4">
          <p className="text-sm text-neutral-600">{t('twoFactorDisableHint')}</p>
          <Field label="Current password">
            <input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              autoComplete="current-password"
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowDisable(false)}
              disabled={disableMutation.isPending}
              className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold hover:bg-neutral-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={disableMutation.isPending}
              className="rounded-lg bg-danger px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-danger"
            >
              {disableMutation.isPending ? t('submitting') : t('twoFactorDisableBtn')}
            </button>
          </div>
        </form>
      )}

      {recoveryCodes && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 px-4">
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-lg font-bold text-neutral-900">{t('recoveryCodes')}</h3>
            <p className="mt-1 text-sm text-neutral-500">{t('recoveryCodesHint')}</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {recoveryCodes.map((recoveryCode) => (
                <code
                  key={recoveryCode}
                  className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-center font-mono text-sm"
                >
                  {recoveryCode}
                </code>
              ))}
            </div>
            <button
              onClick={() => setRecoveryCodes(null)}
              className="mt-5 w-full rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-800"
            >
              {t('recoveryCodesDone')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
        {label}
      </label>
      {children}
    </div>
  );
}
