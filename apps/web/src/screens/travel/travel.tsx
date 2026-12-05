import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { BedDouble, ChevronLeft, ChevronRight, Plane, Plus, Trash2, X } from 'lucide-react';
import { StatusBadge } from '@/components/status-badge';
import { WorkflowProgress } from '@/components/workflow-progress';
import { apiFetch, type MeResponse } from '@/lib/api';
import { type ClaimStatus } from '@/lib/data';
import { useT } from '@/providers/ui-prefs';
import { SUPPORTED_CURRENCIES, formatAmount } from '@/lib/currency';
import { getUserMessage } from '@/lib/errors';
import { REIMBURSEMENT_CURRENCIES } from '@/lib/reimbursement-currencies';
import { useDebounce } from '@/lib/use-debounce';
import { ExpenseLinesSection } from '@/components/travel/expense-lines-section';
import { MarkPaidAction } from '@/components/reimbursement/mark-paid-action';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';
import { TRAVEL_BREAKDOWN_CATEGORIES, MANUAL_BREAKDOWN_CATEGORIES } from '@hr/shared';
import { hasRole } from '@/components/app-shell';
import { useAuth } from '@/providers/auth';
import { FinanceQueueTabs, type FinanceQueueTab } from '@/components/finance-queue-tabs';

interface PerDiemRate {
  id: string;
  kind: string;
  amount: number;
  currency: string;
  active: boolean;
}

interface PayoutPreview {
  payoutAmount: number | null;
  payoutCurrency: string;
  rate?: number;
  provider?: string;
}

interface ApiTrip {
  id: string;
  employeeId: string;
  destination: string;
  isInternational: boolean;
  startDate: string;
  endDate: string;
  kmEstimate: number | null;
  currency: string;
  payoutAmount: string | null;
  payoutCurrency: string | null;
  status: ClaimStatus;
  submittedAt: string;
  // Present only on the finance "Awaiting Payment" queue (joined from employees).
  employeeName?: string;
  employeeCode?: string;
}

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

function dateInputValue(iso: string): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  if (!a || !b) return 0;
  const d1 = new Date(a).getTime();
  const d2 = new Date(b).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return 0;
  return Math.max(1, Math.round((d2 - d1) / 86_400_000) + 1);
}

interface PerDiemBreakdown {
  daily: { amount: number; currency: string; days: number; total: number } | null;
  vehicle: { amount: number; currency: string; km: number; total: number } | null;
}

interface EditableBreakdownItem {
  clientId: string;
  category: string;
  description: string;
  itemDate: string;
  amount: string;
  currency: string;
}

interface PersistedBreakdownItem {
  id: string;
  tripId: string;
  category: string;
  description: string | null;
  itemDate: string | null;
  amount: string;
  currency: string;
  position: number;
}

/** Human-readable labels for travel breakdown categories (English). */
const TRAVEL_BREAKDOWN_LABELS: Record<string, string> = {
  per_diem: 'Per Diem',
  personal_vehicle: 'Personal Vehicle',
  transportation: 'Transportation',
  accommodation: 'Accommodation',
  meals: 'Meals',
  communication: 'Communication',
  registration: 'Registration',
  entertainment: 'Entertainment',
  visa: 'Visa',
  insurance: 'Insurance',
  other: 'Other',
};

/**
 * Returns a human-readable label for a travel breakdown category.
 * Falls back to a humanized version of the raw value for legacy DB rows.
 */
function labelForTravelBreakdownCategory(cat: string): string {
  return (
    TRAVEL_BREAKDOWN_LABELS[cat] ?? cat.charAt(0).toUpperCase() + cat.slice(1).replace(/_/g, ' ')
  );
}

function perDiemBreakdown(
  rates: PerDiemRate[],
  isIntl: boolean,
  startDate: string,
  endDate: string,
  km: number,
): PerDiemBreakdown {
  const dailyKind = isIntl ? 'international_daily' : 'domestic_daily';
  const dailyRate = rates.find((r) => r.active && r.kind === dailyKind);
  const vehicleRate = rates.find((r) => r.active && r.kind === 'vehicle_km');
  const days = daysBetween(startDate, endDate);
  return {
    daily: dailyRate
      ? {
          amount: dailyRate.amount,
          currency: dailyRate.currency,
          days,
          total: days * dailyRate.amount,
        }
      : null,
    vehicle:
      vehicleRate && km > 0
        ? {
            amount: vehicleRate.amount,
            currency: vehicleRate.currency,
            km,
            total: km * vehicleRate.amount,
          }
        : null,
  };
}

