import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface ApiEmployee {
  id: string;
  code: string;
  fullName: string;
  email: string;
  jobGrade: string;
  employmentStatus: string;
  active: boolean;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export function Team() {
  const t = useT();
  const { data, isLoading, error } = useQuery({
    queryKey: ['employees'],
    queryFn: () => apiFetch<{ employees: ApiEmployee[] }>('/employees'),
  });
  const team = data?.employees ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold tracking-tight text-green-700">{t('team')}</h1>
      {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(error, t)}
        </p>
      )}
      {!isLoading && team.length === 0 && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
          <p className="text-sm text-neutral-500">{t('noTeamMembers')}</p>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {team.map((m) => (
          <div
            key={m.id}
            className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white p-4"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-info-bg text-sm font-semibold text-info">
              {initials(m.fullName || m.email)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-green-700">{m.fullName}</p>
              <p className="truncate text-xs text-neutral-500">
                {m.jobGrade} · {m.employmentStatus}
              </p>
            </div>
            <span
              className={[
                'rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase',
                m.active ? 'bg-success-bg text-success' : 'bg-neutral-100 text-neutral-600',
              ].join(' ')}
            >
              {m.active ? 'active' : 'off'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
