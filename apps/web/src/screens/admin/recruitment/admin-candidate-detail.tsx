import { useState, useRef, useEffect, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import {
  ChevronLeft,
  Upload,
  Download,
  FileText,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Pencil,
  X,
  Check,
  Sparkles,
  BrainCircuit,
  History,
  Trash2,
} from 'lucide-react';
import { apiFetch, apiStreamFetch, getAccessToken } from '@/lib/api';
import { parseSseStream } from '@/lib/sse';
import { isRecruitmentLifecycleV2Enabled } from '@/lib/feature-flags';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';
import {
  MoveToInterviewingDialog,
  ScheduleRoundForm,
} from '@/components/recruitment/lifecycle-actions';
import { FeedbackForm, RoundActionsBar } from '@/components/recruitment/round-actions';
import { useAuth } from '@/providers/auth';
import type { PanelMember } from '@/components/recruitment/round-actions';
import {
  SendOfferModal,
  OfferDetailPanel,
  type Offer,
} from '@/components/recruitment/offer-actions';
import { RejectButton, WithdrawButton } from '@/components/recruitment/reject-withdraw-actions';
import { BecomeEmployeeWizard } from '@/components/recruitment/become-employee-wizard';

/**
 * CV_ANALYZE_STREAM_PATH — single constant for the candidate CV analysis stream endpoint.
 * Keep in one place so it can be reconciled with the backend route easily.
 */
export const CV_ANALYZE_STREAM_PATH = (candidateId: string, fileId: string): string =>
  `/admin/candidates/${candidateId}/files/${fileId}/analyze/stream`;

// Step codes for Flow B — candidate-detail analysis
const CV_ANALYSIS_STEPS = [
  'analysis_requested',
  'loading_cv_file',
  'reading_document',
  'summarizing_experience',
  'extracting_skills',
  'finalizing_summary',
  'completed',
] as const;
type CvAnalysisStep = (typeof CV_ANALYSIS_STEPS)[number];

interface CvAnalysisPartial {
  rawSummary?: string;
  keySkills?: string[];
  experienceYears?: number;
  education?: Array<{ degree: string; institution: string; year?: string | null }>;
  languages?: string[];
  achievements?: string[];
}

interface AnalysisStreamState {
  isActive: boolean;
  completedSteps: CvAnalysisStep[];
  currentStep: CvAnalysisStep | null;
  partial: CvAnalysisPartial;
  errorMessage: string | null;
}

const INITIAL_ANALYSIS_STATE: AnalysisStreamState = {
  isActive: false,
  completedSteps: [],
  currentStep: null,
  partial: {},
  errorMessage: null,
};

const STAGES = [
  'new',
  'interviewing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
  'hired',
  'rejected',
  'withdrawn',
] as const;
type Stage = (typeof STAGES)[number];

interface Candidate {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  positionApplied: string;
  source: string | null;
  notes: string | null;
  stage: Stage;
  createdAt: string;
  updatedAt: string;
}

interface CandidateFile {
  id: string;
  candidateId: string;
  kind: 'cv' | 'offer_letter' | 'reject_letter';
  originalName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
}

interface CandidateEvent {
  id: string;
  candidateId: string;
  eventType: string;
  fromStage: Stage | null;
  toStage: Stage | null;
  actorUserId: string | null;
  payload: Record<string, unknown>;
  occurredAt: string;
}

interface CvSummary {
  id: string;
  status: 'pending' | 'completed' | 'failed';
  keySkills: string[];
  experienceYears: number | null;
  education: Array<{ degree: string; institution: string; year?: string | null }> | null;
  languages: string[] | null;
  achievements: string[] | null;
  rawSummary: string | null;
  errorMessage: string | null;
  createdAt: string;
}

interface DetailData {
  candidate: Candidate;
  files: CandidateFile[];
  latestSummary: CvSummary | null;
}

const STAGE_COLORS: Record<Stage, string> = {
  new: 'bg-neutral-100 text-neutral-700',
  interviewing: 'bg-amber-bg text-amber',
  offer_sent: 'bg-neutral-bg text-neutral',
  offer_accepted: 'bg-success-bg text-success',
  offer_declined: 'bg-amber-bg text-amber',
  hired: 'bg-green-100 text-green-700',
  rejected: 'bg-danger-bg text-danger',
  withdrawn: 'bg-neutral-bg text-neutral',
};

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function formatEventType(eventType: string): string {
  return eventType
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

// ── Analysis stream timeline ───────────────────────────────────────────────────

function AnalysisTimeline({
  streamState,
  t,
}: {
  streamState: AnalysisStreamState;
  t: (key: string) => string;
}) {
  return (
    <div className="space-y-3">
      {/* Step timeline */}
      <ol className="space-y-1.5">
        {CV_ANALYSIS_STEPS.map((step) => {
          const isDone = streamState.completedSteps.includes(step);
          const isCurrent = streamState.currentStep === step;
          return (
            <li key={step} className="flex items-center gap-2 text-xs">
              {isDone ? (
                <Check size={12} className="text-green-600 shrink-0" />
              ) : isCurrent ? (
                <Loader2 size={12} className="animate-spin text-green-500 shrink-0" />
              ) : (
                <span className="h-3 w-3 shrink-0 rounded-full border border-neutral-200" />
              )}
              <span
                className={
                  isDone
                    ? 'text-neutral-700 font-medium'
                    : isCurrent
                      ? 'text-green-700 font-semibold'
                      : 'text-neutral-400'
                }
              >
                {t(`cvAnalysisStep_${step}`)}
              </span>
            </li>
          );
        })}
      </ol>

      {/* Live partial fields */}
      {(streamState.partial.rawSummary ||
        (streamState.partial.keySkills && streamState.partial.keySkills.length > 0) ||
        streamState.partial.experienceYears != null ||
        (streamState.partial.languages && streamState.partial.languages.length > 0)) && (
        <div className="rounded-lg border border-neutral-100 bg-neutral-50 p-3 space-y-2 text-xs text-neutral-700">
          {streamState.partial.experienceYears != null && (
            <p>
              <span className="font-semibold">{t('cvPartialExperienceYears')}:</span>{' '}
              {streamState.partial.experienceYears}
            </p>
          )}
          {Array.isArray(streamState.partial.keySkills) &&
            streamState.partial.keySkills.length > 0 && (
              <p>
                <span className="font-semibold">{t('cvPartialKeySkills')}:</span>{' '}
                {streamState.partial.keySkills.join(', ')}
              </p>
            )}
          {Array.isArray(streamState.partial.languages) &&
            streamState.partial.languages.length > 0 && (
              <p>
                <span className="font-semibold">{t('cvPartialLanguages')}:</span>{' '}
                {streamState.partial.languages.join(', ')}
              </p>
            )}
          {streamState.partial.rawSummary && (
            <p className="leading-relaxed">
              <span className="font-semibold">{t('cvPartialRawSummary')}:</span>{' '}
              {streamState.partial.rawSummary}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function AdminCandidateDetail() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const { id } = useParams({ strict: false });
  const qc = useQueryClient();
  const { user } = useAuth();
  const isLifecycleV2Enabled = isRecruitmentLifecycleV2Enabled();
  const isHr = user?.role === 'hr' || user?.role === 'system_admin';
  const currentUserId = user?.id;

  // Analysis stream state
  const [analysisState, setAnalysisState] = useState<AnalysisStreamState>(INITIAL_ANALYSIS_STATE);
  const analysisAbortRef = useRef<AbortController | null>(null);

  // Abort stream on unmount
  useEffect(() => {
    return () => analysisAbortRef.current?.abort();
  }, []);

  const detailQ = useQuery({
    queryKey: ['admin', 'candidates', 'detail', id],
    // No refetchInterval: streaming replaces the pending poll
    queryFn: () => apiFetch<DetailData>(`/admin/candidates/${id}`),
  });

  const eventsQ = useQuery({
    queryKey: ['admin', 'candidates', 'events', id],
    queryFn: () => apiFetch<{ events: CandidateEvent[] }>(`/admin/candidates/${id}/events`),
    enabled: Boolean(id) && isLifecycleV2Enabled,
  });

  const candidate = detailQ.data?.candidate;
  const files = detailQ.data?.files ?? [];
  const summary = detailQ.data?.latestSummary;
  const events = eventsQ.data?.events ?? [];

  const [editingStage, setEditingStage] = useState(false);
  const [editingInfo, setEditingInfo] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [moveDialogOpen, setMoveDialogOpen] = useState(false);
  const [sendOfferOpen, setSendOfferOpen] = useState(false);
  const [becomeOpen, setBecomeOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sequenceQ = useQuery({
    queryKey: ['admin', 'candidates', 'sequence', id],
    queryFn: () =>
      apiFetch<{
        sequence: Array<{
          id: string;
          position: number;
          templateName: string;
          templateExpectedMinutes: number;
        }>;
      }>(`/admin/candidates/${id}/sequence`),
    enabled: Boolean(id) && isLifecycleV2Enabled && candidate?.stage === 'interviewing',
  });

  const offerStages = new Set(['offer_sent', 'offer_accepted', 'offer_declined', 'hired']);
  const offerQ = useQuery({
    queryKey: ['admin', 'candidates', 'offer', id],
    queryFn: () => apiFetch<{ offer: Offer | null }>(`/admin/candidates/${id}/offer`),
    enabled: Boolean(id) && isLifecycleV2Enabled && !!candidate && offerStages.has(candidate.stage),
  });
  const roundsQ = useQuery({
    queryKey: ['admin', 'candidates', 'rounds', id],
    queryFn: () =>
      apiFetch<{
        rounds: Array<{
          id: string;
          scheduledAt: string;
          interviewType: string;
          sequencePosition: number | null;
          roundOutcome: string;
          panel: Array<PanelMember & { email: string; fullName: string | null }>;
        }>;
      }>(`/admin/candidates/${id}/rounds`),
    enabled: Boolean(id) && isLifecycleV2Enabled && candidate?.stage === 'interviewing',
  });

  const invalidateAfterLifecycleChange = async () => {
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'detail', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'events', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'sequence', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'rounds', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'offer', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates'] });
    await qc.invalidateQueries({ queryKey: ['admin', 'pipeline', 'summary'] });
  };

  const updateStage = async (stage: Stage) => {
    await apiFetch(`/admin/candidates/${id}/stage`, {
      method: 'PATCH',
      body: JSON.stringify({ stage }),
    });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'detail', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'events', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'candidates'] });
    setEditingStage(false);
  };

  /**
   * Start a streamed CV analysis for the given file. Used both after upload
   * and for manual resummarize/retry.
   * If another stream is active it is aborted first.
   */
  const startAnalysisStream = async (fileId: string) => {
    // Abort any previous stream
    analysisAbortRef.current?.abort();
    const controller = new AbortController();
    analysisAbortRef.current = controller;

    setAnalysisState({
      isActive: true,
      completedSteps: [],
      currentStep: null,
      partial: {},
      errorMessage: null,
    });

    try {
      const response = await apiStreamFetch(CV_ANALYZE_STREAM_PATH(id!, fileId), {
        method: 'POST',
        signal: controller.signal,
      });

      for await (const { event, data } of parseSseStream(response)) {
        if (event === 'status') {
          const payload = JSON.parse(data) as { step: CvAnalysisStep };
          setAnalysisState((prev) => {
            const nextCompleted =
              prev.currentStep && prev.currentStep !== payload.step
                ? [...prev.completedSteps, prev.currentStep]
                : prev.completedSteps;
            return {
              ...prev,
              completedSteps: nextCompleted,
              currentStep: payload.step,
            };
          });
        } else if (event === 'partial') {
          const partial = JSON.parse(data) as CvAnalysisPartial;
          setAnalysisState((prev) => ({
            ...prev,
            partial: { ...prev.partial, ...partial },
          }));
        } else if (event === 'done') {
          setAnalysisState((prev) => ({
            ...prev,
            isActive: false,
            completedSteps: [
              ...prev.completedSteps,
              ...(prev.currentStep ? [prev.currentStep] : []),
            ],
            currentStep: null,
          }));
          // Refetch detail so the persisted summary is shown
          await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'detail', id] });
          break;
        } else if (event === 'error') {
          const errPayload = JSON.parse(data) as { code?: string; message: string };
          setAnalysisState((prev) => ({
            ...prev,
            isActive: false,
            errorMessage: errPayload.message || t('cvAnalysisStreamFailed'),
          }));
          break;
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setAnalysisState(INITIAL_ANALYSIS_STATE);
        return;
      }
      setAnalysisState((prev) => ({
        ...prev,
        isActive: false,
        errorMessage: getUserMessage(err, t, t('cvAnalysisStreamFailed')),
      }));
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    let uploadedFileId: string | null = null;
    try {
      const fd = new FormData();
      fd.append('file', file);
      const token = getAccessToken();
      const res = await fetch(`/api/admin/candidates/${id}/files`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      if (!res.ok) {
        const err = (await res.json()) as { message?: string };
        throw new Error(err.message ?? 'Upload failed');
      }
      const uploadResult = (await res.json()) as { id?: string; file?: { id: string } };
      // Support both { id } and { file: { id } } response shapes
      uploadedFileId = uploadResult.id ?? uploadResult.file?.id ?? null;
      await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'detail', id] });
    } catch (err) {
      setUploadError(getUserMessage(err, t, t('errorUploadFailed')));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }

    // Automatically start streamed analysis after successful upload
    if (uploadedFileId) {
      void startAnalysisStream(uploadedFileId);
    }
  };

  const handleDeleteFile = async (fileId: string, originalName: string) => {
    if (!window.confirm(`${t('confirmDeleteCV')}\n\n${originalName}`)) return;
    setDeleteError(null);
    setDeletingFileId(fileId);
    try {
      await apiFetch(`/admin/candidates/${id}/files/${fileId}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'detail', id] });
      await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'events', id] });
    } catch (err) {
      setDeleteError(getUserMessage(err, t, t('errorDeleteFailed')));
    } finally {
      setDeletingFileId(null);
    }
  };

  if (detailQ.isLoading) return <p className="text-sm text-neutral-500">{t('loading')}</p>;
  if (!candidate) return <p className="text-sm text-danger">{t('notFound')}</p>;

  const isAnalysisActive = analysisState.isActive;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/candidates' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{candidate.fullName}</h1>
          <p className="text-sm text-neutral-500">{candidate.positionApplied}</p>
        </div>
        <button
          onClick={() => setEditingInfo(true)}
          className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-neutral-50"
          aria-label={t('edit')}
        >
          <Pencil size={14} />
        </button>
      </div>

      {/* Info card */}
      {editingInfo ? (
        <EditInfoCard
          candidate={candidate}
          onCancel={() => setEditingInfo(false)}
          onSave={async (body) => {
            await apiFetch(`/admin/candidates/${id}`, {
              method: 'PATCH',
              body: JSON.stringify(body),
            });
            await qc.invalidateQueries({ queryKey: ['admin', 'candidates', 'detail', id] });
            setEditingInfo(false);
          }}
          t={t}
        />
      ) : (
        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <Field label="Email" value={candidate.email} />
            <Field label={t('phone')} value={candidate.phone ?? '—'} />
            <Field label={t('source')} value={candidate.source ?? '—'} />
            <Field label={t('appliedOn')} value={fmtDate(candidate.createdAt, dateFormat)} />
            {candidate.notes && (
              <div className="col-span-2">
                <Field label={t('notes')} value={candidate.notes} />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Stage management */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              {t('stage')}
            </p>
            <span
              className={[
                'mt-1 inline-block rounded-full px-3 py-1 text-xs font-semibold capitalize',
                STAGE_COLORS[candidate.stage],
              ].join(' ')}
            >
              {t(`stage_${candidate.stage}`)}
            </span>
          </div>
          <button
            onClick={() => setEditingStage(!editingStage)}
            className="text-xs text-green-700 hover:underline"
          >
            {editingStage ? t('cancel') : t('changeStage')}
          </button>
        </div>
        {editingStage && (
          <div className="mt-3 flex flex-wrap gap-2">
            {STAGES.map((s) => (
              <button
                key={s}
                onClick={() => void updateStage(s)}
                disabled={s === candidate.stage}
                className={[
                  'rounded-full px-3 py-1 text-xs font-semibold capitalize transition',
                  s === candidate.stage
                    ? 'opacity-40 cursor-default ' + STAGE_COLORS[s]
                    : STAGE_COLORS[s] + ' hover:ring-2 hover:ring-offset-1 hover:ring-green-400',
                ].join(' ')}
              >
                {t(`stage_${s}`)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* HR-18 slice 3: move-to-interviewing button */}
      {isLifecycleV2Enabled && candidate.stage === 'new' && (
        <div className="rounded-xl border border-success-border bg-success-bg p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-success-strong">{t('moveToInterviewing')}</h3>
              <p className="text-xs text-success">{t('moveToInterviewingDesc')}</p>
            </div>
            <button
              type="button"
              onClick={() => setMoveDialogOpen(true)}
              className="rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
            >
              {t('moveToInterviewing')}
            </button>
          </div>
        </div>
      )}
      {moveDialogOpen && (
        <MoveToInterviewingDialog
          candidateId={id!}
          onClose={() => setMoveDialogOpen(false)}
          onMoved={invalidateAfterLifecycleChange}
        />
      )}

      {/* HR-18 slice 3: sequence + schedule round */}
      {isLifecycleV2Enabled && candidate.stage === 'interviewing' && (
        <>
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <h3 className="mb-2 text-sm font-bold text-neutral-700">{t('roundSequence')}</h3>
            {sequenceQ.isLoading && <p className="text-xs text-neutral-400">{t('loading')}</p>}
            {!sequenceQ.isLoading && (sequenceQ.data?.sequence ?? []).length === 0 && (
              <p className="text-xs text-neutral-400">{t('sequenceEmpty')}</p>
            )}
            {!sequenceQ.isLoading && (sequenceQ.data?.sequence ?? []).length > 0 && (
              <ol className="space-y-1">
                {(sequenceQ.data?.sequence ?? []).map((step) => {
                  const scheduled = (roundsQ.data?.rounds ?? []).find(
                    (r) => r.sequencePosition === step.position,
                  );
                  return (
                    <li
                      key={step.id}
                      className="flex items-center justify-between rounded-md border border-neutral-200 px-3 py-2 text-xs"
                    >
                      <span>
                        <span className="font-mono text-neutral-500">{step.position}.</span>{' '}
                        <span className="font-semibold text-neutral-700">{step.templateName}</span>
                        <span className="ms-2 text-neutral-400">
                          {step.templateExpectedMinutes}m
                        </span>
                      </span>
                      <span className="text-[10px] uppercase text-neutral-500">
                        {scheduled
                          ? t(`roundOutcome_${scheduled.roundOutcome}`)
                          : t('notScheduled')}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
          {(roundsQ.data?.rounds ?? []).length > 0 && (
            <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
              <h3 className="text-sm font-bold text-neutral-700">{t('scheduledRounds')}</h3>
              {(roundsQ.data?.rounds ?? []).map((round) => {
                const currentUserPanelMember = round.panel.some(
                  (member) => member.userId === currentUserId && member.excusedAt === null,
                );
                const canSubmitFeedback =
                  currentUserPanelMember && round.roundOutcome === 'pending';
                return (
                  <div
                    key={round.id}
                    className="space-y-3 rounded-lg border border-neutral-100 p-3"
                  >
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-semibold text-neutral-700">
                          {round.sequencePosition
                            ? `${t('round')} ${round.sequencePosition}`
                            : t('round')}
                        </p>
                        <p className="text-neutral-500">
                          {fmtDate(round.scheduledAt, dateFormat)} · {round.interviewType}
                        </p>
                      </div>
                      <span className="rounded-full bg-neutral-100 px-2 py-1 uppercase text-neutral-600">
                        {t(`roundOutcome_${round.roundOutcome}`)}
                      </span>
                    </div>
                    {canSubmitFeedback && (
                      <FeedbackForm
                        interviewId={round.id}
                        onSubmitted={invalidateAfterLifecycleChange}
                      />
                    )}
                    <RoundActionsBar
                      interviewId={round.id}
                      candidateId={id!}
                      isHr={isHr}
                      panel={round.panel}
                      onChanged={invalidateAfterLifecycleChange}
                    />
                  </div>
                );
              })}
            </div>
          )}
          {(sequenceQ.data?.sequence ?? []).some(
            (step) =>
              !(roundsQ.data?.rounds ?? []).some((r) => r.sequencePosition === step.position),
          ) && (
            <ScheduleRoundForm
              candidateId={id!}
              defaultSequencePosition={
                (sequenceQ.data?.sequence ?? []).find(
                  (step) =>
                    !(roundsQ.data?.rounds ?? []).some((r) => r.sequencePosition === step.position),
                )?.position
              }
              onScheduled={invalidateAfterLifecycleChange}
            />
          )}
          <div className="rounded-xl border border-success-border bg-success-bg p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-success-strong">{t('sendOfferLetter')}</h3>
                <p className="text-xs text-success">{t('sendOfferLetterDesc')}</p>
              </div>
              {isHr &&
                (() => {
                  const allPassed = (sequenceQ.data?.sequence ?? []).every((step) =>
                    (roundsQ.data?.rounds ?? []).some(
                      (r) => r.sequencePosition === step.position && r.roundOutcome === 'passed',
                    ),
                  );
                  const hasSequence = (sequenceQ.data?.sequence ?? []).length > 0;
                  const disabled = !hasSequence || !allPassed;
                  return (
                    <button
                      type="button"
                      onClick={() => setSendOfferOpen(true)}
                      disabled={disabled}
                      title={disabled ? t('sendOfferDisabledRoundsPending') : undefined}
                      className="rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {t('sendOfferLetter')}
                    </button>
                  );
                })()}
            </div>
          </div>
        </>
      )}

      {/* HR-18 slice 5: offer detail panel (offer_sent and beyond) */}
      {isLifecycleV2Enabled && offerStages.has(candidate.stage) && offerQ.data?.offer && (
        <OfferDetailPanel
          candidateId={id!}
          offer={offerQ.data.offer}
          onChanged={invalidateAfterLifecycleChange}
        />
      )}
      {sendOfferOpen && (
        <SendOfferModal
          candidateId={id!}
          onClose={() => setSendOfferOpen(false)}
          onSent={invalidateAfterLifecycleChange}
        />
      )}

      {/* HR-18 slice 7: reject + withdraw actions */}
      {isLifecycleV2Enabled && (
        <div className="flex flex-wrap gap-2">
          <RejectButton
            candidateId={id!}
            stage={candidate.stage}
            onChanged={invalidateAfterLifecycleChange}
          />
          <WithdrawButton
            candidateId={id!}
            stage={candidate.stage}
            onChanged={invalidateAfterLifecycleChange}
          />
        </div>
      )}

      {/* HR-18 slice 6: become-an-employee wizard (offer_accepted only) */}
      {isLifecycleV2Enabled && candidate.stage === 'offer_accepted' && (
        <div className="rounded-xl border border-success-border bg-success-bg p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-success-strong">{t('becomeAnEmployee')}</h3>
              <p className="text-xs text-success">{t('becomeEmployeeStep1Hint')}</p>
            </div>
            <button
              type="button"
              onClick={() => setBecomeOpen(true)}
              className="rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
            >
              {t('becomeAnEmployee')}
            </button>
          </div>
        </div>
      )}
      {becomeOpen && candidate.stage === 'offer_accepted' && (
        <BecomeEmployeeWizard
          candidate={{
            id: candidate.id,
            fullName: candidate.fullName,
            email: candidate.email,
            phone: candidate.phone,
            positionApplied: candidate.positionApplied,
          }}
          onClose={() => setBecomeOpen(false)}
          onHired={invalidateAfterLifecycleChange}
        />
      )}

      {/* CV Files */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-700">{t('cvFiles')}</h2>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.doc,.docx,image/*"
              onChange={handleFileChange}
              className="hidden"
              disabled={uploading || isAnalysisActive}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || isAnalysisActive}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-800 disabled:opacity-50"
            >
              {uploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
              {uploading ? t('uploading') : t('uploadCV')}
            </button>
          </div>
        </div>
        {uploadError && (
          <p className="mb-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {uploadError}
          </p>
        )}
        {deleteError && (
          <p className="mb-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {deleteError}
          </p>
        )}
        <div className="space-y-2">
          {files.length === 0 && <p className="text-xs text-neutral-400">{t('noCvFiles')}</p>}
          {files.map((f) => {
            const isDeleting = deletingFileId === f.id;
            return (
              <div
                key={f.id}
                className="flex items-center gap-3 rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2"
              >
                <FileText size={16} className="shrink-0 text-neutral-400" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-neutral-700">{f.originalName}</p>
                  <p className="text-[10px] text-neutral-400">
                    {fmtBytes(f.sizeBytes)} · {fmtDate(f.uploadedAt, dateFormat)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const { url } = await apiFetch<{ url: string }>(
                      `/admin/candidates/${id}/files/${f.id}/download-url`,
                      { method: 'POST' },
                    );
                    window.open(url, '_blank', 'noreferrer');
                  }}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-100"
                  aria-label={t('downloadPdf')}
                >
                  <Download size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteFile(f.id, f.originalName)}
                  disabled={isDeleting || isAnalysisActive}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-danger hover:bg-danger-bg disabled:opacity-50"
                  aria-label={t('deleteCV')}
                >
                  {isDeleting ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* History */}
      {isLifecycleV2Enabled && (
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <History size={15} className="text-neutral-500" />
            <h2 className="text-sm font-semibold text-neutral-700">{t('candidateHistory')}</h2>
          </div>
          {eventsQ.isLoading ? (
            <p className="text-xs text-neutral-400">{t('loading')}</p>
          ) : events.length === 0 ? (
            <p className="text-xs text-neutral-400">{t('noCandidateEvents')}</p>
          ) : (
            <div className="space-y-2">
              {events.map((event) => (
                <div
                  key={event.id}
                  className="rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-semibold text-neutral-700">
                      {formatEventType(event.eventType)}
                    </p>
                    <p className="shrink-0 text-[10px] text-neutral-400">
                      {fmtDate(event.occurredAt, dateFormat)}
                    </p>
                  </div>
                  {event.toStage && (
                    <p className="mt-1 text-[11px] text-neutral-500">
                      {event.fromStage ? `${t(`stage_${event.fromStage}`)} → ` : ''}
                      {t(`stage_${event.toStage}`)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* AI Panels — only visible once CV analysis is done (persisted summary exists) */}
      {summary?.status === 'completed' && !isAnalysisActive ? (
        <>
          <FitAnalysisPanel candidateId={id!} t={t} />
          <InterviewQuestionsPanel candidateId={id!} t={t} />
        </>
      ) : summary && summary.status !== 'completed' && !isAnalysisActive ? (
        <p className="rounded-xl border border-amber-border bg-amber-bg px-4 py-3 text-xs text-amber">
          {t('noSummaryForAi')}
        </p>
      ) : null}

      {/* CV Summary */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-700">{t('cvSummary')}</h2>
          {/* Resummarize / retry button — only when not actively streaming */}
          {!isAnalysisActive && files.length > 0 && (
            <button
              onClick={() => {
                const latestFile = files[0];
                if (!latestFile) return;
                void startAnalysisStream(latestFile.id);
              }}
              className="inline-flex items-center gap-1 text-xs text-green-700 hover:underline"
            >
              <RefreshCw size={12} /> {t('resummarize')}
            </button>
          )}
        </div>

        {/* Active stream: show timeline + live partial fields */}
        {isAnalysisActive && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-xs font-semibold text-neutral-700">
              <Loader2 size={13} className="animate-spin text-green-600" />
              {t('cvAnalysisInProgress')}
            </p>
            <AnalysisTimeline streamState={analysisState} t={t} />
          </div>
        )}

        {/* Stream error (does not replace persisted summary) */}
        {!isAnalysisActive && analysisState.errorMessage && (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            <AlertCircle size={13} className="mt-0.5 shrink-0" />
            <span className="flex-1">{analysisState.errorMessage}</span>
            <button
              type="button"
              onClick={() => setAnalysisState((prev) => ({ ...prev, errorMessage: null }))}
              className="shrink-0 hover:opacity-70"
              aria-label={t('dismiss')}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* Persisted summary — only shown after stream completes (not during active stream) */}
        {!isAnalysisActive && summary && (
          <>
            {summary.status === 'completed' && (
              <div className="space-y-4">
                <div className="flex items-center gap-1.5 text-xs text-success font-semibold">
                  <CheckCircle2 size={14} /> {t('analysisComplete')}
                </div>

                {summary.experienceYears != null && (
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t('experienceYears')}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-neutral-700">
                      {summary.experienceYears} {t('years')}
                    </p>
                  </div>
                )}

                {Array.isArray(summary.keySkills) && summary.keySkills.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t('keySkills')}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(summary.keySkills as string[]).map((skill, skillIndex) => (
                        <span
                          key={skillIndex}
                          className="rounded-full bg-info-bg px-2.5 py-0.5 text-[11px] font-medium text-info"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {Array.isArray(summary.education) && summary.education.length > 0 && (
                  <div>
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t('education')}
                    </p>
                    <div className="space-y-1">
                      {summary.education.map((ed, edIndex) => (
                        <p key={edIndex} className="text-xs text-neutral-600">
                          {ed.degree} — {ed.institution}
                          {ed.year ? ` (${ed.year})` : ''}
                        </p>
                      ))}
                    </div>
                  </div>
                )}

                {Array.isArray(summary.languages) && summary.languages.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t('languages')}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(summary.languages as string[]).map((lang, langIndex) => (
                        <span
                          key={langIndex}
                          className="rounded-full bg-info-bg px-2.5 py-0.5 text-[11px] font-medium text-info"
                        >
                          {lang}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {Array.isArray(summary.achievements) && summary.achievements.length > 0 && (
                  <div>
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t('achievements')}
                    </p>
                    <ul className="space-y-0.5">
                      {(summary.achievements as string[]).map((achievement, achievementIndex) => (
                        <li key={achievementIndex} className="text-xs text-neutral-600">
                          • {achievement}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {summary.rawSummary && (
                  <div>
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t('rawSummary')}
                    </p>
                    <p className="text-xs text-neutral-500 leading-relaxed">{summary.rawSummary}</p>
                  </div>
                )}
              </div>
            )}

            {summary.status === 'failed' && !analysisState.errorMessage && (
              <div className="flex items-center gap-2 text-sm text-danger">
                <AlertCircle size={16} />
                {summary.errorMessage ?? t('cvAnalysisFailed')}
              </div>
            )}
          </>
        )}

        {/* No summary yet and no active stream */}
        {!isAnalysisActive && !summary && files.length > 0 && (
          <p className="text-xs text-neutral-400">{t('noSummaryForAi')}</p>
        )}

        {!isAnalysisActive && files.length === 0 && (
          <p className="text-xs text-neutral-400">{t('noCvFiles')}</p>
        )}
      </div>
    </div>
  );
}

// ── AI: Fit Analysis ──────────────────────────────────────────────────────────

interface FitResult {
  matchScore: number;
  strengths: string[];
  gaps: string[];
  recommendation: 'strong_fit' | 'good_fit' | 'partial_fit' | 'poor_fit';
  summary: string;
}

const FIT_COLORS: Record<FitResult['recommendation'], string> = {
  strong_fit: 'bg-success-bg text-success',
  good_fit: 'bg-info-bg text-info',
  partial_fit: 'bg-amber-bg text-amber',
  poor_fit: 'bg-danger-bg text-danger',
};

function FitAnalysisPanel({ candidateId, t }: { candidateId: string; t: (k: string) => string }) {
  const [open, setOpen] = useState(false);
  const [jobDesc, setJobDesc] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<FitResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const analyze = async () => {
    if (!jobDesc.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<FitResult>(`/admin/candidates/${candidateId}/score-fit`, {
        method: 'POST',
        body: JSON.stringify({ jobDescription: jobDesc.trim() }),
      });
      setResult(data);
    } catch (err) {
      setError(getUserMessage(err, t, t('unexpectedError')));
    } finally {
      setLoading(false);
    }
  };

  const scoreColor = result
    ? result.matchScore >= 75
      ? 'text-success'
      : result.matchScore >= 50
        ? 'text-amber'
        : 'text-danger'
    : '';

  return (
    <div className="rounded-xl border border-neutral-border bg-white p-4">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-left"
      >
        <div className="flex items-center gap-2">
          <Sparkles size={15} className="text-neutral" />
          <span className="text-sm font-semibold text-neutral-700">{t('fitAnalysis')}</span>
        </div>
        <span className="text-xs text-neutral">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              {t('jobDesc')}
            </label>
            <textarea
              rows={4}
              value={jobDesc}
              onChange={(e) => setJobDesc(e.target.value)}
              placeholder="Paste the job description here…"
              className="w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs outline-none focus:border-neutral-border"
            />
          </div>

          <button
            onClick={() => void analyze()}
            disabled={loading || !jobDesc.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-neutral px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral disabled:opacity-50"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            {loading ? t('generating') : t('analyzeFit')}
          </button>

          {error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          {result && (
            <div className="space-y-3 rounded-lg border border-neutral-border bg-neutral-bg p-3">
              <div className="flex items-center gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                    {t('matchScore')}
                  </p>
                  <p className={['text-2xl font-bold', scoreColor].join(' ')}>
                    {result.matchScore}
                    <span className="text-sm font-normal text-neutral-400">/100</span>
                  </p>
                </div>
                <span
                  className={[
                    'rounded-full px-3 py-1 text-xs font-semibold capitalize',
                    FIT_COLORS[result.recommendation],
                  ].join(' ')}
                >
                  {t(`fit_${result.recommendation}`)}
                </span>
              </div>

              <p className="text-xs text-neutral-600 leading-relaxed">{result.summary}</p>

              {result.strengths.length > 0 && (
                <div>
                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                    {t('strengths')}
                  </p>
                  <ul className="space-y-0.5">
                    {result.strengths.map((strengthItem, strengthIndex) => (
                      <li key={strengthIndex} className="text-xs text-success">
                        ✓ {strengthItem}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.gaps.length > 0 && (
                <div>
                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                    {t('gaps')}
                  </p>
                  <ul className="space-y-0.5">
                    {result.gaps.map((gapItem, gapIndex) => (
                      <li key={gapIndex} className="text-xs text-amber">
                        △ {gapItem}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── AI: Interview Questions ───────────────────────────────────────────────────

interface Question {
  category: 'technical' | 'behavioral' | 'situational' | 'culture_fit';
  question: string;
  rationale: string;
}

const CATEGORY_COLORS: Record<Question['category'], string> = {
  technical: 'bg-info-bg text-info border-info-border',
  behavioral: 'bg-info-bg text-info border-info-border',
  situational: 'bg-amber-bg text-amber border-amber-border',
  culture_fit: 'bg-success-bg text-success border-success-border',
};

function InterviewQuestionsPanel({
  candidateId,
  t,
}: {
  candidateId: string;
  t: (k: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [interviewType, setInterviewType] = useState<Question['category']>('technical');
  const [count, setCount] = useState(8);
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ questions: Question[] }>(
        `/admin/candidates/${candidateId}/generate-interview-questions`,
        { method: 'POST', body: JSON.stringify({ interviewType, count }) },
      );
      setQuestions(data.questions ?? []);
    } catch (err) {
      setError(getUserMessage(err, t, t('unexpectedError')));
    } finally {
      setLoading(false);
    }
  };

  const grouped = groupBy(questions, (q) => q.category);

  return (
    <div className="rounded-xl border border-info-border bg-white p-4">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-left"
      >
        <div className="flex items-center gap-2">
          <BrainCircuit size={15} className="text-info" />
          <span className="text-sm font-semibold text-neutral-700">{t('interviewQs')}</span>
        </div>
        <span className="text-xs text-info">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-3">
            <div className="w-44 shrink-0">
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                {t('interviewTypeLabel')}
              </label>
              <select
                value={interviewType}
                onChange={(e) => setInterviewType(e.target.value as Question['category'])}
                className="h-9 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-2 text-xs outline-none"
              >
                <option value="technical">{t('category_technical')}</option>
                <option value="behavioral">{t('category_behavioral')}</option>
                <option value="situational">{t('category_situational')}</option>
                <option value="culture_fit">{t('category_culture_fit')}</option>
              </select>
            </div>
            <div className="flex-1 min-w-[120px]">
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                {t('questionCount')}
              </label>
              <input
                type="number"
                min={3}
                max={20}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-2 text-xs outline-none"
              />
            </div>
          </div>

          <button
            onClick={() => void generate()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-info px-3 py-1.5 text-xs font-semibold text-white hover:bg-info disabled:opacity-50"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <BrainCircuit size={12} />}
            {loading ? t('generating') : t('generateQs')}
          </button>

          {error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          {questions.length > 0 && (
            <div className="space-y-4">
              {(Object.entries(grouped) as [Question['category'], Question[]][]).map(
                ([cat, qs]) => (
                  <div key={cat}>
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      {t(`category_${cat}`)}
                    </p>
                    <div className="space-y-2">
                      {qs.map((q, questionIndex) => (
                        <div
                          key={questionIndex}
                          className={['rounded-lg border p-3', CATEGORY_COLORS[cat]].join(' ')}
                        >
                          <p className="text-xs font-medium leading-relaxed">{q.question}</p>
                          <p className="mt-1 text-[10px] opacity-70">{q.rationale}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ),
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function groupBy<T, K extends string>(items: readonly T[], key: (item: T) => K): Record<K, T[]> {
  const out = {} as Record<K, T[]>;
  for (const item of items) {
    const k = key(item);
    out[k] = out[k] ? [...out[k], item] : [item];
  }
  return out;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-0.5 text-sm text-neutral-700">{value}</p>
    </div>
  );
}

function EditInfoCard({
  candidate,
  onSave,
  onCancel,
  t,
}: {
  candidate: Candidate;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
  t: (key: string) => string;
}) {
  const [fullName, setFullName] = useState(candidate.fullName);
  const [phone, setPhone] = useState(candidate.phone ?? '');
  const [positionApplied, setPositionApplied] = useState(candidate.positionApplied);
  const [source, setSource] = useState(candidate.source ?? '');
  const [notes, setNotes] = useState(candidate.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      await onSave({
        fullName: fullName.trim(),
        phone: phone.trim() || undefined,
        positionApplied: positionApplied.trim(),
        source: source.trim() || undefined,
        notes: notes.trim() || undefined,
      });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('name')} *
          </label>
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('phone')}
          </label>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('position')} *
          </label>
          <input
            value={positionApplied}
            onChange={(e) => setPositionApplied(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('source')}
          </label>
          <input
            value={source}
            onChange={(e) => setSource(e.target.value)}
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
          onClick={onCancel}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50"
        >
          <X size={14} /> {t('cancel')}
        </button>
        <button
          onClick={() => void submit()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <Check size={14} /> {saving ? t('saving') : t('save')}
        </button>
      </div>
    </div>
  );
}
