import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import {
  ChevronLeft,
  AlertTriangle,
  X,
  ChevronDown,
  ChevronRight,
  Calendar,
  Plus,
  Trash2,
  Pencil,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { formatDate, useDateFormat } from '@/lib/date-format';

type T = (key: string) => string;
type RunStatus = 'draft' | 'calculated' | 'released' | 'posted';

interface PayRun {
  id: string;
  countryCode: string;
  period: string;
  startDate: string | null;
  endDate: string | null;
  status: RunStatus;
  createdBy: string;
  calculatedAt: string | null;
  releasedAt: string | null;
  postedAt: string | null;
  totals: { payslips: number; totalGross: number; totalNet: number } | null;
  createdAt: string;
}

interface WorkingDaysRow {
  employeeId: string;
  employeeName: string;
  workingDays: number;
  standardWorkingDays: number;
  overridden: boolean;
}

interface AdjustmentRow {
  id: string;
  employeeId: string;
  employeeName: string;
  label: string;
  kind: 'earning' | 'deduction';
  amount: number;
  note: string | null;
  createdAt: string;
}

interface PayslipSummary {
  id: string;
  employeeId: string;
  employeeName: string;
  currency: string;
  gross: string;
  totalDeductions: string;
  totalEmployerCost: string;
  netPay: string;
}

interface PayslipLine {
  id: string;
  payslipId: string;
  componentCode: string;
  kind: string;
  amount: string;
  formulaSnapshot: unknown;
  inputsSnapshot: Record<string, number> | null;
  displayOrder: number;
}

interface PayslipDetail {
  id: string;
  payRunId: string;
  employeeId: string;
  employeeName: string;
  currency: string;
  gross: string;
  totalDeductions: string;
  totalEmployerCost: string;
  netPay: string;
}

interface CalcError {
  employeeId: string;
  employeeName: string;
  error: string;
}

interface CalculateResult {
  payslips: number;
  totalGross: number;
  totalNet: number;
  errors: CalcError[];
}

interface DetailResponse {
  run: PayRun;
  payslips: PayslipSummary[];
}
interface PayslipDetailResponse {
  payslip: PayslipDetail;
  lines: PayslipLine[];
}

const STATUS_COLORS: Record<RunStatus, string> = {
  draft: 'bg-neutral-100 text-neutral-600',
  calculated: 'bg-info-bg text-info',
  released: 'bg-amber-bg text-amber',
  posted: 'bg-success-bg text-success',
};

function fmtNum(n: string | number, currency?: string): string {
  const num = typeof n === 'string' ? parseFloat(n) : n;
  const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(num);
  return currency ? `${formatted} ${currency}` : formatted;
}

function sumField(
  slips: PayslipSummary[],
  field: keyof Pick<PayslipSummary, 'gross' | 'totalDeductions' | 'totalEmployerCost' | 'netPay'>,
): number {
  return slips.reduce((acc, s) => acc + parseFloat(s[field]), 0);
}

export function AdminPayrollRunDetail() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { id?: string };
  const id = params.id ?? '';
  const qc = useQueryClient();

  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [calcErrors, setCalcErrors] = useState<CalcError[] | null>(null);
  const [showRelease, setShowRelease] = useState(false);
  const [showPost, setShowPost] = useState(false);
  const [drawerEmployeeId, setDrawerEmployeeId] = useState<string | null>(null);
  const [editingDates, setEditingDates] = useState(false);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');

  const detailQ = useQuery({
    queryKey: ['admin', 'payroll', 'runs', id],
    queryFn: () => apiFetch<DetailResponse>(`/payroll/admin/runs/${id}`),
    enabled: !!id,
  });

  const previewQ = useQuery({
    queryKey: ['admin', 'payroll', 'runs', id, 'preview'],
    queryFn: () => apiFetch<{ rows: WorkingDaysRow[] }>(`/payroll/admin/runs/${id}/preview`),
    enabled: !!id,
  });

  const adjustmentsQ = useQuery({
    queryKey: ['admin', 'payroll', 'runs', id, 'adjustments'],
    queryFn: () =>
      apiFetch<{ adjustments: AdjustmentRow[] }>(`/payroll/admin/runs/${id}/adjustments`),
    enabled: !!id,
  });

  const previewRows = previewQ.data?.rows ?? [];
  const adjustments = useMemo(
    () => adjustmentsQ.data?.adjustments ?? [],
    [adjustmentsQ.data?.adjustments],
  );
  const previewLoaded = previewRows.length > 0;

  const run = detailQ.data?.run;
  const payslips = detailQ.data?.payslips ?? [];

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs'] }),
      qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs', id] }),
      qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs', id, 'preview'] }),
      qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs', id, 'adjustments'] }),
    ]);
  };

  const beginEditDates = () => {
    setEditStart(run?.startDate ?? '');
    setEditEnd(run?.endDate ?? '');
    setEditingDates(true);
  };

  const saveDates = async () => {
    if (!editStart || !editEnd || editEnd < editStart) {
      setActionError('End date must be on or after start date');
      return;
    }
    setActionError(null);
    setBusy(true);
    try {
      await apiFetch(`/payroll/admin/runs/${id}/dates`, {
        method: 'PATCH',
        body: JSON.stringify({ startDate: editStart, endDate: editEnd }),
      });
      setEditingDates(false);
      await invalidate();
    } catch (err) {
      setActionError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const refreshPreview = async () => {
    setActionError(null);
    setBusy(true);
    try {
      await apiFetch<{ rows: WorkingDaysRow[] }>(`/payroll/admin/runs/${id}/preview`, {
        method: 'POST',
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs', id, 'preview'] });
    } catch (err) {
      setActionError(getUserMessage(err, t, t('errorLoadFailed')));
    } finally {
      setBusy(false);
    }
  };

  const setEmployeeDays = async (employeeId: string, workingDays: number) => {
    setActionError(null);
    try {
      await apiFetch(`/payroll/admin/runs/${id}/working-days/${employeeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ workingDays }),
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs', id, 'preview'] });
    } catch (err) {
      setActionError(getUserMessage(err, t, t('errorSaveFailed')));
    }
  };

  const removeAdjustment = async (adjId: string) => {
    setActionError(null);
    try {
      await apiFetch(`/payroll/admin/runs/${id}/adjustments/${adjId}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'runs', id, 'adjustments'] });
    } catch (err) {
      setActionError(getUserMessage(err, t, t('errorDeleteFailed')));
    }
  };

  const doCalc = async () => {
    setActionError(null);
    setCalcErrors(null);
    setBusy(true);
    try {
      const res = await apiFetch<CalculateResult>(`/payroll/admin/runs/${id}/calculate`, {
        method: 'POST',
      });
      if (res.errors.length > 0) setCalcErrors(res.errors);
      await invalidate();
    } catch (err) {
      setActionError(getUserMessage(err, t, t('errorCalculateFailed')));
    } finally {
      setBusy(false);
    }
  };

  const doRelease = async () => {
    setActionError(null);
    setBusy(true);
    try {
      await apiFetch(`/payroll/admin/runs/${id}/release`, { method: 'POST' });
      await invalidate();
      setShowRelease(false);
    } catch (err) {
      setActionError(getUserMessage(err, t, t('errorReleaseFailed')));
      setShowRelease(false);
    } finally {
      setBusy(false);
    }
  };

  const doPost = async () => {
    setActionError(null);
    setBusy(true);
    try {
      await apiFetch(`/payroll/admin/runs/${id}/post`, { method: 'POST' });
      await invalidate();
      setShowPost(false);
    } catch (err) {
      setActionError(getUserMessage(err, t, t('errorPostFailed')));
      setShowPost(false);
    } finally {
      setBusy(false);
    }
  };

  if (detailQ.isLoading) return <p className="p-6 text-sm text-neutral-500">{t('loading')}</p>;
  if (detailQ.error) {
    return (
      <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
        {getUserMessage(detailQ.error, t)}
      </p>
    );
  }
  if (!run) return <p className="p-6 text-sm text-danger">Pay run not found.</p>;

  const currency = payslips[0]?.currency ?? 'IDR';
  const totalGross =
    payslips.length > 0 ? sumField(payslips, 'gross') : (run.totals?.totalGross ?? 0);
  const totalDeductions = sumField(payslips, 'totalDeductions');
  const totalEmployerCost = sumField(payslips, 'totalEmployerCost');
  const totalNet = payslips.length > 0 ? sumField(payslips, 'netPay') : (run.totals?.totalNet ?? 0);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/payroll/runs' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-green-700">
              {run.countryCode} — {run.period}
            </h1>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_COLORS[run.status]}`}
            >
              {run.status.toUpperCase()}
            </span>
          </div>
          <p className="text-xs text-neutral-400">
            Created {formatDate(run.createdAt, dateFormat)}
            {run.calculatedAt && ` · Calculated ${formatDate(run.calculatedAt, dateFormat)}`}
            {run.releasedAt && ` · Released ${formatDate(run.releasedAt, dateFormat)}`}
            {run.postedAt && ` · Posted ${formatDate(run.postedAt, dateFormat)}`}
          </p>
          {/* Window: read-only badge that flips into an inline editor while draft */}
          <div className="mt-2 flex items-center gap-2 text-xs">
            <Calendar size={14} className="text-neutral-400" />
            {!editingDates && (
              <>
                <span className="text-neutral-700">
                  {run.startDate ?? '—'} → {run.endDate ?? '—'}
                </span>
                {run.status === 'draft' && (
                  <button
                    onClick={beginEditDates}
                    className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-2 py-0.5 text-[11px] text-neutral-600 hover:bg-neutral-50"
                  >
                    <Pencil size={11} /> {t('editDates')}
                  </button>
                )}
              </>
            )}
            {editingDates && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  className="h-7 rounded-md border border-neutral-200 px-2 text-xs"
                />
                <span className="text-neutral-400">→</span>
                <input
                  type="date"
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  className="h-7 rounded-md border border-neutral-200 px-2 text-xs"
                />
                <button
                  onClick={saveDates}
                  disabled={busy}
                  className="rounded-md bg-green-700 px-2 py-0.5 text-[11px] font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
                >
                  {t('save')}
                </button>
                <button
                  onClick={() => setEditingDates(false)}
                  disabled={busy}
                  className="rounded-md border border-neutral-200 px-2 py-0.5 text-[11px] hover:bg-neutral-50"
                >
                  {t('cancel')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Action bar */}
      <div className="flex flex-wrap items-center gap-2">
        {run.status === 'draft' && (
          <button
            onClick={doCalc}
            disabled={busy || !previewLoaded}
            title={!previewLoaded ? t('loadPreviewFirst') : undefined}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
          >
            {busy ? 'Calculating…' : t('calculate')}
          </button>
        )}

        {run.status === 'calculated' && (
          <>
            <button
              onClick={() => setShowRelease(true)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              {t('release')}
            </button>
            <button
              onClick={doCalc}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-40"
            >
              {busy ? 'Calculating…' : 'Re-calculate'}
            </button>
          </>
        )}

        {run.status === 'released' && (
          <>
            <button
              onClick={() => setShowPost(true)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              {t('postRun')}
            </button>
            <span
              title="Available after Lane G ships"
              className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold text-neutral-400"
            >
              Download bank file
            </span>
          </>
        )}
      </div>

      {actionError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {actionError}
        </p>
      )}

      {/* Pre-calc panels: working-days preview + adjustments. Hidden after calculate. */}
      {run.status === 'draft' && (
        <>
          <WorkingDaysPanel
            t={t}
            rows={previewRows}
            loading={previewQ.isLoading}
            busy={busy}
            onRefresh={refreshPreview}
            onSetDays={setEmployeeDays}
          />
          <AdjustmentsPanel
            t={t}
            runId={id}
            adjustments={adjustments}
            previewRows={previewRows}
            onChanged={() =>
              qc.invalidateQueries({
                queryKey: ['admin', 'payroll', 'runs', id, 'adjustments'],
              })
            }
            onRemove={removeAdjustment}
          />
        </>
      )}

      {/* Totals card — shown once status >= calculated */}
      {run.status !== 'draft' && (
        <div className="grid grid-cols-2 gap-4 rounded-xl border border-neutral-200 bg-white p-5 sm:grid-cols-4">
          <TotalsCell label={t('totalGross')} value={fmtNum(totalGross, currency)} />
          <TotalsCell label={t('totalDeductions')} value={fmtNum(totalDeductions, currency)} />
          <TotalsCell label={t('totalEmployerCost')} value={fmtNum(totalEmployerCost, currency)} />
          <TotalsCell label={t('totalNet')} value={fmtNum(totalNet, currency)} />
        </div>
      )}

      {/* Payslips table */}
      {payslips.length > 0 && (
        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            Payslips ({payslips.length})
          </h2>
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
            <div className="grid grid-cols-5 gap-2 border-b border-neutral-100 px-4 py-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              <span className="col-span-2">Employee</span>
              <span className="text-right">Gross</span>
              <span className="text-right">Net</span>
              <span className="text-right">Status</span>
            </div>
            {payslips.map((slip) => (
              <button
                key={slip.id}
                onClick={() => setDrawerEmployeeId(slip.employeeId)}
                className="grid w-full grid-cols-5 items-center gap-2 border-b border-neutral-100 px-4 py-3 text-left last:border-b-0 hover:bg-neutral-50"
              >
                <span className="col-span-2 truncate text-sm font-medium text-green-700">
                  {slip.employeeName}
                </span>
                <span className="text-right text-sm text-neutral-700">{fmtNum(slip.gross)}</span>
                <span className="text-right text-sm text-neutral-700">{fmtNum(slip.netPay)}</span>
                <span className="flex justify-end">
                  <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold text-success">
                    ok
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Errors panel */}
      {calcErrors && calcErrors.length > 0 && (
        <section>
          <h2 className="mb-2 inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-danger">
            <AlertTriangle size={12} /> Calculation errors ({calcErrors.length})
          </h2>
          <div className="divide-y divide-danger rounded-xl border border-danger-border bg-danger-bg">
            {calcErrors.map((e) => (
              <div key={e.employeeId} className="flex items-start gap-3 px-4 py-3">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-danger" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-danger-strong">{e.employeeName}</p>
                  <p className="text-xs text-danger">{e.error}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Payslip drawer */}
      {drawerEmployeeId && (
        <PayslipDrawer
          t={t}
          runId={id}
          employeeId={drawerEmployeeId}
          onClose={() => setDrawerEmployeeId(null)}
        />
      )}

      {/* Release confirm dialog */}
      {showRelease && (
        <ConfirmDialog
          title={t('confirmRelease')}
          body={
            <div className="space-y-3">
              <div className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-neutral-50 text-sm">
                <div className="flex justify-between px-3 py-2">
                  <span className="text-neutral-600">{t('totalGross')}</span>
                  <span className="font-semibold">{fmtNum(totalGross, currency)}</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-neutral-600">{t('totalDeductions')}</span>
                  <span className="font-semibold">{fmtNum(totalDeductions, currency)}</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-neutral-600">{t('totalNet')}</span>
                  <span className="font-semibold">{fmtNum(totalNet, currency)}</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-neutral-600">Payslips</span>
                  <span className="font-semibold">{payslips.length}</span>
                </div>
              </div>
              <p className="rounded-lg border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber">
                After release, formulas can't be re-applied to this run. Re-calculation is disabled.
              </p>
            </div>
          }
          confirmLabel={t('release')}
          onConfirm={doRelease}
          onCancel={() => setShowRelease(false)}
          busy={busy}
        />
      )}

      {/* Post confirm dialog */}
      {showPost && (
        <ConfirmDialog
          title={t('confirmPost')}
          body={
            <p className="text-sm text-neutral-600">
              Marks the run as posted. You should have already exported the bank file.
            </p>
          }
          confirmLabel={t('postRun')}
          onConfirm={doPost}
          onCancel={() => setShowPost(false)}
          busy={busy}
        />
      )}
    </div>
  );
}

// ─── Small helpers ────────────────────────────────────────────────────────────

function TotalsCell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-sm font-bold text-green-700">{value}</p>
    </div>
  );
}

// ─── Payslip drawer ───────────────────────────────────────────────────────────

function PayslipDrawer({
  t,
  runId,
  employeeId,
  onClose,
}: {
  t: T;
  runId: string;
  employeeId: string;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ['admin', 'payroll', 'runs', runId, 'payslips', employeeId],
    queryFn: () =>
      apiFetch<PayslipDetailResponse>(`/payroll/admin/runs/${runId}/payslips/${employeeId}`),
  });

  const { payslip, lines } = q.data ?? {};

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative z-10 flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-xl">
        {/* Drawer header */}
        <div className="sticky top-0 flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-green-700">{payslip?.employeeName ?? '…'}</h2>
            {payslip && <p className="text-xs text-neutral-400">{payslip.currency}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1 hover:bg-neutral-100">
            <X size={18} />
          </button>
        </div>

        {q.isLoading && <p className="p-5 text-sm text-neutral-500">{t('loading')}</p>}
        {q.error && <p className="p-5 text-xs text-danger">{getUserMessage(q.error, t)}</p>}

        {/* Totals summary */}
        {payslip && (
          <div className="border-b border-neutral-100 bg-neutral-50 px-5 py-3">
            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-neutral-500">
                <span>{t('totalGross')}</span>
                <span className="font-semibold text-neutral-700">
                  {fmtNum(payslip.gross, payslip.currency)}
                </span>
              </div>
              <div className="flex justify-between text-neutral-500">
                <span>{t('totalDeductions')}</span>
                <span className="font-semibold text-neutral-700">
                  {fmtNum(payslip.totalDeductions, payslip.currency)}
                </span>
              </div>
              <div className="flex justify-between text-neutral-500">
                <span>{t('totalEmployerCost')}</span>
                <span className="font-semibold text-neutral-700">
                  {fmtNum(payslip.totalEmployerCost, payslip.currency)}
                </span>
              </div>
              <div className="flex justify-between border-t border-neutral-200 pt-1">
                <span className="font-semibold text-green-700">{t('totalNet')}</span>
                <span className="font-bold text-green-700">
                  {fmtNum(payslip.netPay, payslip.currency)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Lines */}
        {lines && lines.length > 0 && (
          <div className="flex-1 divide-y divide-neutral-100">
            {[...lines]
              .sort((a, b) => a.displayOrder - b.displayOrder)
              .map((line) => (
                <LineRow key={line.id} line={line} />
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Payslip line with collapsible formula snapshot ───────────────────────────

function LineRow({ line }: { line: PayslipLine }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="px-5 py-3">
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-neutral-800">{line.componentCode}</p>
          <p className="text-[10px] uppercase tracking-wide text-neutral-400">{line.kind}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-green-700">{fmtNum(line.amount)}</span>
          <button
            onClick={() => setExpanded((v) => !v)}
            title="View formula"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        </div>
      </div>
      {expanded && (
        <div className="mt-2 space-y-2">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              Formula snapshot
            </p>
            <pre className="overflow-x-auto rounded-lg bg-neutral-50 p-2 text-[10px] leading-relaxed text-neutral-600">
              {JSON.stringify(line.formulaSnapshot, null, 2)}
            </pre>
          </div>
          {line.inputsSnapshot && Object.keys(line.inputsSnapshot).length > 0 && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Inputs
              </p>
              <pre className="overflow-x-auto rounded-lg bg-neutral-50 p-2 text-[10px] leading-relaxed text-neutral-600">
                {JSON.stringify(line.inputsSnapshot, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Confirm dialog ───────────────────────────────────────────────────────────

function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
}: {
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl">
        <h2 className="mb-4 text-base font-bold text-green-700">{title}</h2>
        <div className="mb-5">{body}</div>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
          >
            {busy ? 'Processing…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Working-days preview & override ─────────────────────────────────────────

function WorkingDaysPanel({
  t,
  rows,
  loading,
  busy,
  onRefresh,
  onSetDays,
}: {
  t: T;
  rows: WorkingDaysRow[];
  loading: boolean;
  busy: boolean;
  onRefresh: () => void | Promise<void>;
  onSetDays: (employeeId: string, workingDays: number) => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftDays, setDraftDays] = useState('');

  const begin = (r: WorkingDaysRow) => {
    setEditingId(r.employeeId);
    setDraftDays(String(r.workingDays));
  };
  const commit = async () => {
    if (editingId == null) return;
    const n = Number(draftDays);
    if (Number.isNaN(n)) {
      setEditingId(null);
      return;
    }
    await onSetDays(editingId, n);
    setEditingId(null);
  };

  return (
    <section className="rounded-xl border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-green-700">{t('workingDaysPanelTitle')}</h2>
          <p className="text-[11px] text-neutral-500">{t('workingDaysPanelHint')}</p>
        </div>
        <button
          onClick={onRefresh}
          disabled={busy}
          className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-semibold hover:bg-neutral-50 disabled:opacity-40"
        >
          {rows.length === 0 ? t('loadPreview') : t('refreshPreview')}
        </button>
      </div>

      {loading && <p className="px-4 py-4 text-xs text-neutral-500">{t('loading')}</p>}

      {!loading && rows.length === 0 && (
        <p className="px-4 py-6 text-center text-xs text-neutral-500">
          {t('workingDaysEmptyHint')}
        </p>
      )}

      {rows.length > 0 && (
        <div className="divide-y divide-neutral-100">
          <div className="grid grid-cols-12 gap-2 px-4 py-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            <span className="col-span-6">{t('employee')}</span>
            <span className="col-span-2 text-right">{t('standard')}</span>
            <span className="col-span-2 text-right">{t('workingDays')}</span>
            <span className="col-span-2 text-right">{t('factor')}</span>
          </div>
          {rows.map((r) => {
            const factor = r.standardWorkingDays > 0 ? r.workingDays / r.standardWorkingDays : 1;
            const isEditing = editingId === r.employeeId;
            return (
              <div
                key={r.employeeId}
                className="grid grid-cols-12 items-center gap-2 px-4 py-2 text-sm"
              >
                <span className="col-span-6 truncate">
                  {r.employeeName}
                  {r.overridden && (
                    <span className="ms-2 rounded-full bg-amber-bg px-1.5 py-0.5 text-[9px] font-semibold uppercase text-amber">
                      {t('override')}
                    </span>
                  )}
                </span>
                <span className="col-span-2 text-right text-neutral-500">
                  {r.standardWorkingDays}
                </span>
                <span className="col-span-2 flex items-center justify-end gap-1">
                  {isEditing ? (
                    <>
                      <input
                        autoFocus
                        type="number"
                        step="0.5"
                        min={0}
                        max={r.standardWorkingDays + 5}
                        value={draftDays}
                        onChange={(e) => setDraftDays(e.target.value)}
                        onBlur={commit}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commit();
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        className="h-7 w-20 rounded-md border border-neutral-200 px-2 text-right text-xs"
                      />
                    </>
                  ) : (
                    <button
                      onClick={() => begin(r)}
                      className="rounded-md px-2 py-0.5 hover:bg-neutral-100"
                    >
                      {r.workingDays}
                    </button>
                  )}
                </span>
                <span className="col-span-2 text-right text-xs text-neutral-500">
                  {factor.toFixed(2)}×
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ─── Adjustments (one-off bonuses / deductions) ─────────────────────────────

function AdjustmentsPanel({
  t,
  runId,
  adjustments,
  previewRows,
  onChanged,
  onRemove,
}: {
  t: T;
  runId: string;
  adjustments: AdjustmentRow[];
  previewRows: WorkingDaysRow[];
  onChanged: () => void | Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<'earning' | 'deduction'>('earning');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Group by label so the same "Annual bonus 2026" rows appear together.
  const byLabel = useMemo(() => {
    const map = new Map<string, AdjustmentRow[]>();
    for (const adj of adjustments) {
      const list = map.get(adj.label) ?? [];
      list.push(adj);
      map.set(adj.label, list);
    }
    return [...map.entries()];
  }, [adjustments]);

  const reset = () => {
    setAdding(false);
    setEmployeeId('');
    setLabel('');
    setKind('earning');
    setAmount('');
    setNote('');
    setError(null);
  };

  const submit = async () => {
    if (!employeeId || !label || !amount) {
      setError('Employee, label, and amount are required');
      return;
    }
    const amt = Number(amount);
    if (!(amt > 0)) {
      setError('Amount must be greater than 0');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/payroll/admin/runs/${runId}/adjustments`, {
        method: 'POST',
        body: JSON.stringify({ employeeId, label, kind, amount: amt, note: note || null }),
      });
      await onChanged();
      reset();
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-green-700">{t('adjustmentsPanelTitle')}</h2>
          <p className="text-[11px] text-neutral-500">{t('adjustmentsPanelHint')}</p>
        </div>
        {!adding && (
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-800"
          >
            <Plus size={12} /> {t('addAdjustment')}
          </button>
        )}
      </div>

      {adding && (
        <div className="space-y-3 border-b border-neutral-100 bg-neutral-50 px-4 py-3">
          <div className="grid grid-cols-2 gap-2">
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs"
            >
              <option value="">— {t('selectEmployee')} —</option>
              {previewRows.map((r) => (
                <option key={r.employeeId} value={r.employeeId}>
                  {r.employeeName}
                </option>
              ))}
            </select>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as 'earning' | 'deduction')}
              className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs"
            >
              <option value="earning">{t('earning')}</option>
              <option value="deduction">{t('deduction')}</option>
            </select>
          </div>
          <input
            placeholder={t('adjustmentLabelPlaceholder')}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="h-8 w-full rounded-md border border-neutral-200 bg-white px-2 text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              step="0.01"
              min="0.01"
              placeholder={t('amount')}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs"
            />
            <input
              placeholder={t('noteOptional')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs"
            />
          </div>
          {error && <p className="text-[11px] text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              onClick={reset}
              disabled={saving}
              className="rounded-md border border-neutral-200 px-3 py-1 text-xs hover:bg-white disabled:opacity-40"
            >
              {t('cancel')}
            </button>
            <button
              onClick={submit}
              disabled={saving}
              className="rounded-md bg-green-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              {saving ? '…' : t('save')}
            </button>
          </div>
        </div>
      )}

      {byLabel.length === 0 && !adding && (
        <p className="px-4 py-6 text-center text-xs text-neutral-500">
          {t('adjustmentsEmptyHint')}
        </p>
      )}

      {byLabel.map(([groupLabel, items]) => (
        <div key={groupLabel} className="border-b border-neutral-100 last:border-b-0">
          <div className="bg-neutral-50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            {groupLabel}
          </div>
          {items.map((adj) => (
            <div key={adj.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span className="flex-1 truncate">{adj.employeeName}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  adj.kind === 'earning' ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger'
                }`}
              >
                {adj.kind === 'earning' ? '+' : '−'} {adj.kind}
              </span>
              <span className="w-28 text-right font-mono text-xs">
                {new Intl.NumberFormat('en-US').format(adj.amount)}
              </span>
              <button
                onClick={() => void onRemove(adj.id)}
                className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-danger"
                aria-label="Remove"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
