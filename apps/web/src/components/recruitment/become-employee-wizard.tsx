/**
 * Become-an-Employee wizard (HR-18 slice 6).
 *
 * Four steps:
 *   1. Basic Info       — read-only summary of the candidate carry-over
 *   2. Employment       — PATCH /admin/employees/:id/employment
 *   3. Payroll Setup    — PATCH /admin/employees/:id/payroll-setup
 *   4. Review & Activate — POST /admin/employees/:id/activate
 *
 * Each step persists to the server so HR can refresh and resume. Activation
 * surfaces server-side StructuredHttpException codes
 * (RECRUIT_ACTIVATE_NEEDS_EMPLOYMENT / _NEEDS_PAYROLL) as inline blockers
 * that link the user back to the missing step.
 */
import { useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, X, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage, ApiError } from '@/lib/errors';

interface DraftEmployee {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  employmentStatus: string;
  jobGrade: string;
  active: boolean;
  candidateId: string | null;
}

interface CandidateLite {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  positionApplied: string;
}

interface BecomeEmployeeWizardProps {
  candidate: CandidateLite;
  onClose: () => void;
  onHired: () => void | Promise<void>;
}

const STATUS_OPTIONS = [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
] as const;

export function BecomeEmployeeWizard({ candidate, onClose, onHired }: BecomeEmployeeWizardProps) {
  const t = useT();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [draft, setDraft] = useState<DraftEmployee | null>(null);
  const [employmentDone, setEmploymentDone] = useState(false);
  const [payrollDone, setPayrollDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const ensureDraft = async (): Promise<DraftEmployee | null> => {
    if (draft) return draft;
    try {
      const res = await apiFetch<{ employee: DraftEmployee }>(
        `/admin/candidates/${candidate.id}/become-employee/draft`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setDraft(res.employee);
      return res.employee;
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
      return null;
    }
  };

  const handleEmployment = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setWorking(true);
    try {
      const d = await ensureDraft();
      if (!d) return;
      const fd = new FormData(e.currentTarget);
      const body = {
        jobGrade: (fd.get('jobGrade') as string).trim(),
        title: ((fd.get('title') as string) ?? '').trim() || undefined,
        targetEmploymentStatus: fd.get('targetEmploymentStatus') as string,
        probationEndDate: ((fd.get('probationEndDate') as string) ?? '').trim() || undefined,
      };
      await apiFetch(`/admin/employees/${d.id}/employment`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setEmploymentDone(true);
      setStep(3);
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setWorking(false);
    }
  };

  const handlePayroll = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setWorking(true);
    try {
      if (!draft) {
        setError(t('error'));
        return;
      }
      const fd = new FormData(e.currentTarget);
      const body = {
        baseSalary: Number.parseFloat((fd.get('baseSalary') as string) ?? '0'),
        bankName: (fd.get('bankName') as string).trim(),
        bankAccount: (fd.get('bankAccount') as string).trim(),
        taxId: (fd.get('taxId') as string).trim(),
        countryCode: ((fd.get('countryCode') as string) ?? '').trim().toUpperCase() || undefined,
      };
      await apiFetch(`/admin/employees/${draft.id}/payroll-setup`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setPayrollDone(true);
      setStep(4);
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setWorking(false);
    }
  };

  const handleActivate = async () => {
    setError(null);
    setWorking(true);
    try {
      if (!draft) {
        setError(t('error'));
        return;
      }
      await apiFetch(`/admin/employees/${draft.id}/activate`, { method: 'POST' });
      await onHired();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'RECRUIT_ACTIVATE_NEEDS_EMPLOYMENT') {
          setError(t('activateBlockedEmployment'));
          setStep(2);
        } else if (err.code === 'RECRUIT_ACTIVATE_NEEDS_PAYROLL') {
          setError(t('activateBlockedPayroll'));
          setStep(3);
        } else {
          setError(getUserMessage(err, t, t('error')));
        }
      } else {
        setError(getUserMessage(err, t, t('error')));
      }
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/50 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-neutral-800">{t('becomeEmployeeWizard')}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-600"
          >
            <X size={16} />
          </button>
        </div>

        <ol className="mb-4 flex items-center gap-2 text-xs">
          {([1, 2, 3, 4] as const).map((s) => (
            <li
              key={s}
              className={[
                'flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold',
                step === s
                  ? 'bg-green-700 text-white'
                  : s < step
                    ? 'bg-success-bg text-success'
                    : 'bg-neutral-100 text-neutral-500',
              ].join(' ')}
            >
              {s < step && <CheckCircle2 size={12} />} {t(`becomeEmployeeStep_${s}`)}
            </li>
          ))}
        </ol>

        {error && (
          <p className="mb-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        {step === 1 && (
          <div className="space-y-3">
            <h4 className="text-sm font-bold text-neutral-700">{t('becomeEmployeeStep_1')}</h4>
            <dl className="grid gap-2 text-sm">
              <Row label={t('fullName')} value={candidate.fullName} />
              <Row label={t('email')} value={candidate.email} />
              <Row label={t('phone')} value={candidate.phone ?? '—'} />
              <Row label={t('position')} value={candidate.positionApplied} />
            </dl>
            <p className="text-xs text-neutral-500">{t('becomeEmployeeStep1Hint')}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  void ensureDraft().then(() => setStep(2));
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
              >
                {t('next')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <form onSubmit={(e) => void handleEmployment(e)} className="space-y-3">
            <h4 className="text-sm font-bold text-neutral-700">{t('becomeEmployeeStep_2')}</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                id="wiz-jobGrade"
                name="jobGrade"
                label={t('jobGrade')}
                required
                placeholder="associate"
              />
              <Field id="wiz-title" name="title" label={t('title')} />
              <div>
                <label
                  htmlFor="wiz-targetEmploymentStatus"
                  className="mb-1 block text-xs font-semibold text-neutral-600"
                >
                  {t('targetEmploymentStatus')}
                </label>
                <select
                  id="wiz-targetEmploymentStatus"
                  name="targetEmploymentStatus"
                  required
                  defaultValue="probation"
                  className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
                >
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {t(`employmentStatus_${s}`)}
                    </option>
                  ))}
                </select>
              </div>
              <Field
                id="wiz-probationEndDate"
                name="probationEndDate"
                type="date"
                label={t('probationEndDate')}
              />
            </div>
            <Footer
              onBack={() => setStep(1)}
              working={working}
              submitLabel={t('next')}
              backLabel={t('back')}
            />
          </form>
        )}

        {step === 3 && (
          <form onSubmit={(e) => void handlePayroll(e)} className="space-y-3">
            <h4 className="text-sm font-bold text-neutral-700">{t('becomeEmployeeStep_3')}</h4>
            <p className="text-xs text-amber">{t('payrollPIINote')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                id="wiz-baseSalary"
                name="baseSalary"
                label={t('baseSalary')}
                type="number"
                required
              />
              <Field
                id="wiz-countryCode"
                name="countryCode"
                label={t('countryCode')}
                maxLength={2}
              />
              <Field id="wiz-bankName" name="bankName" label={t('bankName')} required />
              <Field id="wiz-bankAccount" name="bankAccount" label={t('bankAccount')} required />
              <Field id="wiz-taxId" name="taxId" label={t('taxId')} required />
            </div>
            <Footer
              onBack={() => setStep(2)}
              working={working}
              submitLabel={t('next')}
              backLabel={t('back')}
            />
          </form>
        )}

        {step === 4 && (
          <div className="space-y-3">
            <h4 className="text-sm font-bold text-neutral-700">{t('becomeEmployeeStep_4')}</h4>
            <p className="text-sm text-neutral-600">{t('reviewAndActivateDesc')}</p>
            <ul className="space-y-1 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs">
              <li>
                {employmentDone ? '✅' : '⚠️'} {t('employmentStep')}
              </li>
              <li>
                {payrollDone ? '✅' : '⚠️'} {t('payrollStep')}
              </li>
            </ul>
            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-3 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
              >
                <ChevronLeft size={14} /> {t('back')}
              </button>
              <button
                type="button"
                onClick={() => void handleActivate()}
                disabled={working}
                className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
              >
                {working ? t('saving') : t('activateEmployee')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-neutral-100 py-1.5">
      <dt className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{label}</dt>
      <dd className="text-sm text-neutral-700">{value}</dd>
    </div>
  );
}

interface FieldProps {
  id: string;
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
}

function Field({ id, name, label, type = 'text', required, placeholder, maxLength }: FieldProps) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-neutral-600">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        required={required}
        placeholder={placeholder}
        maxLength={maxLength}
        className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
      />
    </div>
  );
}

interface FooterProps {
  onBack: () => void;
  working: boolean;
  submitLabel: string;
  backLabel: string;
}

function Footer({ onBack, working, submitLabel, backLabel }: FooterProps) {
  return (
    <div className="flex justify-between">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-3 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
      >
        <ChevronLeft size={14} /> {backLabel}
      </button>
      <button
        type="submit"
        disabled={working}
        className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
      >
        {working ? '…' : submitLabel} <ChevronRight size={14} />
      </button>
    </div>
  );
}
