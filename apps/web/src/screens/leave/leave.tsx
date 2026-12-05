import { useMemo, useState, useRef, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, History, Paperclip, X } from 'lucide-react';
import { LEAVE_TYPES } from '@/lib/data';
import type { Lang } from '@/lib/i18n';
import { apiFetch, type MeResponse } from '@/lib/api';
import { StatusBadge } from '@/components/status-badge';
import { WorkflowProgress } from '@/components/workflow-progress';
import type { ClaimStatus } from '@/lib/data';
import { useT, useLang } from '@/providers/ui-prefs';
import { getUserMessage, resolveErrorMessage } from '@/lib/errors';
import {
  requestedDays,
  DAY_PORTIONS,
  MULTI_DAY_END_PORTIONS,
  MULTI_DAY_START_PORTIONS,
  type DayPortion,
} from '@/lib/leave';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';
import { hasRole } from '@/components/app-shell';

interface ApiBalance {
  id: string;
  total: number;
  used: number;
  balance: number;
}

interface ApiEmployee {
  id: string;
  countryCode: string;
}

interface ApiHolidayDate {
  dates: string[];
  holidays?: { date: string; name: string }[];
}

function toUtcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toUpcomingHolidayBounds(): { from: string; to: string } {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const inNinetyDays = new Date(today);
  inNinetyDays.setUTCDate(today.getUTCDate() + 90);
  return { from: toUtcDateString(today), to: toUtcDateString(inNinetyDays) };
}

interface ApiLeaveRequest {
  id: string;
  employeeId: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  dayPortion: DayPortion;
  startDayPortion: DayPortion | null;
  endDayPortion: DayPortion | null;
  status: ClaimStatus;
  submittedAt: string;
}

interface ApiTeamTodayEntry {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  dayPortion: DayPortion;
  startDayPortion: DayPortion | null;
  endDayPortion: DayPortion | null;
}

interface ApiTeamTodayResponse {
  costCenter: { id: string; name: string } | null;
  requests: ApiTeamTodayEntry[];
}

interface ApiLeaveCalendarEntry {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  dayPortion: DayPortion;
  startDayPortion: DayPortion | null;
  endDayPortion: DayPortion | null;
  status: string;
  isOwn: boolean;
}

interface ApiLeaveCalendarResponse {
  days: Record<string, ApiLeaveCalendarEntry[]>;
}

function monthLabel(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

function buildCalendarCells(
  year: number,
  month: number,
): Array<{ date: string; day: number | null }> {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ date: string; day: number | null }> = [];
  for (let i = 0; i < first.getUTCDay(); i++) cells.push({ date: '', day: null });
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ date, day });
  }
  while (cells.length % 7 !== 0) cells.push({ date: '', day: null });
  return cells;
}

