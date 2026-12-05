import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Trash2, Globe, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';

interface TenureMilestone {
  years: number;
  bonus: number;
}

interface Policy {
  id: string;
  scope: string;
  countryCode: string | null;
  baseAnnualQuota: string;
  accrualDay: number;
  carryCap: string;
  tenureMilestones: TenureMilestone[];
  specialQuotas: Record<string, number>;
  updatedAt: string;
}

interface ListResponse {
  global: Policy | null;
  countries: Policy[];
}

interface PatchPolicyResponse {
  policy: Policy;
  syncedAt?: string;
  syncedEmployees?: number;
  syncFailed?: true;
  error?: string;
}

interface Country {
  code: string;
  name: string;
  currency: string;
  defaultProbationDays: number;
}

interface CountriesResponse {
  countries: Country[];
}

const GLOBAL_KEY = 'global';

export function AdminLeavePolicy() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const policiesQ = useQuery({
    queryKey: ['admin', 'leave-policy', 'list'],
    queryFn: () => apiFetch<ListResponse>('/admin/leave-policy'),
  });

  const countriesQ = useQuery({
    queryKey: ['payroll', 'countries'],
    queryFn: () => apiFetch<CountriesResponse>('/payroll/countries'),
  });

  const [activeKey, setActiveKey] = useState<string>(GLOBAL_KEY);
  const [baseAnnualQuota, setBaseAnnualQuota] = useState(14);
  const [accrualDay, setAccrualDay] = useState(15);
  const [carryCap, setCarryCap] = useState(28);
  const [milestones, setMilestones] = useState<TenureMilestone[]>([]);
  const [specialQuotas, setSpecialQuotas] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [showAddCountry, setShowAddCountry] = useState(false);

  const data = policiesQ.data;
  const allCountries = countriesQ.data?.countries ?? [];

  // Resolve which policy the user is editing. Country tabs that don't have a
  // saved row yet ("draft" overrides) show the global values pre-populated so
  // the user can tweak and PATCH-create.
  const activePolicy = useMemo<{ policy: Policy | null; isDraft: boolean }>(() => {
    if (!data) return { policy: null, isDraft: false };
    if (activeKey === GLOBAL_KEY) return { policy: data.global, isDraft: false };
    const found = data.countries.find((c) => c.countryCode === activeKey);
    if (found) return { policy: found, isDraft: false };
    return { policy: data.global, isDraft: true };
  }, [data, activeKey]);

  useEffect(() => {
    const policy = activePolicy.policy;
    if (!policy) return;
    setBaseAnnualQuota(Number(policy.baseAnnualQuota));
    setAccrualDay(policy.accrualDay);
    setCarryCap(Number(policy.carryCap));
    setMilestones(policy.tenureMilestones);
    setSpecialQuotas(policy.specialQuotas);
    setError(null);
    setSyncWarning(null);
  }, [activePolicy.policy, activePolicy.isDraft]);

  const save = useMutation({
    mutationFn: () =>
      apiFetch<PatchPolicyResponse>(`/admin/leave-policy/${activeKey}`, {
        method: 'PATCH',
        body: JSON.stringify({
          baseAnnualQuota,
          accrualDay,
          carryCap,
          tenureMilestones: milestones,
          specialQuotas,
        }),
      }),
    onSuccess: (response) => {
      // AC1.5 — invalidate the leave query key so any open /leave or
      // /leave/new tabs see the refreshed balances immediately.
      void qc.invalidateQueries({ queryKey: ['admin', 'leave-policy'] });
      void qc.invalidateQueries({ queryKey: ['leave'] });
      setError(null);
      if (response.syncFailed) {
        setSyncWarning(
          `Policy saved but balance refresh failed — click Force sync now to retry. ${response.error ?? ''}`.trim(),
        );
      } else {
        setSyncWarning(null);
      }
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSaveFailed'))),
  });

  const remove = useMutation({
    mutationFn: () => apiFetch(`/admin/leave-policy/${activeKey}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActiveKey(GLOBAL_KEY);
      void qc.invalidateQueries({ queryKey: ['admin', 'leave-policy'] });
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSaveFailed'))),
  });

  const triggerSync = useMutation({
    mutationFn: () => apiFetch('/admin/leave-policy/sync-accruals', { method: 'POST' }),
    onError: (e) => setError(getUserMessage(e, t, t('errorSyncFailed'))),
  });

  const existingCountryCodes = new Set(
    (data?.countries ?? []).map((c) => c.countryCode).filter((c): c is string => c !== null),
  );
  const availableCountries = allCountries.filter((c) => !existingCountryCodes.has(c.code));

  const isGlobal = activeKey === GLOBAL_KEY;
  const activeCountryName = isGlobal
    ? null
    : (allCountries.find((c) => c.code === activeKey)?.name ?? activeKey);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label="Back"
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">Leave policy</h1>
          <p className="text-sm text-neutral-500">
            Global accrual policy plus optional per-country overrides. Employees fall back to global
            when their country has no override.
          </p>
        </div>
      </div>

      {policiesQ.isLoading && <p className="text-sm text-neutral-500">Loading…</p>}
      {policiesQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(policiesQ.error, t)}
        </p>
      )}

      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-2">
            <TabButton
              active={isGlobal}
              onClick={() => setActiveKey(GLOBAL_KEY)}
              icon={<Globe size={14} />}
            >
              Global (fallback)
            </TabButton>
            {data.countries.map((c) => (
              <TabButton
                key={c.countryCode}
                active={activeKey === c.countryCode}
                onClick={() => setActiveKey(c.countryCode!)}
              >
                {allCountries.find((co) => co.code === c.countryCode)?.name ?? c.countryCode}
              </TabButton>
            ))}
            {availableCountries.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAddCountry((prev) => !prev)}
                className="ms-auto inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold hover:bg-neutral-50"
              >
                <Plus size={12} /> Add country
              </button>
            )}
          </div>

          {showAddCountry && (
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-neutral-700">Pick a country</p>
                <button
                  type="button"
                  onClick={() => setShowAddCountry(false)}
                  className="rounded p-1 text-neutral-400 hover:bg-neutral-100"
                >
                  <X size={14} />
                </button>
              </div>
              <p className="mb-3 text-xs text-neutral-500">
                The country starts with a copy of the global values; tweak and save to create the
                override row.
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {availableCountries.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      setActiveKey(c.code);
                      setShowAddCountry(false);
                    }}
                    className="flex items-center justify-between rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm hover:border-green-400 hover:bg-green-50"
                  >
                    <span className="text-neutral-700">{c.name}</span>
                    <span className="font-mono text-xs text-neutral-400">{c.code}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {activePolicy.isDraft && (
            <div className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber-strong">
              No override saved for {activeCountryName} yet — values below are pre-filled from
              global. Hit save to create the row.
            </div>
          )}

          <section className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-green-700">Accrual settings</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Base annual quota (days)">
                <input
                  type="number"
                  min={0.5}
                  max={60}
                  step={0.5}
                  value={baseAnnualQuota}
                  onChange={(e) => setBaseAnnualQuota(Number(e.target.value))}
                  className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm"
                />
              </Field>
              <Field label="Accrual day-of-month (1–28)">
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={accrualDay}
                  onChange={(e) => setAccrualDay(Number(e.target.value))}
                  className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm"
                />
              </Field>
              <Field label="Carry-forward cap (days)">
                <input
                  type="number"
                  min={baseAnnualQuota}
                  max={120}
                  step={0.5}
                  value={carryCap}
                  onChange={(e) => setCarryCap(Number(e.target.value))}
                  className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm"
                />
              </Field>
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-green-700">Tenure milestones</h2>
              <button
                type="button"
                onClick={() => setMilestones([...milestones, { years: 5, bonus: 1 }])}
                className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold hover:bg-neutral-50"
              >
                <Plus size={12} /> Add
              </button>
            </div>
            <p className="text-xs text-neutral-500">
              Permanent quota bumps that apply from the anniversary date forward (mid-year is
              pro-rated automatically).
            </p>
            <div className="space-y-2">
              {milestones.map((m, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="text-xs text-neutral-500">After</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={m.years}
                    onChange={(e) =>
                      setMilestones(
                        milestones.map((x, i) =>
                          i === idx ? { ...x, years: Number(e.target.value) } : x,
                        ),
                      )
                    }
                    className="h-8 w-16 rounded border border-neutral-200 bg-white px-2 text-sm"
                  />
                  <span className="text-xs text-neutral-500">years, add</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.5}
                    value={m.bonus}
                    onChange={(e) =>
                      setMilestones(
                        milestones.map((x, i) =>
                          i === idx ? { ...x, bonus: Number(e.target.value) } : x,
                        ),
                      )
                    }
                    className="h-8 w-16 rounded border border-neutral-200 bg-white px-2 text-sm"
                  />
                  <span className="text-xs text-neutral-500">days/year</span>
                  <button
                    type="button"
                    onClick={() => setMilestones(milestones.filter((_, i) => i !== idx))}
                    className="ms-auto flex h-8 w-8 items-center justify-center rounded border border-danger-border text-danger hover:bg-danger-bg"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
              {milestones.length === 0 && (
                <p className="text-xs italic text-neutral-400">
                  No milestones — base quota applies forever.
                </p>
              )}
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-green-700">Special-leave quotas</h2>
              <button
                type="button"
                onClick={() => {
                  const key = window.prompt('Leave type slug (e.g. parental_extended)');
                  if (!key) return;
                  const slug = key
                    .trim()
                    .toLowerCase()
                    .replace(/[\s-]+/g, '_');
                  if (!slug) return;
                  if (slug in specialQuotas) return;
                  setSpecialQuotas({ ...specialQuotas, [slug]: 0 });
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold hover:bg-neutral-50"
              >
                <Plus size={12} /> Add type
              </button>
            </div>
            <p className="text-xs text-neutral-500">
              Flat days-per-year allocations for non-accrual leave types (sick, marriage, etc.).
              Only granted after probation passes.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(specialQuotas).map(([key, value]) => (
                <div key={key} className="flex items-center gap-2">
                  <label className="flex-1 font-mono text-xs text-neutral-600">{key}</label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    step={0.5}
                    value={value}
                    onChange={(e) =>
                      setSpecialQuotas({ ...specialQuotas, [key]: Number(e.target.value) })
                    }
                    className="h-8 w-20 rounded border border-neutral-200 bg-white px-2 text-sm"
                  />
                  <span className="text-xs text-neutral-500">days</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...specialQuotas };
                      delete next[key];
                      setSpecialQuotas(next);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded border border-danger-border text-danger hover:bg-danger-bg"
                    aria-label={`Remove ${key}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
              {Object.keys(specialQuotas).length === 0 && (
                <p className="col-span-2 text-xs italic text-neutral-400">
                  No special-leave types.
                </p>
              )}
            </div>
          </section>

          {syncWarning && (
            <p className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber">
              {syncWarning}
            </p>
          )}
          {error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={triggerSync.isPending}
              onClick={() => triggerSync.mutate()}
              className="rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-40"
              title="Recompute everyone's balance now (bypasses the day-of-month gate)"
            >
              {triggerSync.isPending ? 'Syncing…' : 'Force sync now'}
            </button>
            {!isGlobal && !activePolicy.isDraft && (
              <button
                type="button"
                disabled={remove.isPending}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Remove the ${activeCountryName} override? Affected employees will fall back to the global policy.`,
                    )
                  )
                    return;
                  remove.mutate();
                }}
                className="rounded-lg border border-danger-border bg-white px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-bg disabled:opacity-40"
              >
                {remove.isPending ? 'Removing…' : 'Remove override'}
              </button>
            )}
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate()}
              className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-40"
            >
              {save.isPending
                ? 'Saving…'
                : activePolicy.isDraft
                  ? `Create ${activeCountryName} override`
                  : 'Save policy'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
        {label}
      </label>
      {children}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-t-lg border-b-2 px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? 'border-green-700 text-green-700'
          : 'border-transparent text-neutral-500 hover:text-neutral-700'
      }`}
    >
      {icon}
      {children}
    </button>
  );
}