export function TravelList() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isFinance = !!user && hasRole(user.role, user.extraRoles, 'finance', 'system_admin');
  const [tab, setTab] = useState<FinanceQueueTab>('mine');
  const activeTab: FinanceQueueTab = isFinance ? tab : 'mine';
  const isAwaitingTab = activeTab === 'awaiting';

  const mineQ = useQuery({
    queryKey: ['travel', 'mine'],
    queryFn: () => apiFetch<{ trips: ApiTrip[] }>('/travel'),
    enabled: activeTab === 'mine',
  });
  const awaitingQ = useQuery({
    queryKey: ['travel', 'awaiting'],
    queryFn: () => apiFetch<{ trips: ApiTrip[] }>('/travel/queue/awaiting-payment'),
    enabled: isFinance && isAwaitingTab,
  });
  const ratesQ = useQuery({
    queryKey: ['admin', 'perDiemRates'],
    queryFn: () => apiFetch<{ rates: PerDiemRate[] }>('/lookups/per-diem-rates'),
  });
  const rates = ratesQ.data?.rates ?? [];
  const cancelMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/travel/${id}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['travel'] });
    },
  });

  const activeQuery = isAwaitingTab ? awaitingQ : mineQ;
  const { isLoading, error } = activeQuery;
  const trips = activeQuery.data?.trips ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('travel')}</h1>
        <button
          onClick={() => navigate({ to: '/travel/new' })}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
        >
          <Plus size={16} /> {t('newTrip')}
        </button>
      </div>

      {isFinance && <FinanceQueueTabs activeTab={activeTab} onSelect={setTab} />}

      {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(error, t)}
        </p>
      )}

      {!isLoading && trips.length === 0 && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
          <p className="text-sm text-neutral-500">
            {isAwaitingTab ? t('noAwaitingPayment') : t('noTrips')}
          </p>
          {!isAwaitingTab && (
            <button
              onClick={() => navigate({ to: '/travel/new' })}
              className="mt-3 text-sm font-semibold text-info hover:underline"
            >
              {t('newTrip')}
            </button>
          )}
        </div>
      )}

      {trips.length > 0 && (
        <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
          {trips.map((tr) => {
            const breakdown = perDiemBreakdown(
              rates,
              tr.isInternational,
              tr.startDate,
              tr.endDate,
              tr.kmEstimate ?? 0,
            );
            const dailyTotal = breakdown.daily
              ? formatAmount(breakdown.daily.total, breakdown.daily.currency)
              : null;
            const vehicleTotal = breakdown.vehicle
              ? formatAmount(breakdown.vehicle.total, breakdown.vehicle.currency)
              : null;
            return (
              <div key={tr.id} className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50">
                <div
                  aria-hidden
                  className="flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-100 text-neutral-700"
                >
                  <Plane size={18} />
                </div>
                <button
                  type="button"
                  onClick={() => navigate({ to: '/travel/$id', params: { id: tr.id } })}
                  className="flex min-w-0 flex-1 flex-col text-left focus:outline-none focus-visible:underline"
                  aria-label={`${tr.destination} ${fmtDate(tr.startDate, dateFormat)} ${fmtDate(tr.endDate, dateFormat)}`}
                >
                  <p className="truncate text-sm font-semibold text-green-700">{tr.destination}</p>
                  <p className="mt-1 truncate text-xs text-neutral-500">
                    {isAwaitingTab && `${tr.employeeName ?? tr.employeeCode ?? '—'} · `}
                    {fmtDate(tr.startDate, dateFormat)} → {fmtDate(tr.endDate, dateFormat)} ·{' '}
                    {tr.isInternational ? t('international') : t('domestic')} · {tr.currency}
                  </p>
                </button>
                <div className="flex items-center gap-2">
                  <p className="shrink-0 whitespace-nowrap text-sm font-bold text-green-700">
                    {dailyTotal ?? '—'}
                    {vehicleTotal && ` + ${vehicleTotal}`}
                  </p>
                  <StatusBadge status={tr.status} t={t} />
                  {tr.status === 'pending' && (
                    <button
                      type="button"
                      disabled={cancelMutation.isPending}
                      onClick={() => {
                        if (!confirm(t('confirmCancelClaim'))) return;
                        cancelMutation.mutate(tr.id);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-danger-border bg-white px-2 py-1 text-[11px] font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
                      aria-label={t('cancelTrip')}
                    >
                      <X size={12} /> {t('cancel')}
                    </button>
                  )}
                  <ChevronRight size={14} className="text-neutral-300" aria-hidden />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TravelNew() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [destination, setDestination] = useState('');
  const [purpose, setPurpose] = useState('');
  const [isInternational, setIsInternational] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [km, setKm] = useState('');
  const [payoutCurrency, setPayoutCurrency] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const meQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () =>
      apiFetch<{ employee: { defaultPayoutCurrency: string | null }; role: string }>(
        '/employees/me',
      ),
  });
  const effectivePayoutCurrency =
    payoutCurrency || meQ.data?.employee?.defaultPayoutCurrency || 'IDR';

  const ratesQ = useQuery({
    queryKey: ['admin', 'perDiemRates'],
    queryFn: () => apiFetch<{ rates: PerDiemRate[] }>('/lookups/per-diem-rates'),
  });
  const rates = ratesQ.data?.rates ?? [];

  const [breakdownItems, setBreakdownItems] = useState<EditableBreakdownItem[]>([]);
  const hasUserEditedBreakdownRef = useRef(false);

  // FX calculation logic for estimated payout from breakdown items
  const kmNum = Number(km) || 0;
  const breakdown = perDiemBreakdown(rates, isInternational, startDate, endDate, kmNum);
  // Parse breakdown items into numeric amounts and group by currency
  const parsedBreakdownItems = breakdownItems
    .map((item) => ({
      ...item,
      amountNum: Number(item.amount) || 0,
    }))
    .filter((item) => item.amountNum > 0);

  // Group items by currency for FX conversion
  const itemsByCurrency = parsedBreakdownItems.reduce<
    Record<string, { amount: number; items: typeof parsedBreakdownItems }>
  >((acc, item) => {
    const curr = item.currency || 'IDR';
    if (!acc[curr]) {
      acc[curr] = { amount: 0, items: [] };
    }
    acc[curr].amount += item.amountNum;
    acc[curr].items.push(item);
    return acc;
  }, {});

  const currencies = Object.keys(itemsByCurrency);
  const currenciesNeedingConversion = currencies.filter((c) => c !== effectivePayoutCurrency);
  const debouncedPayoutCurrency = useDebounce(effectivePayoutCurrency);
  const debouncedItemsByCurrency = useDebounce(itemsByCurrency);

  const conversionQueries = useQueries({
    queries: currenciesNeedingConversion.map((fromCurrency) => ({
      queryKey: [
        'fx',
        'preview-payout',
        'travel',
        debouncedItemsByCurrency[fromCurrency]?.amount ?? 0,
        fromCurrency,
        debouncedPayoutCurrency,
      ],
      queryFn: () =>
        apiFetch<PayoutPreview>('/travel/fx/preview-payout', {
          method: 'POST',
          body: JSON.stringify({
            originalAmount: debouncedItemsByCurrency[fromCurrency]?.amount ?? 0,
            originalCurrency: fromCurrency,
            payoutCurrency: debouncedPayoutCurrency,
          }),
        }),
      enabled:
        (debouncedItemsByCurrency[fromCurrency]?.amount ?? 0) > 0 &&
        fromCurrency !== debouncedPayoutCurrency,
      staleTime: 5 * 60 * 1000,
    })),
  });

  const conversionByCurrency = new Map(
    currenciesNeedingConversion.map((fromCurrency, index) => [
      fromCurrency,
      conversionQueries[index],
    ]),
  );
  const isPreviewLoading = conversionQueries.some((q) => q.isLoading);
  const isPreviewUnavailable = conversionQueries.some((q) => q.isError);
  const autoBreakdownItems = breakdownItems.filter((item) => item.clientId.startsWith('seed-'));
  const manualBreakdownItems = breakdownItems.filter((item) => !item.clientId.startsWith('seed-'));
  const hasAutoEstimate = autoBreakdownItems.some((item) => Number(item.amount) > 0);

  let estimatedPayoutAmount: number | null = null;
  if (parsedBreakdownItems.length > 0 && !isPreviewLoading && !isPreviewUnavailable) {
    estimatedPayoutAmount = Object.entries(itemsByCurrency).reduce((sum, [itemCurrency, data]) => {
      if (itemCurrency === effectivePayoutCurrency) return sum + data.amount;
      const convertedAmount = conversionByCurrency.get(itemCurrency)?.data?.payoutAmount;
      return convertedAmount == null ? sum : sum + convertedAmount;
    }, 0);
  }

  // Auto-seed the breakdown from per-diem + vehicle rates whenever the inputs
  // that drive the estimate change — but stop once the user has manually
  // edited the list, so we never overwrite their work. `t` is intentionally
  // omitted from deps: providers may return a new function each render and
  // would cause a re-seed loop. Labels are user-editable anyway. We keep a
  // ref to the latest `t` and sync it in a layout effect (not during render).
  const tRef = useRef(t);
  useLayoutEffect(() => {
    tRef.current = t;
  });
  useEffect(() => {
    if (hasUserEditedBreakdownRef.current) return;
    const seeded: EditableBreakdownItem[] = [];
    const seedDate = startDate || endDate || '';
    const tt = tRef.current;
    if (breakdown.daily) {
      seeded.push({
        clientId: 'seed-per-diem',
        category: 'per_diem',
        description: isInternational ? tt('international') : tt('domestic'),
        itemDate: seedDate,
        amount: String(breakdown.daily.total),
        currency: breakdown.daily.currency,
      });
    }
    if (breakdown.vehicle) {
      seeded.push({
        clientId: 'seed-vehicle',
        category: 'personal_vehicle',
        description: `${breakdown.vehicle.km} ${tt('km')} × ${formatAmount(
          breakdown.vehicle.amount,
          breakdown.vehicle.currency,
        )}`,
        itemDate: seedDate,
        amount: String(breakdown.vehicle.total),
        currency: breakdown.vehicle.currency,
      });
    }
    setBreakdownItems(seeded);
    // We depend on the primitive fields of breakdown.daily / breakdown.vehicle
    // (which are stable across renders) instead of the parent objects (which
    // are recomputed each render) to avoid an infinite re-seed loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    breakdown.daily?.total,
    breakdown.daily?.currency,
    breakdown.vehicle?.total,
    breakdown.vehicle?.currency,
    breakdown.vehicle?.km,
    isInternational,
    startDate,
    endDate,
  ]);

  const markBreakdownEdited = () => {
    hasUserEditedBreakdownRef.current = true;
  };

  const addBreakdownItem = () => {
    markBreakdownEdited();
    setBreakdownItems((prev) => [
      ...prev,
      {
        clientId: `row-${Date.now()}-${prev.length}`,
        category: 'transportation',
        description: '',
        itemDate: '',
        amount: '',
        currency: 'IDR',
      },
    ]);
  };

  const updateBreakdownItem = (
    clientId: string,
    field: keyof EditableBreakdownItem,
    value: string,
  ) => {
    markBreakdownEdited();
    setBreakdownItems((prev) =>
      prev.map((item) => (item.clientId === clientId ? { ...item, [field]: value } : item)),
    );
  };

  const removeBreakdownItem = (clientId: string) => {
    markBreakdownEdited();
    setBreakdownItems((prev) => prev.filter((item) => item.clientId !== clientId));
  };

  const create = useMutation({
    mutationFn: (body: {
      destination: string;
      isInternational: boolean;
      startDate: string;
      endDate: string;
      kmEstimate?: number;
      payoutCurrency?: string;
      purpose?: string;
      breakdownItems?: Array<{
        category: string;
        description?: string;
        itemDate?: string;
        amount: number;
        currency: string;
      }>;
    }) => apiFetch('/travel', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['travel'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      navigate({ to: '/travel' });
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSubmitFailed'))),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!destination || !startDate || !endDate) {
      setError('Destination and dates are required');
      return;
    }
    const payloadItems: Array<{
      category: string;
      description?: string;
      itemDate?: string;
      amount: number;
      currency: string;
    }> = [];
    for (const item of breakdownItems) {
      const trimmedCategory = item.category.trim();
      const amountNum = Number(item.amount);
      if (!trimmedCategory && !item.amount) continue; // skip blank rows
      if (!trimmedCategory) {
        setError(t('breakdownItemCategoryRequired'));
        return;
      }
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        setError(t('breakdownItemAmountInvalid'));
        return;
      }
      payloadItems.push({
        category: trimmedCategory,
        description: item.description.trim() || undefined,
        itemDate: item.itemDate || undefined,
        amount: amountNum,
        currency: item.currency,
      });
    }
    create.mutate({
      destination,
      isInternational,
      startDate,
      endDate,
      kmEstimate: kmNum || undefined,
      payoutCurrency: effectivePayoutCurrency,
      purpose: purpose || undefined,
      breakdownItems: payloadItems.length > 0 ? payloadItems : undefined,
    });
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/travel' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('newTrip')}</h1>
      </div>

      <form
        onSubmit={onSubmit}
        className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5"
      >
        <FieldLabel label={t('destination')}>
          <input
            required
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="Hanoi, Jakarta, …"
            className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </FieldLabel>

        <div className="grid gap-3 sm:grid-cols-2">
          <FieldLabel label={t('startDate')}>
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </FieldLabel>
          <FieldLabel label={t('endDate')}>
            <input
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            />
          </FieldLabel>
        </div>

        <FieldLabel label={t('perDiem')}>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setIsInternational(false)}
              className={[
                'flex-1 rounded-lg border px-3 py-2 text-sm font-semibold',
                !isInternational
                  ? 'border-green-700 bg-green-700 text-white'
                  : 'border-neutral-200 bg-white text-neutral-600',
              ].join(' ')}
            >
              {t('domestic')}
            </button>
            <button
              type="button"
              onClick={() => setIsInternational(true)}
              className={[
                'flex-1 rounded-lg border px-3 py-2 text-sm font-semibold',
                isInternational
                  ? 'border-green-700 bg-green-700 text-white'
                  : 'border-neutral-200 bg-white text-neutral-600',
              ].join(' ')}
            >
              {t('international')}
            </button>
          </div>
        </FieldLabel>

        <FieldLabel label={`${t('vehicle')} (${t('km')})`}>
          <input
            inputMode="numeric"
            value={km}
            onChange={(e) => setKm(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="0"
            className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </FieldLabel>

        <FieldLabel label={t('payoutCurrency')}>
          <select
            value={effectivePayoutCurrency}
            onChange={(e) => setPayoutCurrency(e.target.value)}
            className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            {REIMBURSEMENT_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </FieldLabel>

        <section className="rounded-xl border border-green-100 bg-green-50/60 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-green-700">
                {t('travelAutoAllowance')}
              </p>
              <p className="mt-1 text-xs text-green-800/80">{t('travelAutoAllowanceHint')}</p>
            </div>
            <p className="shrink-0 text-sm font-bold text-green-800">
              {hasAutoEstimate ? formatBreakdownTotals(autoBreakdownItems) : '—'}
            </p>
          </div>

          <div className="mt-3 space-y-2">
            {breakdown.daily ? (
              <div className="rounded-lg border border-green-100 bg-white px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-neutral-800">{t('perDiem')}</span>
                  <span className="font-bold text-green-700">
                    {formatAmount(breakdown.daily.total, breakdown.daily.currency)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-neutral-500">
                  {breakdown.daily.days} {t('days')} ×{' '}
                  {formatAmount(breakdown.daily.amount, breakdown.daily.currency)}
                </p>
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-green-200 bg-white px-3 py-2 text-xs text-neutral-500">
                {t('travelFillDatesForEstimate')}
              </p>
            )}

            {breakdown.vehicle && (
              <div className="rounded-lg border border-green-100 bg-white px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-neutral-800">{t('vehicle')}</span>
                  <span className="font-bold text-green-700">
                    {formatAmount(breakdown.vehicle.total, breakdown.vehicle.currency)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-neutral-500">
                  {breakdown.vehicle.km} {t('km')} ×{' '}
                  {formatAmount(breakdown.vehicle.amount, breakdown.vehicle.currency)}
                </p>
              </div>
            )}
          </div>
        </section>

        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
            {t('estimatedPayoutAmount')}
          </p>
          <p className="mt-1 text-sm font-bold text-green-700">
            {isPreviewLoading
              ? '…'
              : isPreviewUnavailable
                ? t('previewUnavailable')
                : estimatedPayoutAmount !== null
                  ? formatAmount(estimatedPayoutAmount, effectivePayoutCurrency)
                  : t('travelFillCostsForEstimate')}
          </p>
        </div>

        <FieldLabel label={t('purpose')}>
          <textarea
            rows={2}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder={t('travelPurposePlaceholder')}
            className="w-full resize-none rounded-lg border border-neutral-200 bg-white p-3 text-sm outline-none"
          />
        </FieldLabel>

        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50">
          <div className="flex items-start justify-between gap-2 border-b border-neutral-200 px-4 py-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
                {t('additionalTripCosts')} ({manualBreakdownItems.length}{' '}
                {manualBreakdownItems.length === 1
                  ? t('breakdownItemSingular')
                  : t('breakdownItemPlural')}
                )
              </p>
              <p className="mt-1 text-xs text-neutral-500">{t('additionalTripCostsHint')}</p>
            </div>
            <button
              type="button"
              onClick={addBreakdownItem}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] font-semibold text-neutral-700 hover:border-green-700 hover:text-green-700"
              aria-label={t('addBreakdownItem')}
            >
              <Plus size={12} /> {t('addBreakdownItem')}
            </button>
          </div>
          {manualBreakdownItems.length > 0 ? (
            <ul className="space-y-3 bg-white p-3">
              {manualBreakdownItems.map((item) => (
                <li
                  key={item.clientId}
                  className="rounded-lg border border-neutral-200 bg-neutral-50 p-3"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FieldLabel label={t('breakdownCategory')}>
                      <select
                        aria-label={t('breakdownCategory')}
                        value={item.category}
                        onChange={(e) =>
                          updateBreakdownItem(item.clientId, 'category', e.target.value)
                        }
                        className="h-10 w-full rounded-md border border-neutral-200 bg-white px-2 text-sm outline-none"
                      >
                        {MANUAL_BREAKDOWN_CATEGORIES.map((category) => (
                          <option key={category} value={category}>
                            {labelForTravelBreakdownCategory(category)}
                          </option>
                        ))}
                      </select>
                    </FieldLabel>
                    <FieldLabel label={t('breakdownDate')}>
                      <input
                        aria-label={t('breakdownDate')}
                        type="date"
                        value={item.itemDate}
                        onChange={(e) =>
                          updateBreakdownItem(item.clientId, 'itemDate', e.target.value)
                        }
                        className="h-10 w-full rounded-md border border-neutral-200 bg-white px-2 text-sm outline-none"
                      />
                    </FieldLabel>
                    <FieldLabel label={t('breakdownDescription')}>
                      <input
                        aria-label={t('breakdownDescription')}
                        value={item.description}
                        onChange={(e) =>
                          updateBreakdownItem(item.clientId, 'description', e.target.value)
                        }
                        placeholder={t('breakdownDescription')}
                        className="h-10 w-full rounded-md border border-neutral-200 bg-white px-2 text-sm outline-none"
                      />
                    </FieldLabel>
                    <div className="grid grid-cols-[1fr_5rem_2.5rem] gap-2">
                      <FieldLabel label={t('breakdownAmount')}>
                        <input
                          aria-label={t('breakdownAmount')}
                          inputMode="decimal"
                          value={item.amount}
                          onChange={(e) =>
                            updateBreakdownItem(
                              item.clientId,
                              'amount',
                              e.target.value.replace(/[^0-9.]/g, ''),
                            )
                          }
                          placeholder="0"
                          className="h-10 w-full rounded-md border border-neutral-200 bg-white px-2 text-right text-sm outline-none"
                        />
                      </FieldLabel>
                      <FieldLabel label={t('breakdownCurrency')}>
                        <select
                          aria-label={t('breakdownCurrency')}
                          value={item.currency}
                          onChange={(e) =>
                            updateBreakdownItem(item.clientId, 'currency', e.target.value)
                          }
                          className="h-10 w-full rounded-md border border-neutral-200 bg-white px-1 text-sm outline-none"
                        >
                          {SUPPORTED_CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </FieldLabel>
                      <div className="pt-6">
                        <button
                          type="button"
                          onClick={() => removeBreakdownItem(item.clientId)}
                          aria-label={t('removeBreakdownItem')}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-neutral-200 bg-white text-danger hover:border-danger-border hover:bg-danger-bg"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bg-white px-4 py-3 text-xs text-neutral-500">
              {t('noAdditionalTripCosts')}
            </p>
          )}
        </div>

        {error && (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => navigate({ to: '/travel' })}
            disabled={create.isPending}
            className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold hover:bg-neutral-50"
          >
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={create.isPending}
            className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
          >
            {create.isPending ? t('submitting') : t('submit')}
          </button>
        </div>
      </form>
    </div>
  );
}

function FieldLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
        {label}
      </label>
      {children}
    </div>
  );
}

interface ApiTravelDetailEmployee {
  id: string;
  fullName: string;
  email: string;
  employeeCode: string;
  costCenterId: string | null;
  costCenterName: string | null;
}

interface ApiExpenseLine {
  id: string;
  tripId: string;
  employeeId: string;
  originalAmount: string;
  originalCurrency: string;
  convertedAmount: string;
  convertedCurrency: string;
  exchangeRateId: string | null;
  expenseDate: string;
  vendor: string | null;
  description: string | null;
  lineStatus: string;
  receiptFileId: string | null;
}

interface ApiTravelDetailResponse {
  trip: ApiTrip;
  employee: ApiTravelDetailEmployee | null;
  expenseLines: ApiExpenseLine[];
  breakdownItems: PersistedBreakdownItem[];
}

function formatBreakdownTotals(items: { amount: string; currency: string }[]): string {
  const totals = items.reduce<Record<string, number>>((acc, item) => {
    const currency = item.currency || 'IDR';
    acc[currency] = (acc[currency] ?? 0) + Number(item.amount || 0);
    return acc;
  }, {});
  const parts = Object.entries(totals)
    .filter(([, amount]) => Number.isFinite(amount) && amount > 0)
    .map(([currency, amount]) => formatAmount(amount, currency));
  return parts.length > 0 ? parts.join(' + ') : '—';
}

/** Filter breakdown items by category and format totals per currency. */
function categoryTotals(
  items: PersistedBreakdownItem[],
  categories: string[],
): { currency: string; amount: number }[] {
  const filtered = items.filter((i) => categories.includes(i.category));
  const totals = filtered.reduce<Record<string, number>>((acc, item) => {
    const currency = item.currency || 'IDR';
    acc[currency] = (acc[currency] ?? 0) + Number(item.amount || 0);
    return acc;
  }, {});
  return Object.entries(totals)
    .filter(([, amount]) => Number.isFinite(amount) && amount > 0)
    .map(([currency, amount]) => ({ currency, amount }));
}

/** Format a list of {currency, amount} pairs as a human-readable string. */
function formatCategoryTotals(pairs: { currency: string; amount: number }[]): string {
  if (pairs.length === 0) return '—';
  return pairs.map(({ currency, amount }) => formatAmount(amount, currency)).join(' + ');
}

export function TravelDetail() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { id?: string };
  const tripId = params.id ?? '';

  // Edit form state (only used for rejected trips owned by current user)
  const [isEditing, setIsEditing] = useState(false);
  const [editDestination, setEditDestination] = useState('');
  const [editIsInternational, setEditIsInternational] = useState(false);
  const [editStartDate, setEditStartDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [editKm, setEditKm] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const detailQ = useQuery({
    queryKey: ['travel', tripId],
    queryFn: () => apiFetch<ApiTravelDetailResponse>(`/travel/${tripId}`),
    enabled: !!tripId,
  });

  const meQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<MeResponse>('/employees/me'),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/travel/${tripId}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['travel'] });
    },
  });

  const editMutation = useMutation({
    mutationFn: (body: {
      destination?: string;
      isInternational?: boolean;
      startDate?: string;
      endDate?: string;
      kmEstimate?: number;
    }) => apiFetch(`/travel/${tripId}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => {
      setIsEditing(false);
      setEditError(null);
      void qc.invalidateQueries({ queryKey: ['travel', tripId] });
    },
    onError: (e) => setEditError(getUserMessage(e, t, t('errorSubmitFailed'))),
  });

  const reRequestMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/travel/${tripId}/re-request`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['travel'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
    },
  });

  const markPaidMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/travel/${tripId}/mark-paid`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['travel'] });
    },
  });

  const trip = detailQ.data?.trip;
  const employee = detailQ.data?.employee;
  const expenseLines = detailQ.data?.expenseLines ?? [];
  const breakdownItems = detailQ.data?.breakdownItems ?? [];
  const me = meQ.data;
  const isOwner = !!trip && !!me && me.employee.id === trip.employeeId;
  const canCancel =
    !!trip &&
    trip.status === 'pending' &&
    !!me &&
    (isOwner || hasRole(me.role, me.extraRoles, 'hr', 'system_admin'));
  const canReRequest = !!trip && trip.status === 'rejected' && isOwner;
  const canMarkPaid =
    !!trip &&
    trip.status === 'pending_settlement' &&
    !!me &&
    (me.role === 'finance' || me.role === 'system_admin');

  const startEditMode = () => {
    if (!trip) return;
    setEditDestination(trip.destination);
    setEditIsInternational(trip.isInternational);
    setEditStartDate(dateInputValue(trip.startDate));
    setEditEndDate(dateInputValue(trip.endDate));
    setEditKm(trip.kmEstimate != null ? String(trip.kmEstimate) : '');
    setEditError(null);
    setIsEditing(true);
  };

  const onEditSubmit = (e: FormEvent) => {
    e.preventDefault();
    setEditError(null);
    if (!editDestination || !editStartDate || !editEndDate) {
      setEditError('Destination and dates are required');
      return;
    }
    editMutation.mutate({
      destination: editDestination,
      isInternational: editIsInternational,
      startDate: editStartDate,
      endDate: editEndDate,
      kmEstimate: Number(editKm) || undefined,
    });
  };

  if (!tripId) {
    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {t('notFound')}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/travel' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <p className="font-mono text-xs text-neutral-500">{tripId.slice(0, 8)}</p>
          <h1 className="text-lg font-bold tracking-tight text-green-700">
            {trip?.destination ?? t('travel')}
          </h1>
        </div>
        {trip && <StatusBadge status={trip.status} t={t} />}
      </div>

      {detailQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {detailQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(detailQ.error, t)}
        </p>
      )}

      {trip && (
        <>
          {isEditing && canReRequest ? (
            <form
              onSubmit={onEditSubmit}
              className="space-y-4 rounded-xl border border-amber-border bg-amber-bg p-5"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-amber">
                {t('editRejectedTrip')}
              </p>
              <FieldLabel label={t('destination')}>
                <input
                  required
                  value={editDestination}
                  onChange={(e) => setEditDestination(e.target.value)}
                  className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                />
              </FieldLabel>
              <div className="grid gap-3 sm:grid-cols-2">
                <FieldLabel label={t('startDate')}>
                  <input
                    type="date"
                    required
                    value={editStartDate}
                    onChange={(e) => setEditStartDate(e.target.value)}
                    className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                  />
                </FieldLabel>
                <FieldLabel label={t('endDate')}>
                  <input
                    type="date"
                    required
                    value={editEndDate}
                    onChange={(e) => setEditEndDate(e.target.value)}
                    className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                  />
                </FieldLabel>
              </div>
              <FieldLabel label={t('perDiem')}>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditIsInternational(false)}
                    className={[
                      'flex-1 rounded-lg border px-3 py-2 text-sm font-semibold',
                      !editIsInternational
                        ? 'border-green-700 bg-green-700 text-white'
                        : 'border-neutral-200 bg-white text-neutral-600',
                    ].join(' ')}
                  >
                    {t('domestic')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditIsInternational(true)}
                    className={[
                      'flex-1 rounded-lg border px-3 py-2 text-sm font-semibold',
                      editIsInternational
                        ? 'border-green-700 bg-green-700 text-white'
                        : 'border-neutral-200 bg-white text-neutral-600',
                    ].join(' ')}
                  >
                    {t('international')}
                  </button>
                </div>
              </FieldLabel>
              <FieldLabel label={`${t('vehicle')} (${t('km')})`}>
                <input
                  inputMode="numeric"
                  value={editKm}
                  onChange={(e) => setEditKm(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="0"
                  className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
                />
              </FieldLabel>{' '}
              {editError && (
                <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                  {editError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  disabled={editMutation.isPending}
                  className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold hover:bg-neutral-50"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={editMutation.isPending}
                  className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
                >
                  {editMutation.isPending ? t('submitting') : t('saveChanges')}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-0 rounded-xl border border-neutral-200 bg-white p-2">
              {employee && (
                <TripRow
                  label={t('submittedBy')}
                  value={`${employee.fullName} (${employee.employeeCode})`}
                />
              )}
              {employee?.costCenterName && (
                <TripRow label={t('costCenter')} value={employee.costCenterName} />
              )}
              <TripRow
                label={t('destination')}
                value={`${trip.destination} · ${trip.isInternational ? t('international') : t('domestic')}`}
              />
              <TripRow label={t('startDate')} value={fmtDate(trip.startDate, dateFormat)} />
              <TripRow label={t('endDate')} value={fmtDate(trip.endDate, dateFormat)} />
              <TripRow
                label={`${t('vehicle')} (${t('km')})`}
                value={trip.kmEstimate != null ? String(trip.kmEstimate) : '—'}
              />
              <TripRow label={t('payoutAmount')} value={formatBreakdownTotals(breakdownItems)} />
              <TripRow label={t('submittedOn')} value={fmtDate(trip.submittedAt, dateFormat)} />
            </div>
          )}

          <WorkflowProgress requestType="travel" subjectId={tripId} />

          {/* Cost Summary Tabs: Per Diem / Accommodation / Flight Ticket */}
          {breakdownItems.length > 0 &&
            (() => {
              const perDiemTotals = categoryTotals(breakdownItems, [
                'per_diem',
                'personal_vehicle',
              ]);
              const accommodationTotals = categoryTotals(breakdownItems, ['accommodation']);
              const flightTotals = categoryTotals(breakdownItems, ['transportation']);
              // Grand total: sum all items (all currencies), displayed per currency
              const grandTotals = categoryTotals(breakdownItems, [
                'per_diem',
                'personal_vehicle',
                'accommodation',
                'transportation',
                'meals',
                'communication',
                'registration',
                'entertainment',
                'visa',
                'insurance',
                'other',
              ]);
              return (
                <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
                  <header className="border-b border-neutral-200 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
                      {t('estimatedCostSummary')}
                    </p>
                  </header>
                  <div className="grid grid-cols-3 divide-x divide-neutral-100 border-b border-neutral-100">
                    {/* Per Diem */}
                    <div className="flex flex-col items-center gap-1 px-3 py-4 text-center">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                        {t('perDiem')}
                      </span>
                      <span className="text-sm font-bold text-green-700">
                        {formatCategoryTotals(perDiemTotals)}
                      </span>
                    </div>
                    {/* Accommodation */}
                    <div className="flex flex-col items-center gap-1 px-3 py-4 text-center">
                      <BedDouble size={14} className="text-info" />
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                        {t('accommodation')}
                      </span>
                      <span className="text-sm font-bold text-info">
                        {formatCategoryTotals(accommodationTotals)}
                      </span>
                    </div>
                    {/* Flight Ticket */}
                    <div className="flex flex-col items-center gap-1 px-3 py-4 text-center">
                      <Plane size={14} className="text-info" />
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                        {t('flightTicket')}
                      </span>
                      <span className="text-sm font-bold text-info">
                        {formatCategoryTotals(flightTotals)}
                      </span>
                    </div>
                  </div>
                  {/* Grand Total row */}
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
                      {t('grandTotal')}
                    </span>
                    <span className="text-sm font-bold text-neutral-900">
                      {formatCategoryTotals(grandTotals)}
                    </span>
                  </div>
                </section>
              );
            })()}

          {breakdownItems.length > 0 && (
            <section
              data-testid="trip-breakdown-items"
              className="overflow-hidden rounded-xl border border-neutral-200 bg-white"
            >
              <header className="border-b border-neutral-200 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
                  {t('itemizedBreakdown')} ({breakdownItems.length})
                </p>
              </header>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-neutral-100 text-left text-xs">
                  <thead className="bg-neutral-50 text-neutral-500">
                    <tr>
                      <th className="px-4 py-2 font-semibold uppercase tracking-wide">
                        {t('breakdownCategory')}
                      </th>
                      <th className="px-4 py-2 font-semibold uppercase tracking-wide">
                        {t('breakdownDescription')}
                      </th>
                      <th className="px-4 py-2 font-semibold uppercase tracking-wide">
                        {t('breakdownDate')}
                      </th>
                      <th className="px-4 py-2 text-right font-semibold uppercase tracking-wide">
                        {t('breakdownAmount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-neutral-700">
                    {breakdownItems.map((item) => (
                      <tr key={item.id}>
                        <td className="whitespace-nowrap px-4 py-3 font-semibold">
                          {labelForTravelBreakdownCategory(item.category)}
                        </td>
                        <td className="px-4 py-3">{item.description ?? '—'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                          {item.itemDate ? fmtDate(item.itemDate, dateFormat) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-bold text-green-700">
                          {formatAmount(Number(item.amount), item.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {trip && (
            <ExpenseLinesSection
              tripId={tripId}
              tripStatus={trip.status}
              tripEndDate={trip.endDate}
              lines={expenseLines}
              userRole={me?.role ?? 'employee'}
              isOwner={isOwner}
            />
          )}

          {canMarkPaid && <MarkPaidAction markPaidMutation={markPaidMutation} />}

          {(canCancel || canReRequest) && !isEditing && (
            <div className="flex justify-end gap-2">
              {canReRequest && (
                <>
                  <button
                    type="button"
                    onClick={startEditMode}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber bg-amber-bg px-4 py-2 text-sm font-semibold text-amber hover:bg-amber-bg"
                  >
                    {t('editTrip')}
                  </button>
                  <button
                    type="button"
                    disabled={reRequestMutation.isPending}
                    onClick={() => {
                      if (!confirm(t('confirmReRequest'))) return;
                      reRequestMutation.mutate();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
                  >
                    {reRequestMutation.isPending ? '…' : t('reRequest')}
                  </button>
                </>
              )}
              {canCancel && (
                <button
                  disabled={cancelMutation.isPending}
                  onClick={() => {
                    if (!confirm(t('confirmCancelClaim'))) return;
                    cancelMutation.mutate();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
                >
                  {cancelMutation.isPending ? '…' : t('cancelTrip')}
                </button>
              )}
            </div>
          )}
          {cancelMutation.error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {getUserMessage(cancelMutation.error, t)}
            </p>
          )}
          {reRequestMutation.error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {getUserMessage(reRequestMutation.error, t)}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function TripRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-neutral-100 px-3 py-2.5 last:border-b-0">
      <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      <span className="min-w-0 break-words text-right text-sm font-medium text-neutral-900">
        {value}
      </span>
    </div>
  );
}
