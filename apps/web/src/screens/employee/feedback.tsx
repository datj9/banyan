import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, MessageSquarePlus, Sparkles } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface FeedbackItem {
  id: string;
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

const PAGE_SIZE = 10;

export function FeedbackScreen() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listQ = useQuery({
    queryKey: ['feedback', 'mine', page],
    queryFn: () => apiFetch<ListResponse>(`/feedback/mine?page=${page}&pageSize=${PAGE_SIZE}`),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 3 || body.trim().length < 5) {
      setError(t('feedbackTooShort'));
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/feedback', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), body: body.trim() }),
      });
      setTitle('');
      setBody('');
      setPage(1);
      await qc.invalidateQueries({ queryKey: ['feedback', 'mine'] });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSubmitFailed')));
    } finally {
      setSubmitting(false);
    }
  };

  const items = listQ.data?.items ?? [];
  const total = listQ.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('feedbackTitle')}</h1>
          <p className="text-sm text-neutral-500">{t('feedbackSubtitle')}</p>
        </div>
      </div>

      <form
        onSubmit={submit}
        className="space-y-3 rounded-xl border border-neutral-border bg-neutral-bg/40 p-4"
      >
        <p className="flex items-center gap-1.5 text-sm font-semibold text-neutral">
          <Sparkles size={14} /> {t('feedbackFormHeading')}
        </p>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('feedbackTitlePlaceholder')}
          maxLength={200}
          className="h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={5}
          placeholder={t('feedbackBodyPlaceholder')}
          maxLength={4000}
          className="w-full resize-none rounded-lg border border-neutral-200 bg-white p-3 text-sm outline-none"
        />
        {error && (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <MessageSquarePlus size={14} /> {submitting ? t('submitting') : t('submit')}
        </button>
      </form>

      <div className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('feedbackMineHeading')}
        </h2>
        {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
        {listQ.error && (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {getUserMessage(listQ.error, t)}
          </p>
        )}
        {items.length === 0 && !listQ.isLoading && (
          <p className="rounded-xl border border-dashed border-neutral-200 px-4 py-8 text-center text-sm text-neutral-500">
            {t('feedbackEmptyMine')}
          </p>
        )}
        {items.map((it) => (
          <article key={it.id} className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold text-green-700">{it.title}</p>
              {it.doUpgrade && (
                <span className="rounded-full bg-neutral-bg px-2 py-0.5 text-[10px] font-semibold uppercase text-neutral">
                  {t('feedbackQueuedForUpgrade')}
                </span>
              )}
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-600">{it.body}</p>
            <p className="mt-2 text-[11px] text-neutral-400">
              {new Date(it.submittedAt).toLocaleString()}
            </p>
          </article>
        ))}
      </div>

      {totalPages > 1 && <Pager page={page} totalPages={totalPages} onChange={setPage} />}
    </div>
  );
}

function Pager({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (p: number) => void;
}) {
  const t = useT();
  return (
    <div className="flex items-center justify-between text-sm">
      <button
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 disabled:opacity-40"
      >
        {t('prev')}
      </button>
      <span className="text-xs text-neutral-500">
        {t('pageOf').replace('{n}', String(page)).replace('{total}', String(totalPages))}
      </span>
      <button
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
        className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 disabled:opacity-40"
      >
        {t('next')}
      </button>
    </div>
  );
}
