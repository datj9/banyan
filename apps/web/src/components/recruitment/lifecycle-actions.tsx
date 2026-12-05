/**
 * Recruitment lifecycle action components (HR-18 slice 3).
 *
 * Exports three composable components used by admin-candidate-detail:
 *   - MoveToInterviewingDialog — pick an ordered sequence of round templates
 *   - ScheduleRoundForm         — schedule one interview round with a panel
 *   - InterviewerTypeahead      — debounced search over eligible interviewers
 *
 * All endpoints are gated server-side by isRecruitmentLifecycleV2Enabled and
 * the admin.candidates route permission; the callers must additionally hide
 * the UI behind the feature flag.
 */

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronUp, ChevronDown, X, Search, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { ApiError } from '@/lib/errors';

export interface RoundTemplate {
  id: string;
  name: string;
  description: string | null;
  expectedMinutes: number;
  archivedAt: string | null;
}

export interface EligibleInterviewer {
  id: string;
  email: string;
  role: string;
  fullName: string | null;
}

const INTERVIEW_TYPES = ['phone', 'video', 'onsite'] as const;
type InterviewType = (typeof INTERVIEW_TYPES)[number];

// ─── MoveToInterviewingDialog ──────────────────────────────────────────────

interface MoveToInterviewingDialogProps {
  candidateId: string;
  onClose: () => void;
  onMoved: () => void | Promise<void>;
}

