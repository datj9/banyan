import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Plus, ChevronLeft, Calendar, Clock, X, Check, MessageSquare } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface Interview {
  id: string;
  candidateId: string;
  scheduledAt: string;
  durationMinutes: number;
  interviewType: 'phone' | 'video' | 'onsite';
  location: string | null;
  notes: string | null;
  createdByUserId: string;
  createdAt: string;
}

interface Candidate {
  id: string;
  fullName: string;
  positionApplied: string;
}

function fmtDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

const TYPE_LABELS: Record<string, string> = {
  phone: 'Phone',
  video: 'Video',
  onsite: 'Onsite',
};

export function AdminInterviews() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [showing, setShowing] = useState(false);

  const interviewsQ = useQuery({
    queryKey: ['admin', 'interviews'],
    queryFn: () => apiFetch<{ interviews: Interview[] }>('/admin/interviews'),
  });

  const candidatesQ = useQuery({
    queryKey: ['admin', 'candidates', ''],
    queryFn: () => apiFetch<{ candidates: Candidate[] }>('/admin/candidates'),
  });

  const interviews = interviewsQ.data?.interviews ?? [];
  const candidates = candidatesQ.data?.candidates ?? [];
  const candidateMap = Object.fromEntries(candidates.map((c) => [c.id, c]));

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('interviews')}</h1>
          <p className="text-sm text-neutral-500">{t('interviewsDesc')}</p>
        </div>
        {!showing && (
          <button
            onClick={() => setShowing(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={16} /> {t('schedule')}
          </button>
        )}
      </div>

      {showing && (
        <ScheduleForm
          candidates={candidates}
          onCancel={() => setShowing(false)}
          onSave={async (body) => {
            await apiFetch('/admin/interviews', { method: 'POST', body: JSON.stringify(body) });
            await qc.invalidateQueries({ queryKey: ['admin', 'interviews'] });
            setShowing(false);
          }}
        />
      )}

      {interviewsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {interviewsQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(interviewsQ.error, t)}
        </p>
      )}

      <div className="space-y-3">
        {interviews.length === 0 && !interviewsQ.isLoading && (
          <div className="rounded-xl border border-neutral-200 bg-white px-4 py-8 text-center text-sm text-neutral-500">
            {t('noInterviews')}
          </div>
        )}
        {interviews.map((iv) => {
          const candidate = candidateMap[iv.candidateId];
          return (
            <div
              key={iv.id}
              className="flex items-center gap-4 rounded-xl border border-neutral-200 bg-white p-4"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700">
                <Calendar size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-green-700">
                  {candidate?.fullName ?? t('unknown')}
                </p>
                <p className="text-xs text-neutral-500">{candidate?.positionApplied}</p>
                <div className="mt-1 flex flex-wrap gap-3 text-xs text-neutral-400">
                  <span className="flex items-center gap-1">
                    <Calendar size={10} /> {fmtDateTime(iv.scheduledAt)}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock size={10} /> {iv.durationMinutes}min
                  </span>
                  <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-semibold capitalize text-neutral-600">
                    {TYPE_LABELS[iv.interviewType] ?? iv.interviewType}
                  </span>
                  {iv.location && <span>{iv.location}</span>}
                </div>
              </div>
              <button
                onClick={() =>
                  void navigate({ to: '/admin/interviews/$id/feedback', params: { id: iv.id } })
                }
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-50"
                aria-label={t('feedback')}
              >
                <MessageSquare size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ScheduleForm({
  candidates,
  onSave,
  onCancel,
}: {
  candidates: Candidate[];
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [candidateId, setCandidateId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('60');
  const [interviewType, setInterviewType] = useState<'phone' | 'video' | 'onsite'>('video');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!candidateId) {
      setError('Select a candidate');
      return;
    }
    if (!scheduledAt) {
      setError('Date and time required');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onSave({
        candidateId,
        scheduledAt: new Date(scheduledAt).toISOString(),
        durationMinutes: Number(durationMinutes) || 60,
        interviewType,
        location: location.trim() || undefined,
        notes: notes.trim() || undefined,
      });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <h2 className="mb-3 text-sm font-semibold text-neutral-700">{t('scheduleInterview')}</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2">
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('candidate')} *
          </label>
          <select
            required
            value={candidateId}
            onChange={(e) => setCandidateId(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            <option value="">{t('selectCandidate')}</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} — {c.positionApplied}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('dateTime')} *
          </label>
          <input
            type="datetime-local"
            required
            value={scheduledAt}
            onChange={(e) => setScheduledAt(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('duration')} (min)
          </label>
          <input
            type="number"
            min="15"
            step="15"
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('type')}
          </label>
          <select
            value={interviewType}
            onChange={(e) => setInterviewType(e.target.value as 'phone' | 'video' | 'onsite')}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            <option value="phone">Phone</option>
            <option value="video">Video</option>
            <option value="onsite">Onsite</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('location')}
          </label>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Room / link…"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
      </div>
      <div className="mt-3">
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          {t('notes')}
        </label>
        <textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none"
        />
      </div>
      {error && (
        <p className="mt-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50"
        >
          <X size={14} /> {t('cancel')}
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <Check size={14} /> {saving ? t('saving') : t('schedule')}
        </button>
      </div>
    </form>
  );
}
