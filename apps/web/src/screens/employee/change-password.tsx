import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, KeyRound } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/providers/auth';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { Button, Card, Input } from '@/components/ui';

export function ChangePassword() {
  const t = useT();
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mutate = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      apiFetch('/auth/change-password', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      await signOut();
      await navigate({ to: '/login', search: { reason: 'password_changed' } });
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorChangePwFailed'))),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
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
    <div className="mx-auto max-w-xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-xl font-bold tracking-tight text-green-700">Change password</h1>
      </div>

      <Card padding="lg">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Current password">
            <Input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoComplete="current-password"
              className="h-11"
            />
          </Field>
          <Field label="New password">
            <Input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
              className="h-11"
            />
          </Field>
          <Field label="Confirm new password">
            <Input
              type="password"
              required
              minLength={8}
              maxLength={128}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              className="h-11"
            />
          </Field>

          {error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          <p className="rounded-md bg-amber-bg px-3 py-2 text-xs text-amber-strong">
            Changing your password will sign you out from all other devices.
          </p>

          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="lg"
              onClick={() => navigate({ to: '/profile' })}
              disabled={mutate.isPending}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" size="lg" disabled={mutate.isPending}>
              <KeyRound size={16} />
              {mutate.isPending ? 'Updating…' : 'Update password'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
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
