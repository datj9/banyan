import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, History, Download, X } from 'lucide-react';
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
    timeStyle: 'medium',
  });
}

function buildCsvUrl(rows: LeaveAuditRow[]): string {
  const header =
    'timestamp,actor,actorId,actorRole,employee,employeeId,requestId,action,fromStatus,toStatus,leaveType,days,comment,ip';
  const lines = rows.map((r) =>
    [
      fmtTs(r.at),
      r.actorName ?? '',
      r.actorId,
      r.actorRole,
      r.employeeName ?? '',
      r.employeeId,
      r.leaveRequestId,
      r.action,
      r.fromStatus ?? '',
      r.toStatus ?? '',
      r.leaveType ?? '',
      r.days != null ? String(r.days) : '',
      r.comment ?? '',
      r.ip ?? '',
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(','),
  );
  const csv = [header, ...lines].join('\n');
  return URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
}

export function AdminLeaveAudit() {
  const t = useT();
  const navigate = useNavigate();

  const [actor, setActor] = useState('');
  const [employee, setEmployee] = useState('');
  const [request, setRequest] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const params = new URLSearchParams();
  if (actor) params.set('actor', actor);
  if (employee) params.set('employee', employee);
  if (request) params.set('request', request);
  if (action) params.set('action', action);
  if (from) params.set('from', new Date(from).toISOString());
  if (to) params.set('to', new Date(to).toISOString());
  params.set('limit', '500');

  const query = useQuery({
    queryKey: ['admin', 'audit', 'leave', actor, employee, request, action, from, to],
    queryFn: () => apiFetch<AuditResponse>(`/admin/audit/leave?${params.toString()}`),
  });

  const rows = query.data?.rows ?? [];

  function resetFilters() {
    setActor('');
    setEmployee('');
    setRequest('');
    setAction('');
    setFrom('');
    setTo('');
  }

  const hasFilter = actor || employee || request || action || from || to;

  function downloadCsv() {
    const url = buildCsvUrl(rows);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leave-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/employees' })}
          className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700"
        >
          <ChevronLeft size={16} /> {t('back')}
        </button>
        <div className="flex items-center gap-2">
          <History size={18} className="text-green-700" />
          <h1 className="text-lg font-bold text-green-700">Leave audit log</h1>
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Actor ID"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
          />
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Employee ID"
            value={employee}
            onChange={(e) => setEmployee(e.target.value)}
          />
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Request ID"
            value={request}
            onChange={(e) => setRequest(e.target.value)}
          />
          <select
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">All actions</option>
            {(Object.keys(ACTION_LABEL) as LeaveAuditAction[]).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABEL[a]}
              </option>
            ))}
          </select>
          <input
            type="date"
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <input
            type="date"
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        {hasFilter && (
          <div className="mt-2 flex items-center gap-2">
            <button
              onClick={resetFilters}
              className="flex items-center gap-1 rounded-lg bg-neutral-100 px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-200"
            >
              <X size={12} /> Clear filters
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between">
        <p className="text-sm text-neutral-500">
          {query.isLoading ? t('loading') : `${rows.length} row${rows.length !== 1 ? 's' : ''}`}
        </p>
        <button
          onClick={downloadCsv}
          disabled={rows.length === 0}
          className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:border-neutral-300 disabled:opacity-40"
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      {query.isLoading ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-400">
          {t('loading')}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-12 text-center">
          <History size={32} className="mx-auto mb-3 text-neutral-300" />
          <p className="text-sm font-medium text-neutral-500">{t('noAuditRecords')}</p>
          {hasFilter && (
            <p className="mt-1 text-xs text-neutral-400">
              Try clearing your filters —{' '}
              <button onClick={resetFilters} className="text-green-600 hover:underline">
                reset
              </button>
            </p>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-100 bg-neutral-50 text-left">
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Timestamp</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Actor</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Employee</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Action</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Type</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Days</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Status</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Comment</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">IP</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={row.id} className={i % 2 === 0 ? '' : 'bg-neutral-50/50'}>
                    <td className="px-4 py-2.5 font-mono text-xs text-neutral-600">
                      {fmtTs(row.at)}
                    </td>
                    <td className="max-w-[180px] truncate px-4 py-2.5 text-xs" title={row.actorId}>
                      <div className="truncate text-neutral-700">
                        {row.actorName ?? row.actorId}
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-neutral-400">
                        {row.actorRole}
                      </div>
                    </td>
                    <td
                      className="max-w-[180px] truncate px-4 py-2.5 text-xs"
                      title={row.employeeId}
                    >
                      {row.employeeName ?? row.employeeId}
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
                    <td className="px-4 py-2.5 font-mono text-[11px] text-neutral-500">
                      {row.fromStatus ?? '∅'} → {row.toStatus ?? '∅'}
                    </td>
                    <td
                      className="max-w-[220px] truncate px-4 py-2.5 text-xs text-neutral-600"
                      title={row.comment ?? undefined}
                    >
                      {row.comment ?? <span className="text-neutral-300">—</span>}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-neutral-400">
                      {row.ip ?? '—'}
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
