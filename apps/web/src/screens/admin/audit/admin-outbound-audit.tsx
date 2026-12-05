import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Download, X, Activity, DollarSign, Clock, AlertCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';

interface OutboundAuditRow {
  id: string;
  provider: string;
  operation: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  modelId: string | null;
  status: 'success' | 'error';
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costCents: number | null;
  httpStatus: number | null;
  errorMessage: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

interface OutboundAuditSummary {
  total: number;
  success: number;
  error: number;
  totalCostCents: number;
  avgLatencyMs: number | null;
}

interface OutboundAuditListResponse {
  rows: OutboundAuditRow[];
  summary: OutboundAuditSummary;
}

const PROVIDER_OPTIONS = ['gemini', 'openrouter', 'litellm', 'google-calendar'];

function fmtTs(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'short',
    timeStyle: 'medium',
  });
}

function buildCsvUrl(rows: OutboundAuditRow[]): string {
  const header =
    'timestamp,provider,operation,actor,actorEmail,model,status,latencyMs,inputTokens,outputTokens,costCents,httpStatus,error';
  const lines = rows.map((r) =>
    [
      fmtTs(r.createdAt),
      r.provider,
      r.operation,
      r.actorName ?? '',
      r.actorEmail ?? '',
      r.modelId ?? '',
      r.status,
      r.latencyMs,
      r.inputTokens ?? '',
      r.outputTokens ?? '',
      r.costCents ?? '',
      r.httpStatus ?? '',
      r.errorMessage ?? '',
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(','),
  );
  const csv = [header, ...lines].join('\n');
  return URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
}

export function AdminOutboundAudit() {
  const t = useT();
  const navigate = useNavigate();

  const [provider, setProvider] = useState('');
  const [operation, setOperation] = useState('');
  const [actor, setActor] = useState('');
  const [status, setStatus] = useState('');
  const [model, setModel] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const params = new URLSearchParams();
  if (provider) params.set('provider', provider);
  if (operation) params.set('operation', operation);
  if (actor) params.set('actor', actor);
  if (status) params.set('status', status);
  if (model) params.set('model', model);
  if (from) params.set('from', new Date(from).toISOString());
  if (to) params.set('to', new Date(to).toISOString());
  params.set('limit', '500');

  const query = useQuery({
    queryKey: ['admin', 'audit', 'outbound', provider, operation, actor, status, model, from, to],
    queryFn: () =>
      apiFetch<OutboundAuditListResponse>(`/admin/audit/outbound?${params.toString()}`),
  });

  const rows = query.data?.rows ?? [];
  const summary = query.data?.summary;

  function resetFilters() {
    setProvider('');
    setOperation('');
    setActor('');
    setStatus('');
    setModel('');
    setFrom('');
    setTo('');
  }

  const hasFilter = provider || operation || actor || status || model || from || to;

  function downloadCsv() {
    const url = buildCsvUrl(rows);
    const a = document.createElement('a');
    a.href = url;
    a.download = `outbound-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700"
        >
          <ChevronLeft size={16} /> Back
        </button>
        <div className="flex items-center gap-2">
          <Activity size={18} className="text-green-700" />
          <h1 className="text-lg font-bold text-green-700">{t('outboundRequestAudit')}</h1>
        </div>
      </div>

      {/* Summary Cards */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-neutral-500">
              <Activity size={14} /> Total
            </div>
            <p className="mt-1 text-2xl font-bold text-neutral-800">{summary.total}</p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-neutral-500">
              <AlertCircle size={14} /> Errors
            </div>
            <p className="mt-1 text-2xl font-bold text-danger">{summary.error}</p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-neutral-500">
              <DollarSign size={14} /> Total Cost
            </div>
            <p className="mt-1 text-2xl font-bold text-neutral-800">
              ${(summary.totalCostCents / 100).toFixed(4)}
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-neutral-500">
              <Clock size={14} /> Avg Latency
            </div>
            <p className="mt-1 text-2xl font-bold text-neutral-800">
              {summary.avgLatencyMs != null ? `${Math.round(summary.avgLatencyMs)}ms` : '—'}
            </p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
          <select
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="">All providers</option>
            {PROVIDER_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Operation"
            value={operation}
            onChange={(e) => setOperation(e.target.value)}
          />
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Actor ID"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
          />
          <select
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 focus:border-green-400 focus:outline-none"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="success">Success</option>
            <option value="error">Error</option>
          </select>
          <input
            className="rounded-lg border border-neutral-200 px-3 py-2 text-sm placeholder:text-neutral-400 focus:border-green-400 focus:outline-none"
            placeholder="Model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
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
          <Activity size={32} className="mx-auto mb-3 text-neutral-300" />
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
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Timestamp</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Provider</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Operation</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Actor</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Model</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Status</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Latency</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">In</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Out</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Cost</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">HTTP</th>
                  <th className="px-3 py-3 text-xs font-semibold text-neutral-500">Error</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={row.id} className={i % 2 === 0 ? '' : 'bg-neutral-50/50'}>
                    <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                      {fmtTs(row.createdAt)}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-medium text-neutral-700">
                      {row.provider}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-neutral-600">{row.operation}</td>
                    <td
                      className="max-w-[120px] truncate px-3 py-2.5 text-xs"
                      title={row.actorEmail ?? undefined}
                    >
                      {row.actorName ?? row.actorUserId ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                      {row.modelId ?? '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${
                          row.status === 'success'
                            ? 'bg-green-50 text-green-700'
                            : 'bg-danger-bg text-danger'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                      {row.latencyMs}ms
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                      {row.inputTokens ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                      {row.outputTokens ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                      {row.costCents != null ? row.costCents : '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-neutral-600">
                      {row.httpStatus ?? '—'}
                    </td>
                    <td
                      className="max-w-[150px] truncate px-3 py-2.5 text-xs text-danger"
                      title={row.errorMessage ?? undefined}
                    >
                      {row.errorMessage ?? '—'}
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
