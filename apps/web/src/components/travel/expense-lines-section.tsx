/**
 * Expense lines section for the travel detail page (HR-23).
 *
 * Visible when:
 *   - trip.status ∈ { approved, pending_settlement, settled }  AND
 *   - trip.endDate < today
 *
 * Employee view:
 *   - "+ Add line" (only when trip.status === 'approved')
 *   - Edit / delete for draft lines
 *   - "Submit for settlement" CTA when ≥1 draft line exists
 *   - Converted amount sub-label always shown when set
 *
 * Approver view (role in APPROVER_ROLES):
 *   - Per-line approve / change-request / void buttons
 *   - All shown when trip.status === 'pending_settlement'
 */

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Trash2, CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatAmount, currencyDecimalPlaces } from '@/lib/currency';
import { CurrencyAmountInput } from '@/components/currency-amount-input';
import { ReceiptScanner, type ScannedReceipt } from '@/components/receipt-scanner';
import { REIMBURSEMENT_CURRENCIES } from '@/lib/reimbursement-currencies';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

// ─── Types ────────────────────────────────────────────────────────────────────

interface ExpenseLine {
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

interface AddLinePayload {
  originalAmount: number;
  originalCurrency: string;
  expenseDate: string;
  vendor?: string;
  description?: string;
  receiptFileId?: string;
  rawOcrText?: string;
  ocrConfidence?: number;
  ocrSource?: string;
}

interface DecisionPayload {
  lineId: string;
  action: 'approve' | 'change_request' | 'void';
  comment?: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const APPROVER_ROLES = new Set(['manager', 'hr', 'director', 'system_admin', 'finance']);

const LINE_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-neutral-100 text-neutral-600',
  pending: 'bg-amber-bg text-amber',
  approved: 'bg-green-50 text-green-700',
  voided: 'bg-danger-bg text-danger line-through',
};

// ─── Main component ───────────────────────────────────────────────────────────

interface ExpenseLinesSectionProps {
  tripId: string;
  tripStatus: string;
  tripEndDate: string;
  lines: ExpenseLine[];
  userRole: string;
  isOwner: boolean;
}

export function ExpenseLinesSection({
  tripId,
  tripStatus,
  tripEndDate,
  lines,
  userRole,
  isOwner,
}: ExpenseLinesSectionProps) {
  const t = useT();
  const qc = useQueryClient();

  const isApprover = APPROVER_ROLES.has(userRole);
  const hasEnded = new Date(tripEndDate) < new Date();
  const isSettlementStage = ['approved', 'pending_settlement', 'settled'].includes(tripStatus);

  if (!isSettlementStage || !hasEnded) return null;

  const hasDraftLines = lines.some((l) => l.lineStatus === 'draft');
  const canAddLines = isOwner && tripStatus === 'approved';
  const canSubmit = isOwner && tripStatus === 'approved' && hasDraftLines;
  const canApprove = isApprover && tripStatus === 'pending_settlement';

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ['travel', tripId] });
  }

  return (
    <section className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-500">
          {t('travelExpenseLines')}
        </h2>
        {canAddLines && <AddLineButton tripId={tripId} onAdded={invalidate} t={t} />}
      </div>

      {lines.length === 0 ? (
        <p className="text-sm text-neutral-400">{t('noExpenseLines') ?? 'No expense lines yet.'}</p>
      ) : (
        <div className="divide-y divide-neutral-100">
          {lines.map((line) => (
            <ExpenseLineRow
              key={line.id}
              line={line}
              tripId={tripId}
              canEdit={isOwner && tripStatus === 'approved' && line.lineStatus === 'draft'}
              canDecide={canApprove && line.lineStatus === 'pending'}
              onChanged={invalidate}
              t={t}
            />
          ))}
        </div>
      )}

      {canSubmit && <SubmitButton tripId={tripId} onSubmitted={invalidate} t={t} />}
    </section>
  );
}

// ─── Add line button + form ───────────────────────────────────────────────────

interface AddLineButtonProps {
  tripId: string;
  onAdded: () => void;
  t: (key: string) => string;
}

function AddLineButton({ tripId, onAdded, t }: AddLineButtonProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700"
      >
        <Plus size={14} />
        {t('addExpenseLine')}
      </button>
    );
  }

  return (
    <AddLineForm
      tripId={tripId}
      onAdded={() => {
        setIsOpen(false);
        onAdded();
      }}
      onCancel={() => setIsOpen(false)}
      t={t}
    />
  );
}

interface AddLineFormProps {
  tripId: string;
  onAdded: () => void;
  onCancel: () => void;
  t: (key: string) => string;
}

