import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, CheckCircle2, UserPlus } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { SUPPORTED_CURRENCIES } from '@/lib/currency';
import { getUserMessage } from '@/lib/errors';
import type { AppRole } from '@hr/shared';

interface CountryRow {
  code: string;
  name: string;
  currency: string;
  defaultProbationDays?: number;
}

interface CostCenterRow {
  id: string;
  name: string;
  active: boolean;
}

type InviteRole = AppRole;
type JobGrade = 'c_level' | 'head_of_department' | 'manager' | 'executive' | 'associate';
type EmploymentStatus =
  | 'permanent'
  | 'probation'
  | 'contract_1'
  | 'contract_2'
  | 'contract_3'
  | 'contract_4'
  | 'contract_5'
  | 'internship';

interface InviteBody {
  email: string;
  password: string;
  role: InviteRole;
  fullName?: string;
  jobGrade?: JobGrade;
  employmentStatus?: EmploymentStatus;
  salaryCurrency?: string;
  countryCode?: string;
  managerId?: string;
  probationDays?: number;
  costCenterId?: string;
  title?: string;
  employeeCode?: string;
  joinDate?: string;
  probationEndDate?: string;
}

interface ManagerOption {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  active: boolean;
}

interface InviteResponse {
  user: { id: string; email: string; role: InviteRole };
}

const ROLE_LABELS: Record<InviteRole, string> = {
  employee: 'Employee',
  manager: 'Manager',
  hr: 'HR',
  director: 'Director',
  system_admin: 'System Admin',
  finance: 'Finance',
  interviewer: 'Interviewer',
};
const GRADE_LABELS: Record<JobGrade, string> = {
  c_level: 'C-Level',
  head_of_department: 'Head of Department',
  manager: 'Manager',
  executive: 'Executive',
  associate: 'Associate',
};
const STATUS_LABELS: Record<EmploymentStatus, string> = {
  permanent: 'Permanent',
  probation: 'Probation (3 months)',
  contract_1: 'Contract 1 (1 year)',
  contract_2: 'Contract 2 (1 year)',
  contract_3: 'Contract 3 (1 year)',
  contract_4: 'Contract 4 (1 year)',
  contract_5: 'Contract 5 (1 year)',
  internship: 'Internship (6 months)',
};

function randomPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const rand = new Uint32Array(12);
  crypto.getRandomValues(rand);
  let out = '';
  for (let i = 0; i < rand.length; i++) out += chars[rand[i]! % chars.length];
  return out;
}

