import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Pencil, X, Check, Archive, RotateCcw } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { CategoryChip } from '@/components/category-chip';
import type { ClaimCategory } from '@/lib/categories';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

const COLOR_PALETTE = [
  '#0ea5e9',
  '#8b5cf6',
  '#0284c7',
  '#f97316',
  '#10b981',
  '#059669',
  '#0891b2',
  '#1e40af',
  '#db2777',
  '#be123c',
  '#7c3aed',
  '#475569',
  '#94a3b8',
];

export function AdminClaimCategories() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listQ = useQuery({
    queryKey: ['admin', 'claimCategories'],
    queryFn: () => apiFetch<{ categories: ClaimCategory[] }>('/admin/claim-categories'),
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const items = listQ.data?.categories ?? [];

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
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('claimCategories')}
          </h1>
          <p className="text-sm text-neutral-500">{t('claimCategoriesDesc')}</p>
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
        <CategoryForm
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            await apiFetch('/admin/claim-categories', {
              method: 'POST',
              body: JSON.stringify(body),
            });
            await qc.invalidateQueries({ queryKey: ['admin', 'claimCategories'] });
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
              <th className="px-4 py-2.5 text-left">English</th>
              <th className="px-4 py-2.5 text-left">Indonesian</th>
              <th className="px-4 py-2.5 text-right">Order</th>
              <th className="px-4 py-2.5 text-right">{t('status')}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {items.map((c) =>
              editingId === c.id ? (
                <tr key={c.id} className="border-t border-neutral-100">
                  <td colSpan={6} className="p-4">
                    <CategoryForm
                      initial={c}
                      onCancel={() => setEditingId(null)}
                      onSave={async (body) => {
                        await apiFetch(`/admin/claim-categories/${c.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify(body),
                        });
                        await qc.invalidateQueries({ queryKey: ['admin', 'claimCategories'] });
                        setEditingId(null);
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={c.id} className="border-t border-neutral-100">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <CategoryChip color={c.color} size={28} label={c.nameEn} />
                      <span className="font-mono text-xs text-neutral-500">{c.code}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-medium text-green-700">{c.nameEn}</td>
                  <td className="px-4 py-3 text-neutral-600">{c.nameId}</td>
                  <td className="px-4 py-3 text-right text-neutral-500">{c.sortOrder}</td>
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
                            await apiFetch(`/admin/claim-categories/${c.id}`, { method: 'DELETE' });
                            await qc.invalidateQueries({ queryKey: ['admin', 'claimCategories'] });
                          }}
                          className="rounded border border-neutral-200 p-1.5 text-neutral-600 hover:bg-danger-bg hover:text-danger"
                          aria-label={t('archive')}
                        >
                          <Archive size={14} />
                        </button>
                      ) : (
                        <button
                          onClick={async () => {
                            await apiFetch(`/admin/claim-categories/${c.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ active: true }),
                            });
                            await qc.invalidateQueries({ queryKey: ['admin', 'claimCategories'] });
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
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-neutral-500">
                  {t('noClaimCategories')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CategoryForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: ClaimCategory;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState(initial?.code ?? '');
  const [nameEn, setNameEn] = useState(initial?.nameEn ?? '');
  const [nameId, setNameId] = useState(initial?.nameId ?? '');
  const [color, setColor] = useState(initial?.color ?? '#94a3b8');
  const [sortOrder, setSortOrder] = useState(String(initial?.sortOrder ?? 0));
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!nameEn.trim() || !nameId.trim()) {
      setError('Both English and Indonesian names are required');
      return;
    }
    if (!initial && !/^[a-z0-9_]{2,40}$/.test(code)) {
      setError('Code must be 2-40 chars: lowercase letters, digits, underscore');
      return;
    }
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        nameEn: nameEn.trim(),
        nameId: nameId.trim(),
        color,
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
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Code (system)
          </label>
          <input
            required
            disabled={!!initial}
            value={code}
            onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            placeholder="e.g. office_supply"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-sm outline-none disabled:bg-neutral-100"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Sort order
          </label>
          <input
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value.replace(/[^0-9]/g, ''))}
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Name (English) *
          </label>
          <input
            required
            value={nameEn}
            onChange={(e) => setNameEn(e.target.value)}
            placeholder="Office Supply"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Name (Indonesian) *
          </label>
          <input
            required
            value={nameId}
            onChange={(e) => setNameId(e.target.value)}
            placeholder="Perlengkapan Kantor"
            className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
      </div>
      <div className="mt-3">
        <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Color
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <CategoryChip color={color} size={36} label={nameEn || code} />
          <div className="flex flex-wrap gap-1.5">
            {COLOR_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                style={{ background: c }}
                aria-label={`color ${c}`}
                className={[
                  'h-7 w-7 rounded-md border-2 transition',
                  color === c
                    ? 'border-neutral-900'
                    : 'border-transparent hover:border-neutral-400',
                ].join(' ')}
              />
            ))}
          </div>
        </div>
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
