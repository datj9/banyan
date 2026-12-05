import { useRef, useState, useEffect, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  X,
  Check,
  Sparkles,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { apiStreamFetch } from '@/lib/api';
import { parseSseStream } from '@/lib/sse';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';
import { apiFetch } from '@/lib/api';

// CV_SCAN_STREAM_PATH: single source of truth for the cv scan stream endpoint
const CV_SCAN_STREAM_PATH = '/cv/scan/stream' as const;

// Step codes for Flow A — CV scan from candidates list
const CV_SCAN_STEPS = [
  'upload_received',
  'validating_file',
  'extracting_text',
  'reading_document',
  'analyzing_profile',
  'finalizing_candidate',
  'completed',
] as const;
type CvScanStep = (typeof CV_SCAN_STEPS)[number];

interface ParsedCv {
  fullName: string;
  email: string;
  phone: string | null;
  positionApplied: string | null;
  summary: string | null;
  skills: string[];
}

interface CvScanPartial {
  fullName?: string;
  email?: string;
  phone?: string;
  positionApplied?: string;
  skills?: string[];
  summary?: string;
}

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
export type Stage = (typeof STAGES)[number];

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
  jobOpeningId: string | null;
}

interface JobOpeningOption {
  id: string;
  title: string;
  status: 'open' | 'on_hold' | 'closed';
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

export function buildCandidatesUrl(
  stage: Stage | '',
  range: { start: string; end: string },
): string {
  const params = new URLSearchParams();
  if (stage) params.set('stage', stage);
  if (range.start) params.set('startDate', range.start);
  if (range.end) params.set('endDate', range.end);
  const query = params.toString();
  return `/admin/candidates${query ? `?${query}` : ''}`;
}

// ── Streaming scan timeline ────────────────────────────────────────────────────

interface ScanState {
  isActive: boolean;
  completedSteps: CvScanStep[];
  currentStep: CvScanStep | null;
  partial: CvScanPartial;
  errorMessage: string | null;
}

const INITIAL_SCAN_STATE: ScanState = {
  isActive: false,
  completedSteps: [],
  currentStep: null,
  partial: {},
  errorMessage: null,
};

function ScanTimeline({
  scanState,
  onDismissError,
  t,
}: {
  scanState: ScanState;
  onDismissError: () => void;
  t: (key: string) => string;
}) {
  if (!scanState.isActive && !scanState.errorMessage && !scanState.currentStep) return null;

  const visibleSteps = scanState.isActive
    ? CV_SCAN_STEPS.filter(
        (step) => step !== 'extracting_text' || scanState.currentStep === 'extracting_text',
      )
    : CV_SCAN_STEPS;

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-4">
      <p className="flex items-center gap-2 text-xs font-semibold text-neutral-700">
        <Loader2
          size={13}
          className={scanState.isActive ? 'animate-spin text-green-600' : 'text-neutral-300'}
        />
        {scanState.isActive ? t('cvScanInProgress') : t('analysisComplete')}
      </p>

      {/* Step timeline */}
      <ol className="space-y-1.5">
        {visibleSteps.map((step) => {
          const isDone = scanState.completedSteps.includes(step);
          const isCurrent = scanState.currentStep === step;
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
                {t(`cvScanStep_${step}`)}
              </span>
            </li>
          );
        })}
      </ol>

      {/* Partial fields */}
      {(scanState.partial.fullName ||
        scanState.partial.email ||
        scanState.partial.phone ||
        scanState.partial.positionApplied ||
        (scanState.partial.skills && scanState.partial.skills.length > 0) ||
        scanState.partial.summary) && (
        <div className="rounded-lg border border-neutral-100 bg-neutral-50 p-3 space-y-1.5">
          {scanState.partial.fullName && (
            <p className="text-xs text-neutral-700">
              <span className="font-semibold">{t('cvPartialFullName')}:</span>{' '}
              {scanState.partial.fullName}
            </p>
          )}
          {scanState.partial.email && (
            <p className="text-xs text-neutral-700">
              <span className="font-semibold">{t('cvPartialEmail')}:</span>{' '}
              {scanState.partial.email}
            </p>
          )}
          {scanState.partial.phone && (
            <p className="text-xs text-neutral-700">
              <span className="font-semibold">{t('cvPartialPhone')}:</span>{' '}
              {scanState.partial.phone}
            </p>
          )}
          {scanState.partial.positionApplied && (
            <p className="text-xs text-neutral-700">
              <span className="font-semibold">{t('cvPartialPositionApplied')}:</span>{' '}
              {scanState.partial.positionApplied}
            </p>
          )}
          {Array.isArray(scanState.partial.skills) && scanState.partial.skills.length > 0 && (
            <p className="text-xs text-neutral-700">
              <span className="font-semibold">{t('cvPartialSkills')}:</span>{' '}
              {scanState.partial.skills.join(', ')}
            </p>
          )}
          {scanState.partial.summary && (
            <p className="text-xs text-neutral-700">
              <span className="font-semibold">{t('cvPartialSummary')}:</span>{' '}
              {scanState.partial.summary}
            </p>
          )}
        </div>
      )}

