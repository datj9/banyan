/**
 * Offer action components (HR-18 slice 5).
 *
 * - SendOfferModal      — collects salary/currency/start date/bonus, POSTs
 *                          the offer; routes RECRUIT_OFFER_ROUNDS_PENDING /
 *                          RECRUIT_OFFER_NO_SEQUENCE 409s to inline banners.
 * - OfferDetailPanel    — renders the active offer, its delivery state,
 *                          and HR Accept / Decline controls. Salary numbers
 *                          stay HR-visible only (mirrors server permission).
 */
import { useState, type FormEvent } from 'react';
import { X, Banknote, CalendarDays, CheckCircle2, XCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { ApiError } from '@/lib/errors';
import { formatDate, useDateFormat } from '@/lib/date-format';

export interface Offer {
  id: string;
  candidateId: string;
  salaryAmount: string; // numeric stored as string by pg driver
  salaryCurrency: string;
  bonusAmount: string | null;
  startDate: string;
  deliveryState: 'queued' | 'delivered' | 'bounced' | 'failed';
  declineReason: string | null;
  sentAt: string;
  acceptedAt: string | null;
  declinedAt: string | null;
  deliveredAt: string | null;
}

const DELIVERY_BADGE: Record<Offer['deliveryState'], string> = {
  queued: 'bg-amber-bg text-amber',
  delivered: 'bg-success-bg text-success',
  bounced: 'bg-amber-bg text-amber',
  failed: 'bg-danger-bg text-danger',
};

// ─── SendOfferModal ────────────────────────────────────────────────────────

interface SendOfferModalProps {
  candidateId: string;
  onClose: () => void;
  onSent: () => void | Promise<void>;
}

export function SendOfferModal({ candidateId, onClose, onSent }: SendOfferModalProps) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const fd = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {
      salaryAmount: Number.parseFloat((fd.get('salaryAmount') as string) ?? '0'),
      salaryCurrency: ((fd.get('salaryCurrency') as string) ?? 'IDR').trim().toUpperCase(),
      startDate: fd.get('startDate'),
    };
    const bonus = Number.parseFloat((fd.get('bonusAmount') as string) ?? '');
    if (Number.isFinite(bonus) && bonus > 0) {
      body.bonusAmount = bonus;
    }

    try {
      await apiFetch(`/admin/candidates/${candidateId}/offer`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await onSent();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'RECRUIT_OFFER_ROUNDS_PENDING') {
          setError(t('offerBlockedRoundsPending'));
        } else if (err.code === 'RECRUIT_OFFER_NO_SEQUENCE') {
          setError(t('offerBlockedNoSequence'));
        } else {
          setError(getUserMessage(err, t, t('error')));
        }
      } else {
        setError(getUserMessage(err, t, t('error')));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold text-neutral-800">{t('sendOfferLetter')}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-600"
          >
            <X size={16} />
          </button>
        </div>
        {error && (
          <p className="mb-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="offer-salaryAmount"
                className="mb-1 block text-xs font-semibold text-neutral-600"
              >
                {t('offerSalary')}
              </label>
              <input
                id="offer-salaryAmount"
                name="salaryAmount"
                type="number"
                min={0}
                step="any"
                required
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="offer-salaryCurrency"
                className="mb-1 block text-xs font-semibold text-neutral-600"
              >
                {t('offerCurrency')}
              </label>
              <input
                id="offer-salaryCurrency"
                name="salaryCurrency"
                defaultValue="IDR"
                pattern="[A-Z]{3}"
                maxLength={3}
                required
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm uppercase"
              />
            </div>
            <div>
              <label
                htmlFor="offer-bonusAmount"
                className="mb-1 block text-xs font-semibold text-neutral-600"
              >
                {t('offerBonus')}
              </label>
              <input
                id="offer-bonusAmount"
                name="bonusAmount"
                type="number"
                min={0}
                step="any"
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="offer-startDate"
                className="mb-1 block text-xs font-semibold text-neutral-600"
              >
                {t('offerStartDate')}
              </label>
              <input
                id="offer-startDate"
                name="startDate"
                type="date"
                required
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
            >
              {saving ? t('saving') : t('sendOfferLetter')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── OfferDetailPanel ──────────────────────────────────────────────────────

interface OfferDetailPanelProps {
  candidateId: string;
  offer: Offer;
  onChanged: () => void | Promise<void>;
}

export function OfferDetailPanel({ candidateId, offer, onChanged }: OfferDetailPanelProps) {
  const t = useT();
  const dateFormat = useDateFormat();
  const [showDecline, setShowDecline] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accepted = offer.acceptedAt !== null;
  const declined = offer.declinedAt !== null;

  const handleAccept = async () => {
    setWorking(true);
    setError(null);
    try {
      await apiFetch(`/admin/candidates/${candidateId}/offer/accept`, { method: 'POST' });
      await onChanged();
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setWorking(false);
    }
  };

  const handleDecline = async (reason: string) => {
    setWorking(true);
    setError(null);
    try {
      await apiFetch(`/admin/candidates/${candidateId}/offer/decline`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setShowDecline(false);
      await onChanged();
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-neutral-700">{t('offerDetails')}</h3>
        <span
          className={[
            'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
            DELIVERY_BADGE[offer.deliveryState],
          ].join(' ')}
        >
          {t(`offerDelivery_${offer.deliveryState}`)}
        </span>
      </div>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <ul className="space-y-1 text-xs text-neutral-600">
        <li className="flex items-center gap-2">
          <Banknote size={12} className="text-neutral-400" />
          {t('offerSalary')}:{' '}
          <span className="font-semibold">
            {offer.salaryAmount} {offer.salaryCurrency}
          </span>
        </li>
        {offer.bonusAmount !== null && (
          <li className="flex items-center gap-2">
            <Banknote size={12} className="text-neutral-400" />
            {t('offerBonus')}:{' '}
            <span className="font-semibold">
              {offer.bonusAmount} {offer.salaryCurrency}
            </span>
          </li>
        )}
        <li className="flex items-center gap-2">
          <CalendarDays size={12} className="text-neutral-400" />
          {t('offerStartDate')}: <span className="font-semibold">{offer.startDate}</span>
        </li>
      </ul>

      {!accepted && !declined && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleAccept()}
            disabled={working}
            className="inline-flex items-center gap-1 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white hover:bg-success disabled:opacity-50"
          >
            <CheckCircle2 size={12} /> {t('acceptOffer')}
          </button>
          <button
            type="button"
            onClick={() => setShowDecline(true)}
            disabled={working}
            className="inline-flex items-center gap-1 rounded-lg border border-danger-border px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
          >
            <XCircle size={12} /> {t('declineOffer')}
          </button>
        </div>
      )}

      {accepted && (
        <p className="text-xs font-semibold text-success">
          {t('offerAcceptedOn')} {formatDate(offer.acceptedAt!, dateFormat)}
        </p>
      )}
      {declined && offer.declineReason && (
        <p className="text-xs font-semibold text-danger">
          {t('offerDeclinedReason')}: {offer.declineReason}
        </p>
      )}

      {showDecline && (
        <DeclineModal
          onCancel={() => setShowDecline(false)}
          onConfirm={(reason) => handleDecline(reason)}
          working={working}
        />
      )}
    </div>
  );
}

interface DeclineModalProps {
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
  working: boolean;
}

function DeclineModal({ onCancel, onConfirm, working }: DeclineModalProps) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = () => {
    if (reason.trim().length === 0) {
      setLocalError(t('reasonRequired'));
      return;
    }
    void onConfirm(reason.trim());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold text-neutral-800">{t('declineOffer')}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="text-neutral-400 hover:text-neutral-600"
          >
            <X size={16} />
          </button>
        </div>
        {localError && (
          <p className="mb-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {localError}
          </p>
        )}
        <label
          htmlFor="decline-reason"
          className="mb-1 block text-xs font-semibold text-neutral-600"
        >
          {t('reason')}
        </label>
        <textarea
          id="decline-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={working}
            className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-danger disabled:opacity-50"
          >
            {working ? t('saving') : t('declineOffer')}
          </button>
        </div>
      </div>
    </div>
  );
}
