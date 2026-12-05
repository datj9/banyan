/**
 * Reject + Withdraw action components (HR-18 slice 7).
 *
 * - RejectButton    — opens a modal; if the server returns
 *                     RECRUIT_REJECT_NEEDS_OVERRIDE, prompts HR for a reason
 *                     and retries with `overrideReason`.
 * - WithdrawButton  — opens a modal that requires a reason; disabled at
 *                     terminal stages.
 */
import { useState } from 'react';
import { Ban, X, XCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage, ApiError } from '@/lib/errors';

// Mirrors the server-side WITHDRAW_ELIGIBLE_STAGES set.
const WITHDRAW_ELIGIBLE = new Set([
  'new',
  'interviewing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
]);
// Mirrors REJECT_ELIGIBLE_STAGES.
const REJECT_ELIGIBLE = new Set(['new', 'interviewing', 'offer_sent', 'offer_declined']);

// ─── RejectButton ──────────────────────────────────────────────────────────

interface RejectButtonProps {
  candidateId: string;
  stage: string;
  onChanged: () => void | Promise<void>;
}

export function RejectButton({ candidateId, stage, onChanged }: RejectButtonProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [needsOverride, setNeedsOverride] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!REJECT_ELIGIBLE.has(stage)) return null;

  const submit = async (override?: string) => {
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {};
      if (override) body.overrideReason = override;
      await apiFetch(`/admin/candidates/${candidateId}/reject`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setOpen(false);
      setNeedsOverride(false);
      setReason('');
      await onChanged();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === 'RECRUIT_REJECT_NEEDS_OVERRIDE'
      ) {
        setNeedsOverride(true);
        setError(null);
      } else {
        setError(getUserMessage(err, t, t('error')));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg border border-danger-border px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger-bg"
      >
        <XCircle size={12} /> {t('sendRejectLetter')}
      </button>

      {open && (
        <Modal title={t('sendRejectLetter')} onClose={() => setOpen(false)}>
          {error && (
            <p className="mb-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
          {!needsOverride && (
            <>
              <p className="mb-3 text-sm text-neutral-600">{t('rejectConfirmDesc')}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void submit()}
                  disabled={saving}
                  className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-danger disabled:opacity-50"
                >
                  {saving ? t('saving') : t('sendRejectLetter')}
                </button>
              </div>
            </>
          )}
          {needsOverride && (
            <>
              <p className="mb-3 text-xs text-amber">{t('rejectNeedsOverride')}</p>
              <label
                htmlFor="reject-override"
                className="mb-1 block text-xs font-semibold text-neutral-600"
              >
                {t('rejectOverrideReason')}
              </label>
              <textarea
                id="reject-override"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (reason.trim().length === 0) {
                      setError(t('reasonRequired'));
                      return;
                    }
                    void submit(reason.trim());
                  }}
                  disabled={saving}
                  className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-danger disabled:opacity-50"
                >
                  {saving ? t('saving') : t('sendRejectLetter')}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

// ─── WithdrawButton ───────────────────────────────────────────────────────

interface WithdrawButtonProps {
  candidateId: string;
  stage: string;
  onChanged: () => void | Promise<void>;
}

export function WithdrawButton({ candidateId, stage, onChanged }: WithdrawButtonProps) {
  const t = useT();
  const eligible = WITHDRAW_ELIGIBLE.has(stage);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (reason.trim().length === 0) {
      setError(t('reasonRequired'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/admin/candidates/${candidateId}/withdraw`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setOpen(false);
      setReason('');
      await onChanged();
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={!eligible}
        title={!eligible ? t('withdrawDisabledTerminal') : undefined}
        className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Ban size={12} /> {t('withdrawCandidate')}
      </button>

      {open && (
        <Modal title={t('withdrawCandidate')} onClose={() => setOpen(false)}>
          {error && (
            <p className="mb-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
          <label
            htmlFor="withdraw-reason"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('reason')}
          </label>
          <textarea
            id="withdraw-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
          />
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={saving}
              className="rounded-lg bg-neutral-700 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {saving ? t('saving') : t('withdrawCandidate')}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold text-neutral-800">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-600"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
