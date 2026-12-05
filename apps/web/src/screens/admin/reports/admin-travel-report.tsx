/**
 * Admin travel report screen (HR-13 US-5).
 *
 * Filter panel: date range (YYYY-MM-DD), status, country, employee ID.
 * Results table: code | name | country | destination | intl | start | end | status | submitted.
 * Export: CSV and Excel buttons stream data from the API.
 *
 * Route: /admin/travel-report
 * Auth: admin-only (enforced at API layer; web hides the route from non-admins).
 *
 * TODO(tester): render the filter panel and verify "Apply" commits filters to query key
 * TODO(tester): verify CSV export triggers download with correct filename
 * TODO(tester): verify Excel export triggers download with correct filename
 * TODO(tester): verify hasMore banner appears when API returns hasMore=true
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, FileDown, Loader2 } from 'lucide-react';
import { apiFetch, getAccessToken } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';

// ─── Types ────────────────────────────────────────────────────────────────────

interface TravelReportRow {
  id: string;
  employeeCode: string;
  fullName: string;
  costCenter: string | null;
  countryCode: string;
  destination: string;
  isInternational: boolean;
  startDate: string;
  endDate: string;
  status: string;
  submittedAt: string;
  /** Sum of convertedAmount for approved expense lines on this trip (IDR/home currency). Null when no approved lines. */
  approvedTotalConverted: string | null;
  /** Number of approved expense lines on this trip. */
  approvedLineCount: number;
}

interface TravelReportResponse {
  rows: TravelReportRow[];
  hasMore: boolean;
}

// ─── Filter state ─────────────────────────────────────────────────────────────

interface FilterState {
  from: string;
  to: string;
  status: string;
  country: string;
  employeeId: string;
  originalCurrency: string;
}

const EMPTY_FILTER: FilterState = {
  from: '',
  to: '',
  status: '',
  country: '',
  employeeId: '',
  originalCurrency: '',
};

const STATUS_OPTIONS = ['', 'pending', 'approved', 'rejected', 'cancelled'] as const;
const COUNTRY_OPTIONS = ['', 'ID', 'VN', 'SA'] as const;

function buildQueryString(f: FilterState): string {
  const params = new URLSearchParams();
  if (f.from) params.set('from', f.from);
  if (f.to) params.set('to', f.to);
  if (f.status) params.set('status', f.status);
  if (f.country) params.set('country', f.country);
  if (f.employeeId) params.set('employeeId', f.employeeId);
  if (f.originalCurrency) params.set('originalCurrency', f.originalCurrency);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

// ─── Main component ───────────────────────────────────────────────────────────

export function AdminTravelReport() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();

  const [draft, setDraft] = useState<FilterState>(EMPTY_FILTER);
  const [applied, setApplied] = useState<FilterState>(EMPTY_FILTER);
  const [exportError, setExportError] = useState<string | null>(null);

  const qs = buildQueryString(applied);

  const reportQ = useQuery<TravelReportResponse>({
    queryKey: ['travel-report', qs],
    queryFn: () => apiFetch<TravelReportResponse>(`/admin/travel-reports${qs}`),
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
    const url = `/api/admin/travel-reports/export.${format}${qs}`;
    fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => {
        if (!r.ok) throw new Error(`Export failed: ${r.status} ${r.statusText}`);
        return r.blob();
      })
      .then((blob) => {
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(blob);
        anchor.download = `travel-report.${format}`;
        anchor.click();
        URL.revokeObjectURL(anchor.href);
      })
      .catch((err: unknown) => {
        setExportError(err instanceof Error ? err.message : t('travelReportLoadError'));
      });
  }

  const rows = reportQ.data?.rows ?? [];
  const hasMore = reportQ.data?.hasMore ?? false;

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
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('travelReport')}</h1>
          <p className="text-sm text-neutral-500">{t('travelReportDesc')}</p>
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
            {t('travelReportExportCsv')}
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
            {t('travelReportExportXlsx')}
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

      {/* Error states */}
      {reportQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(reportQ.error, t, t('travelReportLoadError'))}
        </p>
      )}
      {exportError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {exportError}
        </p>
      )}

      {/* Loading */}
      {reportQ.isLoading && (
        <div className="flex items-center gap-2 text-sm text-neutral-500">
          <Loader2 size={14} className="animate-spin" />
          {t('loading')}
        </div>
      )}

      {/* hasMore banner */}
      {hasMore && (
        <p className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber">
          {t('hasMoreRows')}
        </p>
      )}

      {/* Results table */}
      {!reportQ.isLoading && !reportQ.error && (
        <ResultsTable rows={rows} t={t} dateFormat={dateFormat} />
      )}
    </div>
  );
}

