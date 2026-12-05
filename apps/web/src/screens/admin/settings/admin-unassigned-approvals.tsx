import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, AlertTriangle, ArrowRightCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface ApproverUser {
  id: string;
  email: string;
  role: string;
  fullName: string | null;
}

interface Instance {
  id: string;
  requestType: string;
  subjectId: string;
  templateId: string;
  currentStepOrder: number;
  unassigned: boolean;
  currentApproverUserId: string | null;
  slaDueAt: string | null;
  escalatedAt: string | null;
  escalationReason: string | null;
  createdAt: string;
}

function userLabel(u: ApproverUser): string {
  return u.fullName ? `${u.fullName} (${u.email})` : u.email;
}

export function AdminUnassignedApprovals() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'unassigned' | 'escalated'>('unassigned');
  const [picking, setPicking] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const usersQ = useQuery({
    queryKey: ['admin', 'workflows', 'candidates', 'users'],
    queryFn: () => apiFetch<{ users: ApproverUser[] }>('/admin/workflows/candidates/users'),
  });
  const unassignedQ = useQuery({
    queryKey: ['admin', 'workflows', 'instances', 'unassigned'],
    queryFn: () => apiFetch<{ instances: Instance[] }>('/admin/workflows/instances/unassigned'),
  });
  const escalatedQ = useQuery({
    queryKey: ['admin', 'workflows', 'instances', 'escalated'],
    queryFn: () => apiFetch<{ instances: Instance[] }>('/admin/workflows/instances/escalated'),
  });

  const reassign = useMutation({
    mutationFn: (vars: { id: string; approverUserId: string }) =>
      apiFetch(`/admin/workflows/instances/${vars.id}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ approverUserId: vars.approverUserId }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'workflows', 'instances'] });
      void qc.invalidateQueries({ queryKey: ['workflow', 'pending'] });
      setError(null);
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorReassignFailed'))),
  });

  const list =
    (tab === 'unassigned' ? unassignedQ.data?.instances : escalatedQ.data?.instances) ?? [];
  const loading = tab === 'unassigned' ? unassignedQ.isLoading : escalatedQ.isLoading;
  const users = usersQ.data?.users ?? [];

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
        <div>
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('approvalsNeedingAttention')}
          </h1>
          <p className="text-sm text-neutral-500">{t('unassignedHint')}</p>
        </div>
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => setTab('unassigned')}
          className={[
            'rounded-lg border px-4 py-2 text-sm font-semibold',
            tab === 'unassigned'
              ? 'border-amber-border bg-amber-bg text-amber-strong'
              : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
          ].join(' ')}
        >
          Unassigned ({unassignedQ.data?.instances.length ?? 0})
        </button>
        <button
          onClick={() => setTab('escalated')}
          className={[
            'rounded-lg border px-4 py-2 text-sm font-semibold',
            tab === 'escalated'
              ? 'border-danger-border bg-danger-bg text-danger-strong'
              : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
          ].join(' ')}
        >
          Escalated ({escalatedQ.data?.instances.length ?? 0})
        </button>
      </div>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      {loading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {!loading && list.length === 0 && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
          <p className="text-sm text-neutral-500">
            Nothing here. The engine will flag instances when they need attention.
          </p>
        </div>
      )}

      {list.length > 0 && (
        <div className="space-y-2">
          {list.map((inst) => {
            const pick = picking[inst.id] ?? '';
            return (
              <div key={inst.id} className="rounded-xl border border-neutral-200 bg-white p-4">
                <div className="mb-2 flex items-center gap-2">
                  <AlertTriangle size={16} className="text-amber" />
                  <p className="text-sm font-semibold text-green-700 capitalize">
                    {inst.requestType} · {inst.subjectId.slice(0, 8)} · step {inst.currentStepOrder}
                  </p>
                </div>
                <p className="text-xs text-neutral-500">
                  Created {new Date(inst.createdAt).toLocaleString()}
                  {inst.escalatedAt && (
                    <>
                      {' '}
                      · escalated {new Date(inst.escalatedAt).toLocaleString()} (
                      {inst.escalationReason})
                    </>
                  )}
                  {inst.slaDueAt && <> · SLA due {new Date(inst.slaDueAt).toLocaleString()}</>}
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <select
                    value={pick}
                    onChange={(e) => setPicking((p) => ({ ...p, [inst.id]: e.target.value }))}
                    className="h-10 flex-1 rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                  >
                    <option value="">— pick an approver —</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {userLabel(u)} · {u.role}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!pick || reassign.isPending}
                    onClick={() => reassign.mutate({ id: inst.id, approverUserId: pick })}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
                  >
                    <ArrowRightCircle size={14} /> Reassign
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