      {/* Error panel */}
      {scanState.errorMessage && (
        <div className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span className="flex-1">{scanState.errorMessage}</span>
          <button
            type="button"
            onClick={onDismissError}
            className="shrink-0 hover:opacity-70"
            aria-label={t('dismiss')}
          >
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

export function AdminCandidates() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [stageFilter, setStageFilter] = useState<Stage | ''>('');
  const [dateRange, setDateRange] = useState<{ start: string; end: string }>({
    start: '',
    end: '',
  });
  const [adding, setAdding] = useState(false);
  const [prefill, setPrefill] = useState<Partial<Candidate> | undefined>(undefined);
  const [scanState, setScanState] = useState<ScanState>(INITIAL_SCAN_STATE);
  const cvInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Abort in-flight scan on unmount
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const onScanFile = async (file: File) => {
    // Abort any previous in-flight scan
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setScanState({
      isActive: true,
      completedSteps: [],
      currentStep: null,
      partial: {},
      errorMessage: null,
    });

    try {
      const fd = new FormData();
      fd.append('cv', file);
      const response = await apiStreamFetch(CV_SCAN_STREAM_PATH, {
        method: 'POST',
        body: fd,
        signal: controller.signal,
      });

      for await (const { event, data } of parseSseStream(response)) {
        if (event === 'status') {
          const payload = JSON.parse(data) as { step: CvScanStep };
          setScanState((prev) => {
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
          const partial = JSON.parse(data) as CvScanPartial;
          setScanState((prev) => ({
            ...prev,
            partial: { ...prev.partial, ...partial },
          }));
        } else if (event === 'done') {
          const full = JSON.parse(data) as ParsedCv;
          setScanState((prev) => ({
            ...prev,
            isActive: false,
            completedSteps: [
              ...prev.completedSteps,
              ...(prev.currentStep ? [prev.currentStep] : []),
            ],
            currentStep: null,
          }));
          setPrefill({
            fullName: full.fullName,
            email: full.email,
            phone: full.phone ?? null,
            positionApplied: full.positionApplied ?? '',
            notes: full.summary ?? null,
          });
          setAdding(true);
          break;
        } else if (event === 'error') {
          const errPayload = JSON.parse(data) as { code?: string; message: string };
          setScanState((prev) => ({
            ...prev,
            isActive: false,
            errorMessage: errPayload.message || t('cvScanStreamFailed'),
          }));
          break;
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setScanState(INITIAL_SCAN_STATE);
        return;
      }
      setScanState((prev) => ({
        ...prev,
        isActive: false,
        errorMessage: getUserMessage(err, t, t('cvScanStreamFailed')),
      }));
    } finally {
      if (cvInputRef.current) cvInputRef.current.value = '';
    }
  };

  const listQ = useQuery({
    queryKey: ['admin', 'candidates', stageFilter, dateRange],
    queryFn: () =>
      apiFetch<{ candidates: Candidate[] }>(buildCandidatesUrl(stageFilter, dateRange)),
  });

  const openingsQ = useQuery({
    queryKey: ['recruitment', 'job-openings', 'selectable'],
    queryFn: () => apiFetch<{ jobOpenings: JobOpeningOption[] }>('/recruitment/job-openings'),
  });

  const candidates = listQ.data?.candidates ?? [];
  const openings = openingsQ.data?.jobOpenings ?? [];
  const openingTitleById = new Map(openings.map((o) => [o.id, o.title]));

  const isStreamActive = scanState.isActive;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('candidates')}</h1>
          <p className="text-sm text-neutral-500">{t('candidatesDesc')}</p>
        </div>
        <button
          onClick={() => navigate({ to: '/admin/pipeline' })}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          {t('pipeline')}
        </button>
        {!adding && (
          <>
            <button
              onClick={() => cvInputRef.current?.click()}
              disabled={isStreamActive}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-border bg-neutral-bg px-3 py-2 text-sm font-semibold text-neutral hover:bg-neutral-bg disabled:opacity-50"
              title={t('cvScanHint')}
            >
              {isStreamActive ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              {isStreamActive ? t('scanning') : t('cvScan')}
            </button>
            <input
              ref={cvInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              disabled={isStreamActive}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onScanFile(file);
              }}
            />
            <button
              onClick={() => {
                setPrefill(undefined);
                setAdding(true);
              }}
              disabled={isStreamActive}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
            >
              <Plus size={16} /> {t('add')}
            </button>
          </>
        )}
      </div>

      {/* Inline scan panel */}
      <ScanTimeline
        scanState={scanState}
        onDismissError={() => setScanState((prev) => ({ ...prev, errorMessage: null }))}
        t={t}
      />

      <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setStageFilter('')}
            className={[
              'rounded-full px-3 py-1 text-xs font-semibold',
              stageFilter === ''
                ? 'bg-green-700 text-white'
                : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200',
            ].join(' ')}
          >
            {t('all')}
          </button>
          {STAGES.map((s) => (
            <button
              key={s}
              onClick={() => setStageFilter(s)}
              className={[
                'rounded-full px-3 py-1 text-xs font-semibold capitalize',
                stageFilter === s
                  ? 'bg-green-700 text-white'
                  : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200',
              ].join(' ')}
            >
              {t(`stage_${s}`)}
            </button>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t('filterStartDate')}
            <input
              type="date"
              value={dateRange.start}
              onChange={(event) =>
                setDateRange((currentRange) => ({ ...currentRange, start: event.target.value }))
              }
              className="mt-1 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm font-normal normal-case tracking-normal text-neutral-700 outline-none"
            />
          </label>
          <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t('filterEndDate')}
            <input
              type="date"
              value={dateRange.end}
              onChange={(event) =>
                setDateRange((currentRange) => ({ ...currentRange, end: event.target.value }))
              }
              className="mt-1 h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm font-normal normal-case tracking-normal text-neutral-700 outline-none"
            />
          </label>
          <button
            type="button"
            onClick={() => setDateRange({ start: '', end: '' })}
            disabled={!dateRange.start && !dateRange.end}
            className="h-10 rounded-lg border border-neutral-200 px-3 text-sm font-semibold text-neutral-600 hover:bg-neutral-50 disabled:opacity-40"
          >
            {t('clear')}
          </button>
        </div>
      </div>

      {adding && (
        <CandidateForm
          initial={prefill}
          openings={openings}
          onCancel={() => {
            setAdding(false);
            setPrefill(undefined);
          }}
          onSave={async (body) => {
            await apiFetch('/admin/candidates', { method: 'POST', body: JSON.stringify(body) });
            await qc.invalidateQueries({ queryKey: ['admin', 'candidates'] });
            setAdding(false);
            setPrefill(undefined);
            setScanState(INITIAL_SCAN_STATE);
          }}
        />
      )}

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {listQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(listQ.error, t)}
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-2.5 text-left">{t('name')}</th>
              <th className="hidden px-4 py-2.5 text-left md:table-cell">{t('position')}</th>
              <th className="px-4 py-2.5 text-left">{t('stage')}</th>
              <th className="hidden px-4 py-2.5 text-left md:table-cell">{t('appliedOn')}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => (
              <tr key={c.id} className="border-t border-neutral-100 hover:bg-neutral-50">
                <td className="px-4 py-3">
                  <p className="font-medium text-green-700">{c.fullName}</p>
                  <p className="text-xs text-neutral-400">{c.email}</p>
                </td>
                <td className="hidden px-4 py-3 text-neutral-600 md:table-cell">
                  <p>{c.positionApplied}</p>
                  {c.jobOpeningId && openingTitleById.has(c.jobOpeningId) && (
                    <p className="text-[10px] uppercase tracking-wide text-neutral-400">
                      {openingTitleById.get(c.jobOpeningId)}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={[
                      'rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize',
                      STAGE_COLORS[c.stage],
                    ].join(' ')}
                  >
                    {t(`stage_${c.stage}`)}
                  </span>
                </td>
                <td className="hidden px-4 py-3 text-neutral-400 md:table-cell">
                  {fmtDate(c.createdAt, dateFormat)}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() =>
                      void navigate({ to: '/admin/candidates/$id', params: { id: c.id } })
                    }
                    className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-neutral-50"
                    aria-label={t('viewDetails')}
                  >
                    <ChevronRight size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {candidates.length === 0 && !listQ.isLoading && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {t('noCandidates')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CandidateForm({
  initial,
  openings,
  onSave,
  onCancel,
}: {
  initial?: Partial<Candidate>;
  openings: JobOpeningOption[];
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [fullName, setFullName] = useState(initial?.fullName ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [positionApplied, setPositionApplied] = useState(initial?.positionApplied ?? '');
  const [source, setSource] = useState(initial?.source ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [jobOpeningId, setJobOpeningId] = useState(initial?.jobOpeningId ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectableOpenings = openings.filter((o) => o.status !== 'closed' || o.id === jobOpeningId);

  const onPickOpening = (nextId: string) => {
    setJobOpeningId(nextId);
    if (!nextId) return;
    const picked = openings.find((o) => o.id === nextId);
    if (picked && !positionApplied.trim()) {
      setPositionApplied(picked.title);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onSave({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        positionApplied: positionApplied.trim(),
        source: source.trim() || undefined,
        notes: notes.trim() || undefined,
        jobOpeningId: jobOpeningId || undefined,
      });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('name')} *
          </label>
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Email *
          </label>
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('jobOpening')}
          </label>
          <select
            value={jobOpeningId}
            onChange={(e) => onPickOpening(e.target.value)}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            <option value="">{t('noJobOpening')}</option>
            {selectableOpenings.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
                {o.status !== 'open' ? ` (${t(`jobStatus_${o.status}`)})` : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t('position')} *
          </label>
          <input
            required
            value={positionApplied}
            onChange={(e) => setPositionApplied(e.target.value)}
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
            {t('source')}
          </label>
          <input
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="LinkedIn, referral…"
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
          <Check size={14} /> {saving ? t('saving') : t('save')}
        </button>
      </div>
    </form>
  );
}
