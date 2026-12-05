import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';

interface LeaveBalanceEntry {
  leaveType: string;
  policyQuota: number;
  quotaOverride: number | null;
  effectiveQuota: number;
  accrued: number;
  used: number;
  carriedIn: number;
  adjustment: number;
  balance: number;
}

function LeaveBalancesTab({ employeeId, t }: { employeeId: string; t: (k: string) => string }) {
  const qc = useQueryClient();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [editingType, setEditingType] = useState<string | null>(null);
  const [quotaInput, setQuotaInput] = useState('');
  const [adjustmentInput, setAdjustmentInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'employee-leave-balances', employeeId, year],
    queryFn: () =>
      apiFetch<{ year: number; balances: LeaveBalanceEntry[] }>(
        `/admin/employees/${employeeId}/leave-balances?year=${year}`,
      ),
  });

  const save = useMutation({
    mutationFn: (leaveType: string) =>
      apiFetch(`/admin/employees/${employeeId}/leave-balances/${leaveType}`, {
        method: 'PATCH',
        body: JSON.stringify({
          year,
          quotaOverride: quotaInput.trim() === '' ? null : Number(quotaInput),
          adjustment: adjustmentInput.trim() === '' ? null : Number(adjustmentInput),
          reason: reasonInput.trim(),
        }),
      }),
    onSuccess: async () => {
      setSaveError(null);
      setEditingType(null);
      await qc.invalidateQueries({
        queryKey: ['admin', 'employee-leave-balances', employeeId, year],
      });
    },
    onError: (e) => setSaveError(getUserMessage(e, t)),
  });

  function openEdit(entry: LeaveBalanceEntry) {
    setEditingType(entry.leaveType);
    setQuotaInput(entry.quotaOverride != null ? String(entry.quotaOverride) : '');
    setAdjustmentInput(entry.adjustment !== 0 ? String(entry.adjustment) : '');
    setReasonInput('');
    setSaveError(null);
  }

  return (
    <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {year} {t('leaveBalancesTab')}
        </span>
        <select
          value={year}
          onChange={(e) => {
            setYear(Number(e.target.value));
            setEditingType(null);
          }}
          className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs text-neutral-600 outline-none focus:border-green-600"
        >
          <option value={currentYear}>{currentYear}</option>
          <option value={currentYear - 1}>{currentYear - 1}</option>
        </select>
      </div>

      {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(error, t)}
        </p>
      )}

      {data && (
        <div className="overflow-x-auto rounded-xl border border-neutral-200">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-3 py-2 text-left">{t('leaveType')}</th>
                <th className="px-3 py-2 text-right">{t('effectiveQuota')}</th>
                <th className="px-3 py-2 text-right">{t('accrued')}</th>
                <th className="px-3 py-2 text-right">{t('used')}</th>
                <th className="px-3 py-2 text-right">{t('balance')}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.balances.map((entry) => (
                <LeaveBalanceRow
                  key={entry.leaveType}
                  entry={entry}
                  isEditing={editingType === entry.leaveType}
                  isCurrentYear={year === currentYear}
                  isSaving={save.isPending}
                  saveError={saveError}
                  quotaInput={quotaInput}
                  adjustmentInput={adjustmentInput}
                  reasonInput={reasonInput}
                  onEdit={() => openEdit(entry)}
                  onCancel={() => {
                    setEditingType(null);
                    setSaveError(null);
                  }}
                  onSave={() => save.mutate(entry.leaveType)}
                  onQuotaChange={setQuotaInput}
                  onAdjustmentChange={setAdjustmentInput}
                  onReasonChange={setReasonInput}
                  t={t}
                />
              ))}
            </tbody>
          </table>
          <div className="border-t border-neutral-100 px-3 py-2">
            <p className="text-[11px] text-neutral-400">
              ★ = {t('adminOverride')} · ({t('policyDefault')}) = from leave policy
            </p>
          </div>
        </div>
      )}

      {year !== currentYear && (
        <p className="text-xs text-amber bg-amber-bg border border-amber-border rounded-md px-3 py-2">
          {t('noPriorYearEdit')}
        </p>
      )}
    </div>
  );
}

function LeaveBalanceRow({
  entry,
  isEditing,
  isCurrentYear,
  isSaving,
  saveError,
  quotaInput,
  adjustmentInput,
  reasonInput,
  onEdit,
  onCancel,
  onSave,
  onQuotaChange,
  onAdjustmentChange,
  onReasonChange,
  t,
}: {
  entry: LeaveBalanceEntry;
  isEditing: boolean;
  isCurrentYear: boolean;
  isSaving: boolean;
  saveError: string | null;
  quotaInput: string;
  adjustmentInput: string;
  reasonInput: string;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  onQuotaChange: (v: string) => void;
  onAdjustmentChange: (v: string) => void;
  onReasonChange: (v: string) => void;
  t: (k: string) => string;
}) {
  return (
    <>
      <tr className="border-t border-neutral-100">
        <td className="px-3 py-2.5 font-medium capitalize text-neutral-700">{entry.leaveType}</td>
        <td className="px-3 py-2.5 text-right">
          {entry.quotaOverride != null ? (
            <span className="rounded bg-green-50 px-1.5 py-0.5 text-[11px] font-semibold text-green-700 border border-green-200">
              {entry.effectiveQuota} ★
            </span>
          ) : (
            <span className="text-xs text-neutral-400">
              {entry.effectiveQuota} ({t('policyDefault')})
            </span>
          )}
        </td>
        <td className="px-3 py-2.5 text-right text-neutral-600">{entry.accrued}</td>
        <td className="px-3 py-2.5 text-right text-neutral-600">{entry.used}</td>
        <td className="px-3 py-2.5 text-right font-semibold text-neutral-800">
          {entry.balance.toFixed(1)}
        </td>
        <td className="px-3 py-2.5 text-right">
          {isCurrentYear && (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 px-2 text-[11px] text-neutral-500 hover:border-green-600 hover:bg-green-50 hover:text-green-700"
            >
              <Pencil size={11} /> {t('editLeaveType')}
            </button>
          )}
        </td>
      </tr>
      {isEditing && (
        <tr className="border-t border-green-100 bg-green-50">
          <td colSpan={6} className="px-3 py-3">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                    {t('quotaOverrideLabel')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    step={0.5}
                    value={quotaInput}
                    onChange={(e) => onQuotaChange(e.target.value)}
                    placeholder={`${t('quotaOverridePlaceholder')} (${entry.policyQuota})`}
                    className="h-8 w-full rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                    {t('adjustmentLabel')}
                  </label>
                  <input
                    type="number"
                    min={-120}
                    max={120}
                    step={0.5}
                    value={adjustmentInput}
                    onChange={(e) => onAdjustmentChange(e.target.value)}
                    placeholder={t('adjustmentPlaceholder')}
                    className="h-8 w-full rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                  {t('reasonLabel')} *
                </label>
                <input
                  value={reasonInput}
                  onChange={(e) => onReasonChange(e.target.value)}
                  placeholder={t('reasonPlaceholder')}
                  className="h-8 w-full rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
                />
              </div>
              {saveError && <p className="text-[11px] text-danger">{saveError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  disabled={isSaving}
                  className="rounded-md border border-neutral-200 px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={onSave}
                  disabled={isSaving || reasonInput.trim().length < 3}
                  className="rounded-md bg-green-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-800 disabled:opacity-50"
                >
                  {isSaving ? t('saving') : t('saveChanges')}
                </button>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export { LeaveBalancesTab };
