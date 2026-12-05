import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  ChevronLeft,
  Table2,
  Network,
  Search,
  Pencil,
  X,
  Check,
  Upload,
  Download,
  UserPlus,
  KeyRound,
  Copy,
  CheckCircle2,
  UsersRound,
  UserX,
} from 'lucide-react';
import { EmptyState, Skeleton } from '@/components/ui';
import { apiFetch, getAccessToken } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { OrgChart } from '@/screens/org-chart';
import { getUserMessage } from '@/lib/errors';
import { DocumentsTab } from './employee-documents-tab';
import { LeaveBalancesTab } from './employee-leave-balances-tab';

type EmploymentStatus =
  | 'permanent'
  | 'probation'
  | 'contract_1'
  | 'contract_2'
  | 'contract_3'
  | 'contract_4'
  | 'contract_5'
  | 'internship';

const EMPLOYMENT_STATUSES: EmploymentStatus[] = [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
];

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string | null;
  jobGrade: string;
  employmentStatus: EmploymentStatus;
  costCenterId: string | null;
  costCenterName: string | null;
  managerId: string | null;
  managerName: string | null;
  joinDate: string;
  separationDate: string | null;
  probationEndDate: string | null;
  bankName: string | null;
  countryCode: string;
  active: boolean;
  loginEmail: string | null;
  role: string | null;
  additionalRoles: string[];
  gender: string | null;
  dateOfBirth: string | null;
  placeOfBirth: string | null;
  hometown: string | null;
  religion: string | null;
  lastEducation: string | null;
  idCardAddress: string | null;
  residentialAddress: string | null;
  bankAccountHolderName: string | null;
  salaryBasis: string | null;
  bpjsKesehatanNo: string | null;
  bpjsKetenagakerjaanNo: string | null;
  emergencyContactName: string | null;
  emergencyContactNumber: string | null;
  emergencyContactRelation: string | null;
}

interface CostCenterOption {
  id: string;
  name: string;
  active: boolean;
}

interface JobGradeOption {
  code: string;
  name: string;
  active: boolean;
}

type ViewMode = 'table' | 'orgChart';

export interface FilterState {
  search: string;
  costCenterFilter: string;
  employmentFilter: string;
  jobGradeFilter: string;
}

export function filterEmployees(employees: Employee[], filters: FilterState): Employee[] {
  let result = employees;

  // Search filter
  if (filters.search.trim()) {
    const q = filters.search.toLowerCase();
    result = result.filter(
      (e) =>
        e.fullName.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.employeeCode.toLowerCase().includes(q) ||
        e.jobGrade.toLowerCase().includes(q),
    );
  }

  // Cost center filter
  if (filters.costCenterFilter) {
    result = result.filter((e) => e.costCenterName === filters.costCenterFilter);
  }

  // Employment status filter
  if (filters.employmentFilter) {
    result = result.filter((e) => e.employmentStatus === filters.employmentFilter);
  }

  // Job grade filter
  if (filters.jobGradeFilter) {
    result = result.filter((e) => e.jobGrade === filters.jobGradeFilter);
  }

  return result;
}

