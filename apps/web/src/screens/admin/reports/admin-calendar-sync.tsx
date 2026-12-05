import { useState, useRef, useEffect } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  ChevronLeft,
  RefreshCw,
  Play,
  Pause,
  AlertCircle,
  CheckCircle,
  XCircle,
  Clock,
  Users,
  X,
  Check,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';
import { useT } from '@/providers/ui-prefs';

type CalendarSyncStatus = 'not_configured' | 'pending' | 'active' | 'failed' | 'disabled';

interface Guest {
  employeeId: string;
  fullName: string;
  email: string;
}

interface CalendarSyncUser {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  active: boolean;
  status: CalendarSyncStatus;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  channelId: string | null;
  channelExpiration: string | null;
  guests: Guest[];
}

interface AdminCalendarSyncUsersResponse {
  configured: boolean;
  webhookBaseUrlSet: boolean;
  totals: {
    total: number;
    active: number;
    failed: number;
    notConfigured: number;
    pending: number;
    disabled: number;
  };
  users: CalendarSyncUser[];
}

interface EnableCalendarSyncResponse {
  message: string;
  channelsCreated: number;
  errors: number;
  results: Array<{
    employeeId: string;
    email: string;
    status: 'active' | 'failed' | 'not_configured';
    channelId: string | null;
    error: string | null;
  }>;
}

interface RetryResponse {
  employeeId: string;
  email: string;
  status: 'active' | 'failed' | 'not_configured';
  channelId: string | null;
  error: string | null;
}