function AddLineForm({ tripId, onAdded, onCancel, t }: AddLineFormProps) {
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>(REIMBURSEMENT_CURRENCIES[0]);
  const [expenseDate, setExpenseDate] = useState('');
  const [vendor, setVendor] = useState('');
  const [description] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const addMutation = useMutation({
    mutationFn: (payload: AddLinePayload) =>
      apiFetch(`/travel/${tripId}/expense-lines`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: onAdded,
    onError: (err) => setFormError(getUserMessage(err, t)),
  });

  function handleScanned(scanned: ScannedReceipt) {
    setAmount(String(Math.round(scanned.amount)));
    const supportedCcy = REIMBURSEMENT_CURRENCIES.find((c) => c === scanned.currency);
    if (supportedCcy) setCurrency(supportedCcy);
    setVendor(scanned.vendor);
    setExpenseDate(scanned.date);
  }

  function handleSubmit() {
    if (!amount || !expenseDate) {
      setFormError('Amount and date are required.');
      return;
    }
    addMutation.mutate({
      originalAmount: Number(amount),
      originalCurrency: currency,
      expenseDate,
      vendor: vendor || undefined,
      description: description || undefined,
    });
  }

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
      <ReceiptScanner onScanned={handleScanned} />

      <div className="space-y-2">
        <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-600">
          {t('originalAmount')}
        </label>
        <CurrencyAmountInput
          amount={amount}
          currency={currency}
          currencies={REIMBURSEMENT_CURRENCIES}
          decimalPlaces={currencyDecimalPlaces(currency)}
          onAmountChange={setAmount}
          onCurrencyChange={setCurrency}
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
          {t('expenseDate')}
        </label>
        <input
          type="date"
          value={expenseDate}
          onChange={(e) => setExpenseDate(e.target.value)}
          className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
          {t('vendor')}
        </label>
        <input
          type="text"
          value={vendor}
          onChange={(e) => setVendor(e.target.value)}
          placeholder="Merchant / vendor"
          className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        />
      </div>

      {formError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {formError}
        </p>
      )}

      <div className="flex gap-2">
        <button
          onClick={handleSubmit}
          disabled={addMutation.isPending}
          className="rounded-lg bg-green-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
        >
          {addMutation.isPending ? '…' : t('save')}
        </button>
        <button
          onClick={onCancel}
          className="rounded-lg border border-neutral-200 bg-white px-4 py-1.5 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          {t('cancel')}
        </button>
      </div>
    </div>
  );
}

// ─── Submit button ────────────────────────────────────────────────────────────

interface SubmitButtonProps {
  tripId: string;
  onSubmitted: () => void;
  t: (key: string) => string;
}

