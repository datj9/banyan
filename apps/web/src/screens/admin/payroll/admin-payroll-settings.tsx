import { useState, useEffect, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { PayrollSubNav } from '@/components/payroll-subnav';
import { getUserMessage } from '@/lib/errors';

interface Country {
  code: string;
  name: string;
  currency: string;
  active: boolean;
}
interface Setting {
  countryCode: string;
  key: string;
  value: string;
}

const REQUIRED_KEYS = ['payer_bank_name', 'payer_bank_account', 'payer_bank_code'] as const;
type RequiredKey = (typeof REQUIRED_KEYS)[number];

const REQUIRED_LABELS: Record<RequiredKey, { label: string; placeholder: string; hint: string }> = {
  payer_bank_name: {
    label: 'Bank name',
    placeholder: 'e.g. Bank Central Asia',
    hint: 'Human-readable bank name shown on the bank file header.',
  },
  payer_bank_account: {
    label: 'Bank account',
    placeholder: 'e.g. 1234567890',
    hint: 'Source account number that funds the payroll batch.',
  },
  payer_bank_code: {
    label: 'Bank code',
    placeholder: 'e.g. BCA',
    hint: 'Short code recognised by the bank (BCA, VCB, etc.).',
  },
};

export function AdminPayrollSettings() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<{ countries: Country[] }>('/admin/payroll/countries'),
  });

  const [country, setCountry] = useState('');
  const settingsQ = useQuery({
    queryKey: ['admin', 'payroll', 'settings', country],
    queryFn: () => apiFetch<{ settings: Setting[] }>(`/payroll/admin/settings?country=${country}`),
    enabled: !!country,
  });

  const settingsByKey = new Map<string, string>(
    (settingsQ.data?.settings ?? []).map((s) => [s.key, s.value]),
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PayrollSubNav />
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label="Back"
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('payrollSettingsTitle')}
          </h1>
          <p className="text-sm text-neutral-500">{t('payrollSettingsHint')}</p>
        </div>
      </div>

      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Country
        </label>
        <select
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          className="h-10 w-full max-w-xs rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        >
          <option value="">— select country —</option>
          {(countriesQ.data?.countries ?? []).map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      </div>

      {country && settingsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {country && settingsQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(settingsQ.error, t)}
        </p>
      )}

      {country && settingsQ.data && (
        <PayerBankCard
          country={country}
          existing={settingsByKey}
          onSaved={() =>
            qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'settings', country] })
          }
        />
      )}

      {country && settingsQ.data && (
        <OtherSettings
          country={country}
          all={settingsQ.data.settings}
          onSaved={() =>
            qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'settings', country] })
          }
        />
      )}
    </div>
  );
}

