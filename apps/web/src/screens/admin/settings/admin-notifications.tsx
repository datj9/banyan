import { useNavigate } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Bell } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { useState } from 'react';

export interface NotificationRow {
  key: string;
  name: string;
  description: string;
  trigger: string;
  category: string;
  channel: string;
  enabled: boolean;
}

type CategoryLabel = 'payroll' | 'finance' | 'approvals' | 'recruitment';

const QUERY_KEY = ['admin', 'notifications'] as const;

function useCategoryLabel(t: (key: string) => string, category: string): string {
  const map: Record<CategoryLabel, string> = {
    payroll: t('categoryPayroll'),
    finance: t('categoryFinance'),
    approvals: t('categoryApprovals'),
    recruitment: t('categoryRecruitment'),
  };
  return map[category as CategoryLabel] ?? category;
}

interface NotificationRowItemProps {
  row: NotificationRow;
  isToggling: boolean;
  onToggle: (key: string, enabled: boolean) => void;
  t: (key: string) => string;
}

function NotificationRowItem({ row, isToggling, onToggle, t }: NotificationRowItemProps) {
  const categoryLabel = useCategoryLabel(t, row.category);

  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-neutral-800">{row.name}</span>
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-500">
            {categoryLabel}
          </span>
        </div>
        <p className="text-xs text-neutral-500">{row.description}</p>
        <p className="mt-1 text-[11px] text-neutral-400">
          {t('triggersWhen')}: {row.trigger}
        </p>
      </div>
      <label className="flex shrink-0 cursor-pointer items-center gap-2">
        <span className="sr-only">
          {row.enabled ? t('notificationEnabled') : t('notificationDisabled')}
        </span>
        <button
          role="switch"
          aria-checked={row.enabled}
          aria-label={row.name}
          disabled={isToggling}
          onClick={() => onToggle(row.key, !row.enabled)}
          className={[
            'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 disabled:opacity-50',
            row.enabled ? 'bg-green-700' : 'bg-neutral-300',
          ].join(' ')}
        >
          <span
            className={[
              'inline-block h-4 w-4 rounded-full bg-white shadow transition-transform',
              row.enabled ? 'translate-x-6' : 'translate-x-1',
            ].join(' ')}
          />
        </button>
      </label>
    </div>
  );
}

export function AdminNotifications() {
  const t = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [togglingKeys, setTogglingKeys] = useState<ReadonlySet<string>>(new Set());

  const notificationsQuery = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => apiFetch<NotificationRow[]>('/admin/notifications'),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      apiFetch<{ key: string; enabled: boolean }>(`/admin/notifications/${key}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      setError(null);
    },
    onError: (err) => {
      setError(getUserMessage(err, t, t('notificationToggleFailed')));
    },
  });

  const bulkMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      apiFetch<{ enabled: boolean }>(
        enabled ? '/admin/notifications/enable-all' : '/admin/notifications/disable-all',
        { method: 'POST' },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      setError(null);
    },
    onError: (err) => {
      setError(getUserMessage(err, t, t('notificationBulkFailed')));
    },
  });

  const handleToggle = (key: string, enabled: boolean) => {
    setTogglingKeys((prev) => new Set([...prev, key]));
    toggleMutation.mutate(
      { key, enabled },
      {
        onSettled: () => {
          setTogglingKeys((prev) => {
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        },
      },
    );
  };

  const handleBulk = (enabled: boolean) => {
    bulkMutation.mutate(enabled);
  };

  const rows = notificationsQuery.data ?? [];
  const isBulkPending = bulkMutation.isPending;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/employees' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('notificationCenter')}
          </h1>
          <p className="text-sm text-neutral-500">{t('notificationCenterDesc')}</p>
        </div>
        <Bell size={22} className="shrink-0 text-green-700" />
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger"
        >
          {error}
        </p>
      )}

      <div className="flex gap-3">
        <button
          onClick={() => handleBulk(false)}
          disabled={isBulkPending || notificationsQuery.isLoading}
          className="rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
        >
          {t('disableAll')}
        </button>
        <button
          onClick={() => handleBulk(true)}
          disabled={isBulkPending || notificationsQuery.isLoading}
          className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        >
          {t('enableAll')}
        </button>
      </div>

      {notificationsQuery.isLoading && (
        <p className="text-sm text-neutral-400">{t('loading') ?? 'Loading…'}</p>
      )}

      {notificationsQuery.isError && (
        <p
          role="alert"
          className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger"
        >
          {getUserMessage(notificationsQuery.error, t, 'Failed to load notifications.')}
        </p>
      )}

      <div className="space-y-3">
        {rows.map((row) => (
          <NotificationRowItem
            key={row.key}
            row={row}
            isToggling={togglingKeys.has(row.key)}
            onToggle={handleToggle}
            t={t}
          />
        ))}
      </div>
    </div>
  );
}
