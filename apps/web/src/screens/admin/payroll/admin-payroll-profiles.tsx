import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Pencil, X, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { PayrollSubNav } from '@/components/payroll-subnav';
import { getUserMessage } from '@/lib/errors';

interface Country {
  code: string;
  name: string;
}
interface ProfileListItem {
  employeeId: string;
  countryCode: string;
  ptkpStatus: string;
  dependents: number;
  regionCode: string;
  bankName: string | null;
  fullName: string;
  employeeCode: string;
  baseSalaryDecrypted: number;
  createdAt: string;
  updatedAt: string;
}

interface ProfileDetail extends ProfileListItem {
  bankAccountDecrypted: string | null;
  taxIdDecrypted: string | null;
}

function taxColumnKeyFor(countryCode: string): 'taxAllowance' | 'region' | 'taxOrRegion' {
  if (countryCode === 'ID') return 'taxAllowance';
  if (countryCode === 'VN') return 'region';
  return 'taxOrRegion';
}

function taxColumnValueFor(countryCode: string, ptkpStatus: string, regionCode: string): string {
  if (countryCode === 'ID') return ptkpStatus || '—';
  if (countryCode === 'VN') return regionCode || '—';
  // Fallback for any future country: show whichever is populated.
  return [ptkpStatus, regionCode].filter(Boolean).join(' / ') || '—';
}

const VN_REGIONS = [
  { code: 'I', label: 'Region I (urban — Hà Nội, HCMC, Đà Nẵng…)' },
  { code: 'II', label: 'Region II (Bình Dương, Đồng Nai, Cần Thơ…)' },
  { code: 'III', label: 'Region III (provincial cities)' },
  { code: 'IV', label: 'Region IV (rural)' },
];

const ID_PTKP_STATUSES = [
  { code: 'TK/0', label: 'TK/0 — single, no dependents' },
  { code: 'TK/1', label: 'TK/1 — single, 1 dependent' },
  { code: 'TK/2', label: 'TK/2 — single, 2 dependents' },
  { code: 'TK/3', label: 'TK/3 — single, 3 dependents' },
  { code: 'K/0', label: 'K/0 — married, no dependents' },
  { code: 'K/1', label: 'K/1 — married, 1 dependent' },
  { code: 'K/2', label: 'K/2 — married, 2 dependents' },
  { code: 'K/3', label: 'K/3 — married, 3 dependents' },
  { code: 'K/4', label: 'K/4 — married, 4 dependents (combined income)' },
];