function PayerBankCard({
  country,
  existing,
  onSaved,
}: {
  country: string;
  existing: Map<string, string>;
  onSaved: () => void;
}) {
  const t = useT();
  const present = REQUIRED_KEYS.filter((k) => !!existing.get(k));
  const partial = present.length > 0 && present.length < REQUIRED_KEYS.length;
  const complete = present.length === REQUIRED_KEYS.length;

  const [draft, setDraft] = useState<Record<RequiredKey, string>>(() => ({
    payer_bank_name: existing.get('payer_bank_name') ?? '',
    payer_bank_account: existing.get('payer_bank_account') ?? '',
    payer_bank_code: existing.get('payer_bank_code') ?? '',
  }));
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Reset the draft when the country switches.
  useEffect(() => {
    setDraft({
      payer_bank_name: existing.get('payer_bank_name') ?? '',
      payer_bank_account: existing.get('payer_bank_account') ?? '',
      payer_bank_code: existing.get('payer_bank_code') ?? '',
    });
    setSavedAt(null);
  }, [country, existing]);

  const save = useMutation({
    mutationFn: async () => {
      // Persist each changed key individually (the API is one key per PUT).
      for (const key of REQUIRED_KEYS) {
        const next = draft[key];
        if (next === (existing.get(key) ?? '')) continue;
        await apiFetch(`/payroll/admin/settings?country=${country}`, {
          method: 'PUT',
          body: JSON.stringify({ key, value: next }),
        });
      }
    },
    onSuccess: () => {
      setError(null);
      setSavedAt(Date.now());
      onSaved();
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSaveFailed'))),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!REQUIRED_KEYS.every((k) => draft[k].trim().length > 0)) {
      setError('All three fields are required to enable bank export.');
      return;
    }
    save.mutate();
  };

  return (
    <form onSubmit={onSubmit} className="rounded-xl border border-neutral-200 bg-white p-5">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-green-700">Payer bank account</h2>
          <p className="text-xs text-neutral-500">Required before bank-file export will work.</p>
        </div>
        {complete && (
          <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">
            <CheckCircle2 size={12} /> configured
          </span>
        )}
      </div>

      {partial && (
        <p className="mb-4 flex items-start gap-2 rounded-lg border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber-strong">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          {REQUIRED_KEYS.length - present.length} of the three required keys are still missing. Bank
          export will fail until all are filled in.
        </p>
      )}

      <div className="space-y-3">
        {REQUIRED_KEYS.map((key) => (
          <div key={key}>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {REQUIRED_LABELS[key].label}
            </label>
            <input
              value={draft[key]}
              onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
              placeholder={REQUIRED_LABELS[key].placeholder}
              className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
            />
            <p className="mt-1 text-[10px] text-neutral-400">{REQUIRED_LABELS[key].hint}</p>
          </div>
        ))}
      </div>

      {error && (
        <p className="mt-4 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <div className="mt-5 flex items-center justify-end gap-3">
        {savedAt && Date.now() - savedAt < 4000 && (
          <span className="text-xs font-medium text-success">Saved.</span>
        )}
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded-lg bg-green-700 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50 enabled:hover:bg-green-800"
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

function OtherSettings({
  country,
  all,
  onSaved,
}: {
  country: string;
  all: Setting[];
  onSaved: () => void;
}) {
  const t = useT();
  const others = all.filter((s) => !(REQUIRED_KEYS as readonly string[]).includes(s.key));
  const [open, setOpen] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const [error, setError] = useState<string | null>(null);

  const upsert = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      apiFetch(`/payroll/admin/settings?country=${country}`, {
        method: 'PUT',
        body: JSON.stringify({ key, value }),
      }),
    onSuccess: () => {
      setError(null);
      setNewKey('');
      setNewVal('');
      onSaved();
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSaveFailed'))),
  });

  return (
    <div className="rounded-xl border border-neutral-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-5 py-3 text-left"
      >
        <div>
          <h2 className="text-sm font-bold tracking-tight text-green-700">Advanced settings</h2>
          <p className="text-xs text-neutral-500">
            {others.length === 0
              ? 'No other keys yet.'
              : `${others.length} key${others.length === 1 ? '' : 's'}`}
          </p>
        </div>
        <span className="text-xs text-neutral-500">{open ? 'Hide' : 'Show'}</span>
      </button>

      {open && (
        <div className="border-t border-neutral-100 p-5">
          {others.length > 0 && (
            <table className="mb-5 w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                  <th className="pb-2">Key</th>
                  <th className="pb-2">Value</th>
                </tr>
              </thead>
              <tbody>
                {others.map((s) => (
                  <tr key={s.key} className="border-t border-neutral-100">
                    <td className="py-2 pr-3 font-mono text-xs text-neutral-700">{s.key}</td>
                    <td className="py-2 text-neutral-600">{s.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="space-y-2 rounded-lg bg-neutral-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              Upsert key
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                placeholder="key (e.g. journal_credit_account)"
                className="h-10 flex-1 rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
              />
              <input
                value={newVal}
                onChange={(e) => setNewVal(e.target.value)}
                placeholder="value"
                className="h-10 flex-1 rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newKey.trim() || !newVal.trim()) {
                    setError('Key and value required.');
                    return;
                  }
                  upsert.mutate({ key: newKey.trim(), value: newVal.trim() });
                }}
                disabled={upsert.isPending}
                className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 enabled:hover:bg-green-800"
              >
                {upsert.isPending ? '…' : 'Save'}
              </button>
            </div>
            {error && <p className="text-xs text-danger">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
