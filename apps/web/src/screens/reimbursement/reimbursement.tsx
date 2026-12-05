import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { Plus, ChevronLeft, Paperclip, CheckCircle2, AlertTriangle } from 'lucide-react';
import { DraftActions } from '@/components/reimbursement/draft-actions';
import { Button, Input, Textarea, Select } from '@/components/ui';
import { ChangeRequestedActions } from '@/components/reimbursement/change-requested-actions';
import { MarkPaidAction } from '@/components/reimbursement/mark-paid-action';
import { ReceiptsList, type ApiReceiptFile } from '@/components/reimbursement/receipts-list';
import { StatusBadge } from '@/components/status-badge';
import { CategoryChip } from '@/components/category-chip';
import { WorkflowProgress } from '@/components/workflow-progress';
import { ReceiptScanner, type ScannedReceipt } from '@/components/receipt-scanner';
import { type ClaimStatus } from '@/lib/data';
import { useClaimCategories, findByCode, nameFor } from '@/lib/categories';
import { apiFetch, getAccessToken, type MeResponse } from '@/lib/api';
import { useT, useLang, useViewMode } from '@/providers/ui-prefs';
import { formatAmount, currencyDecimalPlaces } from '@/lib/currency';
import { REIMBURSEMENT_CURRENCIES } from '@/lib/reimbursement-currencies';
import { getUserMessage } from '@/lib/errors';
import { useDebounce } from '@/lib/use-debounce';
import { hasRole } from '@/components/app-shell';
import { useAuth } from '@/providers/auth';
import { FinanceQueueTabs, type FinanceQueueTab } from '@/components/finance-queue-tabs';
import { CurrencyAmountInput } from '@/components/currency-amount-input';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';

interface CostCenter {
  id: string;
  name: string;
  active: boolean;
}

interface PayoutPreview {
  payoutAmount: number | null;
  payoutCurrency: string;
  rate?: number;
  provider?: string;
}

interface ApiReimbDetailEmployee {
  id: string;
  fullName: string;
  email: string;
  employeeCode: string;
  costCenterId: string | null;
  costCenterName: string | null;
}

interface ApiClaim {
  id: string;
  employeeId: string;
  category: string;
  // numeric(14,2) → string from Drizzle. Wrap with Number(...) when formatting.
  amountIdr: string | number;
  currency: string;
  description: string | null;
  status: ClaimStatus;
  submittedAt: string;
  // HR-13: multi-currency FX fields (null for legacy rows)
  originalCurrency?: string | null;
  originalAmount?: string | null;
  convertedCurrency?: string | null;
  convertedAmount?: string | null;
  payoutAmount?: string | null;
  payoutCurrency?: string | null;
  // Present only on the finance "Awaiting Payment" queue (joined from employees).
  employeeName?: string;
  employeeCode?: string;
}

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