function SubmitButton({ tripId, onSubmitted, t }: SubmitButtonProps) {
  const [error, setError] = useState<string | null>(null);
  const submitMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/travel/${tripId}/expense-lines/submit`, { method: 'POST', body: '{}' }),
    onSuccess: onSubmitted,
    onError: (err) => setError(getUserMessage(err, t)),
  });

  return (
    <div className="pt-2">
      {error && (
        <p className="mb-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      <button
        onClick={() => submitMutation.mutate()}
        disabled={submitMutation.isPending}
        className="w-full rounded-lg bg-green-700 py-2.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
      >
        {submitMutation.isPending ? '…' : t('submitForSettlement')}
      </button>
    </div>
  );
}

// ─── Single expense line row ──────────────────────────────────────────────────

interface ExpenseLineRowProps {
  line: ExpenseLine;
  tripId: string;
  canEdit: boolean;
  canDecide: boolean;
  onChanged: () => void;
  t: (key: string) => string;
}

function ExpenseLineRow({ line, tripId, canEdit, canDecide, onChanged, t }: ExpenseLineRowProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [decideError, setDecideError] = useState<string | null>(null);

  const deleteMutation = useMutation({
    mutationFn: () => apiFetch(`/travel/${tripId}/expense-lines/${line.id}`, { method: 'DELETE' }),
    onSuccess: onChanged,
  });

  const decideMutation = useMutation({
    mutationFn: (decisions: DecisionPayload[]) =>
      apiFetch(`/travel/${tripId}/expense-lines/decide`, {
        method: 'POST',
        body: JSON.stringify({ decisions }),
      }),
    onSuccess: onChanged,
    onError: (err) => setDecideError(getUserMessage(err, t)),
  });

  const statusColor = LINE_STATUS_COLORS[line.lineStatus] ?? 'bg-neutral-100 text-neutral-600';

  if (isEditing) {
    return (
      <EditLineForm
        line={line}
        tripId={tripId}
        onSaved={() => {
          setIsEditing(false);
          onChanged();
        }}
        onCancel={() => setIsEditing(false)}
        t={t}
      />
    );
  }

  return (
    <div className="flex items-start gap-3 py-3">
      <div className="flex-1 space-y-0.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-neutral-800">
            {formatAmount(Number(line.originalAmount), line.originalCurrency)}
          </span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusColor}`}>
            {t(line.lineStatus)}
          </span>
        </div>
        {line.convertedAmount && line.convertedCurrency !== line.originalCurrency && (
          <p className="text-xs text-neutral-500">
            {t('convertedAmount')}:{' '}
            {formatAmount(Number(line.convertedAmount), line.convertedCurrency)}
          </p>
        )}
        <p className="text-xs text-neutral-400">
          {line.expenseDate}
          {line.vendor ? ` · ${line.vendor}` : ''}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {canEdit && (
          <>
            <button
              onClick={() => setIsEditing(true)}
              className="rounded p-1 hover:bg-neutral-100"
              aria-label={t('editLine')}
            >
              <Pencil size={14} className="text-neutral-500" />
            </button>
            <button
              onClick={() => {
                if (!confirm('Delete this expense line?')) return;
                deleteMutation.mutate();
              }}
              disabled={deleteMutation.isPending}
              className="rounded p-1 hover:bg-danger-bg"
              aria-label={t('voidLine')}
            >
              <Trash2 size={14} className="text-danger" />
            </button>
          </>
        )}

        {canDecide && (
          <>
            <button
              onClick={() => decideMutation.mutate([{ lineId: line.id, action: 'approve' }])}
              disabled={decideMutation.isPending}
              className="rounded p-1 hover:bg-green-50"
              aria-label="Approve"
              title="Approve"
            >
              <CheckCircle2 size={16} className="text-green-600" />
            </button>
            <button
              onClick={() => decideMutation.mutate([{ lineId: line.id, action: 'change_request' }])}
              disabled={decideMutation.isPending}
              className="rounded p-1 hover:bg-amber-bg"
              aria-label={t('changeRequest')}
              title={t('changeRequest')}
            >
              <RotateCcw size={16} className="text-amber" />
            </button>
            <button
              onClick={() => decideMutation.mutate([{ lineId: line.id, action: 'void' }])}
              disabled={decideMutation.isPending}
              className="rounded p-1 hover:bg-danger-bg"
              aria-label={t('voidLine')}
              title={t('voidLine')}
            >
              <XCircle size={16} className="text-danger" />
            </button>
          </>
        )}
      </div>

      {decideError && <p className="mt-1 text-xs text-danger">{decideError}</p>}
    </div>
  );
}

// ─── Edit line form ───────────────────────────────────────────────────────────

interface EditLineFormProps {
  line: ExpenseLine;
  tripId: string;
  onSaved: () => void;
  onCancel: () => void;
  t: (key: string) => string;
}

function EditLineForm({ line, tripId, onSaved, onCancel, t }: EditLineFormProps) {
  const [amount, setAmount] = useState(String(Math.round(Number(line.originalAmount))));
  const [currency, setCurrency] = useState(line.originalCurrency);
  const [expenseDate, setExpenseDate] = useState(line.expenseDate);
  const [vendor, setVendor] = useState(line.vendor ?? '');
  const [formError, setFormError] = useState<string | null>(null);

  const editMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch(`/travel/${tripId}/expense-lines/${line.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: onSaved,
    onError: (err) => setFormError(getUserMessage(err, t)),
  });

  function handleSave() {
    editMutation.mutate({
      originalAmount: Number(amount),
      originalCurrency: currency,
      expenseDate,
      vendor: vendor || undefined,
    });
  }

  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
      <CurrencyAmountInput
        amount={amount}
        currency={currency}
        currencies={REIMBURSEMENT_CURRENCIES}
        decimalPlaces={currencyDecimalPlaces(currency)}
        onAmountChange={setAmount}
        onCurrencyChange={setCurrency}
      />
      <input
        type="date"
        value={expenseDate}
        onChange={(e) => setExpenseDate(e.target.value)}
        className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
      />
      <input
        type="text"
        value={vendor}
        onChange={(e) => setVendor(e.target.value)}
        placeholder="Vendor"
        className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
      />
      {formError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {formError}
        </p>
      )}
      <div className="flex gap-2">
        <button
          onClick={handleSave}
          disabled={editMutation.isPending}
          className="rounded-lg bg-green-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
        >
          {editMutation.isPending ? '…' : t('save')}
        </button>
        <button
          onClick={onCancel}
          className="rounded-lg border border-neutral-200 bg-white px-4 py-1.5 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          {t('cancel')}
        </button>
      </div>
    </div>
  );
}
