import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Shield, Download, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { PayrollSubNav } from '@/components/payroll-subnav';

type AuditAction = 'read' | 'write' | 'bulk_export' | 'pay_run_calculate' | 'admin_view';

interface AuditRow {
  id: string;
  actorId: string;
  actorName: string | null;
  employeeId: string;
  employeeName: string | null;
  fieldName: string;
  action: string;
  reasonCode: string;
  ip: string | null;
  sessionId: string | null;
  mfaAgeSec: number | null;
  at: string;
}

interface AuditResponse {
  rows: AuditRow[];
}

const ACTION_LABELS: Record<AuditAction, string> = {
  read: 'Read',
  write: 'Write',
  bulk_export: 'Bulk export',
  pay_run_calculate: 'Pay run calc',
  admin_view: 'Admin view',
};

const ACTION_COLORS: Record<AuditAction, string> = {
  read: 'bg-info-bg text-info',
  write: 'bg-amber-bg text-amber',
  bulk_export: 'bg-neutral-bg text-neutral',
  pay_run_calculate: 'bg-green-50 text-green-700',
  admin_view: 'bg-neutral-100 text-neutral-700',
};

function fmtTs(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'short',
    timeStyle: 'medium',
  });
}

function buildCsvUrl(rows: AuditRow[]): string {
  const header = 'timestamp,actor,actorId,employee,employeeId,fieldName,action,reasonCode,ip';
  const lines = rows.map((r) =>
    [
      fmtTs(r.at),
      r.actorName ?? '',
      r.actorId,
      r.employeeName ?? '',
      r.employeeId,
      r.fieldName,
      r.action,
      r.reasonCode,
      r.ip ?? '',
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(','),
  );
  const csv = [header, ...lines].join('\n');
  return URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
}

export function AdminSalaryAudit() {
  const t = useT();
  const navigate = useNavigate();

  const [actor, setActor] = useState('');
  const [employee, setEmployee] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const params = new URLSearchParams();
  if (actor) params.set('actor', actor);
  if (employee) params.set('employee', employee);
  if (action) params.set('action', action);
  if (from) params.set('from', new Date(from).toISOString());
  if (to) params.set('to', new Date(to).toISOString());
  params.set('limit', '500');

  const query = useQuery({
    queryKey: ['admin', 'audit', 'salary', actor, employee, action, from, to],
    queryFn: () => apiFetch<AuditResponse>(`/admin/audit/salary?${params.toString()}`),
  });

  const rows = query.data?.rows ?? [];

  function resetFilters() {
    setActor('');
    setEmployee('');
    setAction('');
    setFrom('');
    setTo('');
  }

  const hasFilter = actor || employee || action || from || to;

  function downloadCsv() {
    const url = buildCsvUrl(rows);
    const a = document.createElement('a');
    a.href = url;
    a.download = `salary-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PayrollSubNav />
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700"
        >
          <ChevronLeft size={16} /> Back
        </button>
        <div className="flex items-center gap-2">
          <Shield size={18} className="text-green-700" />
          <h1 className="text-lg font-bold text-green-700">{t('salaryAccessLog')}</h1>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Actor ID"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
          />
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Employee ID or *"
            value={employee}
            onChange={(e) => setEmployee(e.target.value)}
          />
          <select
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">All actions</option>
            {(Object.keys(ACTION_LABELS) as AuditAction[]).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a]}
              </option>
            ))}
          </select>
          <input
            type="date"
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder="From"
          />
          <input
            type="date"
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="To"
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

      {/* Actions bar */}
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

      {/* Table */}
      {query.isLoading ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-400">
          {t('loading')}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-12 text-center">
          <Shield size={32} className="mx-auto mb-3 text-neutral-300" />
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
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">Reason</th>
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-500">IP</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={row.id} className={i % 2 === 0 ? '' : 'bg-neutral-50/50'}>
                    <td className="px-4 py-2.5 font-mono text-xs text-neutral-600">
                      {fmtTs(row.at)}
                    </td>
                    <td className="max-w-[160px] truncate px-4 py-2.5 text-xs" title={row.actorId}>
                      <button
                        onClick={() => navigate({ to: '/admin/payroll/profiles' })}
                        className="truncate text-green-700 hover:underline"
                      >
                        {row.actorName ?? row.actorId}
                      </button>
                    </td>
                    <td
                      className="max-w-[160px] truncate px-4 py-2.5 text-xs"
                      title={row.employeeId}
                    >
                      {row.employeeId === '*' ? (
                        <span className="font-bold text-neutral-400">*</span>
                      ) : (
                        <button
                          onClick={() => navigate({ to: '/admin/payroll/profiles' })}
                          className="truncate text-green-700 hover:underline"
                        >
                          {row.employeeName ?? row.employeeId}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${ACTION_COLORS[row.action as AuditAction] ?? 'bg-neutral-100 text-neutral-600'}`}
                      >
                        {ACTION_LABELS[row.action as AuditAction] ?? row.action}
                      </span>
                    </td>
                    <td className="max-w-[200px] truncate px-4 py-2.5 font-mono text-xs text-neutral-600">
                      {row.reasonCode}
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