export function MoveToInterviewingDialog({
  candidateId,
  onClose,
  onMoved,
}: MoveToInterviewingDialogProps) {
  const t = useT();
  const [selected, setSelected] = useState<RoundTemplate[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const templatesQuery = useQuery({
    queryKey: ['recruitment', 'round-templates', 'active'],
    queryFn: () => apiFetch<{ roundTemplates: RoundTemplate[] }>('/recruitment/round-templates'),
  });
  const available = useMemo(() => templatesQuery.data?.roundTemplates ?? [], [templatesQuery.data]);

  const add = (tpl: RoundTemplate) => {
    if (selected.some((s) => s.id === tpl.id)) return;
    setSelected((prev) => [...prev, tpl]);
  };
  const remove = (id: string) => setSelected((prev) => prev.filter((s) => s.id !== id));
  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= selected.length) return;
    setSelected((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item!);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (selected.length === 0) {
      setError(t('sequenceRequired'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/admin/candidates/${candidateId}/move-to-interviewing`, {
        method: 'POST',
        body: JSON.stringify({ templateIds: selected.map((s) => s.id) }),
      });
      await onMoved();
      onClose();
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell title={t('moveToInterviewing')} onClose={onClose}>
      {error && (
        <p className="mb-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-neutral-500">
            {t('availableTemplates')}
          </h4>
          {templatesQuery.isLoading && <p className="text-xs text-neutral-400">{t('loading')}</p>}
          <ul className="space-y-1.5">
            {available
              .filter((tpl) => !selected.some((s) => s.id === tpl.id))
              .map((tpl) => (
                <li key={tpl.id}>
                  <button
                    type="button"
                    onClick={() => add(tpl)}
                    className="flex w-full items-center justify-between rounded-md border border-neutral-200 bg-white px-2.5 py-2 text-left text-xs hover:bg-neutral-50"
                  >
                    <span>
                      <span className="font-semibold text-neutral-700">{tpl.name}</span>
                      <span className="ms-2 text-neutral-400">{tpl.expectedMinutes}m</span>
                    </span>
                    <Plus size={12} className="text-neutral-400" />
                  </button>
                </li>
              ))}
          </ul>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-neutral-500">
            {t('selectedSequence')}
          </h4>
          {selected.length === 0 ? (
            <p className="text-xs text-neutral-400">{t('sequenceEmpty')}</p>
          ) : (
            <ol className="space-y-1.5">
              {selected.map((tpl, i) => (
                <li
                  key={tpl.id}
                  className="flex items-center gap-2 rounded-md border border-success-border bg-success-bg px-2.5 py-2 text-xs"
                >
                  <span className="font-mono text-success">{i + 1}.</span>
                  <span className="flex-1 font-semibold text-neutral-700">{tpl.name}</span>
                  <span className="text-neutral-400">{tpl.expectedMinutes}m</span>
                  <div className="inline-flex gap-0.5">
                    <button
                      type="button"
                      onClick={() => move(i, -1)}
                      disabled={i === 0}
                      className="rounded p-1 text-neutral-500 hover:bg-white disabled:opacity-30"
                      title={t('moveUp')}
                    >
                      <ChevronUp size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(i, 1)}
                      disabled={i === selected.length - 1}
                      className="rounded p-1 text-neutral-500 hover:bg-white disabled:opacity-30"
                      title={t('moveDown')}
                    >
                      <ChevronDown size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(tpl.id)}
                      className="rounded p-1 text-danger hover:bg-white"
                      title={t('delete')}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          {t('cancel')}
        </button>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={saving || selected.length === 0}
          className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        >
          {saving ? t('saving') : t('moveAndConfirm')}
        </button>
      </div>
    </DialogShell>
  );
}

// ─── InterviewerTypeahead ──────────────────────────────────────────────────

interface InterviewerTypeaheadProps {
  selected: EligibleInterviewer[];
  onChange: (next: EligibleInterviewer[]) => void;
}

export function InterviewerTypeahead({ selected, onChange }: InterviewerTypeaheadProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const handle = setTimeout(() => setDebounced(query), 200);
    return () => clearTimeout(handle);
  }, [query]);

  const search = useQuery({
    queryKey: ['recruitment', 'eligible-interviewers', debounced],
    queryFn: () =>
      apiFetch<{ interviewers: EligibleInterviewer[] }>(
        `/admin/recruitment/eligible-interviewers${debounced ? `?q=${encodeURIComponent(debounced)}` : ''}`,
      ),
  });

  const candidates = (search.data?.interviewers ?? []).filter(
    (i) => !selected.some((s) => s.id === i.id),
  );

  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {selected.map((i) => (
          <span
            key={i.id}
            className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2.5 py-1 text-xs font-semibold text-success"
          >
            {i.fullName ?? i.email}
            <button
              type="button"
              onClick={() => onChange(selected.filter((s) => s.id !== i.id))}
              className="rounded-full p-0.5 hover:bg-success"
              title={t('remove')}
            >
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
      <div className="relative mt-2">
        <Search size={14} className="absolute start-2 top-1/2 -translate-y-1/2 text-neutral-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('searchInterviewers')}
          aria-label={t('searchInterviewers')}
          className="w-full rounded-lg border border-neutral-200 px-3 py-2 ps-7 text-sm outline-none focus:border-green-600"
        />
        {query.length > 0 && candidates.length > 0 && (
          <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-neutral-200 bg-white text-sm shadow-md">
            {candidates.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => {
                    onChange([...selected, i]);
                    setQuery('');
                  }}
                  className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-neutral-50"
                >
                  <span className="text-neutral-700">{i.fullName ?? i.email}</span>
                  <span className="text-[10px] uppercase text-neutral-400">{i.role}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ─── ScheduleRoundForm ─────────────────────────────────────────────────────

interface ScheduleRoundFormProps {
  candidateId: string;
  defaultSequencePosition?: number;
  onScheduled: () => void | Promise<void>;
}

export function ScheduleRoundForm({
  candidateId,
  defaultSequencePosition,
  onScheduled,
}: ScheduleRoundFormProps) {
  const t = useT();
  const [interviewers, setInterviewers] = useState<EligibleInterviewer[]>([]);
  const [confirmingSamePerson, setConfirmingSamePerson] = useState(false);
  const [pendingPayload, setPendingPayload] = useState<Record<string, unknown> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (payload: Record<string, unknown>) => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/admin/candidates/${candidateId}/rounds`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setInterviewers([]);
      setConfirmingSamePerson(false);
      setPendingPayload(null);
      await onScheduled();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === 'RECRUIT_INTERVIEWER_IS_CANDIDATE'
      ) {
        setPendingPayload(payload);
        setConfirmingSamePerson(true);
        setSaving(false);
        return;
      }
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (interviewers.length === 0) {
      setError(t('interviewerRequired'));
      return;
    }
    const fd = new FormData(e.currentTarget);
    const payload: Record<string, unknown> = {
      scheduledAt: fd.get('scheduledAt'),
      durationMinutes: Number.parseInt((fd.get('durationMinutes') as string) ?? '60', 10),
      interviewType: fd.get('interviewType') as InterviewType,
      location: ((fd.get('location') as string) ?? '').trim() || undefined,
      notes: ((fd.get('notes') as string) ?? '').trim() || undefined,
      interviewerUserIds: interviewers.map((i) => i.id),
      sequencePosition: defaultSequencePosition,
    };
    void submit(payload);
  };

  const confirmAndForce = () => {
    if (!pendingPayload) return;
    void submit({ ...pendingPayload, force: true });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4"
    >
      <h4 className="text-sm font-bold text-neutral-700">{t('scheduleRound')}</h4>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="round-scheduledAt"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('scheduledAt')}
          </label>
          <input
            id="round-scheduledAt"
            name="scheduledAt"
            type="datetime-local"
            required
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
        <div>
          <label
            htmlFor="round-interviewType"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('interviewType')}
          </label>
          <select
            id="round-interviewType"
            name="interviewType"
            required
            defaultValue="video"
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          >
            {INTERVIEW_TYPES.map((typ) => (
              <option key={typ} value={typ}>
                {t(`interviewType_${typ}`)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor="round-duration"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('expectedMinutes')}
          </label>
          <input
            id="round-duration"
            name="durationMinutes"
            type="number"
            min={5}
            max={480}
            defaultValue={60}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
        <div>
          <label
            htmlFor="round-location"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('location')}
          </label>
          <input
            id="round-location"
            name="location"
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-neutral-600">
          {t('interviewers')}
        </label>
        <InterviewerTypeahead selected={interviewers} onChange={setInterviewers} />
      </div>

      <div>
        <label htmlFor="round-notes" className="mb-1 block text-xs font-semibold text-neutral-600">
          {t('notes')}
        </label>
        <textarea
          id="round-notes"
          name="notes"
          rows={2}
          className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
        />
      </div>

      <div className="flex justify-end gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        >
          {saving ? t('saving') : t('scheduleRound')}
        </button>
      </div>

      {confirmingSamePerson && (
        <DialogShell title={t('samePersonWarning')} onClose={() => setConfirmingSamePerson(false)}>
          <p className="mb-4 text-sm text-neutral-600">{t('samePersonWarningDesc')}</p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmingSamePerson(false)}
              className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={confirmAndForce}
              className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-danger"
            >
              {t('scheduleAnyway')}
            </button>
          </div>
        </DialogShell>
      )}
    </form>
  );
}

// ─── DialogShell ───────────────────────────────────────────────────────────

interface DialogShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

function DialogShell({ title, onClose, children }: DialogShellProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-neutral-800">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