export function AdminEmployees() {
  const t = useT();
  const navigate = useNavigate();
  const [view, setView] = useState<ViewMode>('table');
  const [search, setSearch] = useState('');
  const [costCenterFilter, setCostCenterFilter] = useState('');
  const [employmentFilter, setEmploymentFilter] = useState('');
  const [jobGradeFilter, setJobGradeFilter] = useState('');
  const [editing, setEditing] = useState<Employee | null>(null);
  const [createAccountTarget, setCreateAccountTarget] = useState<Employee | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'employees'],
    queryFn: () => apiFetch<{ employees: Employee[] }>('/admin/employees'),
  });

  const employees = useMemo(() => data?.employees ?? [], [data?.employees]);

  // Derive filter options from employees data
  const costCenterOptions = useMemo(() => {
    const names = new Set<string>();
    employees.forEach((e) => {
      if (e.costCenterName) names.add(e.costCenterName);
    });
    return Array.from(names).sort();
  }, [employees]);

  const jobGradeOptions = useMemo(() => {
    const grades = new Set<string>();
    employees.forEach((e) => {
      if (e.jobGrade) grades.add(e.jobGrade);
    });
    return Array.from(grades).sort();
  }, [employees]);

  const filtered = useMemo(() => {
    return filterEmployees(employees, {
      search,
      costCenterFilter,
      employmentFilter,
      jobGradeFilter,
    });
  }, [employees, search, costCenterFilter, employmentFilter, jobGradeFilter]);

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 sm:px-0">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex min-w-0 items-center gap-3">
          <button
            onClick={() => navigate({ to: '/profile' })}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg hover:bg-neutral-100"
            aria-label={t('back')}
          >
            <ChevronLeft size={20} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold tracking-tight text-green-700">
              {t('employeeDirectory')}
            </h1>
            <p className="text-sm text-neutral-500">{t('employeeDirectoryHint')}</p>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap lg:ml-auto lg:justify-end">
          <button
            onClick={() => navigate({ to: '/admin/invite' })}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800 sm:w-auto"
            title="Add a new employee"
          >
            <UserPlus size={16} /> Add employee
          </button>
          <button
            onClick={() => void downloadImportTemplate()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-green-700 hover:bg-neutral-50 sm:w-auto"
            title="Download the batch-import XLSX template"
          >
            <Download size={16} /> Download template
          </button>
          <button
            onClick={() => navigate({ to: '/admin/employees/import' })}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-green-700 hover:bg-neutral-50 sm:w-auto"
            title="Import batch employees from Excel/CSV"
          >
            <Upload size={16} /> Import batch
          </button>
          <div className="grid grid-cols-2 rounded-lg border border-neutral-200 bg-white sm:flex">
            <button
              onClick={() => setView('table')}
              className={[
                'flex items-center justify-center gap-1.5 rounded-l-lg px-3 py-2 text-sm font-medium',
                view === 'table'
                  ? 'bg-green-700 text-white'
                  : 'text-neutral-600 hover:bg-neutral-50',
              ].join(' ')}
            >
              <Table2 size={16} /> {t('tableView')}
            </button>
            <button
              onClick={() => setView('orgChart')}
              className={[
                'flex items-center justify-center gap-1.5 rounded-r-lg px-3 py-2 text-sm font-medium',
                view === 'orgChart'
                  ? 'bg-green-700 text-white'
                  : 'text-neutral-600 hover:bg-neutral-50',
              ].join(' ')}
            >
              <Network size={16} /> {t('orgChart')}
            </button>
          </div>
        </div>
      </div>

      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('searchEmployees')}
          className="h-10 w-full rounded-lg border border-neutral-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-green-600"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <select
          value={costCenterFilter}
          onChange={(e) => setCostCenterFilter(e.target.value)}
          className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600"
          aria-label="Filter by cost center"
        >
          <option value="">All cost centers</option>
          {costCenterOptions.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>

        <select
          value={employmentFilter}
          onChange={(e) => setEmploymentFilter(e.target.value)}
          className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600"
          aria-label="Filter by employment status"
        >
          <option value="">All employment</option>
          {EMPLOYMENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`empStatus_${status}`)}
            </option>
          ))}
        </select>

        <select
          value={jobGradeFilter}
          onChange={(e) => setJobGradeFilter(e.target.value)}
          className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600"
          aria-label="Filter by job grade"
        >
          <option value="">All job grades</option>
          {jobGradeOptions.map((grade) => (
            <option key={grade} value={grade}>
              {grade}
            </option>
          ))}
        </select>
      </div>

      {isLoading && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <div className="space-y-px bg-neutral-100">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={`skeleton-row-${i}`} className="flex items-center gap-4 bg-white px-4 py-3">
                <Skeleton className="h-9 w-9 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-1/3" />
                  <Skeleton className="h-3 w-1/4" />
                </div>
                <Skeleton className="hidden h-3 w-24 md:block" />
              </div>
            ))}
          </div>
        </div>
      )}
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(error, t)}
        </p>
      )}

      {!isLoading && filtered.length === 0 && (
        <EmptyState
          icon={UsersRound}
          title={t('noEmployeesFound')}
          description={
            search || employmentFilter || jobGradeFilter || costCenterFilter
              ? 'Try clearing filters or adjusting the search.'
              : undefined
          }
        />
      )}

      {!isLoading && filtered.length > 0 && view === 'table' && (
        <EmployeeTable
          employees={filtered}
          allEmployees={employees}
          t={t}
          onEdit={(e) => setEditing(e)}
          onCreateAccount={(e) => setCreateAccountTarget(e)}
        />
      )}

      {!isLoading && filtered.length > 0 && view === 'orgChart' && (
        <OrgChart employees={filtered} t={t} search={search} />
      )}

      {editing && (
        <EditEmployeeDrawer
          key={editing.id}
          employee={editing}
          onClose={() => setEditing(null)}
          t={t}
        />
      )}

      {createAccountTarget && (
        <CreateAccountModal
          employee={createAccountTarget}
          onClose={() => setCreateAccountTarget(null)}
          t={t}
        />
      )}
    </div>
  );
}

