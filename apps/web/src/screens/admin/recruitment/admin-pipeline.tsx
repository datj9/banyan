import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Users } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';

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

type PipelineSummary = Record<Stage, number>;

const STAGE_STYLES: Record<Stage, { bg: string; text: string; border: string; bar: string }> = {
  new: {
    bg: 'bg-neutral-50',
    text: 'text-neutral-700',
    border: 'border-neutral-200',
    bar: 'bg-neutral-400',
  },
  interviewing: {
    bg: 'bg-amber-bg',
    text: 'text-amber',
    border: 'border-amber-border',
    bar: 'bg-amber',
  },
  offer_sent: {
    bg: 'bg-neutral-bg',
    text: 'text-neutral',
    border: 'border-neutral-border',
    bar: 'bg-neutral',
  },
  offer_accepted: {
    bg: 'bg-success-bg',
    text: 'text-success',
    border: 'border-success-border',
    bar: 'bg-success',
  },
  offer_declined: {
    bg: 'bg-amber-bg',
    text: 'text-amber',
    border: 'border-amber-border',
    bar: 'bg-amber',
  },
  hired: {
    bg: 'bg-green-50',
    text: 'text-green-700',
    border: 'border-green-200',
    bar: 'bg-green-400',
  },
  rejected: {
    bg: 'bg-danger-bg',
    text: 'text-danger',
    border: 'border-danger-border',
    bar: 'bg-danger',
  },
  withdrawn: {
    bg: 'bg-neutral-bg',
    text: 'text-neutral',
    border: 'border-neutral-border',
    bar: 'bg-neutral',
  },
};

export function AdminPipeline() {
  const t = useT();
  const navigate = useNavigate();

  const summaryQ = useQuery({
    queryKey: ['admin', 'pipeline', 'summary'],
    queryFn: () => apiFetch<PipelineSummary>('/admin/pipeline/summary'),
  });

  const summary = summaryQ.data;
  const total = summary ? Object.values(summary).reduce((s, v) => s + v, 0) : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/candidates' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('pipeline')}</h1>
          <p className="text-sm text-neutral-500">{t('pipelineDesc')}</p>
        </div>
        <button
          onClick={() => void navigate({ to: '/admin/candidates' })}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          <Users size={14} /> {t('candidates')}
        </button>
      </div>

      {summaryQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {summaryQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(summaryQ.error, t)}
        </p>
      )}

      {summary && (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {STAGES.map((stage) => {
              const count = summary[stage];
              const pct = total > 0 ? Math.round((count / total) * 100) : 0;
              const styles = STAGE_STYLES[stage];
              return (
                <button
                  key={stage}
                  onClick={() => void navigate({ to: '/admin/candidates', search: { stage } })}
                  className={[
                    'rounded-xl border p-4 text-left transition hover:shadow-sm',
                    styles.bg,
                    styles.border,
                  ].join(' ')}
                >
                  <p className={['text-3xl font-bold', styles.text].join(' ')}>{count}</p>
                  <p className={['mt-1 text-xs font-semibold capitalize', styles.text].join(' ')}>
                    {t(`stage_${stage}`)}
                  </p>
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-neutral-200">
                    <div
                      className={['h-full rounded-full transition-all', styles.bar].join(' ')}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-neutral-400">{pct}% of total</p>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <h2 className="mb-4 text-sm font-semibold text-neutral-700">{t('pipelineFunnel')}</h2>
            <div className="space-y-3">
              {STAGES.map((stage) => {
                const count = summary[stage];
                const pct = total > 0 ? (count / total) * 100 : 0;
                const styles = STAGE_STYLES[stage];
                return (
                  <div key={stage} className="flex items-center gap-3">
                    <span className="w-24 shrink-0 text-xs font-medium capitalize text-neutral-600">
                      {t(`stage_${stage}`)}
                    </span>
                    <div className="flex-1 overflow-hidden rounded-full bg-neutral-100 h-4">
                      <div
                        className={['h-full rounded-full transition-all', styles.bar].join(' ')}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-8 text-right text-xs font-semibold text-neutral-700">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="mt-4 text-right text-xs text-neutral-400">
              {total} {t('totalCandidates')}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