export function AdminCalendarSync() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const listQ = useQuery({
    queryKey: ['admin', 'calendar-sync', 'users'],
    queryFn: () => apiFetch<AdminCalendarSyncUsersResponse>('/admin/calendar-sync/users'),
  });

  const enableMutation = useMutation({
    mutationFn: () =>
      apiFetch<EnableCalendarSyncResponse>('/admin/calendar-sync/enable', { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'calendar-sync'] });
      setActionError(null);
    },
    onError: (err) => {
      setActionError(getUserMessage(err, t, 'Failed to enable calendar sync'));
    },
  });

  const disableMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ message: string }>('/admin/calendar-sync/disable', { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'calendar-sync'] });
      setActionError(null);
    },
    onError: (err) => {
      setActionError(getUserMessage(err, t, 'Failed to disable calendar sync'));
    },
  });

  const refreshMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ message: string; channelsCreated: number; errors: number }>(
        '/admin/calendar-sync/refresh-channels',
        { method: 'POST' },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'calendar-sync'] });
      setActionError(null);
    },
    onError: (err) => {
      setActionError(getUserMessage(err, t, 'Failed to refresh channels'));
    },
  });

  const retryMutation = useMutation({
    mutationFn: (employeeId: string) =>
      apiFetch<RetryResponse>(`/admin/calendar-sync/users/${employeeId}/retry`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'calendar-sync'] });
      setActionError(null);
    },
    onError: (err) => {
      setActionError(getUserMessage(err, t, 'Failed to retry'));
    },
  });

  const updateGuestsMutation = useMutation({
    mutationFn: ({
      employeeId,
      guestEmployeeIds,
    }: {
      employeeId: string;
      guestEmployeeIds: string[];
    }) =>
      apiFetch<{ message: string }>(`/admin/calendar-sync/users/${employeeId}/guests`, {
        method: 'PUT',
        body: JSON.stringify({ guestEmployeeIds }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'calendar-sync'] });
      setActionError(null);
    },
    onError: (err) => {
      setActionError(getUserMessage(err, t, 'Failed to update guests'));
    },
  });

  const [editingGuestsFor, setEditingGuestsFor] = useState<string | null>(null);
  const [selectedGuestIds, setSelectedGuestIds] = useState<string[]>([]);

  const totals = listQ.data?.totals;
  const users = listQ.data?.users ?? [];
  const isLoading = listQ.isLoading;
  const isConfigured = listQ.data?.configured ?? false;
  const webhookBaseUrlSet = listQ.data?.webhookBaseUrlSet ?? false;

  const statusCounts = {
    active: totals?.active ?? 0,
    failed: totals?.failed ?? 0,
    notConfigured: totals?.notConfigured ?? 0,
    pending: totals?.pending ?? 0,
    disabled: totals?.disabled ?? 0,
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate({ to: '/profile' })}
            className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
            aria-label={t('back')}
          >
            <ChevronLeft size={20} />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-green-700">
              Google Calendar Sync
            </h1>
            <p className="text-sm text-neutral-500">Manage calendar sync status for employees</p>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending || !isConfigured}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 disabled:opacity-40 enabled:hover:bg-neutral-50"
          >
            <RefreshCw size={15} className={refreshMutation.isPending ? 'animate-spin' : ''} />
            {refreshMutation.isPending ? 'Refreshing…' : 'Refresh Channels'}
          </button>
          <button
            onClick={() => enableMutation.mutate()}
            disabled={enableMutation.isPending || !isConfigured}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
          >
            <Play size={15} />
            {enableMutation.isPending ? 'Enabling…' : 'Enable Sync'}
          </button>
          <button
            onClick={() => {
              if (window.confirm('Disable calendar sync for all employees?')) {
                disableMutation.mutate();
              }
            }}
            disabled={disableMutation.isPending || !isConfigured}
            className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-3 py-2 text-sm font-semibold text-danger disabled:opacity-40 enabled:hover:bg-danger-bg"
          >
            <Pause size={15} />
            {disableMutation.isPending ? 'Disabling…' : 'Disable Sync'}
          </button>
        </div>
      </div>

      {(!isConfigured || !webhookBaseUrlSet) && (
        <div className="rounded-lg border border-amber-border bg-amber-bg p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber" />
            <div>
              <p className="font-semibold text-amber-strong">Calendar sync not configured</p>
              <p className="text-sm text-amber">
                {!isConfigured
                  ? 'Google Calendar service is not configured. Please set up service account credentials.'
                  : 'Webhook base URL is not set. Please configure GOOGLE_CALENDAR_WEBHOOK_BASE_URL.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {listQ.error || actionError ? (
        <div className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {actionError ?? getUserMessage(listQ.error, t)}
        </div>
      ) : null}

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <SummaryCard
          label="Total"
          count={totals?.total ?? 0}
          icon={<Clock size={18} />}
          color="slate"
        />
        <SummaryCard
          label="Active"
          count={statusCounts.active}
          icon={<CheckCircle size={18} />}
          color="green"
        />
        <SummaryCard
          label="Failed"
          count={statusCounts.failed}
          icon={<XCircle size={18} />}
          color="red"
        />
        <SummaryCard
          label="Not Configured"
          count={statusCounts.notConfigured}
          icon={<AlertCircle size={18} />}
          color="amber"
        />
        <SummaryCard
          label="Pending"
          count={statusCounts.pending}
          icon={<Clock size={18} />}
          color="blue"
        />
      </div>

      {/* Users Table */}
      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-2.5 text-left">Employee</th>
              <th className="px-4 py-2.5 text-left">Email</th>
              <th className="px-4 py-2.5 text-left">Status</th>
              <th className="px-4 py-2.5 text-left">Guests</th>
              <th className="px-4 py-2.5 text-left">Last Attempt</th>
              <th className="px-4 py-2.5 text-left">Last Success</th>
              <th className="px-4 py-2.5 text-left">Last Failure</th>
              <th className="px-4 py-2.5 text-left">Error</th>
              <th className="px-4 py-2.5 text-left">Channel Expires</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-neutral-500">
                  {t('loading')}
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-neutral-500">
                  No employees found.
                </td>
              </tr>
            ) : (
              users.map((user) => (
                <tr key={user.employeeId} className="border-t border-neutral-100">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-green-700">{user.fullName}</div>
                    <div className="text-xs text-neutral-500">{user.employeeCode}</div>
                  </td>
                  <td className="px-4 py-3 text-neutral-600">{user.email}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={user.status} />
                  </td>
                  <td className="px-4 py-3">
                    {editingGuestsFor === user.employeeId ? (
                      <GuestEditor
                        user={user}
                        allUsers={users}
                        selectedIds={selectedGuestIds}
                        onSelectChange={setSelectedGuestIds}
                        onSave={() => {
                          updateGuestsMutation.mutate({
                            employeeId: user.employeeId,
                            guestEmployeeIds: selectedGuestIds,
                          });
                          setEditingGuestsFor(null);
                          setSelectedGuestIds([]);
                        }}
                        onCancel={() => {
                          setEditingGuestsFor(null);
                          setSelectedGuestIds([]);
                        }}
                        saving={updateGuestsMutation.isPending}
                      />
                    ) : (
                      <GuestCell
                        guests={user.guests ?? []}
                        onEdit={() => {
                          setEditingGuestsFor(user.employeeId);
                          setSelectedGuestIds(user.guests?.map((g) => g.employeeId) ?? []);
                        }}
                      />
                    )}
                  </td>
                  <td className="px-4 py-3 text-neutral-600">
                    {user.lastAttemptAt ? fmtDateTime(user.lastAttemptAt) : '-'}
                  </td>
                  <td className="px-4 py-3 text-neutral-600">
                    {user.lastSuccessAt ? fmtDateTime(user.lastSuccessAt) : '-'}
                  </td>
                  <td className="px-4 py-3 text-neutral-600">
                    {user.lastFailureAt ? fmtDateTime(user.lastFailureAt) : '-'}
                  </td>
                  <td className="px-4 py-3 text-neutral-600 max-w-xs truncate">
                    {user.lastError || '-'}
                  </td>
                  <td className="px-4 py-3 text-neutral-600">
                    {user.channelExpiration ? fmtDateTime(user.channelExpiration) : '-'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {(user.status === 'failed' ||
                      user.status === 'not_configured' ||
                      user.status === 'disabled') && (
                      <button
                        onClick={() => retryMutation.mutate(user.employeeId)}
                        disabled={retryMutation.isPending}
                        className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
                      >
                        <RefreshCw
                          size={12}
                          className={retryMutation.isPending ? 'animate-spin' : ''}
                        />
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  count,
  icon,
  color,
}: {
  label: string;
  count: number;
  icon: React.ReactNode;
  color: 'slate' | 'green' | 'red' | 'amber' | 'blue';
}) {
  const colorClasses = {
    slate: 'bg-neutral-50 text-neutral-600 border-neutral-200',
    green: 'bg-green-50 text-green-600 border-green-200',
    red: 'bg-danger-bg text-danger border-danger-border',
    amber: 'bg-amber-bg text-amber border-amber-border',
    blue: 'bg-info-bg text-info border-info-border',
  };

  return (
    <div className={`rounded-lg border p-4 ${colorClasses[color]}`}>
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-xs font-medium uppercase">{label}</span>
      </div>
      <p className="mt-1 text-2xl font-bold">{count}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: CalendarSyncStatus }) {
  const config = {
    not_configured: { bg: 'bg-neutral-100', text: 'text-neutral-600', label: 'Not Configured' },
    pending: { bg: 'bg-info-bg', text: 'text-info', label: 'Pending' },
    active: { bg: 'bg-green-100', text: 'text-green-700', label: 'Active' },
    failed: { bg: 'bg-danger-bg', text: 'text-danger', label: 'Failed' },
    disabled: { bg: 'bg-neutral-100', text: 'text-neutral-500', label: 'Disabled' },
  };

  const { bg, text, label } = config[status];

  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${bg} ${text}`}>
      {label}
    </span>
  );
}

function fmtDateTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

function GuestCell({ guests, onEdit }: { guests: Guest[]; onEdit: () => void }) {
  if (guests.length === 0) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-neutral-400">None</span>
        <button
          onClick={onEdit}
          className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          <Users size={12} />
          Add
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      <div className="flex flex-wrap gap-1">
        {guests.map((guest) => (
          <span
            key={guest.employeeId}
            className="inline-flex items-center rounded-full bg-info-bg px-2 py-0.5 text-xs font-medium text-info"
          >
            {guest.fullName}
          </span>
        ))}
      </div>
      <button
        onClick={onEdit}
        className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
      >
        <Users size={12} />
        Edit
      </button>
    </div>
  );
}

function GuestEditor({
  user,
  allUsers,
  selectedIds,
  onSelectChange,
  onSave,
  onCancel,
  saving,
}: {
  user: CalendarSyncUser;
  allUsers: CalendarSyncUser[];
  selectedIds: string[];
  onSelectChange: (ids: string[]) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
}) {
  // Available users: all users except the host (current user)
  const availableUsers = allUsers.filter((u) => u.employeeId !== user.employeeId);

  const removeGuest = (id: string) => {
    onSelectChange(selectedIds.filter((id2) => id2 !== id));
  };

  const selectedGuests = allUsers.filter((u) => selectedIds.includes(u.employeeId));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {selectedGuests.map((guest) => (
          <span
            key={guest.employeeId}
            className="inline-flex items-center gap-1 rounded-full bg-info-bg px-2 py-0.5 text-xs font-medium text-info"
          >
            {guest.fullName}
            <button
              onClick={() => removeGuest(guest.employeeId)}
              className="ml-0.5 rounded-full hover:bg-info-bg"
              disabled={saving}
            >
              <X size={10} />
            </button>
          </span>
        ))}
        {selectedIds.length >= 3 && <span className="text-xs text-amber">Max 3 guests</span>}
      </div>
      {selectedIds.length < 3 && (
        <GuestSearchInput
          availableUsers={availableUsers.filter((u) => !selectedIds.includes(u.employeeId))}
          disabled={saving}
          onSelect={(id) => onSelectChange([...selectedIds, id])}
        />
      )}
      <div className="flex gap-1">
        <button
          onClick={onSave}
          disabled={saving}
          className="inline-flex items-center gap-1 rounded bg-green-600 px-2 py-1 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-40"
        >
          <Check size={12} />
          {saving ? 'Saving...' : 'Save'}
        </button>
        <button
          onClick={onCancel}
          disabled={saving}
          className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold text-neutral-600 hover:bg-neutral-50 disabled:opacity-40"
        >
          <X size={12} />
          Cancel
        </button>
      </div>
    </div>
  );
}

function GuestSearchInput({
  availableUsers,
  disabled,
  onSelect,
}: {
  availableUsers: CalendarSyncUser[];
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filtered = availableUsers.filter(
    (u) =>
      u.fullName.toLowerCase().includes(query.toLowerCase()) ||
      u.email.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div ref={wrapperRef} className="relative">
      <input
        type="text"
        placeholder="Search guest by name or email..."
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
            setQuery('');
          }
        }}
        disabled={disabled}
        className="w-full rounded border border-neutral-200 px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-info"
      />
      {open && (
        <div className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded border border-neutral-200 bg-white shadow-lg">
          {filtered.length === 0 ? (
            <div className="px-2 py-2 text-xs text-neutral-400">No matches</div>
          ) : (
            filtered.map((u, idx) => (
              <button
                key={u.employeeId}
                type="button"
                className="w-full px-2 py-1.5 text-left text-xs hover:bg-info-bg"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(u.employeeId);
                  setQuery('');
                  setOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    const next = wrapperRef.current?.querySelectorAll('button')[idx + 1];
                    (next as HTMLElement)?.focus();
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    const prev = wrapperRef.current?.querySelectorAll('button')[idx - 1];
                    (prev as HTMLElement)?.focus();
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    onSelect(u.employeeId);
                    setQuery('');
                    setOpen(false);
                  } else if (e.key === 'Escape') {
                    setOpen(false);
                    setQuery('');
                  }
                }}
              >
                <span className="font-medium">{u.fullName}</span>
                <span className="ml-1 text-neutral-400">{u.email}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
