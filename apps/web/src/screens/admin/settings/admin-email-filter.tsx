import { useNavigate } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Mail, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { useState } from 'react';

export interface EmailFilterEntry {
  id: string;
  pattern: string;
  listType: 'whitelist' | 'blacklist';
  note?: string;
  createdBy: string;
  createdAt: string;
}

interface EmailFilterList {
  whitelist: EmailFilterEntry[];
  blacklist: EmailFilterEntry[];
}

interface AddEntryFormState {
  pattern: string;
  note: string;
  listType: 'whitelist' | 'blacklist';
}

const QUERY_KEY = ['admin', 'emailFilter'] as const;

const EMPTY_FORM: AddEntryFormState = { pattern: '', note: '', listType: 'whitelist' };

interface EntryRowProps {
  entry: EmailFilterEntry;
  isDeleting: boolean;
  onDelete: (id: string) => void;
  t: (key: string) => string;
}

function EntryRow({ entry, isDeleting, onDelete, t }: EntryRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-neutral-800">{entry.pattern}</p>
        {entry.note && <p className="mt-0.5 text-xs text-neutral-500">{entry.note}</p>}
      </div>
      <button
        aria-label={`${t('emailFilterDelete')} ${entry.pattern}`}
        disabled={isDeleting}
        onClick={() => onDelete(entry.id)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neutral-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}

interface AddEntryFormProps {
  onAdd: (values: AddEntryFormState) => void;
  isAdding: boolean;
  t: (key: string) => string;
}

function AddEntryForm({ onAdd, isAdding, t }: AddEntryFormProps) {
  const [form, setForm] = useState<AddEntryFormState>(EMPTY_FORM);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.pattern.trim()) return;
    onAdd({ ...form, pattern: form.pattern.trim() });
    setForm(EMPTY_FORM);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-3"
    >
      <p className="text-sm font-semibold text-neutral-700">{t('emailFilterAddEntry')}</p>
      <div className="flex flex-wrap gap-3">
        <input
          type="text"
          aria-label={t('emailFilterPatternLabel')}
          placeholder={t('emailFilterPatternPlaceholder')}
          value={form.pattern}
          onChange={(e) => setForm((prev) => ({ ...prev, pattern: e.target.value }))}
          required
          className="flex-1 min-w-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-600"
        />
        <input
          type="text"
          aria-label={t('emailFilterNoteLabel')}
          placeholder={t('emailFilterNotePlaceholder')}
          value={form.note}
          onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
          className="flex-1 min-w-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-600"
        />
        <select
          aria-label={t('emailFilterListTypeLabel')}
          value={form.listType}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, listType: e.target.value as 'whitelist' | 'blacklist' }))
          }
          className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-600"
        >
          <option value="whitelist">{t('emailFilterWhitelist')}</option>
          <option value="blacklist">{t('emailFilterBlacklist')}</option>
        </select>
      </div>
      <button
        type="submit"
        disabled={isAdding || !form.pattern.trim()}
        className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
      >
        {t('emailFilterAdd')}
      </button>
    </form>
  );
}

interface FilterSectionProps {
  title: string;
  description: string;
  entries: EmailFilterEntry[];
  deletingIds: ReadonlySet<string>;
  onDelete: (id: string) => void;
  t: (key: string) => string;
  emptyMessage: string;
}

function FilterSection({
  title,
  description,
  entries,
  deletingIds,
  onDelete,
  t,
  emptyMessage,
}: FilterSectionProps) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold text-neutral-800">{title}</h2>
        <p className="text-xs text-neutral-500">{description}</p>
      </div>
      {entries.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-200 bg-white px-4 py-6 text-center text-sm text-neutral-400">
          {emptyMessage}
        </p>
      ) : (
        <div className="space-y-2">
          {entries.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              isDeleting={deletingIds.has(entry.id)}
              onDelete={onDelete}
              t={t}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export function AdminEmailFilter() {
  const t = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<string>>(new Set());

  const filterQuery = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => apiFetch<EmailFilterList>('/admin/email-filter'),
  });

  const addMutation = useMutation({
    mutationFn: (payload: Omit<AddEntryFormState, 'note'> & { note?: string }) =>
      apiFetch<EmailFilterEntry>('/admin/email-filter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      setMutationError(null);
    },
    onError: (err) => {
      setMutationError(getUserMessage(err, t, t('emailFilterAddFailed')));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ id: string }>(`/admin/email-filter/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      setMutationError(null);
    },
    onError: (err) => {
      setMutationError(getUserMessage(err, t, t('emailFilterDeleteFailed')));
    },
  });

  const handleAdd = (values: AddEntryFormState) => {
    const payload = values.note
      ? { pattern: values.pattern, listType: values.listType, note: values.note }
      : { pattern: values.pattern, listType: values.listType };
    addMutation.mutate(payload);
  };

  const handleDelete = (id: string) => {
    setDeletingIds((prev) => new Set([...prev, id]));
    deleteMutation.mutate(id, {
      onSettled: () => {
        setDeletingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      },
    });
  };

  const whitelist = filterQuery.data?.whitelist ?? [];
  const blacklist = filterQuery.data?.blacklist ?? [];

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
            {t('emailFilterTitle')}
          </h1>
          <p className="text-sm text-neutral-500">{t('emailFilterDesc')}</p>
        </div>
        <Mail size={22} className="shrink-0 text-green-700" />
      </div>

      {mutationError && (
        <p
          role="alert"
          className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger"
        >
          {mutationError}
        </p>
      )}

      {filterQuery.isLoading && (
        <p className="text-sm text-neutral-400">{t('loading') ?? 'Loading…'}</p>
      )}

      {filterQuery.isError && (
        <p
          role="alert"
          className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger"
        >
          {getUserMessage(filterQuery.error, t, 'Failed to load email filter.')}
        </p>
      )}

      <AddEntryForm onAdd={handleAdd} isAdding={addMutation.isPending} t={t} />

      <FilterSection
        title={t('emailFilterWhitelist')}
        description={t('emailFilterWhitelistDesc')}
        entries={whitelist}
        deletingIds={deletingIds}
        onDelete={handleDelete}
        t={t}
        emptyMessage={t('emailFilterWhitelistEmpty')}
      />

      <FilterSection
        title={t('emailFilterBlacklist')}
        description={t('emailFilterBlacklistDesc')}
        entries={blacklist}
        deletingIds={deletingIds}
        onDelete={handleDelete}
        t={t}
        emptyMessage={t('emailFilterBlacklistEmpty')}
      />
    </div>
  );
}
