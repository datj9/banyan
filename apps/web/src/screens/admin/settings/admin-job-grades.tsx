import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Pencil, X, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

interface JobGrade {
  id: string;
  code: string;
  name: string;
  category: string;
  sortOrder: number;
  active: boolean;
}

export function AdminJobGrades() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listQ = useQuery({
    queryKey: ['admin', 'jobGrades'],
    queryFn: () => apiFetch<{ grades: JobGrade[] }>('/admin/job-grades'),
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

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
          <h1 className="text-xl font-bold tracking-tight text-green-700">{t('jobGrades')}</h1>
          <p className="text-sm text-neutral-500">{t('jobGradesHint')}</p>
        </div>
        {!adding && (
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={16} /> Add
          </button>
        )}
      </div>

      {adding && (
        <GradeForm
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            await apiFetch('/admin/job-grades', { method: 'POST', body: JSON.stringify(body) });
            await qc.invalidateQueries({ queryKey: ['admin', 'jobGrades'] });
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
              <th className="px-4 py-2.5 text-left">Code</th>
              <th className="px-4 py-2.5 text-left">Category</th>
              <th className="px-4 py-2.5 text-left">Name</th>
              <th className="px-4 py-2.5 text-right">Order</th>
              <th className="px-4 py-2.5 text-right">Active</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {(listQ.data?.grades ?? []).map((g) =>
              editingId === g.id ? (
                <tr key={g.id} className="border-t border-neutral-100">
                  <td colSpan={6} className="p-4">
                    <GradeForm
                      initial={g}
                      onCancel={() => setEditingId(null)}
                      onSave={async (body) => {
                        await apiFetch(`/admin/job-grades/${g.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify(body),
                        });
                        await qc.invalidateQueries({ queryKey: ['admin', 'jobGrades'] });
                        setEditingId(null);
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={g.id} className="border-t border-neutral-100">
                  <td className="px-4 py-3 font-mono text-xs text-neutral-500">{g.code}</td>
                  <td className="px-4 py-3 text-neutral-600">{g.category}</td>
                  <td className="px-4 py-3 font-medium text-green-700">{g.name}</td>
                  <td className="px-4 py-3 text-right text-neutral-500">{g.sortOrder}</td>
                  <td className="px-4 py-3 text-right">
                    {g.active ? (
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
                    <button
                      onClick={() => setEditingId(g.id)}
                      className="rounded border border-neutral-200 p-1 text-neutral-600 hover:bg-neutral-50"
                    >
                      <Pencil size={14} />
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GradeForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: JobGrade;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState(initial?.code ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [category, setCategory] = useState(initial?.category ?? 'Staff');
  const [sortOrder, setSortOrder] = useState(String(initial?.sortOrder ?? 0));
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        name,
        category,
        sortOrder: Number(sortOrder) || 0,
        active,
      };
      if (!initial) body.code = code;
      await onSave(body);
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Code (system)">
          <input
            required
            disabled={!!initial}
            value={code}
            onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            placeholder="e.g. senior_manager"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm outline-none disabled:bg-neutral-100"
          />
        </Field>
        <Field label="Name">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Senior Manager"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </Field>
        <Field label="Category">
          <input
            required
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Manager"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </Field>
        <Field label="Sort order">
          <input
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value.replace(/[^0-9]/g, ''))}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </Field>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-green-700">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300"
        />
        Active
      </label>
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
        {label}
      </label>
      {children}
    </div>
  );
}