function toMonthBounds(): { from: string; to: string } {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const from = `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const to = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { from, to };
}

const HOLIDAY_COUNTRIES = new Set(['ID', 'VN']);

function labelFor(id: string, lang: Lang): string {
  const found = LEAVE_TYPES.find((l) => l.id === id);
  return found?.label[lang] ?? id;
}

function fmtDate(iso: string, df: DateFormat): string {
  try {
    return formatDate(iso, df);
  } catch {
    return iso;
  }
}

function portionLabelFor(portion: DayPortion, t: (key: string) => string): string {
  if (portion === 'first_half') return t('firstHalf');
  if (portion === 'second_half') return t('secondHalf');
  return t('fullDay');
}

function isSameDate(startDate: string, endDate: string): boolean {
  return startDate.slice(0, 10) === endDate.slice(0, 10);
}

function formatPortionSummary(request: ApiLeaveRequest, t: (key: string) => string): string {
  const startDayPortion = request.startDayPortion ?? request.dayPortion;
  const endDayPortion = request.endDayPortion ?? 'full';
  if (isSameDate(request.startDate, request.endDate)) {
    return startDayPortion === 'full' ? '' : ` · ${portionLabelFor(startDayPortion, t)}`;
  }

  const labels: string[] = [];
  if (startDayPortion !== 'full')
    labels.push(`${t('startDate')}: ${portionLabelFor(startDayPortion, t)}`);
  if (endDayPortion !== 'full')
    labels.push(`${t('endDate')}: ${portionLabelFor(endDayPortion, t)}`);
  return labels.length === 0 ? '' : ` · ${labels.join(' · ')}`;
}

export function LeaveHome() {
  const t = useT();
  const lang = useLang();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const now = new Date();
  const [calendarMonth, setCalendarMonth] = useState({
    year: now.getUTCFullYear(),
    month: now.getUTCMonth() + 1,
  });
  const balancesQ = useQuery({
    queryKey: ['leave', 'balances'],
    queryFn: () => apiFetch<{ balances: ApiBalance[] }>('/leave/balances'),
  });
  const requestsQ = useQuery({
    queryKey: ['leave', 'mine'],
    queryFn: () => apiFetch<{ requests: ApiLeaveRequest[] }>('/leave'),
  });
  const teamTodayQ = useQuery({
    queryKey: ['leave', 'team-today'],
    queryFn: () => apiFetch<ApiTeamTodayResponse>('/leave/team-today'),
  });
  const calendarQ = useQuery({
    queryKey: ['leave', 'calendar', calendarMonth.year, calendarMonth.month],
    queryFn: () =>
      apiFetch<ApiLeaveCalendarResponse>(
        `/leave/calendar?year=${calendarMonth.year}&month=${calendarMonth.month}`,
      ),
  });
  const meQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<ApiEmployee>('/employees/me'),
  });

  const { from: monthFrom, to: monthTo } = toMonthBounds();
  const countryCode = meQ.data?.countryCode;
  const homeHolidaysEnabled = !!countryCode && HOLIDAY_COUNTRIES.has(countryCode);

  const homeHolidaysQ = useQuery({
    queryKey: ['holidays', countryCode, monthFrom],
    queryFn: () =>
      apiFetch<ApiHolidayDate>(
        `/hr/holidays?country=${countryCode}&from=${monthFrom}&to=${monthTo}`,
      ),
    enabled: homeHolidaysEnabled,
  });

  const monthHolidays = homeHolidaysQ.data?.dates ?? [];

  const cancelMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/leave/${id}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['leave'] });
    },
  });

  const balances = balancesQ.data?.balances ?? [];
  const requests = requestsQ.data?.requests ?? [];
  const teamToday = teamTodayQ.data?.requests ?? [];
  const calendarCells = useMemo(
    () => buildCalendarCells(calendarMonth.year, calendarMonth.month),
    [calendarMonth.year, calendarMonth.month],
  );

  const shiftCalendarMonth = (delta: number) => {
    const next = new Date(Date.UTC(calendarMonth.year, calendarMonth.month - 1 + delta, 1));
    setCalendarMonth({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 });
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('leave')}</h1>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate({ to: '/leave/audit' })}
            className="flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:border-neutral-300"
          >
            <History size={14} /> History
          </button>
          <button
            onClick={() => navigate({ to: '/leave/new' })}
            className="rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            {t('requestLeave')}
          </button>
        </div>
      </div>

      {balancesQ.isLoading && <p className="text-sm text-neutral-500">{t('loadingBalances')}</p>}
      {balancesQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(balancesQ.error, t)}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {balances.map((b) => (
          <div key={b.id} className="rounded-xl border border-neutral-200 bg-white p-5">
            <p className="text-sm font-semibold text-green-700 break-words">
              {labelFor(b.id, lang)}
            </p>
            <div className="mt-4 flex items-baseline gap-1">
              <span className="text-3xl font-bold text-green-700">{b.balance}</span>
              <span className="text-sm text-neutral-500">
                / {b.total} {t('days')}
              </span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-neutral-100">
              <div
                className="h-full rounded-full bg-info"
                style={{ width: `${b.total === 0 ? 0 : (b.used / b.total) * 100}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              {t('used')} {b.used} · {t('available')} {b.balance}
            </p>
          </div>
        ))}
      </div>

      {homeHolidaysEnabled && (
        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {t('publicHolidays')}
          </h2>
          {monthHolidays.length === 0 ? (
            <p className="text-xs text-neutral-400">{t('noUpcomingHolidays')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {monthHolidays.map((date) => (
                <span
                  key={date}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-border bg-amber-bg px-2.5 py-0.5 text-xs font-medium text-amber"
                >
                  {date}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('requests')}
        </h2>
        {requestsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
        {!requestsQ.isLoading && requests.length === 0 && (
          <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center">
            <p className="text-sm text-neutral-500">{t('noLeaveRequests')}</p>
          </div>
        )}
        <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
          {requests.map((r) => (
            <div key={r.id} className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50">
              <button
                type="button"
                onClick={() => navigate({ to: '/leave/$id', params: { id: r.id } })}
                className="flex min-w-0 flex-1 items-start text-left focus:outline-none focus-visible:underline"
                aria-label={`${labelFor(r.leaveType, lang)} ${fmtDate(r.startDate, dateFormat)} ${fmtDate(r.endDate, dateFormat)}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-green-700">
                    {labelFor(r.leaveType, lang)}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {fmtDate(r.startDate, dateFormat)} → {fmtDate(r.endDate, dateFormat)}
                    {formatPortionSummary(r, t)}
                  </p>
                </div>
              </button>
              <div className="flex items-center gap-2">
                <StatusBadge status={r.status} t={t} />
                {r.status === 'pending' && (
                  <button
                    type="button"
                    disabled={cancelMutation.isPending}
                    onClick={() => {
                      if (!confirm(t('confirmCancelClaim'))) return;
                      cancelMutation.mutate(r.id);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-danger-border bg-white px-2 py-1 text-[11px] font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
                    aria-label={t('cancelLeave')}
                  >
                    <X size={12} /> {t('cancel')}
                  </button>
                )}
                <ChevronRight size={14} className="text-neutral-300" aria-hidden />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            Leave calendar
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftCalendarMonth(-1)}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-neutral-300"
            >
              Prev
            </button>
            <span className="min-w-32 text-center text-sm font-semibold text-neutral-700">
              {monthLabel(calendarMonth.year, calendarMonth.month)}
            </span>
            <button
              type="button"
              onClick={() => shiftCalendarMonth(1)}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-neutral-300"
            >
              Next
            </button>
          </div>
        </div>
        {calendarQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
        <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-neutral-200 bg-white text-xs">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <div
              key={d}
              className="border-b border-neutral-100 bg-neutral-50 px-2 py-2 text-center font-semibold text-neutral-500"
            >
              {d}
            </div>
          ))}
          {calendarCells.map((cell, idx) => {
            const leaves = cell.date ? (calendarQ.data?.days[cell.date] ?? []) : [];
            return (
              <div
                key={`${cell.date}-${idx}`}
                className="min-h-24 border-b border-r border-neutral-100 p-2 last:border-r-0"
              >
                {cell.day && <div className="mb-1 font-semibold text-neutral-600">{cell.day}</div>}
                <div className="space-y-1">
                  {leaves.slice(0, 3).map((leave) => (
                    <div
                      key={`${cell.date}-${leave.id}-${leave.employeeId}`}
                      className={
                        leave.isOwn
                          ? 'truncate rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-medium text-green-800'
                          : 'truncate rounded bg-amber-bg px-1.5 py-0.5 text-[10px] font-medium text-amber-strong'
                      }
                      title={`${leave.employeeName} — ${labelFor(leave.leaveType, lang)}`}
                    >
                      {leave.isOwn ? 'Me' : leave.employeeName}
                    </div>
                  ))}
                  {leaves.length > 3 && (
                    <div className="text-[10px] text-neutral-400">+{leaves.length - 3} more</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('onLeaveToday')}
        </h2>
        {teamTodayQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
        {!teamTodayQ.isLoading && teamToday.length === 0 && (
          <p className="text-xs text-neutral-400">{t('noTeamMembers')}</p>
        )}
        {teamToday.length > 0 && (
          <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
            {teamToday.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-neutral-700">
                    {r.employeeName}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {labelFor(r.leaveType, lang)} · {fmtDate(r.startDate, dateFormat)} →{' '}
                    {fmtDate(r.endDate, dateFormat)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ── Attachment types ──────────────────────────────────────────────────────────

interface PendingFile {
  /** Locally-generated key for list rendering (not an API id yet). */
  localId: string;
  file: File;
  /** State during the upload mutation. */
  status: 'pending' | 'uploading' | 'done' | 'error';
}

interface ApiAttachment {
  id: string;
  leaveRequestId: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
}

// ── Attachment picker (used in LeaveNew before submit) ────────────────────────

interface AttachmentPickerProps {
  files: PendingFile[];
  onAdd: (newFiles: PendingFile[]) => void;
  onRemove: (localId: string) => void;
  t: (key: string) => string;
}

function AttachmentPicker({ files, onAdd, onRemove, t }: AttachmentPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;
    const newEntries: PendingFile[] = selected.map((f) => ({
      localId: `${Date.now()}-${Math.random()}`,
      file: f,
      status: 'pending',
    }));
    onAdd(newEntries);
    // Reset the input so the same file can be added again after removal.
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
        {t('attachSupportingDocs')}
      </label>
      <p className="mb-2 text-xs text-neutral-500">{t('attachSupportingDocsHint')}</p>
      {files.length > 0 && (
        <ul className="mb-2 space-y-1">
          {files.map((pf) => (
            <li
              key={pf.localId}
              className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2"
            >
              <span className="truncate text-xs text-neutral-700">{pf.file.name}</span>
              <button
                type="button"
                onClick={() => onRemove(pf.localId)}
                className="shrink-0 text-neutral-400 hover:text-danger"
                aria-label={t('attachmentRemove')}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:border-neutral-300"
      >
        <Paperclip size={13} /> {t('addAttachment')}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        multiple
        className="hidden"
        onChange={handleChange}
        aria-label={t('addAttachment')}
      />
    </div>
  );
}

// ── Attachment list (used in LeaveDetail) ─────────────────────────────────────

interface AttachmentListProps {
  leaveRequestId: string;
  attachments: ApiAttachment[];
  t: (key: string) => string;
}

function AttachmentList({ leaveRequestId, attachments, t }: AttachmentListProps) {
  const [downloadError, setDownloadError] = useState<{ text: string; field?: string } | null>(null);

  if (attachments.length === 0) {
    return <p className="text-xs text-neutral-500">{t('noAttachments')}</p>;
  }

  return (
    <div>
      {downloadError && (
        <p className="mb-2 text-xs text-danger" role="alert">
          {downloadError.text}
        </p>
      )}
      <ul className="space-y-1">
        {attachments.map((att) => (
          <li
            key={att.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2"
          >
            <span className="truncate text-xs text-neutral-700">{att.originalName}</span>
            <a
              href="#"
              className="shrink-0 text-xs font-semibold text-green-700 hover:underline"
              onClick={async (e) => {
                e.preventDefault();
                setDownloadError(null);
                try {
                  const { apiFetch } = await import('@/lib/api');
                  const result = await apiFetch<{ url: string }>(
                    `/leave-files/${leaveRequestId}/${att.id}/download-url`,
                    { method: 'POST' },
                  );
                  if (result?.url) window.open(result.url, '_blank');
                } catch (err) {
                  setDownloadError(resolveErrorMessage(err, t, t('errorDownloadFailed')));
                }
              }}
            >
              {t('attachmentDownload')}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LeaveNew() {
  const t = useT();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  // AC1.4 — default to 'annual' (safe for first-time employees whose balances
  // haven't synced yet). Updated to the first balance row once data loads.
  const [leaveType, setLeaveType] = useState<string>('annual');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [startDayPortion, setStartDayPortion] = useState<DayPortion>('full');
  const [endDayPortion, setEndDayPortion] = useState<DayPortion>('full');
  const [reason, setReason] = useState('');
  const [errorState, setErrorState] = useState<{ text: string; field?: string } | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<PendingFile[]>([]);

  // Share query key with LeaveHome so the cache is warm (AC1.1)
  const balancesQ = useQuery({
    queryKey: ['leave', 'balances'],
    queryFn: () => apiFetch<{ balances: ApiBalance[] }>('/leave/balances'),
  });
  const newMeQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<ApiEmployee>('/employees/me'),
  });

  const newCountryCode = newMeQ.data?.countryCode;
  const upcomingHolidaysEnabled = !!newCountryCode && HOLIDAY_COUNTRIES.has(newCountryCode);
  const { from: upcomingFrom, to: upcomingTo } = toUpcomingHolidayBounds();
  const newHolidaysEnabled =
    !!newCountryCode && HOLIDAY_COUNTRIES.has(newCountryCode) && !!startDate && !!endDate;

  const upcomingHolidaysQ = useQuery({
    queryKey: ['holidays', 'upcoming', newCountryCode],
    queryFn: () =>
      apiFetch<ApiHolidayDate>(
        `/hr/holidays?country=${newCountryCode}&from=${upcomingFrom}&to=${upcomingTo}`,
      ),
    enabled: upcomingHolidaysEnabled,
  });

  const newHolidaysQ = useQuery({
    queryKey: ['holidays', newCountryCode, startDate, endDate],
    queryFn: () =>
      apiFetch<ApiHolidayDate>(
        `/hr/holidays?country=${newCountryCode}&from=${startDate}&to=${endDate}`,
      ),
    enabled: newHolidaysEnabled,
  });

  const holidaySet: ReadonlySet<string> = new Set(newHolidaysQ.data?.dates ?? []);
  const upcomingHolidays = upcomingHolidaysQ.data?.holidays ?? [];
  const dateFormat = useDateFormat();

  const create = useMutation({
    mutationFn: async (body: {
      leaveType: string;
      startDate: string;
      endDate: string;
      dayPortion: DayPortion;
      startDayPortion: DayPortion;
      endDayPortion: DayPortion;
      reason?: string;
    }) => {
      const result = await apiFetch<{ request: { id: string } }>('/leave', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      // Upload pending attachments after the leave request is created.
      // Fire-and-forget failures — we do not block navigation on upload errors.
      if (pendingAttachments.length > 0 && result?.request?.id) {
        const leaveId = result.request.id;
        await Promise.allSettled(
          pendingAttachments.map(async (pf) => {
            const fd = new FormData();
            fd.append('file', pf.file);
            await apiFetch(`/leave-files/${leaveId}`, { method: 'POST', body: fd });
          }),
        );
      }
      return result;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['leave'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      navigate({ to: '/leave' });
    },
    onError: (e) => setErrorState(resolveErrorMessage(e, t, t('errorSubmitFailed'))),
  });

  const isSingleDayRequest = startDate !== '' && endDate !== '' && startDate === endDate;
  // Multi-day start can only be full or second_half; clamp first_half → full
  const effectiveStartDayPortion: DayPortion =
    !isSingleDayRequest && startDayPortion === 'first_half' ? 'full' : startDayPortion;
  // Multi-day end can only be full or first_half; clamp second_half → full
  const effectiveEndDayPortion: DayPortion = isSingleDayRequest
    ? 'full'
    : endDayPortion === 'second_half'
      ? 'full'
      : endDayPortion;

  const balances = balancesQ.data?.balances ?? [];
  const balanceRow = balances.find((b) => b.id === leaveType);

  // Live projection (AC1.2) — excludes public holidays for ID/VN employees
  const projectedDelta =
    startDate && endDate
      ? requestedDays(
          startDate,
          endDate,
          effectiveStartDayPortion,
          effectiveEndDayPortion,
          holidaySet,
        )
      : 0;

  const projectedBalance = balanceRow !== undefined ? balanceRow.balance - projectedDelta : null;

  const exceedsBalance = projectedBalance !== null && projectedBalance < 0;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorState(null);
    if (!startDate) {
      setErrorState({ text: t('errorStartDateRequired'), field: 'startDate' });
      return;
    }
    if (!endDate) {
      setErrorState({ text: t('errorEndDateRequired'), field: 'endDate' });
      return;
    }
    create.mutate({
      leaveType,
      startDate,
      endDate,
      dayPortion: effectiveStartDayPortion,
      startDayPortion: effectiveStartDayPortion,
      endDayPortion: effectiveEndDayPortion,
      reason: reason || undefined,
    });
  };

  const portionLabel = (portion: DayPortion): string => {
    if (portion === 'first_half') return t('firstHalf');
    if (portion === 'second_half') return t('secondHalf');
    return t('fullDay');
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/leave' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-xl font-bold tracking-tight text-green-700">{t('requestLeave')}</h1>
      </div>
      <form
        onSubmit={onSubmit}
        className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5"
      >
        <FieldLabel label={t('leaveType')}>
          <select
            value={leaveType}
            onChange={(e) => setLeaveType(e.target.value)}
            className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm"
          >
            {/* AC1.4 — derive options from live balances so admin-defined
               special quotas (maternity, paternity, hajj, etc.) are visible.
               'annual' is always included as a fallback for employees whose
               balances haven't synced yet. */}
            {(balancesQ.data?.balances?.length ? balancesQ.data.balances : [{ id: 'annual' }]).map(
              (b) => (
                <option key={b.id} value={b.id}>
                  {labelFor(b.id, lang)}
                </option>
              ),
            )}
          </select>
          {errorState?.field === 'leaveType' && (
            <p className="mt-1 text-sm text-danger">{errorState.text}</p>
          )}
        </FieldLabel>

        {/* Balance panel (AC1.1, AC1.2, AC1.3, AC1.4) */}
        {balancesQ.error ? (
          <p className="rounded-md border border-amber-border bg-amber-bg px-3 py-2 text-xs text-amber">
            {t('balanceFetchError')}
          </p>
        ) : balanceRow !== undefined ? (
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm">
            <div className="flex justify-between">
              <span className="text-neutral-500">{t('currentBalance')}</span>
              <span className="font-semibold text-green-700">
                {balanceRow.balance} {t('days')}
              </span>
            </div>
            {startDate && endDate && (
              <div className="mt-1 flex justify-between">
                <span className="text-neutral-500">{t('afterApproval')}</span>
                <span
                  className={`font-semibold ${exceedsBalance ? 'text-danger' : 'text-green-700'}`}
                >
                  {projectedBalance} {t('days')}
                </span>
              </div>
            )}
            {exceedsBalance && (
              <p className="mt-1 text-xs text-danger">{t('exceedsAvailableBalance')}</p>
            )}
          </div>
        ) : !balancesQ.isLoading ? (
          <p className="text-xs text-neutral-500">{t('balanceNotTracked')}</p>
        ) : null}

        {upcomingHolidaysEnabled && (
          <section className="rounded-lg border border-amber-border bg-amber-bg px-4 py-3">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-amber">
              {t('upcomingPublicHolidays')}
            </h2>
            {upcomingHolidays.length === 0 ? (
              <p className="text-xs text-amber/70">{t('noUpcomingHolidays')}</p>
            ) : (
              <div className="space-y-1.5">
                {upcomingHolidays.map((holiday) => (
                  <div
                    key={`${holiday.date}-${holiday.name}`}
                    className="flex justify-between gap-3 text-xs"
                  >
                    <span className="font-medium text-amber-strong">
                      {formatDate(holiday.date, dateFormat)}
                    </span>
                    <span className="text-right text-amber">{holiday.name}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <FieldLabel label={t('startDate')}>
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm"
            />
            {errorState?.field === 'startDate' && (
              <p className="mt-1 text-sm text-danger">{errorState.text}</p>
            )}
          </FieldLabel>
          <FieldLabel label={t('endDate')}>
            <input
              type="date"
              required
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
              className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm"
            />
            {errorState?.field === 'endDate' && (
              <p className="mt-1 text-sm text-danger">{errorState.text}</p>
            )}
          </FieldLabel>
        </div>

        {/* Portion selector (AC2.1) */}
        {isSingleDayRequest ? (
          <FieldLabel label={t('dayPortion')}>
            <PortionToggle
              portions={DAY_PORTIONS}
              selected={startDayPortion}
              onSelect={(portion) => {
                setStartDayPortion(portion);
                setEndDayPortion('full');
              }}
              labelForPortion={portionLabel}
            />
            {['dayPortion', 'startDayPortion', 'endDayPortion'].includes(
              errorState?.field ?? '',
            ) && <p className="mt-1 text-sm text-danger">{errorState?.text}</p>}
          </FieldLabel>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <FieldLabel label={`${t('startDate')} ${t('dayPortion')}`}>
              <PortionToggle
                portions={MULTI_DAY_START_PORTIONS}
                selected={effectiveStartDayPortion}
                onSelect={setStartDayPortion}
                labelForPortion={portionLabel}
              />
              {errorState?.field === 'startDayPortion' && (
                <p className="mt-1 text-sm text-danger">{errorState.text}</p>
              )}
            </FieldLabel>
            <FieldLabel label={`${t('endDate')} ${t('dayPortion')}`}>
              <PortionToggle
                portions={MULTI_DAY_END_PORTIONS}
                selected={effectiveEndDayPortion}
                onSelect={setEndDayPortion}
                labelForPortion={portionLabel}
              />
              {errorState?.field === 'endDayPortion' && (
                <p className="mt-1 text-sm text-danger">{errorState.text}</p>
              )}
            </FieldLabel>
          </div>
        )}

        <FieldLabel label={t('reason')}>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full resize-none rounded-lg border border-neutral-200 bg-white p-3 text-sm"
          />
        </FieldLabel>

        <AttachmentPicker
          files={pendingAttachments}
          onAdd={(newFiles) => setPendingAttachments((prev) => [...prev, ...newFiles])}
          onRemove={(localId) =>
            setPendingAttachments((prev) => prev.filter((f) => f.localId !== localId))
          }
          t={t}
        />

        {errorState && !errorState.field && (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {errorState.text}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => navigate({ to: '/leave' })}
            disabled={create.isPending}
            className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold hover:bg-neutral-50"
          >
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={create.isPending || exceedsBalance}
            className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
          >
            {create.isPending ? t('submitting') : t('submit')}
          </button>
        </div>
      </form>
    </div>
  );
}

function FieldLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
        {label}
      </label>
      {children}
    </div>
  );
}

interface PortionToggleProps {
  portions: readonly DayPortion[];
  selected: DayPortion;
  onSelect: (portion: DayPortion) => void;
  labelForPortion: (portion: DayPortion) => string;
}

function PortionToggle({ portions, selected, onSelect, labelForPortion }: PortionToggleProps) {
  return (
    <div className="flex gap-1">
      {portions.map((portion) => (
        <button
          key={portion}
          type="button"
          onClick={() => onSelect(portion)}
          className={`flex-1 rounded-lg border py-2 text-xs font-semibold transition-colors ${
            selected === portion
              ? 'border-green-700 bg-green-700 text-white'
              : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300'
          }`}
        >
          {labelForPortion(portion)}
        </button>
      ))}
    </div>
  );
}

interface ApiLeaveDetailEmployee {
  id: string;
  fullName: string;
  costCenterId: string | null;
  costCenterName: string | null;
  email: string;
  employeeCode: string;
}

interface ApiLeaveDetailResponse {
  request: ApiLeaveRequest;
  employee: ApiLeaveDetailEmployee | null;
  attachments: ApiAttachment[];
}

export function LeaveDetail() {
  const t = useT();
  const lang = useLang();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { id?: string };
  const leaveId = params.id ?? '';

  const detailQ = useQuery({
    queryKey: ['leave', leaveId],
    queryFn: () => apiFetch<ApiLeaveDetailResponse>(`/leave/${leaveId}`),
    enabled: !!leaveId,
  });

  const meQ = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<MeResponse>('/employees/me'),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/leave/${leaveId}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['leave'] });
    },
  });

  const request = detailQ.data?.request;
  const employee = detailQ.data?.employee;
  const attachments = detailQ.data?.attachments ?? [];
  const me = meQ.data;
  const isOwner = !!request && !!me && me.employee.id === request.employeeId;
  const canCancel =
    !!request &&
    request.status === 'pending' &&
    !!me &&
    (isOwner || hasRole(me.role, me.extraRoles, 'hr', 'system_admin'));

  if (!leaveId) {
    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {t('notFound')}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/leave' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <p className="font-mono text-xs text-neutral-500">{leaveId.slice(0, 8)}</p>
          <h1 className="text-lg font-bold tracking-tight text-green-700">
            {request ? labelFor(request.leaveType, lang) : t('leave')}
          </h1>
        </div>
        {request && <StatusBadge status={request.status} t={t} />}
      </div>

      {detailQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {detailQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(detailQ.error, t)}
        </p>
      )}

      {request && (
        <>
          <div className="space-y-0 rounded-xl border border-neutral-200 bg-white p-2">
            {employee && (
              <DetailRow
                label={t('submittedBy')}
                value={`${employee.fullName} (${employee.employeeCode})`}
              />
            )}
            {employee?.costCenterName && (
              <DetailRow label={t('costCenter')} value={employee.costCenterName} />
            )}
            <DetailRow label={t('startDate')} value={fmtDate(request.startDate, dateFormat)} />
            <DetailRow label={t('endDate')} value={fmtDate(request.endDate, dateFormat)} />
            <DetailRow
              label={t('dayPortion')}
              value={portionLabelFor(request.startDayPortion ?? request.dayPortion, t)}
            />
            {!isSameDate(request.startDate, request.endDate) && (
              <DetailRow
                label={`${t('endDate')} ${t('dayPortion')}`}
                value={portionLabelFor(request.endDayPortion ?? 'full', t)}
              />
            )}
            <DetailRow label={t('submittedOn')} value={fmtDate(request.submittedAt, dateFormat)} />
          </div>

          {attachments.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
                {t('attachSupportingDocs')}
              </h2>
              <div className="rounded-xl border border-neutral-200 bg-white p-4">
                <AttachmentList leaveRequestId={leaveId} attachments={attachments} t={t} />
              </div>
            </section>
          )}

          <WorkflowProgress requestType="leave" subjectId={leaveId} />

          {canCancel && (
            <div className="flex justify-end">
              <button
                disabled={cancelMutation.isPending}
                onClick={() => {
                  if (!confirm(t('confirmCancelClaim'))) return;
                  cancelMutation.mutate();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
              >
                {cancelMutation.isPending ? '…' : t('cancelLeave')}
              </button>
            </div>
          )}
          {cancelMutation.error && (
            <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {getUserMessage(cancelMutation.error, t)}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-neutral-100 px-3 py-2.5 last:border-b-0">
      <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      <span className="min-w-0 break-words text-right text-sm font-medium text-neutral-900">
        {value}
      </span>
    </div>
  );
}