export function ReimbList() {
  const t = useT();
  const lang = useLang();
  const viewMode = useViewMode();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isFinance = !!user && hasRole(user.role, user.extraRoles, 'finance', 'system_admin');
  const [tab, setTab] = useState<FinanceQueueTab>('mine');
  const activeTab: FinanceQueueTab = isFinance ? tab : 'mine';
  const isAwaitingTab = activeTab === 'awaiting';

  const mineQ = useQuery({
    queryKey: ['reimbursement', 'mine'],
    queryFn: () => apiFetch<{ claims: ApiClaim[] }>('/reimbursement'),
    enabled: activeTab === 'mine',
  });
  const awaitingQ = useQuery({
    queryKey: ['reimbursement', 'awaiting'],
    queryFn: () => apiFetch<{ claims: ApiClaim[] }>('/reimbursement/queue/awaiting-payment'),
    enabled: isFinance && isAwaitingTab,
  });
  const catsQ = useClaimCategories();
  const cats = catsQ.data?.categories;

  const activeQuery = isAwaitingTab ? awaitingQ : mineQ;
  const { isLoading, error } = activeQuery;
  const claims = activeQuery.data?.claims ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('reimbursements')}</h1>
        <button
          onClick={() => navigate({ to: '/reimbursement/new' })}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
        >
          <Plus size={16} /> {t('newClaim')}
        </button>
      </div>

      {isFinance && <FinanceQueueTabs activeTab={activeTab} onSelect={setTab} />}

      {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(error, t)}
        </p>
      )}

      {!isLoading && claims.length === 0 && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
          <p className="text-sm text-neutral-500">
            {isAwaitingTab ? t('noAwaitingPayment') : t('noClaims')}
          </p>
          {!isAwaitingTab && (
            <button
              onClick={() => navigate({ to: '/reimbursement/new' })}
              className="mt-3 text-sm font-semibold text-info hover:underline"
            >
              {t('newClaim')}
            </button>
          )}
        </div>
      )}

      {claims.length > 0 && viewMode === 'table' && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <table className="w-full">
            <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-2.5 text-left">ID</th>
                {isAwaitingTab && <th className="px-4 py-2.5 text-left">{t('submittedBy')}</th>}
                <th className="px-4 py-2.5 text-left">{t('category')}</th>
                <th className="hidden px-4 py-2.5 text-left md:table-cell">{t('description')}</th>
                <th className="px-4 py-2.5 text-right">{t('amount')}</th>
                <th className="px-4 py-2.5 text-right">{t('status')}</th>
              </tr>
            </thead>
            <tbody className="text-sm">
              {claims.map((c) => {
                const cat = findByCode(cats, c.category);
                return (
                  <tr
                    key={c.id}
                    onClick={() => navigate({ to: '/reimbursement/$id', params: { id: c.id } })}
                    className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-neutral-500">
                      {c.id.slice(0, 8)}
                    </td>
                    {isAwaitingTab && (
                      <td className="px-4 py-3 text-neutral-700">
                        {c.employeeName ?? c.employeeCode ?? '—'}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-2">
                        <CategoryChip color={cat?.color} size={20} />
                        {nameFor(cat, lang) !== '—' ? nameFor(cat, lang) : c.category}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 text-neutral-600 md:table-cell">
                      {c.description ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-green-700">
                      {formatAmount(Number(c.amountIdr), c.currency)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <StatusBadge status={c.status} t={t} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {claims.length > 0 && viewMode === 'card' && (
        <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
          {claims.map((c) => {
            const cat = findByCode(cats, c.category);
            const label = nameFor(cat, lang) !== '—' ? nameFor(cat, lang) : c.category;
            return (
              <button
                key={c.id}
                onClick={() => navigate({ to: '/reimbursement/$id', params: { id: c.id } })}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-neutral-50"
              >
                <CategoryChip color={cat?.color} size={40} label={label} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold text-green-700">{label}</p>
                    <p className="text-sm font-bold text-green-700">
                      {formatAmount(Number(c.amountIdr), c.currency)}
                    </p>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="truncate text-xs text-neutral-500">
                      {isAwaitingTab
                        ? (c.employeeName ?? c.employeeCode ?? '—')
                        : (c.description ?? '—')}{' '}
                      · {fmtDate(c.submittedAt, dateFormat)}
                    </p>
                    <StatusBadge status={c.status} t={t} />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

type Step = 1 | 2 | 3 | 4;

async function uploadReceipt(claimId: string, file: File): Promise<void> {
  const form = new FormData();
  form.append('file', file);
  const headers = new Headers();
  const tok = getAccessToken();
  if (tok) headers.set('Authorization', `Bearer ${tok}`);
  const res = await fetch(`/api/files/receipts/${claimId}`, {
    method: 'POST',
    body: form,
    credentials: 'include',
    headers,
  });
  if (!res.ok) throw new Error(`upload failed (${res.status})`);
}

export function ReimbNew() {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>(1);
  const [cat, setCat] = useState<string>('');
  const catsQ = useClaimCategories();
  const activeCats = (catsQ.data?.categories ?? []).filter((c) => c.active);
  const selectedCat = activeCats.find((c) => c.code === cat);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>('IDR');
  const [payoutCurrency, setPayoutCurrency] = useState<string>('');
  const [date, setDate] = useState('');
  const [merchant, setMerchant] = useState('');
  const [desc, setDesc] = useState('');
  const [costCenterId, setCostCenterId] = useState<string>('');
  const [files, setFiles] = useState<File[]>([]);
  // Pre-fill payout currency from user's default (from employees.me).
  const meQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () =>
      apiFetch<{ employee: { defaultPayoutCurrency: string | null }; role: string }>(
        '/employees/me',
      ),
  });
  const effectivePayoutCurrency =
    payoutCurrency || meQ.data?.employee?.defaultPayoutCurrency || 'IDR';
  // OCR-extracted metadata (set when the user scans a receipt; sent through to
  // POST /reimbursement so the claim record carries the audit trail).
  const [ocrMeta, setOcrMeta] = useState<{
    rawOcrText?: string;
    ocrConfidence?: number;
    ocrSource?: 'vision' | 'tesseract';
    requiresReview?: boolean;
  }>({});

  const costCentersQ = useQuery({
    queryKey: ['admin', 'costCenters'],
    queryFn: () => apiFetch<{ costCenters: CostCenter[] }>('/lookups/cost-centers'),
  });
  const activeCostCenters = (costCentersQ.data?.costCenters ?? []).filter((c) => c.active);
  const selectedCostCenter = activeCostCenters.find((c) => c.id === costCenterId);
  const [error, setError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [merchantError, setMerchantError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Reset field-level errors when step changes so stale validation messages don't persist
  useEffect(() => {
    setAmountError(null);
    setDateError(null);
    setMerchantError(null);
  }, [step]);

  const onScanned = (data: ScannedReceipt, file: File) => {
    setMerchant(data.vendor);
    // OCR'd amount: preserve up to the currency's natural decimal places
    // (0 for IDR/VND, 2 for USD). Truncate rather than round to avoid
    // introducing cents the receipt didn't list.
    const scannedCurrency = data.currency || 'IDR';
    const dp = currencyDecimalPlaces(scannedCurrency);
    setAmount(dp > 0 ? data.amount.toFixed(dp) : String(Math.round(data.amount)));
    setCurrency(scannedCurrency);
    setDate(data.date);
    setOcrMeta({
      rawOcrText: data.rawText,
      ocrConfidence: data.ocrConfidence,
      ocrSource: data.ocrSource,
      requiresReview: data.requiresReview,
    });
    // Best-effort category map: AI returns 'meals' etc.; pre-select if a
    // category code with the same slug exists in the admin-managed list.
    const matched = activeCats.find((c) => c.code === data.category);
    if (matched) setCat(matched.code);
    setFiles((prev) => [...prev, file]);
    setStep(2);
  };

  const createMutation = useMutation({
    mutationFn: async (body: {
      category: string;
      amountIdr: number;
      currency: string;
      payoutCurrency: string;
      description?: string;
      costCenterId?: string;
      vendor?: string;
      claimDate?: string;
      rawOcrText?: string;
      ocrConfidence?: number;
      ocrSource?: string;
      requiresReview?: boolean;
      isDraft?: boolean;
    }) => {
      const res = await apiFetch<{ claim: ApiClaim }>('/reimbursement', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (files.length > 0) {
        setUploading(true);
        try {
          for (const f of files) {
            await uploadReceipt(res.claim.id, f);
          }
        } finally {
          setUploading(false);
        }
      }
      return res;
    },
    onSuccess: (res, vars) => {
      void qc.invalidateQueries({ queryKey: ['reimbursement'] });
      if (vars.isDraft) {
        void navigate({ to: '/reimbursement/$id', params: { id: res.claim.id } });
      } else {
        setStep(4);
      }
    },
    onError: (e) => setError(getUserMessage(e, t, t('errorSubmitFailed'))),
  });

  const parsedAmount = Number(amount);
  const amountIsValid = amount !== '' && Number.isFinite(parsedAmount) && parsedAmount > 0;
  const canContinue = (step === 1 && !!cat) || step === 2 || step === 3;
  const canSaveDraft = !!cat;

  const debouncedAmount = useDebounce(parsedAmount);
  const debouncedCurrency = useDebounce(currency);
  const debouncedPayoutCurrency = useDebounce(effectivePayoutCurrency);
  const debouncedClaimDate = useDebounce(date);

  const previewQ = useQuery({
    queryKey: [
      'fx',
      'preview-payout',
      'reimb',
      debouncedAmount,
      debouncedCurrency,
      debouncedPayoutCurrency,
      debouncedClaimDate,
    ],
    queryFn: () =>
      apiFetch<PayoutPreview>('/reimbursement/fx/preview-payout', {
        method: 'POST',
        body: JSON.stringify({
          originalAmount: debouncedAmount,
          originalCurrency: debouncedCurrency,
          payoutCurrency: debouncedPayoutCurrency,
          asOfDate: debouncedClaimDate || undefined,
        }),
      }),
    enabled:
      debouncedAmount > 0 &&
      debouncedCurrency !== '' &&
      debouncedCurrency !== debouncedPayoutCurrency,
    staleTime: 5 * 60 * 1000,
  });

  const estimatedPayoutAmount = !amountIsValid
    ? null
    : currency === effectivePayoutCurrency
      ? parsedAmount
      : (previewQ.data?.payoutAmount ?? null);
  const isPreviewUnavailable =
    amountIsValid && currency !== effectivePayoutCurrency && previewQ.isError;

  if (step === 4) return <ClaimSubmitted />;

  const buildBody = (isDraft: boolean) => {
    const descFull = [merchant && `Merchant: ${merchant}`, date && `Date: ${date}`, desc]
      .filter(Boolean)
      .join(' · ');
    return {
      category: cat,
      amountIdr: parsedAmount,
      currency,
      payoutCurrency: effectivePayoutCurrency,
      description: descFull || undefined,
      costCenterId: costCenterId || undefined,
      vendor: merchant || undefined,
      claimDate: date || undefined,
      ...ocrMeta,
      isDraft,
    };
  };

  const onNext = () => {
    setError(null);
    if (step === 1 && !cat) {
      setError(t('errorCategoryRequired'));
      return;
    }
    if (step === 2) {
      const nextAmountError = amountIsValid ? null : t('errorAmountInvalid');
      const nextDateError = date ? null : t('errorClaimDateRequired');
      const nextMerchantError = merchant.trim() ? null : t('errorMerchantRequired');
      setAmountError(nextAmountError);
      setDateError(nextDateError);
      setMerchantError(nextMerchantError);
      if (nextAmountError || nextDateError || nextMerchantError) return;
    } else {
      setAmountError(null);
      setDateError(null);
      setMerchantError(null);
    }
    if (step < 3) {
      setStep((step + 1) as Step);
      return;
    }
    if (!cat) return;
    createMutation.mutate(buildBody(false));
  };

  const onSaveDraft = () => {
    setError(null);
    if (!cat) return;
    createMutation.mutate(buildBody(true));
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={() =>
            step === 1 ? navigate({ to: '/reimbursement' }) : setStep((step - 1 || 1) as Step)
          }
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('newClaim')}</h1>
      </div>

      <Stepper step={step} />

      {step === 1 && (
        <section className="space-y-4">
          <ReceiptScanner onScanned={onScanned} />
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {t('selectCategory')}
          </p>
          {catsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {activeCats.map((c) => (
              <button
                key={c.id}
                onClick={() => setCat(c.code)}
                className={[
                  'flex flex-col items-start gap-3 rounded-xl border p-4 text-left transition',
                  cat === c.code
                    ? 'border-green-700 bg-neutral-50'
                    : 'border-neutral-200 bg-white hover:border-neutral-300',
                ].join(' ')}
              >
                <CategoryChip color={c.color} size={40} label={nameFor(c, lang)} />
                <span className="text-sm font-semibold text-green-700">{nameFor(c, lang)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="space-y-4">
          {ocrMeta.requiresReview && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber-strong">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>{t('lowConfidenceReview')}</span>
            </p>
          )}
          <Field label={t('selectCategory')} required>
            <div className="flex items-center gap-2">
              {selectedCat && (
                <CategoryChip
                  color={selectedCat.color}
                  size={24}
                  label={nameFor(selectedCat, lang)}
                />
              )}
              <select
                value={cat}
                onChange={(e) => setCat(e.target.value)}
                className="h-11 flex-1 rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
              >
                <option value="">— {t('selectCategory')} —</option>
                {activeCats.map((c) => (
                  <option key={c.id} value={c.code}>
                    {nameFor(c, lang)}
                  </option>
                ))}
              </select>
            </div>
          </Field>
          <Field label={t('amount')} required>
            <CurrencyAmountInput
              amount={amount}
              currency={currency}
              currencies={REIMBURSEMENT_CURRENCIES}
              decimalPlaces={currencyDecimalPlaces(currency)}
              onAmountChange={(value) => {
                setAmount(value);
                setAmountError(null);
              }}
              onCurrencyChange={setCurrency}
              error={amountError}
            />
          </Field>
          <Field label={t('payoutCurrency')}>
            <select
              aria-label="payoutCurrency"
              value={effectivePayoutCurrency}
              onChange={(event) => setPayoutCurrency(event.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
            >
              {REIMBURSEMENT_CURRENCIES.map((currencyCode) => (
                <option key={currencyCode} value={currencyCode}>
                  {currencyCode}
                </option>
              ))}
            </select>
          </Field>
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
              {t('estimatedPayoutAmount')}
            </p>
            <p className="mt-1 text-sm font-bold text-green-700">
              {previewQ.isLoading
                ? '…'
                : isPreviewUnavailable
                  ? t('previewUnavailable')
                  : estimatedPayoutAmount !== null
                    ? formatAmount(estimatedPayoutAmount, effectivePayoutCurrency)
                    : '—'}
            </p>
          </div>
          <Field label={t('date')} required>
            <Input
              type="date"
              value={date}
              invalid={Boolean(dateError)}
              onChange={(e) => {
                setDate(e.target.value);
                setDateError(null);
              }}
              className="h-11"
            />
            {dateError && <FieldError message={dateError} />}
          </Field>
          <Field label={t('merchant')} required>
            <Input
              value={merchant}
              invalid={Boolean(merchantError)}
              onChange={(e) => {
                setMerchant(e.target.value);
                setMerchantError(null);
              }}
              placeholder="e.g. Bluebird"
              className="h-11"
            />
            {merchantError && <FieldError message={merchantError} />}
          </Field>
          <Field label={t('description')}>
            <Textarea
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              rows={3}
              placeholder="Optional"
              className="resize-none"
            />
          </Field>
          <Field label={t('costCenter')}>
            <Select
              value={costCenterId}
              onChange={(e) => setCostCenterId(e.target.value)}
              className="h-11"
            >
              <option value="">— {t('costCenter')} —</option>
              {activeCostCenters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            {costCentersQ.isLoading && (
              <p className="mt-1 text-xs text-neutral-400">{t('loading')}</p>
            )}
          </Field>
        </section>
      )}

      {step === 3 && (
        <section className="space-y-4">
          <label className="block cursor-pointer rounded-xl border border-dashed border-neutral-300 bg-neutral-50 px-6 py-8 transition hover:border-green-700 hover:bg-neutral-100">
            <div className="text-center">
              <Paperclip className="mx-auto text-neutral-400" size={32} />
              <p className="mt-2 text-sm font-medium text-green-700">{t('attachReceipt')}</p>
              <p className="mt-0.5 text-xs text-neutral-500">{t('tapToUpload')}</p>
              <p className="mt-1 text-[10px] text-neutral-400">
                JPG, PNG, WEBP, PDF — up to 10 MB each
              </p>
            </div>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              multiple
              onChange={(e) => {
                const list = e.target.files ? Array.from(e.target.files) : [];
                setFiles((prev) => [...prev, ...list]);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
          {files.length > 0 && (
            <ul className="space-y-2">
              {files.map((f, i) => (
                <li
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm"
                >
                  <span className="truncate text-neutral-700">{f.name}</span>
                  <span className="flex items-center gap-3 text-xs text-neutral-500">
                    <span>{(f.size / 1024).toFixed(0)} KB</span>
                    <button
                      type="button"
                      onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                      className="rounded border border-neutral-200 px-2 py-0.5 text-[10px] font-semibold text-neutral-600 hover:bg-neutral-50"
                    >
                      {t('remove')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">
              {t('reviewSubmit')}
            </p>
            <Row
              label={t('selectCategory')}
              value={selectedCat ? nameFor(selectedCat, lang) : '—'}
            />
            <Row
              label={t('amount')}
              value={amount ? formatAmount(Number(amount), currency) : '—'}
            />
            <Row label={t('date')} value={date || '—'} />
            <Row label={t('merchant')} value={merchant || '—'} />
            <Row label={t('costCenter')} value={selectedCostCenter?.name ?? '—'} />
          </div>
        </section>
      )}

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        {step > 1 && (
          <Button
            variant="ghost"
            size="lg"
            onClick={() => setStep((step - 1) as Step)}
            disabled={createMutation.isPending}
          >
            {t('back')}
          </Button>
        )}
        <Button
          variant="secondary"
          size="lg"
          disabled={!canSaveDraft || createMutation.isPending}
          onClick={onSaveDraft}
        >
          {t('saveDraft')}
        </Button>
        <Button size="lg" disabled={!canContinue || createMutation.isPending} onClick={onNext}>
          {uploading
            ? t('uploading')
            : createMutation.isPending
              ? t('submitting')
              : step === 3
                ? t('submit')
                : step === 2
                  ? t('nextReceiptReview')
                  : t('next')}
        </Button>
      </div>
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const t = useT();
  const steps = [
    { n: 1, label: t('claimStepCategory') },
    { n: 2, label: t('claimStepDetails') },
    { n: 3, label: t('claimStepReview') },
  ] as const;
  return (
    <div className="space-y-2" aria-label="Claim progress">
      <div className="flex items-center gap-2">
        {steps.map(({ n }) => (
          <div
            key={n}
            className={[
              'h-1 flex-1 rounded-full',
              n <= step ? 'bg-green-700' : 'bg-neutral-200',
            ].join(' ')}
          />
        ))}
      </div>
      <ol className="grid grid-cols-3 gap-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
        {steps.map(({ n, label }) => (
          <li
            key={n}
            aria-current={n === step ? 'step' : undefined}
            className={n <= step ? 'text-green-700' : undefined}
          >
            {n}. {label}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
        {label}
        {required && <span className="ml-0.5 text-danger">*</span>}
      </label>
      {children}
    </div>
  );
}

function FieldError({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="mt-1 text-xs font-medium text-danger">{message}</p>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-neutral-100 py-2 last:border-0">
      <span className="shrink-0 text-xs text-neutral-500">{label}</span>
      <span className="min-w-0 break-words text-right text-sm font-medium text-green-700">
        {value}
      </span>
    </div>
  );
}

function ClaimSubmitted() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-md text-center">
      <div className="mx-auto mt-12 flex h-16 w-16 items-center justify-center rounded-full bg-success-bg text-success">
        <CheckCircle2 size={36} />
      </div>
      <h1 className="mt-6 text-xl font-bold tracking-tight text-green-700">
        {t('claimSubmitted')}
      </h1>
      <p className="mt-2 text-sm text-neutral-500">{t('claimSubmittedDesc')}</p>
      <div className="mt-8 flex flex-col gap-2">
        <button
          onClick={() => navigate({ to: '/reimbursement' })}
          className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-800"
        >
          {t('viewDetails')}
        </button>
        <button
          onClick={() => navigate({ to: '/home' })}
          className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold text-green-700 hover:bg-neutral-50"
        >
          {t('backHome')}
        </button>
      </div>
    </div>
  );
}

export function ReimbDetail() {
  const t = useT();
  const lang = useLang();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const { id: claimId } = useParams({ strict: false }) as { id: string };
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['reimbursement', claimId],
    queryFn: () =>
      apiFetch<{ claim: ApiClaim; employee: ApiReimbDetailEmployee | null }>(
        `/reimbursement/${claimId}`,
      ),
  });
  const filesQ = useQuery({
    queryKey: ['reimbursement', claimId, 'files'],
    queryFn: () => apiFetch<{ files: ApiReceiptFile[] }>(`/files/receipts/${claimId}`),
  });
  const catsQ = useClaimCategories();
  const meQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<MeResponse>('/employees/me'),
  });
  const cat = data ? findByCode(catsQ.data?.categories, data.claim.category) : undefined;
  const catLabel = data
    ? nameFor(cat, lang) !== '—'
      ? nameFor(cat, lang)
      : data.claim.category
    : t('reimbursement');
  const me = meQ.data;
  const isOwner = !!data && !!me && me.employee.id === data.claim.employeeId;
  const detailEmployee = data?.employee ?? null;
  const canCancel =
    !!data &&
    data.claim.status === 'pending' &&
    !!me &&
    (me.employee.id === data.claim.employeeId ||
      hasRole(me.role, me.extraRoles, 'hr', 'system_admin'));
  const isDraftOwner =
    !!data && data.claim.status === 'draft' && !!me && me.employee.id === data.claim.employeeId;
  const isChangeRequestedOwner =
    !!data &&
    data.claim.status === 'change_requested' &&
    !!me &&
    me.employee.id === data.claim.employeeId;
  const canMarkPaid =
    !!data &&
    data.claim.status === 'approved' &&
    !!me &&
    hasRole(me.role, me.extraRoles, 'finance', 'system_admin');

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/reimbursement/${claimId}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reimbursement'] });
    },
  });

  const submitDraftMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/reimbursement/${claimId}/submit`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reimbursement'] });
    },
  });

  const deleteDraftMutation = useMutation({
    mutationFn: () => apiFetch(`/reimbursement/${claimId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reimbursement'] });
      void navigate({ to: '/reimbursement' });
    },
  });

  const resubmitMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/reimbursement/${claimId}/resubmit`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reimbursement'] });
    },
  });

  const markPaidMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/reimbursement/${claimId}/mark-paid`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reimbursement'] });
    },
  });

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/reimbursement' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <p className="font-mono text-xs text-neutral-500">{claimId.slice(0, 8)}</p>
          <h1 className="text-lg font-bold tracking-tight text-green-700">{catLabel}</h1>
        </div>
        {data && <StatusBadge status={data.claim.status} t={t} />}
      </div>

      {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(error, t)}
        </p>
      )}

      {data && (
        <>
          <div className="rounded-xl border border-neutral-200 bg-white p-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              {t('amount')}
            </p>
            <p className="mt-1 text-3xl font-bold text-green-700">
              {formatAmount(Number(data.claim.amountIdr), data.claim.currency)}
            </p>
            {data.claim.convertedAmount != null && data.claim.convertedCurrency && (
              <p className="mt-1 text-sm text-neutral-500">
                {t('convertedAmount')}:{' '}
                {formatAmount(Number(data.claim.convertedAmount), data.claim.convertedCurrency)}
              </p>
            )}
            <p className="mt-1 text-sm text-neutral-500">
              {t('payoutAmount')}:{' '}
              {data.claim.payoutAmount != null && data.claim.payoutCurrency
                ? formatAmount(Number(data.claim.payoutAmount), data.claim.payoutCurrency)
                : '—'}
            </p>
          </div>
          <div className="space-y-0 rounded-xl border border-neutral-200 bg-white p-2">
            {detailEmployee && (
              <Row
                label={t('submittedBy')}
                value={`${detailEmployee.fullName} (${detailEmployee.employeeCode})`}
              />
            )}
            {detailEmployee?.costCenterName && (
              <Row label={t('costCenter')} value={detailEmployee.costCenterName} />
            )}
            <Row label={t('description')} value={data.claim.description ?? '—'} />
            <Row label={t('submittedOn')} value={fmtDate(data.claim.submittedAt, dateFormat)} />
          </div>
          <WorkflowProgress requestType="reimbursement" subjectId={claimId} />
          <ReceiptsList
            claimId={claimId}
            files={filesQ.data?.files ?? []}
            loading={filesQ.isLoading}
          />
          {isDraftOwner && (
            <DraftActions
              deleteMutation={deleteDraftMutation}
              submitMutation={submitDraftMutation}
            />
          )}
          {isChangeRequestedOwner && <ChangeRequestedActions resubmitMutation={resubmitMutation} />}
          {canMarkPaid && <MarkPaidAction markPaidMutation={markPaidMutation} />}
          {canCancel && (
            <div className="flex justify-end">
              <button
                disabled={cancelMutation.isPending}
                onClick={() => {
                  if (!confirm(t('confirmCancelClaim'))) return;
                  cancelMutation.mutate();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
              >
                {cancelMutation.isPending ? '…' : t('cancelClaim')}
              </button>
            </div>
          )}
          {cancelMutation.error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {getUserMessage(cancelMutation.error, t)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
