import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Pencil, X, Check, Archive, RotateCcw } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface CostCenter {
  id: string;
  name: string;
  active: boolean;
}

interface ListResponse {
  costCenters: CostCenter[];
}

export function AdminCostCenters() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listQ = useQuery({
    queryKey: ['admin', 'costCenters'],
    queryFn: () => apiFetch<ListResponse>('/admin/cost-centers'),
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const items = listQ.data?.costCenters ?? [];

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
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('costCenters')}</h1>
          <p className="text-sm text-neutral-500">{t('costCentersDesc')}</p>
        </div>
        {!adding && (
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={16} /> {t('add')}
          </button>
        )}
      </div>

      {adding && (
        <CostCenterForm
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            await apiFetch('/admin/cost-centers', { method: 'POST', body: JSON.stringify(body) });
            await qc.invalidateQueries({ queryKey: ['admin', 'costCenters'] });
            setAdding(false);
          }}
        />
      )}

      {listQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {listQ.error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(listQ.error, t)}
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-2.5 text-left">{t('name')}</th>
              <th className="px-4 py-2.5 text-right">{t('status')}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {items.map((c) =>
              editingId === c.id ? (
                <tr key={c.id} className="border-t border-neutral-100">
                  <td colSpan={3} className="p-4">
                    <CostCenterForm
                      initial={c}
                      onCancel={() => setEditingId(null)}
                      onSave={async (body) => {
                        await apiFetch(`/admin/cost-centers/${c.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify(body),
                        });
                        await qc.invalidateQueries({ queryKey: ['admin', 'costCenters'] });
                        setEditingId(null);
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={c.id} className="border-t border-neutral-100">
                  <td className="px-4 py-3 font-medium text-green-700">{c.name}</td>
                  <td className="px-4 py-3 text-right">
                    {c.active ? (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-semibold text-success">
                        ACTIVE
                      </span>
                    ) : (
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                        ARCHIVED
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-1.5">
                      <button
                        onClick={() => setEditingId(c.id)}
                        className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-neutral-50"
                        aria-label={t('edit')}
                      >
                        <Pencil size={14} />
                      </button>
                      {c.active ? (
                        <button
                          onClick={async () => {
                            if (!confirm(t('confirmArchive'))) return;
                            await apiFetch(`/admin/cost-centers/${c.id}`, { method: 'DELETE' });
                            await qc.invalidateQueries({ queryKey: ['admin', 'costCenters'] });
                          }}
                          className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-danger-bg hover:text-danger"
                          aria-label={t('archive')}
                        >
                          <Archive size={14} />
                        </button>
                      ) : (
                        <button
                          onClick={async () => {
                            await apiFetch(`/admin/cost-centers/${c.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ active: true }),
                            });
                            await qc.invalidateQueries({ queryKey: ['admin', 'costCenters'] });
                          }}
                          className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-success-bg hover:text-success"
                          aria-label={t('restore')}
                        >
                          <RotateCcw size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ),
            )}
            {items.length === 0 && !listQ.isLoading && (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {t('noCostCenters')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CostCenterForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: CostCenter;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(initial?.name ?? '');
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Name is required');
      return;
    }
    setSaving(true);
    try {
      await onSave({ name: name.trim(), active });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Name
          </label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Engineering"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div className="flex items-end">
          <label className="flex items-center gap-2 text-sm text-green-700">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300"
            />
            Active
          </label>
        </div>
      </div>
      {error && (
        <p className="mt-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50"
        >
          <X size={14} /> Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <Check size={14} /> {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
