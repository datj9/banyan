/**
 * Admin reimbursement report screen (HR-14).
 *
 * Filter panel: date range (YYYY-MM), status, country, cost center.
 * Results table: month | status | cost center | country | currency | count | total.
 * Export CSV button streams the same data from the API.
 *
 * Route: /admin/reimbursement-report
 * Auth: admin-only (enforced at API layer; web hides the route from non-admins).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, FileDown, Loader2 } from 'lucide-react';
import { apiFetch, getAccessToken } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';
import { useClaimCategories } from '@/lib/categories';

// ─── Types ──────────────────────────────────────────────────────────────────────

interface ReimbursementReportRow {
  month: string;
  status: string;
  employeeCode: string;
  employeeName: string;
  costCenter: string | null;
  country: string;
  category: string;
  currency: string;
  count: number;
  total: number;
}

interface ReportResponse {
  rows: ReimbursementReportRow[];
}

// ─── Filter state ───────────────────────────────────────────────────────────────

interface FilterState {
  from: string;
  to: string;
  status: string;
  country: string;
  costCenter: string;
  category: string;
}

function buildQueryString(f: FilterState): string {
  const params = new URLSearchParams();
  if (f.from) params.set('from', f.from);
  if (f.to) params.set('to', f.to);
  if (f.status) params.set('status', f.status);
  if (f.country) params.set('country', f.country);
  if (f.costCenter) params.set('costCenter', f.costCenter);
  if (f.category) params.set('category', f.category);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

const EMPTY_FILTER: FilterState = {
  from: '',
  to: '',
  status: '',
  country: '',
  costCenter: '',
  category: '',
};

// ─── Main component ─────────────────────────────────────────────────────────────

export function AdminReimbursementReport() {
  const t = useT();
  const navigate = useNavigate();

  // Draft filter values (user is still typing / selecting)
  const [draft, setDraft] = useState<FilterState>(EMPTY_FILTER);
  // Applied filter values (committed to query)
  const [applied, setApplied] = useState<FilterState>(EMPTY_FILTER);
  // Error surfaced from CSV export fetch
  const [exportError, setExportError] = useState<string | null>(null);

  const qs = buildQueryString(applied);

  const reportQ = useQuery<ReportResponse>({
    queryKey: ['reimb-report', qs],
    queryFn: () => apiFetch<ReportResponse>(`/admin/reimbursement-reports${qs}`),
  });

  function handleApply() {
    setApplied({ ...draft });
  }

  function handleClear() {
    setDraft(EMPTY_FILTER);
    setApplied(EMPTY_FILTER);
  }

  function triggerExport(format: 'csv' | 'xlsx') {
    setExportError(null);
    const token = getAccessToken();
    const url = `/api/admin/reimbursement-reports/export.${format}${qs}`;
    fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => {
        if (!r.ok) throw new Error(`Export failed: ${r.status} ${r.statusText}`);
        return r.blob();
      })
      .then((blob) => {
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(blob);
        anchor.download = `reimbursement-report.${format}`;
        anchor.click();
        URL.revokeObjectURL(anchor.href);
      })
      .catch((err: unknown) => {
        setExportError(err instanceof Error ? err.message : t('reimbReportExportError'));
      });
  }

  const rows = reportQ.data?.rows ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Header */}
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
            {t('reimbursementReport')}
          </h1>
          <p className="text-sm text-neutral-500">{t('reimbursementReportSub')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => triggerExport('csv')}
            disabled={reportQ.isLoading || rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
          >
            {reportQ.isLoading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <FileDown size={14} />
            )}
            {t('reimbReportExportCsv')}
          </button>
          <button
            onClick={() => triggerExport('xlsx')}
            disabled={reportQ.isLoading || rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
          >
            {reportQ.isLoading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <FileDown size={14} />
            )}
            {t('exportXlsxBtn')}
          </button>
        </div>
      </div>

      {/* Filter panel */}
      <FilterPanel
        draft={draft}
        onChange={setDraft}
        onApply={handleApply}
        onClear={handleClear}
        t={t}
      />

      {/* Error state */}
      {reportQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(reportQ.error, t, t('reimbReportLoadError'))}
        </p>
      )}

      {/* CSV export error */}
      {exportError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {exportError}
        </p>
      )}

      {/* Loading */}
      {reportQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}

      {/* Results table */}
      {!reportQ.isLoading && !reportQ.error && <ResultsTable rows={rows} t={t} />}
    </div>
  );
}

// ─── Filter panel ───────────────────────────────────────────────────────────────

interface FilterPanelProps {
  draft: FilterState;
  onChange: (f: FilterState) => void;
  onApply: () => void;
  onClear: () => void;
  t: (key: string) => string;
}

