import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { ChevronLeft, Star, Send, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface Interview {
  id: string;
  candidateId: string;
  scheduledAt: string;
  durationMinutes: number;
  interviewType: string;
  location: string | null;
}

interface Feedback {
  id: string;
  interviewId: string;
  interviewerUserId: string;
  rating: number;
  strengths: string | null;
  weaknesses: string | null;
  recommendation: 'hire' | 'no_hire' | 'maybe';
  comments: string | null;
  submittedAt: string;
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

const RECOMMENDATIONS = [
  { value: 'hire', label: 'Hire', color: 'text-success bg-success-bg border-success-border' },
  { value: 'no_hire', label: 'No Hire', color: 'text-danger bg-danger-bg border-danger-border' },
  { value: 'maybe', label: 'Maybe', color: 'text-amber bg-amber-bg border-amber-border' },
];

export function AdminInterviewFeedback() {
  const t = useT();
  const navigate = useNavigate();
  const { id } = useParams({ strict: false });
  const qc = useQueryClient();

  const interviewQ = useQuery({
    queryKey: ['admin', 'interviews', id],
    queryFn: () => apiFetch<{ interview: Interview }>(`/admin/interviews/${id}`),
  });

  const feedbackQ = useQuery({
    queryKey: ['admin', 'interviews', id, 'feedback'],
    queryFn: () => apiFetch<{ feedback: Feedback[] }>(`/admin/interviews/${id}/feedback`),
  });

  const interview = interviewQ.data?.interview;
  const feedbackList = feedbackQ.data?.feedback ?? [];

  // Fetch candidate info
  const candidateQ = useQuery({
    queryKey: ['admin', 'candidates', interview?.candidateId ?? ''],
    queryFn: () =>
      apiFetch<{ candidate: Candidate }>(`/admin/candidates/${interview!.candidateId}`),
    enabled: !!interview?.candidateId,
  });
  const candidate = candidateQ.data?.candidate;

  const [rating, setRating] = useState(3);
  const [recommendation, setRecommendation] = useState<'hire' | 'no_hire' | 'maybe'>('maybe');
  const [strengths, setStrengths] = useState('');
  const [weaknesses, setWeaknesses] = useState('');
  const [comments, setComments] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/admin/interviews/${id}/feedback`, {
        method: 'POST',
        body: JSON.stringify({
          rating,
          recommendation,
          strengths: strengths.trim() || undefined,
          weaknesses: weaknesses.trim() || undefined,
          comments: comments.trim() || undefined,
        }),
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'interviews', id, 'feedback'] });
      setSubmitted(true);
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSubmitFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/interviews' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('interviewFeedback')}
          </h1>
          {candidate && (
            <p className="text-sm text-neutral-500">
              {candidate.fullName} — {candidate.positionApplied}
            </p>
          )}
        </div>
      </div>

      {interview && (
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">
            {fmtDateTime(interview.scheduledAt)} · {interview.durationMinutes}min ·{' '}
            <span className="capitalize">{interview.interviewType}</span>
            {interview.location ? ` · ${interview.location}` : ''}
          </p>
        </div>
      )}

      {/* Existing feedback */}
      {feedbackList.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t('existingFeedback')}
          </h2>
          {feedbackList.map((fb) => {
            const rec = RECOMMENDATIONS.find((r) => r.value === fb.recommendation);
            return (
              <div
                key={fb.id}
                className="rounded-xl border border-neutral-200 bg-white p-4 space-y-2"
              >
                <div className="flex items-center gap-3">
                  <div className="flex gap-0.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Star
                        key={n}
                        size={14}
                        className={n <= fb.rating ? 'fill-amber text-amber' : 'text-neutral-200'}
                      />
                    ))}
                  </div>
                  {rec && (
                    <span
                      className={[
                        'rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                        rec.color,
                      ].join(' ')}
                    >
                      {rec.label}
                    </span>
                  )}
                  <span className="ml-auto text-xs text-neutral-400">
                    {fmtDateTime(fb.submittedAt)}
                  </span>
                </div>
                {fb.strengths && (
                  <p className="text-xs text-neutral-600">
                    <span className="font-semibold text-success">+</span> {fb.strengths}
                  </p>
                )}
                {fb.weaknesses && (
                  <p className="text-xs text-neutral-600">
                    <span className="font-semibold text-danger">−</span> {fb.weaknesses}
                  </p>
                )}
                {fb.comments && <p className="text-xs text-neutral-500 italic">{fb.comments}</p>}
              </div>
            );
          })}
        </div>
      )}

      {/* Submit feedback form */}
      {submitted ? (
        <div className="flex items-center gap-3 rounded-xl border border-success-border bg-success-bg p-4">
          <Check size={18} className="text-success" />
          <p className="text-sm font-semibold text-success">{t('feedbackSubmitted')}</p>
        </div>
      ) : (
        <form
          onSubmit={submit}
          className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-4"
        >
          <h2 className="text-sm font-semibold text-neutral-700">{t('submitFeedback')}</h2>

          {/* Star rating */}
          <div>
            <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t('rating')} *
            </label>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setRating(n)}>
                  <Star
                    size={24}
                    className={
                      n <= rating ? 'fill-amber text-amber' : 'text-neutral-300 hover:text-amber'
                    }
                  />
                </button>
              ))}
            </div>
          </div>

          {/* Recommendation */}
          <div>
            <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t('recommendation')} *
            </label>
            <div className="flex gap-2">
              {RECOMMENDATIONS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setRecommendation(r.value as 'hire' | 'no_hire' | 'maybe')}
                  className={[
                    'rounded-lg border px-4 py-2 text-sm font-semibold transition',
                    recommendation === r.value
                      ? r.color
                      : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
                  ].join(' ')}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                {t('strengths')}
              </label>
              <textarea
                rows={3}
                value={strengths}
                onChange={(e) => setStrengths(e.target.value)}
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                {t('weaknesses')}
              </label>
              <textarea
                rows={3}
                value={weaknesses}
                onChange={(e) => setWeaknesses(e.target.value)}
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t('comment')}
            </label>
            <textarea
              rows={2}
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none"
            />
          </div>

          {error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
            >
              <Send size={14} /> {saving ? t('submitting') : t('submitFeedback')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
