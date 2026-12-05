import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X, Clock, Hourglass, UserCog, MessageSquare, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { useAuth } from '@/providers/auth';
import { mapBackendRole, isAdminRole } from '@/components/app-shell';
import { ApiError, getUserMessage } from '@/lib/errors';

interface Step {
  id: string;
  stepOrder: number;
  name: string;
  approverType: string;
  approverValue: string | null;
}

interface Decision {
  id: string;
  stepOrder: number;
  resolvedApproverUserId: string;
  decision: 'approved' | 'rejected' | 'change_requested' | 'resubmitted';
  comment: string | null;
  decidedAt: string;
}

interface Instance {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  currentStepOrder: number;
  currentApproverUserId: string | null;
  unassigned: boolean;
  slaDueAt: string | null;
  escalatedAt: string | null;
  escalationReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface ApproverProfile {
  email: string;
  fullName: string | null;
}

interface DetailResponse {
  instance: Instance | null;
  template: { name: string } | null;
  steps: Step[];
  decisions: Decision[];
  approverProfiles: Record<string, ApproverProfile>;
}

const APPROVER_TYPE_KEYS: Record<string, string> = {
  direct_manager: 'approverDirectManager',
  manager_of_manager: 'approverManagerOfManager',
  role: 'approverRole',
  specific_user: 'approverSpecificUser',
  job_grade_at_least: 'approverJobGradeAtLeast',
};

function approverTypeLabel(
  type: string,
  value: string | null,
  t: (k: string) => string,
  approverProfiles: Record<string, ApproverProfile>,
): string {
  const key = APPROVER_TYPE_KEYS[type];
  const base = key ? t(key) : type.replace(/_/g, ' ');
  if (type === 'role' && value) return `${base}: ${value}`;
  if (type === 'job_grade_at_least' && value) return `${base}: ${value}`;
  if (type === 'specific_user' && value) {
    const p = approverProfiles[value];
    return p ? `${base}: ${profileLabel(p)}` : `${base}: ${value}`;
  }
  return base;
}

function profileLabel(p: ApproverProfile | undefined): string {
  if (!p) return '—';
  return p.fullName ? `${p.fullName} (${p.email})` : p.email;
}

export interface WorkflowProgressProps {
  requestType: 'reimbursement' | 'leave' | 'travel';
  subjectId: string;
}

interface ApproverUser {
  id: string;
  email: string;
  role: string;
  fullName: string | null;
}

export function WorkflowProgress({ requestType, subjectId }: WorkflowProgressProps) {
  const t = useT();
  const { user } = useAuth();
  const isAdmin = user
    ? isAdminRole(mapBackendRole(user.role), user.extraRoles?.map(mapBackendRole))
    : false;
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['workflow', 'by-subject', requestType, subjectId],
    queryFn: () => apiFetch<DetailResponse>(`/workflow/by-subject/${requestType}/${subjectId}`),
    retry: false,
  });
  const usersQ = useQuery({
    queryKey: ['admin', 'workflows', 'candidates', 'users'],
    queryFn: () => apiFetch<{ users: ApproverUser[] }>('/admin/workflows/candidates/users'),
    enabled: isAdmin,
  });
  const [overriding, setOverriding] = useState(false);
  const [draftUserId, setDraftUserId] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const reassign = useMutation({
    mutationFn: (vars: { instanceId: string; approverUserId: string }) =>
      apiFetch(`/admin/workflows/instances/${vars.instanceId}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ approverUserId: vars.approverUserId }),
      }),
    onSuccess: () => {
      setOverriding(false);
      setOverrideError(null);
      void qc.invalidateQueries({ queryKey: ['workflow'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'workflows', 'instances'] });
    },
    onError: (e) => setOverrideError(getUserMessage(e, t, t('errorOverrideFailed'))),
  });

  if (q.isLoading) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-5">
        <p className="text-sm text-neutral-500">{t('loading')}</p>
      </div>
    );
  }

  // 404 (no workflow) — no approval template matched the request, or it was
  // auto-approved. Show an explicit empty-state card so the submitter understands
  // why no approvers are listed instead of seeing the card silently disappear.
  const isMissingInstance =
    (q.error instanceof ApiError && q.error.status === 404) || (!q.error && !q.data?.instance);
  if (isMissingInstance) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-5">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('approvalProgress')}
        </p>
        <p className="text-sm font-medium text-neutral-700">{t('noWorkflowAssigned')}</p>
        <p className="mt-1 text-xs text-neutral-500">{t('noWorkflowAssignedHint')}</p>
      </div>
    );
  }

  if (q.error) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-5">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('approvalProgress')}
        </p>
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(q.error, t, t('workflowLoadError'))}
        </p>
      </div>
    );
  }

  if (!q.data?.instance) return null;

  const { instance, template, steps, decisions, approverProfiles } = q.data;

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('approvalProgress')}
        </p>
        {template?.name && <p className="truncate text-[10px] text-neutral-400">{template.name}</p>}
      </div>

      <ol className="space-y-3">
        {steps.map((s) => {
          const dec = decisions.find((d) => d.stepOrder === s.stepOrder);
          const isCurrent =
            !dec && instance.status === 'pending' && instance.currentStepOrder === s.stepOrder;
          const isUpcoming = !dec && !isCurrent;
          const decidedProfile = dec ? approverProfiles[dec.resolvedApproverUserId] : undefined;
          const currentProfile =
            isCurrent && instance.currentApproverUserId
              ? approverProfiles[instance.currentApproverUserId]
              : undefined;
          return (
            <li key={s.id} className="flex gap-3">
              <StepIcon decision={dec?.decision} current={isCurrent} upcoming={isUpcoming} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <p className="text-sm font-semibold text-green-700">
                    {t('step')} {s.stepOrder} · {s.name}
                  </p>
                  {dec && dec.decision !== 'resubmitted' && (
                    <span
                      className={[
                        'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                        dec.decision === 'approved'
                          ? 'bg-success-bg text-success'
                          : dec.decision === 'change_requested'
                            ? 'bg-amber-bg text-amber'
                            : 'bg-danger-bg text-danger',
                      ].join(' ')}
                    >
                      {dec.decision === 'approved'
                        ? t('approved')
                        : dec.decision === 'change_requested'
                          ? t('change_requested')
                          : t('rejected')}
                    </span>
                  )}
                  {dec?.decision === 'resubmitted' && (
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                      {t('resubmitted')}
                    </span>
                  )}
                  {isCurrent && (
                    <span className="rounded-full bg-amber-bg px-2 py-0.5 text-[10px] font-semibold text-amber">
                      {t('inProgress')}
                    </span>
                  )}
                  {isCurrent && instance.unassigned && (
                    <span className="rounded-full bg-danger-bg px-2 py-0.5 text-[10px] font-semibold text-danger">
                      {t('unassignedStep')}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-neutral-500">
                  {approverTypeLabel(s.approverType, s.approverValue, t, approverProfiles)}
                  {dec && decidedProfile && (
                    <>
                      {' '}
                      · {t('byApprover')} {profileLabel(decidedProfile)}
                    </>
                  )}
                  {isCurrent && currentProfile && (
                    <>
                      {' '}
                      · {t('waitingOn')} {profileLabel(currentProfile)}
                    </>
                  )}
                </p>
                {dec?.comment && (
                  <p className="mt-1 rounded-md bg-neutral-50 px-2 py-1 text-xs italic text-neutral-600">
                    "{dec.comment}"
                  </p>
                )}
                {dec && (
                  <p className="mt-0.5 text-[10px] text-neutral-400">
                    {new Date(dec.decidedAt).toLocaleString()}
                  </p>
                )}
                {isCurrent && instance.slaDueAt && (
                  <p className="mt-0.5 text-[10px] text-neutral-400">
                    {t('slaDueAt')} {new Date(instance.slaDueAt).toLocaleString()}
                  </p>
                )}
                {isCurrent && isAdmin && !overriding && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftUserId(instance.currentApproverUserId ?? '');
                      setOverrideError(null);
                      setOverriding(true);
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] font-semibold text-neutral-700 hover:border-green-700 hover:text-green-700"
                  >
                    <UserCog size={12} /> {t('overrideApprover')}
                  </button>
                )}
                {isCurrent && isAdmin && overriding && (
                  <div className="mt-2 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={draftUserId}
                        onChange={(e) => setDraftUserId(e.target.value)}
                        disabled={reassign.isPending}
                        className="h-8 max-w-[260px] rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
                      >
                        <option value="">— {t('pick')} —</option>
                        {(usersQ.data?.users ?? []).map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.fullName ? `${u.fullName} (${u.email})` : u.email} · {u.role}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!draftUserId || reassign.isPending}
                        onClick={() =>
                          reassign.mutate({ instanceId: instance.id, approverUserId: draftUserId })
                        }
                        className="flex h-7 items-center gap-1 rounded-md bg-green-700 px-2 text-[11px] font-semibold text-white hover:bg-green-800 disabled:opacity-40"
                      >
                        <Check size={12} /> {t('save')}
                      </button>
                      <button
                        type="button"
                        disabled={reassign.isPending}
                        onClick={() => {
                          setOverriding(false);
                          setOverrideError(null);
                        }}
                        className="flex h-7 items-center gap-1 rounded-md border border-neutral-200 px-2 text-[11px] font-semibold text-neutral-600 hover:bg-neutral-50"
                      >
                        <X size={12} /> {t('cancel')}
                      </button>
                    </div>
                    {overrideError && <p className="text-[10px] text-danger">{overrideError}</p>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {instance.escalatedAt && (
        <p className="mt-3 rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-[11px] text-amber-strong">
          {t('escalatedNote')} {new Date(instance.escalatedAt).toLocaleString()}
          {instance.escalationReason ? ` (${instance.escalationReason})` : ''}
        </p>
      )}
    </div>
  );
}

function StepIcon({
  decision,
  current,
  upcoming,
}: {
  decision?: 'approved' | 'rejected' | 'change_requested' | 'resubmitted';
  current: boolean;
  upcoming: boolean;
}) {
  if (decision === 'approved') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success-bg text-success">
        <Check size={14} strokeWidth={2.5} />
      </span>
    );
  }
  if (decision === 'rejected') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-danger-bg text-danger">
        <X size={14} strokeWidth={2.5} />
      </span>
    );
  }
  if (decision === 'change_requested') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-bg text-amber-strong">
        <MessageSquare size={14} />
      </span>
    );
  }
  if (decision === 'resubmitted') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500">
        <RefreshCw size={14} />
      </span>
    );
  }
  if (current) {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-bg text-amber">
        <Hourglass size={14} />
      </span>
    );
  }
  if (upcoming) {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-400">
        <Clock size={14} />
      </span>
    );
  }
  return <span className="h-7 w-7 shrink-0 rounded-full bg-neutral-100" />;
}
