import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, X, Check, Trash2, GitBranch } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT, useLang } from '@/providers/ui-prefs';
import { useClaimCategories } from '@/lib/categories';
import {
  ConditionBuilder,
  parseConditions,
  serializeConditions,
  summarizeConditions,
  type Rule,
} from '@/components/condition-builder';
import { getUserMessage } from '@/lib/errors';

type T = (k: string) => string;

const REQUEST_TYPES = ['reimbursement', 'leave', 'travel', 'overtime', 'personal_data'] as const;
type RequestType = (typeof REQUEST_TYPES)[number];

// "By role" was removed: with multiple HRs/managers/directors per org, the
// engine had to guess one approver, which was ambiguous and unsafe. Existing
// templates with role steps still load and run; HR is asked to replace them
// the next time they save.
const APPROVER_TYPES = [
  { v: 'direct_manager', l: 'Direct manager' },
  { v: 'manager_of_manager', l: 'Manager of manager' },
  { v: 'specific_user', l: 'Specific user (pick from list)' },
  { v: 'job_grade_at_least', l: 'Job grade at least' },
] as const;

type ApproverType = (typeof APPROVER_TYPES)[number]['v'] | 'role';

interface Step {
  id?: string;
  stepOrder: number;
  name: string;
  approverType: ApproverType;
  approverValue?: string;
  slaHours?: number;
}

interface Template {
  id: string;
  requestType: RequestType;
  name: string;
  conditions: string | null;
  priority: number;
  active: boolean;
  fallbackApproverUserId: string | null;
}

interface ListResponse {
  templates: Template[];
}
interface DetailResponse {
  template: Template;
  steps: Step[];
}

interface ApproverUser {
  id: string;
  email: string;
  role: string;
  fullName: string | null;
}

