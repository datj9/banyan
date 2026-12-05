import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Archive, X, Clock, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { isRecruitmentLifecycleV2Enabled } from '@/lib/feature-flags';
import { formatDate, useDateFormat, type DateFormat } from '@/lib/date-format';

interface RoundTemplate {
  id: string;
  name: string;
  description: string | null;
  expectedMinutes: number;
  createdByUserId: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function fmtDate(iso: string, dateFormat: DateFormat): string {
  return formatDate(iso, dateFormat);
}

export function AdminRoundTemplates() {
  const t = useT();
  const dateFormat = useDateFormat();
  const queryClient = useQueryClient();
  const enabled = isRecruitmentLifecycleV2Enabled();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['recruitment', 'round-templates', includeArchived],
    queryFn: () =>
      apiFetch<{ roundTemplates: RoundTemplate[] }>(
        `/recruitment/round-templates${includeArchived ? '?includeArchived=true' : ''}`,
      ),
    enabled,
  });

  if (!enabled) {
    return (
      <div className="mx-auto max-w-3xl rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-500">
        {t('roundTemplatesDisabled')}
      </div>
    );
  }

  const templates = listQuery.data?.roundTemplates ?? [];

  const handleArchive = async (id: string) => {
    if (!confirm(t('confirmArchiveRoundTemplate'))) return;
    try {
      await apiFetch(`/recruitment/round-templates/${id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['recruitment', 'round-templates'] });
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('roundTemplates')}</h1>
          <p className="text-sm text-neutral-500">{t('roundTemplatesDesc')}</p>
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

      <div className="flex items-center gap-3">
        <label
          htmlFor="round-templates-show-archived"
          className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-neutral-600"
        >
          <input
            id="round-templates-show-archived"
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="rounded border-neutral-300"
          />
          {t('showArchived')}
        </label>
        <button
          type="button"
          onClick={() => void listQuery.refetch()}
          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-700"
          title={t('refresh')}
        >
          <RefreshCw size={12} />
        </button>
      </div>

      {showForm && (
        <RoundTemplateForm
          editingId={editingId}
          onCancel={() => {
            setShowForm(false);
            setEditingId(null);
          }}
          onSaved={async () => {
            await queryClient.invalidateQueries({ queryKey: ['recruitment', 'round-templates'] });
            setShowForm(false);
            setEditingId(null);
          }}
        />
      )}

      {listQuery.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}

      {!listQuery.isLoading && templates.length === 0 && (
        <p className="text-sm text-neutral-500">{t('noRoundTemplates')}</p>
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
            <tr>
              <th className="px-3 py-2 font-semibold">{t('name')}</th>
              <th className="px-3 py-2 font-semibold">{t('expectedMinutes')}</th>
              <th className="px-3 py-2 font-semibold">{t('description')}</th>
              <th className="px-3 py-2 font-semibold">{t('createdAt')}</th>
              <th className="px-3 py-2 font-semibold">{t('status')}</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {templates.map((tpl) => {
              const archived = tpl.archivedAt !== null;
              return (
                <tr
                  key={tpl.id}
                  className={[
                    'border-t border-neutral-100',
                    archived ? 'text-neutral-400' : 'text-neutral-700',
                  ].join(' ')}
                >
                  <td className="px-3 py-2 font-medium">{tpl.name}</td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1">
                      <Clock size={12} /> {tpl.expectedMinutes}m
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {tpl.description ? (
                      <span className="line-clamp-2">{tpl.description}</span>
                    ) : (
                      <span className="text-neutral-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">{fmtDate(tpl.createdAt, dateFormat)}</td>
                  <td className="px-3 py-2 text-xs">
                    {archived ? (
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-neutral-500">
                        {t('archived')}
                      </span>
                    ) : (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold uppercase text-success">
                        {t('active')}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {!archived && (
                      <div className="inline-flex gap-1">
                        <button
                          onClick={() => {
                            setEditingId(tpl.id);
                            setShowForm(true);
                          }}
                          className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
                          title={t('edit')}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          onClick={() => void handleArchive(tpl.id)}
                          className="rounded p-1 text-neutral-400 hover:bg-danger-bg hover:text-danger"
                          title={t('archive')}
                        >
                          <Archive size={13} />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface RoundTemplateFormProps {
  editingId: string | null;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}

function RoundTemplateForm({ editingId, onCancel, onSaved }: RoundTemplateFormProps) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['recruitment', 'round-templates', editingId],
    queryFn: () =>
      apiFetch<{ roundTemplate: RoundTemplate }>(`/recruitment/round-templates/${editingId}`),
    enabled: !!editingId,
  });

  const existing = detailQuery.data?.roundTemplate;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);

    const fd = new FormData(e.currentTarget);
    const name = ((fd.get('name') as string) ?? '').trim();
    const description = ((fd.get('description') as string) ?? '').trim();
    const minutesRaw = (fd.get('expectedMinutes') as string) ?? '';
    const expectedMinutes = Number.parseInt(minutesRaw, 10);

    if (!name) {
      setFormError(t('nameRequired'));
      setSaving(false);
      return;
    }
    if (!Number.isFinite(expectedMinutes) || expectedMinutes < 5 || expectedMinutes > 480) {
      setFormError(t('expectedMinutesRange'));
      setSaving(false);
      return;
    }

    const body = {
      name,
      ...(description ? { description } : { description: '' }),
      expectedMinutes,
    };

    try {
      if (editingId) {
        await apiFetch(`/recruitment/round-templates/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch('/recruitment/round-templates', {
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
          {editingId ? t('editRoundTemplate') : t('newRoundTemplate')}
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
        <div>
          <label
            htmlFor="round-template-name"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('name')}
          </label>
          <input
            id="round-template-name"
            name="name"
            required
            maxLength={200}
            defaultValue={existing?.name ?? ''}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
        <div>
          <label
            htmlFor="round-template-expected-minutes"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('expectedMinutes')}
          </label>
          <input
            id="round-template-expected-minutes"
            name="expectedMinutes"
            type="number"
            min={5}
            max={480}
            step={1}
            required
            defaultValue={existing?.expectedMinutes ?? 45}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-green-600"
          />
        </div>
        <div className="sm:col-span-2">
          <label
            htmlFor="round-template-description"
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('description')}
          </label>
          <textarea
            id="round-template-description"
            name="description"
            rows={3}
            defaultValue={existing?.description ?? ''}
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