export function AdminPayrollProfiles() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<{ countries: Country[] }>('/admin/payroll/countries'),
  });

  const [country, setCountry] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const profilesQ = useQuery({
    queryKey: ['admin', 'payroll', 'profiles', country],
    queryFn: () =>
      apiFetch<{ profiles: ProfileListItem[] }>(`/admin/payroll/profiles?country=${country}`),
    enabled: !!country,
  });

  const detailQ = useQuery({
    queryKey: ['admin', 'payroll', 'profiles', 'detail', editingId],
    queryFn: () => apiFetch<{ profile: ProfileDetail }>(`/admin/payroll/profiles/${editingId}`),
    enabled: !!editingId,
  });

  return (
    <div className="mx-auto max-w-5xl space-y-5">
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
            {t('employeePayrollProfiles')}
          </h1>
          <p className="text-sm text-neutral-500">{t('payrollProfilesHint')}</p>
        </div>
      </div>

      {/* Country selector */}
      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Country
        </label>
        <select
          value={country}
          onChange={(e) => {
            setCountry(e.target.value);
            setEditingId(null);
          }}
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

      {country && (
        <div className="grid gap-5 lg:grid-cols-5">
          {/* Table */}
          <div className="lg:col-span-3 overflow-hidden rounded-xl border border-neutral-200 bg-white">
            {profilesQ.isLoading && <p className="p-4 text-sm text-neutral-500">{t('loading')}</p>}
            {profilesQ.error && (
              <p className="p-4 text-xs text-danger">{getUserMessage(profilesQ.error, t)}</p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm">
                <thead>
                  <tr className="border-b border-neutral-100 bg-neutral-50">
                    <th className="px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      Employee
                    </th>
                    <th className="px-3 py-2.5 text-right text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      Salary
                    </th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t(taxColumnKeyFor(country))}
                    </th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      Bank
                    </th>
                    <th className="px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {(profilesQ.data?.profiles ?? []).map((p) => (
                    <tr
                      key={p.employeeId}
                      className={editingId === p.employeeId ? 'bg-green-50' : 'hover:bg-neutral-50'}
                    >
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-neutral-800">{p.fullName}</p>
                        <p className="font-mono text-[10px] text-neutral-400">{p.employeeCode}</p>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <span className="font-semibold text-neutral-800">●●●●</span>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-neutral-600">
                        {taxColumnValueFor(country, p.ptkpStatus, p.regionCode)}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-neutral-400">{p.bankName ?? '—'}</td>
                      <td className="px-3 py-2.5">
                        <button
                          onClick={() =>
                            setEditingId(p.employeeId === editingId ? null : p.employeeId)
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-100"
                        >
                          <Pencil size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(profilesQ.data?.profiles ?? []).length === 0 && !profilesQ.isLoading && (
              <p className="px-4 py-6 text-center text-sm text-neutral-500">
                {t('noPayrollProfilesFound')}
              </p>
            )}
          </div>

          {/* Edit panel */}
          <div className="lg:col-span-2">
            {editingId &&
              (detailQ.isLoading ? (
                <p className="text-sm text-neutral-500">{t('loading')}</p>
              ) : (
                detailQ.data && (
                  <EditProfileForm
                    key={editingId}
                    profile={detailQ.data.profile}
                    onDone={async () => {
                      await qc.invalidateQueries({
                        queryKey: ['admin', 'payroll', 'profiles', country],
                      });
                      await qc.invalidateQueries({
                        queryKey: ['admin', 'payroll', 'profiles', 'detail', editingId],
                      });
                    }}
                    onCancel={() => setEditingId(null)}
                  />
                )
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

function EditProfileForm({
  profile,
  onDone,
  onCancel,
}: {
  profile: ProfileDetail;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [baseSalary, setBaseSalary] = useState(String(profile.baseSalaryDecrypted));
  const [ptkpStatus, setPtkpStatus] = useState(profile.ptkpStatus);
  const [dependents, setDependents] = useState(String(profile.dependents));
  const [regionCode, setRegionCode] = useState(profile.regionCode);
  const [bankName, setBankName] = useState(profile.bankName ?? '');
  const [bankAccount, setBankAccount] = useState(profile.bankAccountDecrypted ?? '');
  const [taxId, setTaxId] = useState(profile.taxIdDecrypted ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/admin/payroll/profiles/${profile.employeeId}`, {
        method: 'PUT',
        body: JSON.stringify({
          baseSalary: Number(baseSalary),
          ptkpStatus: ptkpStatus || undefined,
          dependents: Number(dependents),
          regionCode: regionCode || undefined,
          bankName: bankName || undefined,
          bankAccount: bankAccount || undefined,
          taxId: taxId || undefined,
        }),
      });
      await onDone();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="rounded-xl border border-neutral-200 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-green-700">{profile.fullName}</h3>
          <p className="font-mono text-xs text-neutral-400">{profile.employeeCode}</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="text-neutral-400 hover:text-neutral-600"
        >
          <X size={16} />
        </button>
      </div>

      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Base salary (unmasked)
        </label>
        <input
          required
          type="number"
          min={0}
          value={baseSalary}
          onChange={(e) => setBaseSalary(e.target.value)}
          className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        />
        <p className="mt-0.5 text-[10px] text-neutral-400">
          Currently: {profile.baseSalaryDecrypted.toLocaleString()}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {profile.countryCode === 'ID' && (
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t('taxAllowanceStatus')}
            </label>
            <select
              value={ptkpStatus}
              onChange={(e) => setPtkpStatus(e.target.value)}
              className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600"
            >
              <option value="">— pick PTKP —</option>
              {ID_PTKP_STATUSES.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {profile.countryCode === 'VN' && (
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              Region
            </label>
            <select
              value={regionCode}
              onChange={(e) => setRegionCode(e.target.value)}
              className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600"
            >
              <option value="">— pick region —</option>
              {VN_REGIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {profile.countryCode !== 'ID' && profile.countryCode !== 'VN' && (
          <>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                {t('taxAllowanceStatus')}
              </label>
              <input
                value={ptkpStatus}
                onChange={(e) => setPtkpStatus(e.target.value)}
                maxLength={20}
                className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                Region code
              </label>
              <input
                value={regionCode}
                onChange={(e) => setRegionCode(e.target.value)}
                maxLength={20}
                className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
              />
            </div>
          </>
        )}
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Dependents
          </label>
          <input
            type="number"
            min={0}
            value={dependents}
            onChange={(e) => setDependents(e.target.value)}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Bank name
          </label>
          <input
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            maxLength={80}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
      </div>

      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Bank account (will be encrypted)
        </label>
        <input
          value={bankAccount}
          onChange={(e) => setBankAccount(e.target.value)}
          maxLength={100}
          className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        />
      </div>

      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Tax ID (will be encrypted)
        </label>
        <input
          value={taxId}
          onChange={(e) => setTaxId(e.target.value)}
          maxLength={80}
          className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        />
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}

      <button
        type="submit"
        disabled={saving}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
      >
        <Check size={14} /> {saving ? 'Saving…' : saved ? 'Saved!' : 'Save profile'}
      </button>
    </form>
  );
}
