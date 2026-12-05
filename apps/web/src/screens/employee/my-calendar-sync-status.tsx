import { useState } from 'react';
import { apiFetch } from '@/lib/api';

type SyncStatus = 'not_configured' | 'pending' | 'active' | 'failed' | 'disabled';

interface StatusData {
  employeeId: string | null;
  email: string | null;
  configured: boolean;
  webhookBaseUrlSet: boolean;
  status: SyncStatus;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  channelExpiration: string | null;
}

const STATUS_LABELS: Record<SyncStatus, { label: string; color: string }> = {
  active: { label: 'Active', color: 'text-green-700 bg-green-50' },
  pending: { label: 'Pending', color: 'text-amber bg-amber-bg' },
  failed: { label: 'Failed', color: 'text-danger bg-danger-bg' },
  disabled: { label: 'Disabled', color: 'text-neutral bg-neutral-bg' },
  not_configured: { label: 'Not Configured', color: 'text-neutral bg-neutral-bg' },
};

function fmt(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

export function MyCalendarSyncStatus() {
  const [data, setData] = useState<StatusData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<StatusData>('/me/calendar-sync/status');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  const st = data ? STATUS_LABELS[data.status] : null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Google Calendar Sync</h2>
        <button
          onClick={load}
          disabled={loading}
          className="px-3 py-1.5 text-sm bg-neutral-100 hover:bg-neutral-200 rounded disabled:opacity-50"
        >
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {error && <p className="text-sm text-danger">Error: {error}</p>}

      {!data && !loading && (
        <p className="text-sm text-neutral-500">
          No data loaded.{' '}
          <button onClick={load} className="text-info underline">
            Load status
          </button>
        </p>
      )}

      {data && (
        <div className="space-y-3">
          {st && (
            <span className={`inline-block px-2 py-1 text-sm rounded font-medium ${st.color}`}>
              {st.label}
            </span>
          )}

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-neutral-500">Email</dt>
            <dd className="font-mono text-neutral-900">{data.email ?? '—'}</dd>

            <dt className="text-neutral-500">Calendar ID</dt>
            <dd className="font-mono text-neutral-900">{data.email ?? '—'}</dd>

            <dt className="text-neutral-500">Service Account</dt>
            <dd className={data.configured ? 'text-green-600' : 'text-danger'}>
              {data.configured ? 'Configured' : 'Not configured'}
            </dd>

            <dt className="text-neutral-500">Webhook URL</dt>
            <dd className={data.webhookBaseUrlSet ? 'text-green-600' : 'text-danger'}>
              {data.webhookBaseUrlSet ? 'Set' : 'Not set'}
            </dd>

            <dt className="text-neutral-500">Channel Expires</dt>
            <dd className="text-neutral-900">{fmt(data.channelExpiration)}</dd>

            <dt className="text-neutral-500">Last Success</dt>
            <dd className="text-neutral-900">{fmt(data.lastSuccessAt)}</dd>

            <dt className="text-neutral-500">Last Failure</dt>
            <dd className="text-neutral-900">{fmt(data.lastFailureAt)}</dd>

            {data.status === 'failed' && data.lastError && (
              <>
                <dt className="text-neutral-500 col-span-2 mt-2">Error</dt>
                <dd className="col-span-2 text-danger text-xs bg-danger-bg p-2 rounded">
                  {data.lastError}
                </dd>
              </>
            )}
          </dl>

          {data.status === 'failed' && (
            <p className="text-xs text-neutral-500 mt-2">
              Contact your administrator to resolve this issue.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