function EmployeeTable({
  employees,
  allEmployees,
  t,
  onEdit,
  onCreateAccount,
}: {
  employees: Employee[];
  allEmployees: Employee[];
  t: (k: string) => string;
  onEdit: (employee: Employee) => void;
  onCreateAccount: (employee: Employee) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
      <table className="w-full table-fixed text-sm">
        <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          <tr>
            <th className="w-[30%] px-3 py-2.5 text-left">{t('employeeName')}</th>
            <th className="w-[12%] px-3 py-2.5 text-left">{t('accountJobGrade')}</th>
            <th className="w-[12%] px-3 py-2.5 text-left">{t('accountEmployment')}</th>
            <th className="w-[18%] px-3 py-2.5 text-left">Organization</th>
            <th className="w-[14%] px-3 py-2.5 text-left">User role</th>
            <th className="w-[14%] px-3 py-2.5 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {employees.map((e) => (
            <tr key={e.id} className="border-t border-neutral-100 align-top">
              <td className="px-3 py-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate font-medium text-green-700" title={e.fullName}>
                    {e.fullName}
                  </p>
                  <p className="font-mono text-[11px] text-neutral-400">{e.employeeCode}</p>
                  {e.loginEmail && e.loginEmail.toLowerCase() !== e.email.toLowerCase() ? (
                    <>
                      <p className="truncate text-xs text-neutral-400" title={e.email}>
                        <span className="text-neutral-400">Work:</span> {e.email}
                      </p>
                      <p className="truncate text-xs text-neutral-500" title={e.loginEmail}>
                        <span className="text-neutral-400">Login:</span> {e.loginEmail}
                      </p>
                    </>
                  ) : (
                    <p className="truncate text-xs text-neutral-400" title={e.email}>
                      {e.email}
                    </p>
                  )}
                  {e.phone && <p className="truncate text-xs text-neutral-400">{e.phone}</p>}
                </div>
              </td>
              <td className="px-3 py-3 text-neutral-600">{e.jobGrade}</td>
              <td className="px-3 py-3">
                <span className="inline-flex rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-neutral-600">
                  {e.employmentStatus}
                </span>
              </td>
              <td className="px-3 py-3 text-neutral-600">
                <div className="min-w-0 space-y-1">
                  <p className="truncate" title={e.costCenterName ?? undefined}>
                    {e.costCenterName ?? '—'}
                  </p>
                  <div className="text-xs text-neutral-400">
                    <ManagerCell employee={e} allEmployees={allEmployees} t={t} />
                  </div>
                </div>
              </td>
              <td className="px-3 py-3 text-neutral-600">
                <span className="inline-flex max-w-full rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-700">
                  <span className="truncate">
                    {formatEmployeeUserRoles(e.role, e.additionalRoles)}
                  </span>
                </span>
              </td>
              <td className="px-3 py-3 text-right">
                <div className="flex flex-col items-end gap-2">
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {e.loginEmail ? (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold text-success">
                        {t('hasAccount')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onCreateAccount(e);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-border bg-amber-bg px-2 py-1 text-xs font-medium text-amber hover:bg-amber-bg"
                      >
                        <UserPlus size={12} />
                        {t('createAccount')}
                      </button>
                    )}
                    {e.active ? (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold text-success">
                        ACTIVE
                      </span>
                    ) : (
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                        INACTIVE
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onEdit(e)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-neutral-200 text-neutral-500 hover:border-green-600 hover:bg-green-50 hover:text-green-700"
                    aria-label={t('editEmployee')}
                    title={t('editEmployee')}
                  >
                    <Pencil size={14} />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-neutral-100 px-4 py-2.5">
        <p className="text-xs text-neutral-400">
          {employees.length} {employees.length === 1 ? 'employee' : 'employees'}
        </p>
      </div>
    </div>
  );
}

function ManagerCell({
  employee,
  allEmployees,
  t,
}: {
  employee: Employee;
  allEmployees: Employee[];
  t: (k: string) => string;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string>(employee.managerId ?? '');
  const [error, setError] = useState<string | null>(null);

  const candidates = allEmployees.filter((c) => c.id !== employee.id && c.active);

  const save = useMutation({
    mutationFn: (managerId: string | null) =>
      apiFetch(`/admin/employees/${employee.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ managerId }),
      }),
    onSuccess: async () => {
      setError(null);
      setEditing(false);
      await qc.invalidateQueries({ queryKey: ['admin', 'employees'] });
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSaveFailed'))),
  });

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(employee.managerId ?? '');
          setError(null);
          setEditing(true);
        }}
        className="inline-flex items-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-left hover:border-neutral-200 hover:bg-neutral-50"
      >
        <span>{employee.managerName ?? '—'}</span>
        <Pencil size={11} className="text-neutral-400" />
      </button>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <select
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
          disabled={save.isPending}
          className="h-8 max-w-[220px] rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
        >
          <option value="">— {t('noManager')} —</option>
          {candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {c.fullName}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => save.mutate(draft || null)}
          disabled={save.isPending}
          className="flex h-7 w-7 items-center justify-center rounded-md bg-green-700 text-white hover:bg-green-800 disabled:opacity-50"
          aria-label={t('saveManager')}
        >
          <Check size={13} />
        </button>
        <button
          type="button"
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
          disabled={save.isPending}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 text-neutral-600 hover:bg-neutral-50"
          aria-label={t('cancel')}
        >
          <X size={13} />
        </button>
      </div>
      {error && <p className="text-[10px] text-danger">{error}</p>}
    </div>
  );
}

interface EditDraft {
  fullName: string;
  email: string;
  phone: string;
  jobGrade: string;
  employmentStatus: EmploymentStatus;
  costCenterId: string;
  joinDate: string;
  separationDate: string;
  probationEndDate: string;
  bankName: string;
  countryCode: string;
  gender: string;
  dateOfBirth: string;
  placeOfBirth: string;
  hometown: string;
  religion: string;
  lastEducation: string;
  idCardAddress: string;
  residentialAddress: string;
  bankAccountHolderName: string;
  salaryBasis: string;
  bpjsKesehatanNo: string;
  bpjsKetenagakerjaanNo: string;
  emergencyContactName: string;
  emergencyContactNumber: string;
  emergencyContactRelation: string;
}

function toIsoDateInput(value: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function buildDraft(e: Employee): EditDraft {
  return {
    fullName: e.fullName,
    email: e.email,
    phone: e.phone ?? '',
    jobGrade: e.jobGrade,
    employmentStatus: e.employmentStatus,
    costCenterId: e.costCenterId ?? '',
    joinDate: toIsoDateInput(e.joinDate),
    separationDate: toIsoDateInput(e.separationDate),
    probationEndDate: toIsoDateInput(e.probationEndDate),
    bankName: e.bankName ?? '',
    countryCode: e.countryCode ?? '',
    gender: e.gender ?? '',
    dateOfBirth: e.dateOfBirth ?? '',
    placeOfBirth: e.placeOfBirth ?? '',
    hometown: e.hometown ?? '',
    religion: e.religion ?? '',
    lastEducation: e.lastEducation ?? '',
    idCardAddress: e.idCardAddress ?? '',
    residentialAddress: e.residentialAddress ?? '',
    bankAccountHolderName: e.bankAccountHolderName ?? '',
    salaryBasis: e.salaryBasis ?? '',
    bpjsKesehatanNo: e.bpjsKesehatanNo ?? '',
    bpjsKetenagakerjaanNo: e.bpjsKetenagakerjaanNo ?? '',
    emergencyContactName: e.emergencyContactName ?? '',
    emergencyContactNumber: e.emergencyContactNumber ?? '',
    emergencyContactRelation: e.emergencyContactRelation ?? '',
  };
}

type DrawerTab = 'profile' | 'roles' | 'leave' | 'documents';
type ResetPwState = 'idle' | 'confirming' | 'loading' | 'success';

function EditEmployeeDrawer({
  employee,
  onClose,
  t,
}: {
  employee: Employee;
  onClose: () => void;
  t: (k: string) => string;
}) {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<DrawerTab>('profile');
  const [draft, setDraft] = useState<EditDraft>(() => buildDraft(employee));
  const [additionalRoles, setAdditionalRoles] = useState<AssignableRole[]>(() =>
    filterAssignableRoles(employee.additionalRoles),
  );
  const [error, setError] = useState<string | null>(null);
  const [resetPwState, setResetPwState] = useState<ResetPwState>('idle');
  const [generatedPassword, setGeneratedPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showCreateAccount, setShowCreateAccount] = useState(false);

  const resetPasswordMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ temporaryPassword: string }>(`/admin/employees/${employee.id}/reset-password`, {
        method: 'POST',
      }),
    onMutate: () => setResetPwState('loading'),
    onSuccess: (result) => {
      setGeneratedPassword(result.temporaryPassword);
      setResetPwState('success');
    },
    onError: (err) => {
      setResetPwState('idle');
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: true }>(`/admin/employees/${employee.id}/deactivate-user`, {
        method: 'POST',
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['admin', 'employees'] });
      onClose();
    },
    onError: (err) => setError(getUserMessage(err, t, t('errorSaveFailed'))),
  });

  function handleCopyPassword() {
    if (!generatedPassword) return;
    void navigator.clipboard.writeText(generatedPassword).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => {
        /* clipboard unavailable — no-op */
      },
    );
  }

  const costCentersQ = useQuery({
    queryKey: ['admin', 'costCenters'],
    queryFn: () => apiFetch<{ costCenters: CostCenterOption[] }>('/admin/cost-centers'),
  });
  const jobGradesQ = useQuery({
    queryKey: ['admin', 'jobGrades'],
    queryFn: () => apiFetch<{ grades: JobGradeOption[] }>('/admin/job-grades'),
  });

  const costCenterOptions = (costCentersQ.data?.costCenters ?? []).filter(
    (c) => c.active || c.id === draft.costCenterId,
  );
  const jobGradeOptions = (jobGradesQ.data?.grades ?? []).filter(
    (g) => g.active || g.code === draft.jobGrade,
  );

  const selectableRoles = selectableAdditionalRoles(employee.role);
  const originalRoles = filterAssignableRoles(employee.additionalRoles);
  const rolesChanged =
    additionalRoles.length !== originalRoles.length ||
    additionalRoles.some((r) => !originalRoles.includes(r)) ||
    originalRoles.some((r) => !additionalRoles.includes(r));

  const save = useMutation({
    mutationFn: async () => {
      const original = buildDraft(employee);
      const body: Record<string, unknown> = {};
      if (draft.fullName !== original.fullName) body['fullName'] = draft.fullName.trim();
      if (draft.email.trim().toLowerCase() !== original.email.toLowerCase()) {
        body['email'] = draft.email.trim().toLowerCase();
      }
      if (draft.phone !== original.phone) {
        body['phone'] = draft.phone.trim() === '' ? null : draft.phone.trim();
      }
      if (draft.jobGrade !== original.jobGrade) body['jobGrade'] = draft.jobGrade;
      if (draft.employmentStatus !== original.employmentStatus) {
        body['employmentStatus'] = draft.employmentStatus;
      }
      if (draft.costCenterId !== original.costCenterId) {
        body['costCenterId'] = draft.costCenterId === '' ? null : draft.costCenterId;
      }
      if (draft.joinDate !== original.joinDate && draft.joinDate !== '') {
        body['joinDate'] = new Date(draft.joinDate).toISOString();
      }
      if (draft.separationDate !== original.separationDate) {
        body['separationDate'] =
          draft.separationDate === '' ? null : new Date(draft.separationDate).toISOString();
      }
      if (draft.probationEndDate !== original.probationEndDate) {
        body['probationEndDate'] =
          draft.probationEndDate === '' ? null : new Date(draft.probationEndDate).toISOString();
      }
      if (draft.bankName !== original.bankName) {
        body['bankName'] = draft.bankName.trim() === '' ? null : draft.bankName.trim();
      }
      if (draft.countryCode.trim() !== original.countryCode) {
        body['countryCode'] = draft.countryCode.trim().toUpperCase();
      }
      if (draft.gender !== original.gender) {
        body['gender'] = draft.gender === '' ? null : draft.gender;
      }
      if (draft.dateOfBirth !== original.dateOfBirth) {
        body['dateOfBirth'] = draft.dateOfBirth === '' ? null : draft.dateOfBirth;
      }
      if (draft.placeOfBirth !== original.placeOfBirth) {
        body['placeOfBirth'] = draft.placeOfBirth.trim() === '' ? null : draft.placeOfBirth.trim();
      }
      if (draft.hometown !== original.hometown) {
        body['hometown'] = draft.hometown.trim() === '' ? null : draft.hometown.trim();
      }
      if (draft.religion !== original.religion) {
        body['religion'] = draft.religion.trim() === '' ? null : draft.religion.trim();
      }
      if (draft.lastEducation !== original.lastEducation) {
        body['lastEducation'] =
          draft.lastEducation.trim() === '' ? null : draft.lastEducation.trim();
      }
      if (draft.idCardAddress !== original.idCardAddress) {
        body['idCardAddress'] =
          draft.idCardAddress.trim() === '' ? null : draft.idCardAddress.trim();
      }
      if (draft.residentialAddress !== original.residentialAddress) {
        body['residentialAddress'] =
          draft.residentialAddress.trim() === '' ? null : draft.residentialAddress.trim();
      }
      if (draft.bankAccountHolderName !== original.bankAccountHolderName) {
        body['bankAccountHolderName'] =
          draft.bankAccountHolderName.trim() === '' ? null : draft.bankAccountHolderName.trim();
      }
      if (draft.salaryBasis !== original.salaryBasis) {
        body['salaryBasis'] = draft.salaryBasis === '' ? null : draft.salaryBasis;
      }
      if (draft.bpjsKesehatanNo !== original.bpjsKesehatanNo) {
        body['bpjsKesehatanNo'] =
          draft.bpjsKesehatanNo.trim() === '' ? null : draft.bpjsKesehatanNo.trim();
      }
      if (draft.bpjsKetenagakerjaanNo !== original.bpjsKetenagakerjaanNo) {
        body['bpjsKetenagakerjaanNo'] =
          draft.bpjsKetenagakerjaanNo.trim() === '' ? null : draft.bpjsKetenagakerjaanNo.trim();
      }
      if (draft.emergencyContactName !== original.emergencyContactName) {
        body['emergencyContactName'] =
          draft.emergencyContactName.trim() === '' ? null : draft.emergencyContactName.trim();
      }
      if (draft.emergencyContactNumber !== original.emergencyContactNumber) {
        body['emergencyContactNumber'] =
          draft.emergencyContactNumber.trim() === '' ? null : draft.emergencyContactNumber.trim();
      }
      if (draft.emergencyContactRelation !== original.emergencyContactRelation) {
        body['emergencyContactRelation'] =
          draft.emergencyContactRelation.trim() === ''
            ? null
            : draft.emergencyContactRelation.trim();
      }

      await Promise.all([
        Object.keys(body).length > 0
          ? apiFetch(`/admin/employees/${employee.id}`, {
              method: 'PATCH',
              body: JSON.stringify(body),
            })
          : Promise.resolve(),
        rolesChanged
          ? apiFetch(`/admin/employees/${employee.id}/additional-roles`, {
              method: 'PATCH',
              body: JSON.stringify({ roles: additionalRoles }),
            })
          : Promise.resolve(),
      ]);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['admin', 'employees'] });
      onClose();
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSaveFailed'))),
  });

  function set<K extends keyof EditDraft>(key: K, value: EditDraft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (deactivateMutation.isPending) return;
    setError(null);
    save.mutate();
  }

  const actionPending = save.isPending || deactivateMutation.isPending;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-neutral-900/40">
      <button
        type="button"
        aria-label={t('cancel')}
        className="flex-1"
        onClick={() => !actionPending && onClose()}
      />
      <form
        onSubmit={handleSubmit}
        className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-2xl"
      >
        <div className="border-b border-neutral-100">
          <div className="flex items-start justify-between px-5 pt-4 pb-2">
            <div>
              <h2 className="text-base font-bold text-green-700">{t('editEmployee')}</h2>
              <p className="mt-0.5 font-mono text-[11px] text-neutral-400">
                {employee.employeeCode}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={actionPending}
              className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100"
              aria-label={t('cancel')}
            >
              <X size={16} />
            </button>
          </div>
          <div className="flex overflow-x-auto px-5">
            {(['profile', 'roles', 'leave', 'documents'] as DrawerTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={[
                  'px-4 py-2 text-sm font-medium border-b-2 -mb-px',
                  activeTab === tab
                    ? 'border-green-700 text-green-700'
                    : 'border-transparent text-neutral-500 hover:text-neutral-700',
                ].join(' ')}
              >
                {tab === 'profile'
                  ? t('profileTab')
                  : tab === 'roles'
                    ? t('additionalRolesTab')
                    : tab === 'leave'
                      ? t('leaveBalancesTab')
                      : t('documentsTab')}
              </button>
            ))}
          </div>
        </div>

        {activeTab === 'profile' && (
          <>
            <div className="flex-1 space-y-4 px-5 py-5">
              <Field label={t('fullName')}>
                <input
                  required
                  value={draft.fullName}
                  onChange={(e) => set('fullName', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={t('emailAddress')}>
                <input
                  required
                  type="email"
                  value={draft.email}
                  onChange={(e) => set('email', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('phoneNumber')} (${t('optional')})`}>
                <input
                  type="tel"
                  value={draft.phone}
                  onChange={(e) => set('phone', e.target.value)}
                  placeholder="+62 812 3456 7890"
                  className={inputClass}
                />
              </Field>

              <Field label={t('accountJobGrade')}>
                <select
                  required
                  value={draft.jobGrade}
                  onChange={(e) => set('jobGrade', e.target.value)}
                  className={inputClass}
                >
                  {jobGradeOptions.map((g) => (
                    <option key={g.code} value={g.code}>
                      {g.name} ({g.code})
                    </option>
                  ))}
                </select>
              </Field>

              <Field label={t('employmentStatus')}>
                <select
                  required
                  value={draft.employmentStatus}
                  onChange={(e) => set('employmentStatus', e.target.value as EmploymentStatus)}
                  className={inputClass}
                >
                  {EMPLOYMENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(`empStatus_${s}`)}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label={`${t('costCenter')} (${t('optional')})`}>
                <select
                  value={draft.costCenterId}
                  onChange={(e) => set('costCenterId', e.target.value)}
                  className={inputClass}
                >
                  <option value="">—</option>
                  {costCenterOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label={t('joinDateLabel')}>
                <input
                  required
                  type="date"
                  value={draft.joinDate}
                  onChange={(e) => set('joinDate', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('separationDate')} (${t('optional')})`}>
                <input
                  type="date"
                  value={draft.separationDate}
                  onChange={(e) => set('separationDate', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label="Probation end date (optional)">
                <input
                  type="date"
                  value={draft.probationEndDate}
                  onChange={(e) => set('probationEndDate', e.target.value)}
                  className={inputClass}
                />
                <p className="mt-1 text-[11px] text-neutral-500">
                  Auto-set on invite from the country&apos;s default probation length. Empty =
                  already past probation. While set in the future, annual leave accrual is gated to
                  zero.
                </p>
              </Field>

              <Field label={`${t('bankName')} (${t('optional')})`}>
                <input
                  value={draft.bankName}
                  onChange={(e) => set('bankName', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('bankAccountHolderName')} (${t('optional')})`}>
                <input
                  value={draft.bankAccountHolderName}
                  onChange={(e) => set('bankAccountHolderName', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('salaryBasis')} (${t('optional')})`}>
                <select
                  value={draft.salaryBasis}
                  onChange={(e) => set('salaryBasis', e.target.value)}
                  className={inputClass}
                >
                  <option value="">—</option>
                  <option value="gross">Gross</option>
                  <option value="net">Net</option>
                </select>
              </Field>

              <Field label={`${t('countryCode')} (${t('optional')})`}>
                <input
                  value={draft.countryCode}
                  onChange={(e) => set('countryCode', e.target.value)}
                  maxLength={8}
                  placeholder="ID"
                  className={inputClass}
                />
              </Field>

              {/* Personal Information Section */}
              <p className="text-xs font-semibold uppercase text-neutral mt-4 mb-1">
                {t('sectionPersonal')}
              </p>

              <Field label={`${t('gender')} (${t('optional')})`}>
                <select
                  value={draft.gender}
                  onChange={(e) => set('gender', e.target.value)}
                  className={inputClass}
                >
                  <option value="">—</option>
                  <option value="M">Male / Laki-laki</option>
                  <option value="F">Female / Perempuan</option>
                </select>
              </Field>

              <Field label={`${t('dateOfBirth')} (${t('optional')})`}>
                <input
                  type="date"
                  value={draft.dateOfBirth}
                  onChange={(e) => set('dateOfBirth', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('placeOfBirth')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.placeOfBirth}
                  onChange={(e) => set('placeOfBirth', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('hometown')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.hometown}
                  onChange={(e) => set('hometown', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('religion')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.religion}
                  onChange={(e) => set('religion', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('lastEducation')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.lastEducation}
                  onChange={(e) => set('lastEducation', e.target.value)}
                  className={inputClass}
                />
              </Field>

              {/* Addresses Section */}
              <p className="text-xs font-semibold uppercase text-neutral mt-4 mb-1">
                {t('sectionAddresses')}
              </p>

              <Field label={`${t('idCardAddress')} (${t('optional')})`}>
                <textarea
                  rows={2}
                  value={draft.idCardAddress}
                  onChange={(e) => set('idCardAddress', e.target.value)}
                  className="w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm outline-none focus:border-green-600"
                />
              </Field>

              <Field label={`${t('residentialAddress')} (${t('optional')})`}>
                <textarea
                  rows={2}
                  value={draft.residentialAddress}
                  onChange={(e) => set('residentialAddress', e.target.value)}
                  className="w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm outline-none focus:border-green-600"
                />
              </Field>

              {/* Insurance Section */}
              <p className="text-xs font-semibold uppercase text-neutral mt-4 mb-1">
                {t('sectionInsurance')}
              </p>

              <Field label={`${t('bpjsKesehatanNo')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.bpjsKesehatanNo}
                  onChange={(e) => set('bpjsKesehatanNo', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('bpjsKetenagakerjaanNo')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.bpjsKetenagakerjaanNo}
                  onChange={(e) => set('bpjsKetenagakerjaanNo', e.target.value)}
                  className={inputClass}
                />
              </Field>

              {/* Emergency Contact Section */}
              <p className="text-xs font-semibold uppercase text-neutral mt-4 mb-1">
                {t('sectionEmergencyContact')}
              </p>

              <Field label={`${t('emergencyContactName')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.emergencyContactName}
                  onChange={(e) => set('emergencyContactName', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('emergencyContactNumber')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.emergencyContactNumber}
                  onChange={(e) => set('emergencyContactNumber', e.target.value)}
                  className={inputClass}
                />
              </Field>

              <Field label={`${t('emergencyContactRelation')} (${t('optional')})`}>
                <input
                  type="text"
                  value={draft.emergencyContactRelation}
                  onChange={(e) => set('emergencyContactRelation', e.target.value)}
                  className={inputClass}
                />
              </Field>

              {error && (
                <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                  {error}
                </p>
              )}

              <div className="border-t border-neutral-100 pt-4">
                <div className="mb-3 flex items-center justify-between gap-3 rounded-md bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                  <span>{t('status')}</span>
                  <span
                    className={
                      employee.active
                        ? 'rounded-full bg-success-bg px-2 py-0.5 font-semibold text-success'
                        : 'rounded-full bg-neutral-100 px-2 py-0.5 font-semibold text-neutral-500'
                    }
                  >
                    {employee.active ? 'ACTIVE' : 'INACTIVE'}
                  </span>
                </div>

                {!employee.loginEmail ? (
                  <button
                    type="button"
                    onClick={() => setShowCreateAccount(true)}
                    className="inline-flex items-center gap-2 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm font-medium text-green-800 hover:bg-green-100"
                  >
                    <UserPlus size={15} />
                    {t('createAccount')}
                  </button>
                ) : (
                  <>
                    {resetPwState === 'idle' && (
                      <button
                        type="button"
                        onClick={() => setResetPwState('confirming')}
                        className="inline-flex items-center gap-2 rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-sm font-medium text-amber-strong hover:bg-amber-bg"
                      >
                        <KeyRound size={15} />
                        {t('resetPassword')}
                      </button>
                    )}
                    {resetPwState === 'confirming' && (
                      <div className="space-y-3 rounded-md border border-amber-border bg-amber-bg p-3">
                        <p className="text-xs text-amber-strong">{t('resetPasswordConfirm')}</p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => resetPasswordMutation.mutate()}
                            className="rounded-md bg-amber px-3 py-1.5 text-xs font-medium text-white hover:bg-amber"
                          >
                            {t('resetPassword')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setResetPwState('idle')}
                            className="rounded-md border border-neutral-200 px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-50"
                          >
                            {t('cancel')}
                          </button>
                        </div>
                      </div>
                    )}
                    {resetPwState === 'loading' && (
                      <p className="text-xs text-neutral-500">{t('loading')}</p>
                    )}
                    {resetPwState === 'success' && generatedPassword && (
                      <div className="space-y-2 rounded-md border border-success-border bg-success-bg p-3">
                        <p className="text-xs text-success-strong">{t('resetPasswordSuccess')}</p>
                        <div className="flex items-center gap-2">
                          <code className="flex-1 select-all rounded border border-success-border bg-white px-2 py-1.5 font-mono text-sm text-neutral-800">
                            {generatedPassword}
                          </code>
                          <button
                            type="button"
                            onClick={handleCopyPassword}
                            className="rounded-md border border-success-border bg-white px-3 py-1.5 text-xs font-medium text-success hover:bg-success-bg"
                          >
                            {copied ? t('copiedToClipboard') : t('copyPassword')}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setResetPwState('idle');
                            setGeneratedPassword(null);
                          }}
                          className="text-xs text-neutral-500 underline hover:text-neutral-700"
                        >
                          {t('cancel')}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {employee.active && (
                  <button
                    type="button"
                    disabled={deactivateMutation.isPending}
                    onClick={() => {
                      setError(null);
                      if (window.confirm(t('deactivateUserConfirm'))) {
                        deactivateMutation.mutate();
                      }
                    }}
                    className="mt-3 inline-flex items-center gap-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-sm font-medium text-danger hover:bg-danger-bg disabled:opacity-60"
                  >
                    <UserX size={15} />
                    {deactivateMutation.isPending ? t('loading') : t('deactivateUser')}
                  </button>
                )}
              </div>

              {showCreateAccount && (
                <CreateAccountModal
                  employee={employee}
                  onClose={() => setShowCreateAccount(false)}
                  t={t}
                />
              )}
            </div>
          </>
        )}
        {activeTab === 'roles' && (
          <div className="flex-1 space-y-4 px-5 py-5">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {t('additionalRolesTab')}
              </p>
              {!employee.loginEmail ? (
                <p className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber">
                  {t('additionalRolesNoAccount')}
                </p>
              ) : (
                <p className="text-xs text-neutral-500">{t('additionalRolesHint')}</p>
              )}
              {selectableRoles.map((role) => (
                <label
                  key={role}
                  className={`flex items-center gap-2 text-sm ${employee.loginEmail ? 'text-neutral-700' : 'cursor-not-allowed text-neutral-400'}`}
                >
                  <input
                    type="checkbox"
                    checked={additionalRoles.includes(role)}
                    disabled={!employee.loginEmail}
                    onChange={(e) =>
                      setAdditionalRoles((prev) =>
                        e.target.checked ? [...prev, role] : prev.filter((r) => r !== role),
                      )
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-green-700 focus:ring-green-600 disabled:opacity-50"
                  />
                  {role}
                </label>
              ))}
            </div>
          </div>
        )}
        {activeTab === 'leave' && <LeaveBalancesTab employeeId={employee.id} t={t} />}
        {activeTab === 'documents' && <DocumentsTab employee={employee} t={t} />}
        {activeTab !== 'leave' && activeTab !== 'documents' && (
          <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              disabled={actionPending}
              className="rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={actionPending}
              className="rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50"
            >
              {save.isPending ? t('saving') : t('saveChanges')}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

function filterAssignableRoles(roles: string[]): AssignableRole[] {
  return roles.filter((r): r is AssignableRole => ASSIGNABLE_ROLES.includes(r as AssignableRole));
}

// The primary role already grants its access, so it must not be offered as an
// additional role — the backend silently drops it, which reads as "nothing happened".
export function selectableAdditionalRoles(primaryRole: string | null): AssignableRole[] {
  return ASSIGNABLE_ROLES.filter((role) => role !== primaryRole);
}

const inputClass =
  'h-10 w-full rounded-md border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600';

function CreateAccountModal({
  employee,
  onClose,
  t,
}: {
  employee: Employee;
  onClose: () => void;
  t: (k: string) => string;
}) {
  const qc = useQueryClient();
  const [email, setEmail] = useState(employee.email);
  const [step, setStep] = useState<'form' | 'loading' | 'success'>('form');
  const [result, setResult] = useState<{ email: string; temporaryPassword: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pwCopied, setPwCopied] = useState(false);

  const mutation = useMutation({
    mutationFn: (body: { email?: string }) =>
      apiFetch<{ email: string; temporaryPassword: string }>(
        `/admin/employees/${employee.id}/create-account`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onMutate: () => {
      setStep('loading');
      setError(null);
    },
    onSuccess: (res) => {
      setResult(res);
      setStep('success');
      void qc.invalidateQueries({ queryKey: ['admin', 'employees'] });
    },
    onError: (err) => {
      setStep('form');
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    },
  });

  function handleCopy() {
    if (!result) return;
    void navigator.clipboard.writeText(result.temporaryPassword).then(
      () => {
        setPwCopied(true);
        setTimeout(() => setPwCopied(false), 2000);
      },
      () => {
        /* clipboard unavailable */
      },
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-neutral-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
          <h2 className="text-base font-bold text-green-700">{t('createAccountTitle')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
            aria-label={t('cancel')}
          >
            <X size={16} />
          </button>
        </div>

        {step === 'form' && (
          <div className="space-y-4 px-5 py-4">
            <p className="text-xs text-neutral-500">{t('createAccountDesc')}</p>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {t('fullName')}
              </label>
              <p className="rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
                {employee.fullName}
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {t('loginEmail')}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-600"
              />
            </div>
            {error && (
              <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-50"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={() => mutation.mutate({ email: email.trim() })}
                disabled={!email.trim()}
                className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
              >
                {t('createAccount')}
              </button>
            </div>
          </div>
        )}

        {step === 'loading' && (
          <div className="px-5 py-8 text-center">
            <p className="text-sm text-neutral-500">{t('loading')}</p>
          </div>
        )}

        {step === 'success' && result && (
          <div className="space-y-4 px-5 py-4">
            <div className="flex items-center gap-2 text-success">
              <CheckCircle2 size={20} />
              <p className="text-sm font-semibold">{t('accountCreated')}</p>
            </div>
            <div className="space-y-2 rounded-lg bg-success-bg p-4">
              <div className="flex items-center justify-between text-sm">
                <span className="text-xs font-semibold uppercase text-neutral-500">
                  {t('loginEmail')}
                </span>
                <code className="rounded bg-white px-2 py-0.5 text-neutral-800">
                  {result.email}
                </code>
              </div>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-xs font-semibold uppercase text-neutral-500">
                  {t('password')}
                </span>
                <span className="flex items-center gap-2">
                  <code className="rounded bg-white px-2 py-0.5 font-mono text-neutral-800">
                    {result.temporaryPassword}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1 rounded-md border border-success-border bg-white px-2 py-1 text-[10px] font-semibold text-success hover:bg-success-bg"
                  >
                    {pwCopied ? (
                      <>
                        <Check size={12} /> {t('copiedToClipboard')}
                      </>
                    ) : (
                      <>
                        <Copy size={12} /> {t('copyPassword')}
                      </>
                    )}
                  </button>
                </span>
              </div>
            </div>
            <p className="text-xs text-success-strong">{t('accountCreatedMsg')}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800"
              >
                {t('done')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {label}
      </label>
      {children}
    </div>
  );
}

const ROLE_LABELS: Record<string, string> = {
  employee: 'Employee',
  manager: 'Manager',
  director: 'Director',
  finance: 'Finance',
  hr: 'HR Manager',
  system_admin: 'Admin',
  interviewer: 'Interviewer',
};

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatEmployeeUserRoles(role: string | null, additionalRoles: string[]): string {
  if (!role) return '—';
  const extras = additionalRoles.map(roleLabel);
  return extras.length > 0 ? `${roleLabel(role)} + ${extras.join(', ')}` : roleLabel(role);
}

const ASSIGNABLE_ROLES = ['manager', 'director', 'finance', 'interviewer'] as const;
type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export async function downloadImportTemplate(): Promise<void> {
  const tok = getAccessToken();
  const headers = new Headers();
  if (tok) headers.set('Authorization', `Bearer ${tok}`);
  const res = await fetch('/api/admin/employees/import/template', {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error(`Failed to download template (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'employees-import-template.xlsx';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