interface JobGrade {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

function userLabel(u: ApproverUser): string {
  return u.fullName ? `${u.fullName} (${u.email})` : u.email;
}

export function AdminWorkflows() {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const listQ = useQuery({
    queryKey: ['admin', 'workflows'],
    queryFn: () => apiFetch<ListResponse>('/admin/workflows'),
  });
  const catsQ = useClaimCategories();
  const cats = catsQ.data?.categories ?? [];

  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  if (editingId) {
    return <EditorLoaded t={t} id={editingId} onBack={() => setEditingId(null)} />;
  }
  if (creating) {
    return <Editor t={t} onBack={() => setCreating(false)} />;
  }

  const grouped: Record<RequestType, Template[]> = Object.fromEntries(
    REQUEST_TYPES.map((r) => [r, [] as Template[]]),
  ) as Record<RequestType, Template[]>;
  for (const t of listQ.data?.templates ?? []) {
    if (REQUEST_TYPES.includes(t.requestType)) grouped[t.requestType].push(t);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('approvalWorkflows')}
          </h1>
          <p className="text-sm text-neutral-500">{t('workflowsHint')}</p>
        </div>
        <button
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
        >
          <Plus size={16} /> New template
        </button>
      </div>

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {listQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(listQ.error, t)}
        </p>
      )}

      {REQUEST_TYPES.map((rt) => (
        <section key={rt}>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {rt.replace('_', ' ')}
          </h2>
          {grouped[rt].length === 0 ? (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-4 text-center">
              <p className="text-sm text-neutral-500">No template — requests auto-approve.</p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
              {grouped[rt].map((tpl) => {
                const { rules } = parseConditions(tpl.conditions, tpl.requestType);
                const summary = summarizeConditions(rules, tpl.requestType, lang, t, cats);
                return (
                  <button
                    key={tpl.id}
                    onClick={() => setEditingId(tpl.id)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-neutral-50"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-neutral-100 text-neutral-700">
                      <GitBranch size={16} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-green-700">{tpl.name}</p>
                      <p className="truncate text-xs text-neutral-500">
                        {t('priority')} {tpl.priority} · {summary}
                      </p>
                    </div>
                    {tpl.active ? (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold text-success">
                        {t('templateActive')}
                      </span>
                    ) : (
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                        {t('templateOff')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function EditorLoaded({ t, id, onBack }: { t: T; id: string; onBack: () => void }) {
  const q = useQuery({
    queryKey: ['admin', 'workflows', id],
    queryFn: () => apiFetch<DetailResponse>(`/admin/workflows/${id}`),
  });
  if (q.isLoading) return <p className="p-6 text-sm text-neutral-500">{t('loading')}</p>;
  if (!q.data) return <p className="p-6 text-sm text-danger">Not found</p>;
  return <Editor t={t} initial={q.data} onBack={onBack} />;
}

function Editor({ t, initial, onBack }: { t: T; initial?: DetailResponse; onBack: () => void }) {
  const qc = useQueryClient();
  const lang = useLang();
  const [requestType, setRequestType] = useState<RequestType>(
    initial?.template.requestType ?? 'reimbursement',
  );
  const [name, setName] = useState(initial?.template.name ?? '');
  const [priority, setPriority] = useState(String(initial?.template.priority ?? 0));
  const initialParsed = useMemo(
    () =>
      parseConditions(
        initial?.template.conditions ?? null,
        initial?.template.requestType ?? 'reimbursement',
      ),
    [initial],
  );
  const [rules, setRules] = useState<Rule[]>(initialParsed.rules);
  const [active, setActive] = useState(initial?.template.active ?? true);
  const [fallbackApproverUserId, setFallbackApproverUserId] = useState<string>(
    initial?.template.fallbackApproverUserId ?? '',
  );
  const [steps, setSteps] = useState<Step[]>(
    initial?.steps ?? [{ stepOrder: 1, name: 'Step 1', approverType: 'direct_manager' }],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const advancedConditionsWarning = initialParsed.unrecognized > 0;

  const usersQ = useQuery({
    queryKey: ['admin', 'workflows', 'candidates', 'users'],
    queryFn: () => apiFetch<{ users: ApproverUser[] }>('/admin/workflows/candidates/users'),
  });
  const gradesQ = useQuery({
    queryKey: ['admin', 'job-grades'],
    queryFn: () => apiFetch<{ grades: JobGrade[] }>('/admin/job-grades'),
  });
  const approverUsers = usersQ.data?.users ?? [];
  const grades = (gradesQ.data?.grades ?? [])
    .filter((g) => g.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const addStep = () =>
    setSteps((s) => [
      ...s,
      {
        stepOrder: (s.at(-1)?.stepOrder ?? 0) + 1,
        name: `Step ${s.length + 1}`,
        approverType: 'direct_manager',
      },
    ]);

  const updateStep = (i: number, patch: Partial<Step>) =>
    setSteps((arr) => arr.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));

  const removeStep = (i: number) =>
    setSteps((arr) =>
      arr.filter((_, idx) => idx !== i).map((s, idx) => ({ ...s, stepOrder: idx + 1 })),
    );

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload = {
        name,
        priority: Number(priority) || 0,
        conditions: serializeConditions(rules),
        active,
        fallbackApproverUserId: fallbackApproverUserId || undefined,
        steps: steps.map((s, i) => ({
          stepOrder: i + 1,
          name: s.name,
          approverType: s.approverType,
          approverValue: s.approverValue || undefined,
          slaHours: s.slaHours,
        })),
      };
      // requestType is immutable after creation — omit it on PATCH.
      const body = initial ? payload : { requestType, ...payload };
      if (initial) {
        await apiFetch(`/admin/workflows/${initial.template.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch('/admin/workflows', { method: 'POST', body: JSON.stringify(body) });
      }
      await qc.invalidateQueries({ queryKey: ['admin', 'workflows'] });
      onBack();
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  const deactivate = async () => {
    if (!initial) return;
    setSaving(true);
    try {
      await apiFetch(`/admin/workflows/${initial.template.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['admin', 'workflows'] });
      onBack();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-xl font-bold tracking-tight text-green-700">
          {initial ? 'Edit template' : 'New template'}
        </h1>
      </div>

      <form onSubmit={save} className="space-y-5">
        <section className="space-y-3 rounded-xl border border-neutral-200 bg-white p-5">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                Request type
              </label>
              <select
                disabled={!!initial}
                value={requestType}
                onChange={(e) => {
                  setRequestType(e.target.value as RequestType);
                  setRules([]);
                }}
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none disabled:bg-neutral-100"
              >
                {REQUEST_TYPES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                Priority
              </label>
              <input
                inputMode="numeric"
                value={priority}
                onChange={(e) => setPriority(e.target.value.replace(/[^0-9]/g, ''))}
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              Name
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Standard reimbursement, Claims > 5M IDR"
              className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t('conditionsLabel')}
            </label>
            <ConditionBuilder
              rt={requestType}
              rules={rules}
              onChange={setRules}
              t={t}
              lang={lang}
            />
            {advancedConditionsWarning && (
              <p className="mt-2 rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-[11px] text-amber-strong">
                {t('conditionsAdvancedWarning')}
              </p>
            )}
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              Fallback approver (optional)
            </label>
            <select
              value={fallbackApproverUserId}
              onChange={(e) => setFallbackApproverUserId(e.target.value)}
              className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              <option value="">— No fallback (engine uses first system_admin) —</option>
              {approverUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {userLabel(u)} · {u.role}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[10px] text-neutral-500">
              Used when a step's approver can't be resolved (e.g. employee has no manager) and when
              SLA escalates.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm text-green-700">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300"
            />
            Active
          </label>
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              {t('approvalSteps')}
            </h2>
            <button
              type="button"
              onClick={addStep}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <Plus size={14} /> Add step
            </button>
          </div>
          <div className="space-y-2">
            {steps.map((s, i) => (
              <div key={i} className="rounded-xl border border-neutral-200 bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-green-700 text-xs font-bold text-white">
                    {i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeStep(i)}
                    className="rounded border border-neutral-200 p-1 text-danger hover:bg-danger-bg"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {s.approverType === 'role' && (
                  <div className="mb-3 rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-[11px] text-amber-strong">
                    This step uses the legacy <strong>By role</strong> type, which is no longer
                    supported because organisations have multiple HRs / managers / directors. Please
                    pick a specific person, manager, or job grade — saving this template will fail
                    until you do.
                  </div>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                      Step name
                    </label>
                    <input
                      value={s.name}
                      onChange={(e) => updateStep(i, { name: e.target.value })}
                      className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                      Approver type
                    </label>
                    <select
                      value={s.approverType}
                      onChange={(e) =>
                        updateStep(i, { approverType: e.target.value as ApproverType })
                      }
                      className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                    >
                      {s.approverType === 'role' && (
                        <option value="role" disabled>
                          By role (legacy — replace)
                        </option>
                      )}
                      {APPROVER_TYPES.map((a) => (
                        <option key={a.v} value={a.v}>
                          {a.l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {s.approverType === 'specific_user' && (
                    <div>
                      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                        User
                      </label>
                      <select
                        value={s.approverValue ?? ''}
                        onChange={(e) => updateStep(i, { approverValue: e.target.value })}
                        className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                      >
                        <option value="">— pick a user —</option>
                        {approverUsers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {userLabel(u)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {s.approverType === 'job_grade_at_least' && (
                    <div>
                      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                        Minimum job grade
                      </label>
                      <select
                        value={s.approverValue ?? ''}
                        onChange={(e) => updateStep(i, { approverValue: e.target.value })}
                        className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                      >
                        <option value="">— pick a grade —</option>
                        {grades.map((g) => (
                          <option key={g.code} value={g.code}>
                            {g.name} (sort {g.sortOrder})
                          </option>
                        ))}
                      </select>
                      <p className="mt-1 text-[10px] text-neutral-500">
                        Higher sort number = more senior. Resolves to the most-junior employee whose
                        grade is at least this senior.
                      </p>
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                      SLA hours (optional)
                    </label>
                    <input
                      inputMode="numeric"
                      value={s.slaHours?.toString() ?? ''}
                      onChange={(e) => {
                        const n = e.target.value.replace(/[^0-9]/g, '');
                        updateStep(i, { slaHours: n ? Number(n) : undefined });
                      }}
                      placeholder="e.g. 24"
                      className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                    />
                    <p className="mt-1 text-[10px] text-neutral-500">
                      When set, the engine escalates after this many hours pending.
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {error && (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between">
          {initial && (
            <button
              type="button"
              onClick={deactivate}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-bg"
            >
              <Trash2 size={14} /> Archive
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={onBack}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50"
            >
              <X size={14} /> Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              <Check size={14} /> {saving ? 'Saving…' : 'Save template'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