function randomEmployeeCode(): string {
  const chars = '0123456789ABCDEF';
  const rand = new Uint32Array(6);
  crypto.getRandomValues(rand);
  let out = '';
  for (let i = 0; i < rand.length; i++) out += chars[rand[i]! % chars.length];
  return `RKS-${out}`;
}

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDaysIso(iso: string, days: number): string {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function Invite() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState(() => randomPassword());
  const [role, setRole] = useState<InviteRole>('employee');
  const [jobGrade, setJobGrade] = useState<JobGrade>('associate');
  const [employmentStatus, setEmploymentStatus] = useState<EmploymentStatus>('permanent');
  const [salaryCurrency, setSalaryCurrency] = useState<string>('IDR');
  const [countryCode, setCountryCode] = useState<string>('ID');
  const [managerId, setManagerId] = useState<string>('');
  const [costCenterId, setCostCenterId] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [employeeCode, setEmployeeCode] = useState<string>(() => randomEmployeeCode());
  const [, setEmployeeCodeManual] = useState<boolean>(false);
  const [joinDate, setJoinDate] = useState<string>(() => todayIso());
  const [probationDaysOverride, setProbationDaysOverride] = useState<string>('');
  const [probationEndDate, setProbationEndDate] = useState<string>('');
  const [probationEndManual, setProbationEndManual] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    email: string;
    password: string;
    role: InviteRole;
    employeeCode: string;
  } | null>(null);

  const countriesQ = useQuery({
    queryKey: ['payroll', 'countries'],
    queryFn: () => apiFetch<{ countries: CountryRow[] }>('/payroll/countries'),
  });
  const countries = countriesQ.data?.countries ?? [];

  const managersQ = useQuery({
    queryKey: ['admin', 'employees', 'managers'],
    queryFn: () => apiFetch<{ employees: ManagerOption[] }>('/admin/employees?active=true'),
  });
  const managerOptions = (managersQ.data?.employees ?? []).filter((e) => e.active);

  const costCentersQ = useQuery({
    queryKey: ['admin', 'cost-centers'],
    queryFn: () => apiFetch<{ costCenters: CostCenterRow[] }>('/admin/cost-centers'),
  });
  const costCenterOptions = (costCentersQ.data?.costCenters ?? []).filter((c) => c.active);

  const selectedCountry = countries.find((c) => c.code === countryCode);
  const defaultProbationDays = selectedCountry?.defaultProbationDays;
  const effectiveProbationDays =
    probationDaysOverride.trim() === ''
      ? (defaultProbationDays ?? 90)
      : Number(probationDaysOverride);

  // Auto-derive probationEndDate from joinDate + probation days unless user has
  // typed their own value. Once they do, we stop overwriting it.
  useEffect(() => {
    if (probationEndManual) return;
    if (!joinDate) return;
    if (!Number.isFinite(effectiveProbationDays) || effectiveProbationDays <= 0) {
      setProbationEndDate('');
      return;
    }
    setProbationEndDate(addDaysIso(joinDate, effectiveProbationDays));
  }, [joinDate, effectiveProbationDays, probationEndManual]);

  const mutate = useMutation({
    mutationFn: (body: InviteBody) =>
      apiFetch<InviteResponse>('/auth/invite', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (res, vars) => {
      void qc.invalidateQueries({ queryKey: ['employees'] });
      setCreated({
        email: res.user.email,
        password: vars.password,
        role: res.user.role,
        employeeCode: vars.employeeCode ?? '—',
      });
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorInviteFailed'))),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    const probationDaysParsed =
      probationDaysOverride.trim() === '' ? undefined : Number(probationDaysOverride);
    if (
      probationDaysParsed !== undefined &&
      (!Number.isFinite(probationDaysParsed) || probationDaysParsed < 0)
    ) {
      setError('Probation days must be a non-negative integer');
      return;
    }
    const trimmedCode = employeeCode.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(trimmedCode)) {
      setError('Employee code must be 2-32 alphanumeric chars (- and _ allowed).');
      return;
    }
    mutate.mutate({
      email: email.trim(),
      password,
      role,
      fullName: fullName.trim() || undefined,
      jobGrade,
      employmentStatus,
      salaryCurrency,
      countryCode,
      managerId: managerId || undefined,
      probationDays: probationDaysParsed,
      costCenterId: costCenterId || undefined,
      title: title.trim() || undefined,
      employeeCode: trimmedCode,
      joinDate: joinDate ? new Date(joinDate + 'T00:00:00Z').toISOString() : undefined,
      probationEndDate: probationEndDate
        ? new Date(probationEndDate + 'T00:00:00Z').toISOString()
        : undefined,
    });
  };

  const reset = () => {
    setCreated(null);
    setEmail('');
    setFullName('');
    setPassword(randomPassword());
    setRole('employee');
    setJobGrade('associate');
    setEmploymentStatus('permanent');
    setSalaryCurrency('IDR');
    setCountryCode('ID');
    setManagerId('');
    setCostCenterId('');
    setTitle('');
    setEmployeeCode(randomEmployeeCode());
    setEmployeeCodeManual(false);
    setJoinDate(todayIso());
    setProbationDaysOverride('');
    setProbationEndDate('');
    setProbationEndManual(false);
  };

  if (created) {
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
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('userInvited')}</h1>
        </div>
        <div className="rounded-xl border border-success-border bg-success-bg p-5">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="text-success" size={24} />
            <p className="text-sm font-semibold text-success-strong">
              Share these credentials securely
            </p>
          </div>
          <div className="mt-4 space-y-2 rounded-lg bg-white p-4 font-mono text-sm">
            <Row label="Employee code" value={created.employeeCode} />
            <Row label="Email" value={created.email} />
            <Row label="Password" value={created.password} copy />
            <Row label="Role" value={ROLE_LABELS[created.role]} />
          </div>
          <p className="mt-4 text-xs text-success-strong">
            Password is argon2-hashed in storage. This plaintext is shown exactly once — copy it
            now. Ask the user to change it after first login via More → Change password.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={reset}
            className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-800"
          >
            <UserPlus size={14} className="mr-1 inline" /> Invite another
          </button>
          <button
            onClick={() => navigate({ to: '/profile' })}
            className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold text-green-700 hover:bg-neutral-50"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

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
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('inviteUser')}</h1>
      </div>

      <form
        onSubmit={submit}
        className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5"
      >
        <Field label="Employee code">
          <div className="flex gap-2">
            <input
              value={employeeCode}
              onChange={(e) => {
                setEmployeeCode(e.target.value.toUpperCase());
                setEmployeeCodeManual(true);
              }}
              maxLength={32}
              className="h-11 flex-1 rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm uppercase outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setEmployeeCode(randomEmployeeCode());
                setEmployeeCodeManual(false);
              }}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
            >
              Regenerate
            </button>
          </div>
          <p className="mt-1 text-[11px] text-neutral-500">
            Auto-generated. Type to override (must be unique). 2–32 chars [A-Z0-9-_].
          </p>
        </Field>

        <Field label="Full name">
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Sam Rivera"
            className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </Field>

        <Field label="Email">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="new.user@example.com"
            className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Role (system)">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as InviteRole)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              {(Object.keys(ROLE_LABELS) as InviteRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Job grade">
            <select
              value={jobGrade}
              onChange={(e) => setJobGrade(e.target.value as JobGrade)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              {(Object.keys(GRADE_LABELS) as JobGrade[]).map((g) => (
                <option key={g} value={g}>
                  {GRADE_LABELS[g]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Department / Cost center">
            <select
              value={costCenterId}
              onChange={(e) => setCostCenterId(e.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              <option value="">— Unassigned —</option>
              {costCenterOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {costCentersQ.isLoading && (
              <p className="mt-1 text-xs text-neutral-400">{t('loading')}</p>
            )}
          </Field>
          <Field label="Title">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Senior Backend Engineer"
              maxLength={120}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Employment status">
            <select
              value={employmentStatus}
              onChange={(e) => setEmploymentStatus(e.target.value as EmploymentStatus)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              {(Object.keys(STATUS_LABELS) as EmploymentStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Country (payroll)">
            <select
              value={countryCode}
              onChange={(e) => {
                const next = e.target.value;
                setCountryCode(next);
                const c = countries.find((co) => co.code === next);
                if (c) setSalaryCurrency(c.currency);
              }}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              {countries.length === 0 ? (
                <option value={countryCode}>{countryCode}</option>
              ) : (
                countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))
              )}
            </select>
          </Field>
          <Field label="Salary currency">
            <select
              value={salaryCurrency}
              onChange={(e) => setSalaryCurrency(e.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Join date">
            <input
              type="date"
              value={joinDate}
              onChange={(e) => setJoinDate(e.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </Field>
          <Field label="Probation days (override)">
            <input
              type="number"
              min={0}
              max={365}
              value={probationDaysOverride}
              onChange={(e) => setProbationDaysOverride(e.target.value)}
              placeholder={
                defaultProbationDays != null
                  ? `Country default: ${defaultProbationDays}`
                  : 'Use country default'
              }
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
            <p className="mt-1 text-[11px] text-neutral-500">
              Leave empty for country default. 0 skips probation. Annual leave doesn&apos;t accrue
              during probation.
            </p>
          </Field>
        </div>

        <Field label="End of probation">
          <div className="flex gap-2">
            <input
              type="date"
              value={probationEndDate}
              onChange={(e) => {
                setProbationEndDate(e.target.value);
                setProbationEndManual(true);
              }}
              className="h-11 flex-1 rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
            {probationEndManual && (
              <button
                type="button"
                onClick={() => setProbationEndManual(false)}
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
              >
                Auto
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-neutral-500">
            {probationEndManual
              ? 'Manual override — click Auto to recalculate from join date.'
              : 'Auto-calculated from join date + probation days. Edit to override.'}
          </p>
        </Field>

        <Field label={t('reportsTo')}>
          <select
            value={managerId}
            onChange={(e) => setManagerId(e.target.value)}
            className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            <option value="">— {t('noManager')} —</option>
            {managerOptions.map((m) => (
              <option key={m.id} value={m.id}>
                [{m.employeeCode}] {m.fullName} ({m.email})
              </option>
            ))}
          </select>
          {managersQ.isLoading && <p className="mt-1 text-xs text-neutral-400">{t('loading')}</p>}
        </Field>

        <Field label="Initial password">
          <div className="flex gap-2">
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 flex-1 rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm outline-none"
            />
            <button
              type="button"
              onClick={() => setPassword(randomPassword())}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
            >
              Regenerate
            </button>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            Min 8 chars. User should change this after first login.
          </p>
        </Field>

        {error && (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => navigate({ to: '/profile' })}
            disabled={mutate.isPending}
            className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold hover:bg-neutral-50"
          >
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={mutate.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
          >
            <UserPlus size={16} />
            {mutate.isPending ? 'Creating…' : 'Create user'}
          </button>
        </div>
      </form>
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

function Row({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      <span className="flex items-center gap-2">
        <code className="rounded bg-neutral-100 px-2 py-0.5 text-neutral-800">{value}</code>
        {copy && (
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(value);
            }}
            className="rounded border border-neutral-200 px-2 py-0.5 text-[10px] font-semibold text-neutral-600 hover:bg-neutral-50"
          >
            Copy
          </button>
        )}
      </span>
    </div>
  );
}