// ─── Filter panel ─────────────────────────────────────────────────────────────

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

  return (
    <section
      className="rounded-xl border border-neutral-200 bg-white p-4"
      aria-label="travel-report-filters"
    >
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
        {/* From date */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">{t('travelReportFrom')}</label>
          <input
            type="date"
            value={draft.from}
            onChange={(e) => set('from', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          />
        </div>

        {/* To date */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">{t('travelReportTo')}</label>
          <input
            type="date"
            value={draft.to}
            onChange={(e) => set('to', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          />
        </div>

        {/* Status */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">
            {t('travelReportStatus')}
          </label>
          <select
            value={draft.status}
            onChange={(e) => set('status', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          >
            {STATUS_OPTIONS.map((statusValue) => (
              <option key={statusValue} value={statusValue}>
                {statusValue === '' ? t('dashFilterAll') : t(statusValue)}
              </option>
            ))}
          </select>
        </div>

        {/* Country */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">
            {t('travelReportCountry')}
          </label>
          <select
            value={draft.country}
            onChange={(e) => set('country', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          >
            {COUNTRY_OPTIONS.map((countryCode) => (
              <option key={countryCode} value={countryCode}>
                {countryCode === '' ? t('dashFilterAll') : countryCode}
              </option>
            ))}
          </select>
        </div>

        {/* Employee ID */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">
            {t('travelReportEmployee')}
          </label>
          <input
            type="text"
            value={draft.employeeId}
            placeholder="UUID"
            onChange={(e) => set('employeeId', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          />
        </div>

        {/* Original currency filter (HR-23) */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-neutral-600">{t('originalCurrency')}</label>
          <select
            value={draft.originalCurrency}
            onChange={(e) => set('originalCurrency', e.target.value)}
            className="h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-green-600"
          >
            {['', 'IDR', 'USD', 'VND'].map((currencyCode) => (
              <option key={currencyCode} value={currencyCode}>
                {currencyCode === '' ? t('dashFilterAll') : currencyCode}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Actions */}
      <div className="mt-3 flex gap-2">
        <button
          onClick={onApply}
          className="rounded-lg bg-green-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-green-700"
        >
          {t('travelReportApply')}
        </button>
        <button
          onClick={onClear}
          className="rounded-lg border border-neutral-200 bg-white px-4 py-1.5 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          {t('travelReportClear')}
        </button>
      </div>
    </section>
  );
}

// ─── Results table ────────────────────────────────────────────────────────────

interface ResultsTableProps {
  rows: TravelReportRow[];
  t: (key: string) => string;
  dateFormat: DateFormat;
}

function ResultsTable({ rows, t, dateFormat }: ResultsTableProps) {
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-neutral-200 bg-white px-4 py-6 text-center text-sm text-neutral-500">
        {t('travelReportNoRows')}
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-neutral-100 bg-neutral-50 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            <th className="px-4 py-3 text-start">{t('colEmployeeCode')}</th>
            <th className="px-4 py-3 text-start">{t('colFullName')}</th>
            <th className="px-4 py-3 text-start">{t('travelReportCostCenter')}</th>
            <th className="px-4 py-3 text-start">{t('colCountry')}</th>
            <th className="px-4 py-3 text-start">{t('colDestination')}</th>
            <th className="px-4 py-3 text-start">{t('colIsInternational')}</th>
            <th className="px-4 py-3 text-start">{t('colStartDate')}</th>
            <th className="px-4 py-3 text-start">{t('colEndDate')}</th>
            <th className="px-4 py-3 text-start">{t('colStatus')}</th>
            <th className="px-4 py-3 text-start">{t('colSubmittedAt')}</th>
            <th className="px-4 py-3 text-end">{t('colApprovedLineCount')}</th>
            <th className="px-4 py-3 text-end">{t('colApprovedTotalConverted')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-neutral-50">
              <td className="px-4 py-2 font-mono text-xs text-neutral-600">{row.employeeCode}</td>
              <td className="px-4 py-2">{row.fullName}</td>
              <td className="px-4 py-2 text-neutral-500">{row.costCenter ?? '—'}</td>
              <td className="px-4 py-2 text-neutral-500">{row.countryCode}</td>
              <td className="px-4 py-2">{row.destination}</td>
              <td className="px-4 py-2 text-neutral-500">{row.isInternational ? '✓' : '—'}</td>
              <td className="px-4 py-2 text-neutral-500">{row.startDate}</td>
              <td className="px-4 py-2 text-neutral-500">{row.endDate}</td>
              <td className="px-4 py-2">
                <TravelStatusBadge status={row.status} t={t} />
              </td>
              <td className="px-4 py-2 text-xs text-neutral-400">
                {formatDate(row.submittedAt, dateFormat)}
              </td>
              <td className="px-4 py-2 text-end text-sm text-neutral-700">
                {row.approvedLineCount}
              </td>
              <td className="px-4 py-2 text-end text-sm text-neutral-700">
                {row.approvedTotalConverted != null
                  ? `${Number(row.approvedTotalConverted).toLocaleString()} IDR`
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Status badge ─────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-bg text-amber',
  approved: 'bg-green-50 text-green-700',
  rejected: 'bg-danger-bg text-danger',
  cancelled: 'bg-neutral-100 text-neutral-500',
};

function TravelStatusBadge({ status, t }: { status: string; t: (key: string) => string }) {
  const color = STATUS_COLORS[status] ?? 'bg-neutral-100 text-neutral-600';
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${color}`}>
      {t(status)}
    </span>
  );
}
