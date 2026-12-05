import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, CheckCircle2, Circle, Sparkles, FileText, Loader2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface FeedbackItem {
  id: string;
  submittedByEmail: string;
  submittedByRole: string;
  title: string;
  body: string;
  doUpgrade: boolean;
  submittedAt: string;
}

interface ListResponse {
  items: FeedbackItem[];
  page: number;
  pageSize: number;
  total: number;
}

type FilterMode = 'all' | 'pending' | 'queued';

const PAGE_SIZE = 20;

export function AdminFeedback() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const queryString = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(PAGE_SIZE),
    });
    if (filter === 'queued') params.set('doUpgrade', 'true');
    if (filter === 'pending') params.set('doUpgrade', 'false');
    return params.toString();
  }, [page, filter]);

  const listQ = useQuery({
    queryKey: ['admin', 'feedback', queryString],
    queryFn: () => apiFetch<ListResponse>(`/admin/feedback?${queryString}`),
  });

  const items = listQ.data?.items ?? [];
  const total = listQ.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const allSelected = items.length > 0 && items.every((it) => selected.has(it.id));

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const toggleAllVisible = () => {
    if (allSelected) {
      const next = new Set(selected);
      items.forEach((it) => next.delete(it.id));
      setSelected(next);
    } else {
      const next = new Set(selected);
      items.forEach((it) => next.add(it.id));
      setSelected(next);
    }
  };

  const bulkUpdate = async (doUpgrade: boolean) => {
    if (selected.size === 0) return;
    setError(null);
    setBusy(true);
    try {
      await apiFetch('/admin/feedback/bulk-upgrade', {
        method: 'PATCH',
        body: JSON.stringify({ ids: Array.from(selected), doUpgrade }),
      });
      setSelected(new Set());
      await qc.invalidateQueries({ queryKey: ['admin', 'feedback'] });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const setFilterAndReset = (mode: FilterMode) => {
    setFilter(mode);
    setPage(1);
    setSelected(new Set());
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('adminFeedbackTitle')}
          </h1>
          <p className="text-sm text-neutral-500">{t('adminFeedbackSubtitle')}</p>
        </div>
        <DraftPlanButton />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'pending', 'queued'] as const).map((mode) => (
          <button
            key={mode}
            onClick={() => setFilterAndReset(mode)}
            className={[
              'rounded-full border px-3 py-1 text-xs font-semibold',
              filter === mode
                ? 'border-green-700 bg-green-700 text-white'
                : 'border-neutral-200 bg-white text-neutral-600 hover:border-neutral-300',
            ].join(' ')}
          >
            {t(`feedbackFilter_${mode}`)}
          </button>
        ))}
        <span className="ms-auto text-xs text-neutral-500">
          {t('feedbackTotalCount').replace('{n}', String(total))}
        </span>
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-border bg-neutral-bg px-4 py-3 text-sm">
          <span className="font-semibold text-neutral-strong">
            {t('feedbackSelectedCount').replace('{n}', String(selected.size))}
          </span>
          <button
            disabled={busy}
            onClick={() => bulkUpdate(true)}
            className="ms-auto inline-flex items-center gap-1.5 rounded-lg bg-neutral px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral disabled:opacity-40"
          >
            <Sparkles size={14} /> {t('feedbackMarkForUpgrade')}
          </button>
          <button
            disabled={busy}
            onClick={() => bulkUpdate(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
          >
            {t('feedbackUnmark')}
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="text-xs text-neutral-500 underline"
          >
            {t('clear')}
          </button>
        </div>
      )}

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="w-10 px-3 py-2.5 text-left">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAllVisible}
                  className="h-4 w-4 rounded border-neutral-300"
                  aria-label="select all visible"
                />
              </th>
              <th className="px-4 py-2.5 text-left">{t('feedbackColTitle')}</th>
              <th className="px-4 py-2.5 text-left">{t('feedbackColFrom')}</th>
              <th className="px-4 py-2.5 text-left">{t('feedbackColSubmitted')}</th>
              <th className="px-4 py-2.5 text-left">{t('feedbackColStatus')}</th>
            </tr>
          </thead>
          <tbody>
            {listQ.isLoading && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {t('loading')}
                </td>
              </tr>
            )}
            {!listQ.isLoading && items.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {t('feedbackEmptyAdmin')}
                </td>
              </tr>
            )}
            {items.map((it) => {
              const isOn = selected.has(it.id);
              return (
                <tr
                  key={it.id}
                  className={[
                    'border-t border-neutral-100 align-top',
                    isOn ? 'bg-neutral-bg/40' : '',
                  ].join(' ')}
                >
                  <td className="px-3 py-3">
                    <input
                      type="checkbox"
                      checked={isOn}
                      onChange={() => toggle(it.id)}
                      className="h-4 w-4 rounded border-neutral-300"
                      aria-label={`select ${it.title}`}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-green-700">{it.title}</p>
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-neutral-600">
                      {it.body}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-600">
                    <p className="font-medium">{it.submittedByEmail}</p>
                    <p className="text-neutral-400">{it.submittedByRole}</p>
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-600">
                    {new Date(it.submittedAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    {it.doUpgrade ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-neutral-bg px-2 py-0.5 text-[10px] font-semibold text-neutral">
                        <CheckCircle2 size={11} /> {t('feedbackQueuedForUpgrade')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                        <Circle size={11} /> {t('feedbackPending')}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 disabled:opacity-40"
          >
            {t('prev')}
          </button>
          <span className="text-xs text-neutral-500">
            {t('pageOf').replace('{n}', String(page)).replace('{total}', String(totalPages))}
          </span>
          <button
            disabled={page >= totalPages}
            onClick={() => setPage(page + 1)}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 disabled:opacity-40"
          >
            {t('next')}
          </button>
        </div>
      )}
    </div>
  );
}

function DraftPlanButton() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draft = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ plan: { id: string } }>('/admin/upgrade-plans/draft', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'feedback'] });
      navigate({ to: `/admin/upgrade-plans/${res.plan.id}` });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSubmitFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        onClick={draft}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-lg bg-neutral px-3 py-2 text-xs font-semibold text-white hover:bg-neutral disabled:opacity-40"
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
        {busy ? t('upgradePlanDrafting') : t('upgradePlanDraftFromQueued')}
      </button>
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-2 py-1 text-[11px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
