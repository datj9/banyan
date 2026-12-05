import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, FileText, ChevronRight } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface PlanRow {
  id: string;
  title: string;
  status: 'draft' | 'confirmed' | 'applied' | 'archived';
  llmModel: string;
  generatedAt: string;
  confirmedAt: string | null;
  appliedAt: string | null;
  hasPatch: boolean;
}

interface ListResponse {
  items: PlanRow[];
  page: number;
  pageSize: number;
  total: number;
}

type FilterMode = 'all' | PlanRow['status'];

const PAGE_SIZE = 20;

export function AdminUpgradePlans() {
  const t = useT();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<FilterMode>('all');

  const queryString = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (filter !== 'all') params.set('status', filter);
    return params.toString();
  }, [page, filter]);

  const listQ = useQuery({
    queryKey: ['admin', 'upgradePlans', queryString],
    queryFn: () => apiFetch<ListResponse>(`/admin/upgrade-plans?${queryString}`),
  });

  const items = listQ.data?.items ?? [];
  const total = listQ.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const setFilterAndReset = (mode: FilterMode) => {
    setFilter(mode);
    setPage(1);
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
            {t('upgradePlansTitle')}
          </h1>
          <p className="text-sm text-neutral-500">{t('upgradePlansSubtitle')}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'draft', 'confirmed', 'applied', 'archived'] as const).map((mode) => (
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
            {t(`upgradePlanFilter_${mode}`)}
          </button>
        ))}
        <span className="ms-auto text-xs text-neutral-500">
          {t('feedbackTotalCount').replace('{n}', String(total))}
        </span>
      </div>

      {listQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(listQ.error, t)}
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-2.5 text-left">{t('upgradePlanColTitle')}</th>
              <th className="px-4 py-2.5 text-left">{t('upgradePlanColStatus')}</th>
              <th className="px-4 py-2.5 text-left">{t('upgradePlanColPatch')}</th>
              <th className="px-4 py-2.5 text-left">{t('upgradePlanColGenerated')}</th>
              <th className="px-4 py-2.5 text-left">{t('upgradePlanColModel')}</th>
              <th className="w-10 px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {listQ.isLoading && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {t('loading')}
                </td>
              </tr>
            )}
            {!listQ.isLoading && items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {t('upgradePlansEmpty')}
                </td>
              </tr>
            )}
            {items.map((it) => (
              <tr
                key={it.id}
                onClick={() => navigate({ to: `/admin/upgrade-plans/${it.id}` })}
                className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50"
              >
                <td className="px-4 py-3">
                  <p className="font-semibold text-green-700">{it.title}</p>
                </td>
                <td className="px-4 py-3">
                  <StatusPill status={it.status} />
                </td>
                <td className="px-4 py-3 text-xs text-neutral-600">
                  {it.hasPatch ? t('upgradePlanPatchReady') : t('upgradePlanPatchNone')}
                </td>
                <td className="px-4 py-3 text-xs text-neutral-600">
                  {new Date(it.generatedAt).toLocaleString()}
                </td>
                <td className="px-4 py-3 font-mono text-[10px] text-neutral-500">{it.llmModel}</td>
                <td className="px-3 py-3 text-right text-neutral-400">
                  <ChevronRight size={16} />
                </td>
              </tr>
            ))}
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

      <div className="rounded-xl border border-neutral-border bg-neutral-bg/40 p-4 text-xs text-neutral-strong">
        <p className="flex items-center gap-1.5 font-semibold">
          <FileText size={14} /> {t('upgradePlanHowToHeading')}
        </p>
        <p className="mt-1">{t('upgradePlanHowTo')}</p>
      </div>
    </div>
  );
}

export function StatusPill({ status }: { status: PlanRow['status'] }) {
  const t = useT();
  const styles: Record<PlanRow['status'], string> = {
    draft: 'bg-neutral-100 text-neutral-700',
    confirmed: 'bg-amber-bg text-amber-strong',
    applied: 'bg-success-bg text-success',
    archived: 'bg-neutral-100 text-neutral-500',
  };
  return (
    <span
      className={[
        'rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase',
        styles[status],
      ].join(' ')}
    >
      {t(`upgradePlanStatus_${status}`)}
    </span>
  );
}
