import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Calendar, Clock, MapPin, MessageSquare, Users, ChevronLeft } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';

export interface MyInterview {
  id: string;
  scheduledAt: string;
  durationMinutes: number;
  interviewType: string;
  location: string | null;
  sequencePosition: number | null;
  roundOutcome: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  positionApplied: string;
  jobOpeningTitle: string | null;
  panelMembers: { userId: string; fullName: string; email: string }[];
  feedbackSubmitted: boolean;
}

const TYPE_LABELS: Record<string, string> = {
  phone: 'Phone Screen',
  video: 'Video Call',
  onsite: 'Onsite',
  technical: 'Technical',
  hr: 'HR Round',
  manager: 'Manager Round',
  final: 'Final Round',
};

const OUTCOME_BADGE: Record<string, string> = {
  pending: 'bg-amber-bg text-amber-strong',
  pass: 'bg-green-100 text-green-800',
  fail: 'bg-danger-bg text-danger-strong',
  cancelled: 'bg-neutral-100 text-neutral-500',
};

function fmtDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

function InterviewCard({ interview }: { interview: MyInterview }) {
  const navigate = useNavigate();
  const now = new Date();
  const scheduled = new Date(interview.scheduledAt);
  const isPast = scheduled < now;

  return (
    <div
      className={`rounded-xl border p-4 ${
        isPast ? 'border-neutral-200 bg-white' : 'border-green-200 bg-green-50'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {/* Candidate */}
          <div className="mb-2">
            <h3 className="text-base font-semibold text-neutral-900 truncate">
              {interview.candidateName}
            </h3>
            <p className="text-sm text-neutral-500 truncate">{interview.positionApplied}</p>
            {interview.jobOpeningTitle && (
              <p className="text-xs text-neutral-400">{interview.jobOpeningTitle}</p>
            )}
          </div>

          {/* Meta */}
          <div className="space-y-1 text-sm text-neutral-600">
            <div className="flex items-center gap-2">
              <Calendar size={14} className="shrink-0 text-neutral-400" />
              <span>{fmtDateTime(interview.scheduledAt)}</span>
            </div>
            <div className="flex items-center gap-2">
              <Clock size={14} className="shrink-0 text-neutral-400" />
              <span>{interview.durationMinutes} min</span>
              <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-medium">
                {TYPE_LABELS[interview.interviewType] ?? interview.interviewType}
              </span>
            </div>
            {interview.location && (
              <div className="flex items-center gap-2">
                <MapPin size={14} className="shrink-0 text-neutral-400" />
                <span>{interview.location}</span>
              </div>
            )}
          </div>

          {/* Panel */}
          {interview.panelMembers.length > 0 && (
            <div className="mt-2 flex items-center gap-2">
              <Users size={13} className="text-neutral-400" />
              <span className="text-xs text-neutral-500">
                with {interview.panelMembers.map((p) => p.fullName).join(', ')}
              </span>
            </div>
          )}
        </div>

        {/* Right side actions */}
        <div className="flex flex-col items-end gap-2">
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
              OUTCOME_BADGE[interview.roundOutcome] ?? 'bg-neutral-100 text-neutral-600'
            }`}
          >
            {interview.roundOutcome}
          </span>
          {interview.feedbackSubmitted ? (
            <span className="flex items-center gap-1 text-xs text-green-600">
              <Check size={12} />
              Feedback submitted
            </span>
          ) : (
            <button
              onClick={() => navigate({ to: '/feedback', search: { interviewId: interview.id } })}
              className="flex items-center gap-1 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-800"
            >
              <MessageSquare size={12} />
              Give Feedback
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Check({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function InterviewerMyInterviews() {
  const t = useT();
  const navigate = useNavigate();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['interviewer', 'my-interviews'],
    queryFn: () => apiFetch<{ interviews: MyInterview[] }>('/interviewer/my-interviews'),
  });

  const interviews = data?.interviews ?? [];
  const now = new Date();
  const upcoming = interviews.filter((i) => new Date(i.scheduledAt) >= now);
  const past = interviews.filter((i) => new Date(i.scheduledAt) < now);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/home' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('myInterviews')}</h1>
          <p className="text-sm text-neutral-500">{t('myInterviewsDesc')}</p>
        </div>
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-green-200 border-t-green-600" />
        </div>
      )}

      {isError && (
        <div className="rounded-lg border border-danger-border bg-danger-bg p-4 text-sm text-danger">
          {String(error)}
        </div>
      )}

      {!isLoading && interviews.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 py-16 text-center">
          <Calendar size={40} className="mb-3 text-neutral-300" />
          <p className="text-base font-medium text-neutral-600">No interviews assigned</p>
          <p className="mt-1 text-sm text-neutral-400">
            You will see your upcoming interviews here once HR assigns you to a panel.
          </p>
        </div>
      )}

      {!isLoading && upcoming.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500">
            Upcoming ({upcoming.length})
          </h2>
          <div className="space-y-3">
            {upcoming.map((i) => (
              <InterviewCard key={i.id} interview={i} />
            ))}
          </div>
        </section>
      )}

      {!isLoading && past.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500">
            Past ({past.length})
          </h2>
          <div className="space-y-3">
            {past.map((i) => (
              <InterviewCard key={i.id} interview={i} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
