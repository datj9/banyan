import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, History, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import type { LeaveAuditAction } from '@hr/shared';

interface LeaveAuditRow {
  id: string;
  actorId: string;
  actorName: string | null;
  actorRole: string;
  employeeId: string;
  employeeName: string | null;
  leaveRequestId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  leaveType: string | null;
  days: number | null;
  comment: string | null;
  ip: string | null;
  at: string;
}

interface AuditResponse {
  rows: LeaveAuditRow[];
}

const ACTION_LABEL: Record<LeaveAuditAction, string> = {
  created: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  admin_adjusted: 'Admin Adjusted',
};

const ACTION_BADGE: Record<LeaveAuditAction, string> = {
  created: 'bg-info-bg text-info',
  approved: 'bg-green-50 text-green-700',
  rejected: 'bg-danger-bg text-danger',
  cancelled: 'bg-neutral-100 text-neutral-600',
  admin_adjusted: 'bg-neutral-bg text-neutral',
};

function fmtTs(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

export function LeaveAudit() {
  const t = useT();
  const navigate = useNavigate();
  const [action, setAction] = useState<string>('');

  const params = new URLSearchParams();
  if (action) params.set('action', action);
  params.set('limit', '200');

  const query = useQuery({
    queryKey: ['leave', 'audit', 'mine', action],
    queryFn: () => apiFetch<AuditResponse>(`/leave/audit/mine?${params.toString()}`),
  });

  const rows = query.data?.rows ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/leave' })}
          className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700"
        >
          <ChevronLeft size={16} /> {t('back')}
        </button>
        <div className="flex items-center gap-2">
          <History size={18} className="text-green-700" />
          <h1 className="text-lg font-bold text-green-700">My leave history</h1>
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">All actions</option>
            <option value="created">Submitted</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
            <option value="admin_adjusted">Admin Adjusted</option>
          </select>
          {action && (
            <button
              onClick={() => setAction('')}
              className="flex items-center gap-1 rounded-lg bg-neutral-100 px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-200"
            >
              <X size={12} /> Clear
            </button>
          )}
          <p className="ms-auto text-sm text-neutral-500">
            {query.isLoading ? t('loading') : `${rows.length} entries`}
          </p>
        </div>
      </div>

      {query.isLoading ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-400">
          {t('loading')}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-12 text-center">
          <History size={32} className="mx-auto mb-3 text-neutral-300" />
          <p className="text-sm font-medium text-neutral-500">No leave activity yet</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-100 bg-neutral-50 text-left">
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">When</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Action</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Type</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Days</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">By</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Comment</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={row.id} className={i % 2 === 0 ? '' : 'bg-neutral-50/50'}>
                    <td className="px-4 py-2.5 font-mono text-xs text-neutral-600">
                      {fmtTs(row.at)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${ACTION_BADGE[row.action as LeaveAuditAction] ?? 'bg-neutral-100 text-neutral-600'}`}
                      >
                        {ACTION_LABEL[row.action as LeaveAuditAction] ?? row.action}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-neutral-600">{row.leaveType ?? '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-neutral-600">
                      {row.days != null ? row.days : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-neutral-700">
                      <div className="truncate" title={row.actorId}>
                        {row.actorName ?? row.actorId}
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-neutral-400">
                        {row.actorRole}
                      </div>
                    </td>
                    <td className="max-w-[280px] px-4 py-2.5 text-xs text-neutral-600">
                      {row.comment ?? <span className="text-neutral-300">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