function FilterPanel({ draft, onChange, onApply, onClear, t }: FilterPanelProps) {
  function set(field: keyof FilterState, value: string) {
    onChange({ ...draft, [field]: value });
  }

  const STATUS_OPTIONS = ['', 'pending', 'approved', 'rejected', 'paid', 'cancelled'];
  const COUNTRY_OPTIONS = ['', 'ID', 'VN', 'SA'];
  const categoriesQuery = useClaimCategories();
  const categoryOptions = (categoriesQuery.data?.categories ?? []).filter((c) => c.active);

  return (
    <section
      className="rounded-xl border border-neutral-200 bg-white p-4"
      aria-label="report-filters"
    >
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
        {/* From */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">{t('reimbReportFrom')}</label>
          <input
            type="month"
            value={draft.from}
            onChange={(e) => set('from', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          />
        </div>

        {/* To */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">{t('reimbReportTo')}</label>
          <input
            type="month"
            value={draft.to}
            onChange={(e) => set('to', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          />
        </div>

        {/* Status */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">{t('reimbReportStatus')}</label>
          <select
            value={draft.status}
            onChange={(e) => set('status', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s === '' ? t('reimbReportAllStatuses') : t(s)}
              </option>
            ))}
          </select>
        </div>

        {/* Country */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">
            {t('reimbReportCountry')}
          </label>
          <select
            value={draft.country}
            onChange={(e) => set('country', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          >
            {COUNTRY_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {c === '' ? t('reimbReportAllCountries') : c}
              </option>
            ))}
          </select>
        </div>

        {/* Claim category */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">
            {t('reimbReportClaimCategory')}
          </label>
          <select
            value={draft.category}
            onChange={(e) => set('category', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          >
            <option value="">{t('reimbReportAllClaimCategories')}</option>
            {categoryOptions.map((c) => (
              <option key={c.code} value={c.code}>
                {c.nameEn}
              </option>
            ))}
          </select>
        </div>

        {/* Cost center (free text) */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">
            {t('reimbReportCostCenter')}
          </label>
          <input
            type="text"
            value={draft.costCenter}
            placeholder={t('reimbReportAllCostCenters')}
            onChange={(e) => set('costCenter', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          />
        </div>
      </div>

      {/* Actions */}
      <div className="mt-3 flex gap-2">
        <button
          onClick={onApply}
          className="rounded-lg bg-green-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-green-700"
        >
          {t('reimbReportApplyFilters')}
        </button>
        <button
          onClick={onClear}
          className="rounded-lg border border-neutral-200 bg-white px-4 py-1.5 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          {t('reimbReportClearFilters')}
        </button>
      </div>
    </section>
  );
}

// ─── Results table ──────────────────────────────────────────────────────────────

interface ResultsTableProps {
  rows: ReimbursementReportRow[];
  t: (key: string) => string;
}

function ResultsTable({ rows, t }: ResultsTableProps) {
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-neutral-200 bg-white px-4 py-6 text-center text-sm text-neutral-500">
        {t('reimbReportNoRows')}
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-neutral-100 bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
            <Th>{t('reimbReportMonth')}</Th>
            <Th>{t('reimbReportEmployee')}</Th>
            <Th>{t('status')}</Th>
            <Th>{t('costCenter')}</Th>
            <Th>{t('reimbReportCountry')}</Th>
            <Th>{t('reimbReportClaimCategory')}</Th>
            <Th>{t('reimbReportCurrency')}</Th>
            <Th right>{t('reimbReportCount')}</Th>
            <Th right>{t('reimbReportTotal')}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={`${row.month}-${row.status}-${row.employeeCode}-${row.costCenter ?? ''}-${row.country}-${row.currency}`}
              className="border-b border-neutral-50 hover:bg-neutral-50"
            >
              <Td>{row.month}</Td>
              <Td>{`${row.employeeName} (${row.employeeCode})`}</Td>
              <Td>
                <StatusBadge status={row.status} t={t} />
              </Td>
              <Td>{row.costCenter ?? '—'}</Td>
              <Td>{row.country}</Td>
              <Td>{row.category.replace(/_/g, ' ')}</Td>
              <Td>{row.currency}</Td>
              <Td right>{row.count.toLocaleString()}</Td>
              <Td right>{row.total.toLocaleString()}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return <th className={['px-4 py-2.5', right ? 'text-right' : ''].join(' ')}>{children}</th>;
}

function Td({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <td className={['px-4 py-2.5 text-neutral-700', right ? 'text-right' : ''].join(' ')}>
      {children}
    </td>
  );
}

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-bg text-amber',
  approved: 'bg-green-50 text-green-700',
  rejected: 'bg-danger-bg text-danger',
  paid: 'bg-info-bg text-info',
  cancelled: 'bg-neutral-100 text-neutral-500',
  change_requested: 'bg-amber-bg text-amber',
};

function StatusBadge({ status, t }: { status: string; t: (key: string) => string }) {
  const color = STATUS_COLORS[status] ?? 'bg-neutral-100 text-neutral-600';
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${color}`}>
      {t(status)}
    </span>
  );
}
