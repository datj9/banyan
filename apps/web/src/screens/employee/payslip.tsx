import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Download } from 'lucide-react';
import { apiFetch, getAccessToken } from '@/lib/api';
import { formatAmount } from '@/lib/currency';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

const HR_EMAIL = import.meta.env.VITE_HR_CONTACT_EMAIL ?? 'hr@example.com';

interface PayslipLine {
  code: string;
  name: string;
  kind: 'earning' | 'deduction' | 'employer_cost' | 'computed';
  amount: number;
}

interface ApiPayslip {
  period: string;
  currency: string;
  employeeName: string;
  grossEarnings: number;
  totalDeductions: number;
  totalEmployerCost: number;
  netPay: number;
  lines: PayslipLine[];
}

export function Payslip() {
  const t = useT();
  const [selectedPeriod, setSelectedPeriod] = useState<string | undefined>();
  const [employerOpen, setEmployerOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const { data: periodsData } = useQuery({
    queryKey: ['my-payslips'],
    queryFn: () => apiFetch<{ periods: string[] }>('/payroll/my-payslips'),
  });
  const periods = periodsData?.periods ?? [];

  // Default to most recent (first in the sorted-desc list) when not explicitly selected.
  const effectivePeriod = selectedPeriod ?? periods[0];

  const { data, isLoading, error } = useQuery({
    queryKey: ['payslip', effectivePeriod],
    queryFn: () =>
      apiFetch<{ payslip: ApiPayslip | null }>(
        effectivePeriod ? `/payroll/my-payslip?period=${effectivePeriod}` : '/payroll/my-payslip',
      ),
    enabled: periods.length === 0 || effectivePeriod !== undefined,
  });

  const ps = data?.payslip;
  const currency = ps?.currency ?? 'IDR';

  const downloadPdf = async () => {
    if (!effectivePeriod || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const tok = getAccessToken();
      const headers = new Headers();
      if (tok) headers.set('Authorization', `Bearer ${tok}`);
      const res = await fetch(
        `/api/payroll/my-payslip/pdf?period=${encodeURIComponent(effectivePeriod)}`,
        {
          headers,
          credentials: 'include',
        },
      );
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `payslip-${effectivePeriod}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError(getUserMessage(e, t, t('errorDownloadFailed')));
    } finally {
      setDownloading(false);
    }
  };

  const earnings = ps?.lines.filter((l) => l.kind === 'earning') ?? [];
  const deductions = ps?.lines.filter((l) => l.kind === 'deduction') ?? [];
  const employerCost = ps?.lines.filter((l) => l.kind === 'employer_cost') ?? [];

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('payslip')}</h1>
          {ps && (
            <p className="text-sm text-neutral-500">
              {t('employeeName')}: {ps.employeeName}
            </p>
          )}
        </div>
        <button
          onClick={() => void downloadPdf()}
          disabled={downloading || !ps}
          className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-green-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:text-neutral-400 disabled:hover:bg-white"
          aria-label={t('downloadPdf')}
        >
          <Download size={16} /> {downloading ? '…' : t('downloadPdf')}
        </button>
      </div>

      {downloadError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {downloadError}
        </p>
      )}

      {/* Period selector */}
      {periods.length > 0 && (
        <div className="flex items-center gap-3">
          <label className="text-sm font-medium text-neutral-600" htmlFor="period-select">
            {t('payPeriod')}
          </label>
          <select
            id="period-select"
            value={effectivePeriod ?? ''}
            onChange={(e) => setSelectedPeriod(e.target.value || undefined)}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-700 focus:outline-none focus:ring-2 focus:ring-green-600"
          >
            {periods.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      )}

      {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(error, t)}
        </p>
      )}

      {/* Empty state */}
      {!isLoading && !error && data && !ps && (
        <div className="rounded-xl border border-neutral-200 bg-white px-6 py-10 text-center">
          <p className="text-sm text-neutral-500">{t('noPayslipForPeriod')}</p>
        </div>
      )}

      {ps && (
        <>
          {/* Net pay tile */}
          <div className="rounded-xl bg-green-700 p-6 text-white">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/60">
              {t('netPay')}
            </p>
            <p className="mt-1 text-3xl font-bold">{formatAmount(ps.netPay, currency)}</p>
            <p className="mt-1 text-xs text-white/60">
              {t('payPeriod')}: {ps.period}
            </p>
          </div>

          {/* Earnings + Deductions — side by side on md+, stacked on mobile */}
          <div className="grid gap-4 md:grid-cols-2">
            <LineSection
              title={t('earnings')}
              lines={earnings}
              currency={currency}
              total={ps.grossEarnings}
            />
            <LineSection
              title={t('deductions')}
              lines={deductions}
              currency={currency}
              total={ps.totalDeductions}
              negative
            />
          </div>

          {/* Employer cost — collapsible */}
          {employerCost.length > 0 && (
            <div className="rounded-xl border border-neutral-200 bg-white">
              <button
                type="button"
                onClick={() => setEmployerOpen((o) => !o)}
                className="flex w-full items-center justify-between px-5 py-3 text-left"
              >
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  {t('employerCost')}
                </p>
                {employerOpen ? (
                  <ChevronUp size={16} className="text-neutral-400" />
                ) : (
                  <ChevronDown size={16} className="text-neutral-400" />
                )}
              </button>
              {employerOpen && (
                <>
                  <p className="px-5 pb-2 text-xs text-neutral-400">
                    Employer contributions — not deducted from your net pay
                  </p>
                  {employerCost.map((l) => (
                    <div key={l.code} className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-sm text-neutral-700">{l.name}</span>
                      <span className="text-sm font-medium text-neutral-600">
                        {formatAmount(l.amount, currency)}
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between border-t border-neutral-100 px-5 py-3 font-semibold">
                    <span className="text-sm text-neutral-600">Total</span>
                    <span className="text-sm text-neutral-600">
                      {formatAmount(ps.totalEmployerCost, currency)}
                    </span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Footer */}
          <p className="text-center text-xs text-neutral-500">
            {t('askHrAboutPayslip')}{' '}
            <a href={`mailto:${HR_EMAIL}`} className="text-green-700 underline">
              {HR_EMAIL}
            </a>
          </p>
        </>
      )}
    </div>
  );
}

function LineSection({
  title,
  lines,
  currency,
  total,
  negative,
}: {
  title: string;
  lines: PayslipLine[];
  currency: string;
  total: number;
  negative?: boolean;
}) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white">
      <div className="border-b border-neutral-100 px-5 py-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{title}</p>
      </div>
      {lines.map((l) => (
        <div key={l.code} className="flex items-center justify-between px-5 py-2.5">
          <span className="text-sm text-neutral-700">{l.name}</span>
          <span
            className={['text-sm font-medium', negative ? 'text-danger' : 'text-green-700'].join(
              ' ',
            )}
          >
            {negative ? '− ' : ''}
            {formatAmount(l.amount, currency)}
          </span>
        </div>
      ))}
      <div className="flex justify-between border-t border-neutral-100 px-5 py-3 font-semibold">
        <span className="text-sm text-neutral-600">Total</span>
        <span className={['text-sm', negative ? 'text-danger' : 'text-green-700'].join(' ')}>
          {negative ? '− ' : ''}
          {formatAmount(total, currency)}
        </span>
      </div>
    </div>
  );
}
