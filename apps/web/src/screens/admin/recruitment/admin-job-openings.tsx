import { useState, useMemo, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Plus, Briefcase, MapPin, Clock, Users, X, Pencil, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';

interface CostCenter {
  id: string;
  name: string;
  active: boolean;
}

const STATUSES = ['open', 'on_hold', 'closed'] as const;
type JobOpeningStatus = (typeof STATUSES)[number];

const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship'] as const;
type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

interface JobOpening {
  id: string;
  title: string;
  department: string | null;
  costCenterId: string | null;
  description: string | null;
  requirements: string | null;
  location: string | null;
  employmentType: EmploymentType;
  status: JobOpeningStatus;
  createdAt: string;
  candidateCount: number;
}

const STATUS_COLORS: Record<JobOpeningStatus, string> = {
  open: 'bg-success-bg text-success',
  on_hold: 'bg-amber-bg text-amber',
  closed: 'bg-neutral-100 text-neutral-500',
};

const EMPLOYMENT_TYPE_COLORS: Record<EmploymentType, string> = {
  full_time: 'bg-info-bg text-info',
  part_time: 'bg-neutral-bg text-neutral',
  contract: 'bg-amber-bg text-amber',
  internship: 'bg-info-bg text-info',
};

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

export function AdminJobOpenings() {
  const t = useT();
  const dateFormat = useDateFormat();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<JobOpeningStatus | ''>('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['recruitment', 'job-openings', statusFilter],
    queryFn: () =>
      apiFetch<{ jobOpenings: JobOpening[] }>(
        `/recruitment/job-openings${statusFilter ? `?status=${statusFilter}` : ''}`,
      ),
  });

  const costCentersQuery = useQuery({
    queryKey: ['lookups', 'cost-centers'],
    queryFn: () => apiFetch<{ costCenters: CostCenter[] }>('/lookups/cost-centers'),
  });

  const costCenterMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cc of costCentersQuery.data?.costCenters ?? []) {
      map.set(cc.id, cc.name);
    }
    return map;
  }, [costCentersQuery.data]);

  const openings = listQuery.data?.jobOpenings ?? [];

  const handleDelete = async (id: string) => {
    if (!confirm(t('confirmDelete'))) return;
    try {
      await apiFetch(`/recruitment/job-openings/${id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['recruitment', 'job-openings'] });
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('jobOpenings')}</h1>
          <p className="text-sm text-neutral-500">{t('jobOpeningsDesc')}</p>
        </div>
        {!showForm && (
          <button
            onClick={() => {
              setEditingId(null);
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={16} /> {t('add')}
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {/* Status filter */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setStatusFilter('')}
          className={[
            'rounded-full px-3 py-1 text-xs font-semibold',
            statusFilter === ''
              ? 'bg-green-700 text-white'
              : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200',
          ].join(' ')}
        >
          {t('all')}
        </button>
        {STATUSES.map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={[
              'rounded-full px-3 py-1 text-xs font-semibold',
              statusFilter === s
                ? 'bg-green-700 text-white'
                : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200',
            ].join(' ')}
          >
            {t(`jobStatus_${s}`)}
          </button>
        ))}
      </div>

      {showForm && (
        <JobOpeningForm
          editingId={editingId}
          onCancel={() => {
            setShowForm(false);
            setEditingId(null);
          }}
          onSaved={async () => {
            await queryClient.invalidateQueries({ queryKey: ['recruitment', 'job-openings'] });
            setShowForm(false);
            setEditingId(null);
          }}
        />
      )}

      {listQuery.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}

      {!listQuery.isLoading && openings.length === 0 && (
        <p className="text-sm text-neutral-500">{t('noJobOpenings')}</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {openings.map((opening) => (
          <div
            key={opening.id}
            className="flex flex-col rounded-xl border border-neutral-200 bg-white p-4 shadow-sm transition hover:shadow-md"
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <h3 className="text-sm font-bold text-neutral-800">{opening.title}</h3>
              <span
                className={[
                  'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                  STATUS_COLORS[opening.status],
                ].join(' ')}
              >
                {t(`jobStatus_${opening.status}`)}
              </span>
            </div>

            <div className="mb-3 flex flex-wrap gap-2 text-xs text-neutral-500">
              {(opening.costCenterId ?? opening.department) && (
                <span className="flex items-center gap-1">
                  <Briefcase size={12} />{' '}
                  {opening.costCenterId
                    ? (costCenterMap.get(opening.costCenterId) ?? opening.costCenterId)
                    : opening.department}
                </span>
              )}
              {opening.location && (
                <span className="flex items-center gap-1">
                  <MapPin size={12} /> {opening.location}
                </span>
              )}
              <span
                className={[
                  'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                  EMPLOYMENT_TYPE_COLORS[opening.employmentType],
                ].join(' ')}
              >
                {t(`employmentType_${opening.employmentType}`)}
              </span>
            </div>

            {opening.description && (
              <p className="mb-3 line-clamp-2 text-xs text-neutral-600">{opening.description}</p>
            )}

            <div className="mt-auto flex items-center justify-between border-t border-neutral-100 pt-3">
              <button
                onClick={() =>
                  navigate({ to: '/admin/candidates', search: { jobOpeningId: opening.id } })
                }
                className="flex items-center gap-1 text-xs font-medium text-green-700 hover:underline"
              >
                <Users size={13} /> {opening.candidateCount} {t('candidates').toLowerCase()}
              </button>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-neutral-400">
                  <Clock size={11} className="me-0.5 inline" />
                  {fmtDate(opening.createdAt, dateFormat)}
                </span>
                <button
                  onClick={() => {
                    setEditingId(opening.id);
                    setShowForm(true);
                  }}
                  className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
                  title={t('edit')}
                >
                  <Pencil size={13} />
                </button>
                <button
                  onClick={() => void handleDelete(opening.id)}
                  className="rounded p-1 text-neutral-400 hover:bg-danger-bg hover:text-danger"
                  title={t('delete')}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function JobOpeningForm({
  editingId,
  onCancel,
  onSaved,
}: {
  editingId: string | null;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['recruitment', 'job-openings', editingId],
    queryFn: () => apiFetch<{ jobOpening: JobOpening }>(`/recruitment/job-openings/${editingId}`),
    enabled: !!editingId,
  });

  const costCentersQuery = useQuery({
    queryKey: ['lookups', 'cost-centers'],
    queryFn: () => apiFetch<{ costCenters: CostCenter[] }>('/lookups/cost-centers'),
  });

  const activeCostCenters = useMemo(
    () => (costCentersQuery.data?.costCenters ?? []).filter((cc) => cc.active),
    [costCentersQuery.data],
  );

  const existing = detailQuery.data?.jobOpening;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);

    const fd = new FormData(e.currentTarget);
    const body = {
      title: fd.get('title') as string,
      costCenterId: (fd.get('costCenterId') as string) || undefined,
      description: (fd.get('description') as string) || undefined,
      requirements: (fd.get('requirements') as string) || undefined,
      location: (fd.get('location') as string) || undefined,
      employmentType: fd.get('employmentType') as string,
      ...(editingId ? { status: fd.get('status') as string } : {}),
    };

    try {
      if (editingId) {
        await apiFetch(`/recruitment/job-openings/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch('/recruitment/job-openings', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      await onSaved();
    } catch (err) {
      setFormError(getUserMessage(err, t, t('error')));
    } finally {
      setSaving(false);
    }
  };

  if (editingId && detailQuery.isLoading) {
    return <p className="text-sm text-neutral-500">{t('loading')}</p>;
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm"
    >
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-bold text-neutral-700">
          {editingId ? t('editJobOpening') : t('newJobOpening')}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          className="text-neutral-400 hover:text-neutral-600"
        >
          <X size={16} />
        </button>
      </div>

      {formError && (
        <p className="mb-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {formError}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-neutral-600">
            {t('jobTitle')}
          </label>
          <input
            name="title"
            required
            defaultValue={existing?.title ?? ''}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-600">
            {t('department')}
          </label>
          <select
            name="costCenterId"
            defaultValue={existing?.costCenterId ?? ''}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          >
            <option value="">{t('selectDepartment')}</option>
            {activeCostCenters.map((cc) => (
              <option key={cc.id} value={cc.id}>
                {cc.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-600">
            {t('location')}
          </label>
          <input
            name="location"
            defaultValue={existing?.location ?? ''}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-600">
            {t('employmentType')}
          </label>
          <select
            name="employmentType"
            defaultValue={existing?.employmentType ?? 'full_time'}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          >
            {EMPLOYMENT_TYPES.map((et) => (
              <option key={et} value={et}>
                {t(`employmentType_${et}`)}
              </option>
            ))}
          </select>
        </div>
        {editingId && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-neutral-600">
              {t('status')}
            </label>
            <select
              name="status"
              defaultValue={existing?.status ?? 'open'}
              className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`jobStatus_${s}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-neutral-600">
            {t('description')}
          </label>
          <textarea
            name="description"
            rows={3}
            defaultValue={existing?.description ?? ''}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-neutral-600">
            {t('requirements')}
          </label>
          <textarea
            name="requirements"
            rows={3}
            defaultValue={existing?.requirements ?? ''}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          {t('cancel')}
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        >
          {saving ? t('saving') : t('save')}
        </button>
      </div>
    </form>
  );
}
