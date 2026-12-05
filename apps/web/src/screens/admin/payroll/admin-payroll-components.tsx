import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Plus, Pencil, Trash2, X, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { FormulaEditor } from '@/components/formula-editor';
import { getUserMessage } from '@/lib/errors';

interface Country {
  code: string;
  name: string;
}
interface Component {
  id: string;
  countryCode: string;
  code: string;
  name: string;
  kind: 'earning' | 'deduction' | 'employer_cost' | 'computed';
  formula: unknown;
  displayOrder: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

const KIND_LABELS: Record<Component['kind'], string> = {
  earning: 'Earning',
  deduction: 'Deduction',
  employer_cost: 'Employer cost',
  computed: 'Computed',
};

const KIND_COLORS: Record<Component['kind'], string> = {
  earning: 'bg-success-bg text-success',
  deduction: 'bg-danger-bg text-danger',
  employer_cost: 'bg-info-bg text-info',
  computed: 'bg-neutral-100 text-neutral-600',
};

const COMPONENT_KINDS: Component['kind'][] = ['earning', 'deduction', 'employer_cost', 'computed'];

export function AdminPayrollComponents() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<{ countries: Country[] }>('/admin/payroll/countries'),
  });

  const [country, setCountry] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const componentsQ = useQuery({
    queryKey: ['admin', 'payroll', 'components', country],
    queryFn: () =>
      apiFetch<{ components: Component[] }>(`/admin/payroll/components?country=${country}`),
    enabled: !!country,
  });

  const selectedComponent = componentsQ.data?.components.find((c) => c.id === selectedId);

  const grouped = COMPONENT_KINDS.reduce<Record<string, Component[]>>(
    (acc, k) => ({ ...acc, [k]: [] }),
    {},
  );
  for (const c of componentsQ.data?.components ?? []) {
    grouped[c.kind]?.push(c);
  }

  async function deleteComponent(id: string) {
    if (!confirm('Delete this component?')) return;
    try {
      await apiFetch(`/admin/payroll/components/${id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['admin', 'payroll', 'components', country] });
      if (selectedId === id) setSelectedId(null);
    } catch (e) {
      alert(getUserMessage(e, t, t('errorDeleteFailed')));
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/profile' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label="Back"
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight text-green-700">
            {t('payrollComponents')}
          </h1>
          <p className="text-sm text-neutral-500">{t('payrollComponentsHint')}</p>
        </div>
        {country && (
          <button
            onClick={() => {
              setCreating(true);
              setSelectedId(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus size={16} /> New component
          </button>
        )}
      </div>

      {/* Country selector */}
      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Country
        </label>
        <select
          value={country}
          onChange={(e) => {
            setCountry(e.target.value);
            setSelectedId(null);
            setCreating(false);
          }}
          className="h-10 w-full max-w-xs rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
        >
          <option value="">— select country —</option>
          {(countriesQ.data?.countries ?? []).map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      </div>

      {country && (
        <div className="grid gap-5 lg:grid-cols-5">
          {/* Component list */}
          <div className="lg:col-span-2 space-y-4">
            {componentsQ.isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
            {COMPONENT_KINDS.map(
              (kind) =>
                grouped[kind]!.length > 0 && (
                  <section key={kind}>
                    <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
                      {KIND_LABELS[kind]}
                    </h2>
                    <div className="space-y-1">
                      {grouped[kind]!.map((c) => (
                        <div
                          key={c.id}
                          className={[
                            'flex items-center gap-2 rounded-xl border p-3',
                            selectedId === c.id
                              ? 'border-green-400 bg-green-50'
                              : 'border-neutral-200 bg-white hover:bg-neutral-50',
                          ].join(' ')}
                        >
                          <button
                            className="min-w-0 flex-1 text-left"
                            onClick={() => {
                              setSelectedId(c.id);
                              setCreating(false);
                            }}
                          >
                            <p className="truncate text-xs font-semibold text-green-700">
                              {c.name}
                            </p>
                            <p className="truncate font-mono text-[10px] text-neutral-400">
                              {c.code}
                            </p>
                          </button>
                          <span
                            className={[
                              'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                              c.active ? '' : 'opacity-40',
                              KIND_COLORS[c.kind],
                            ].join(' ')}
                          >
                            {c.active ? 'ON' : 'OFF'}
                          </span>
                          <button
                            onClick={() => deleteComponent(c.id)}
                            className="flex h-7 w-7 items-center justify-center rounded border border-neutral-200 text-neutral-400 hover:border-danger-border hover:text-danger"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                ),
            )}
            {(componentsQ.data?.components ?? []).length === 0 && !componentsQ.isLoading && (
              <p className="text-sm text-neutral-500">{t('noComponentsYet')}</p>
            )}
          </div>

          {/* Editor panel */}
          <div className="lg:col-span-3">
            {creating && (
              <CreateComponentForm
                countryCode={country}
                onDone={async () => {
                  await qc.invalidateQueries({
                    queryKey: ['admin', 'payroll', 'components', country],
                  });
                  setCreating(false);
                }}
                onCancel={() => setCreating(false)}
              />
            )}

            {selectedComponent && !creating && (
              <EditComponentForm
                key={selectedComponent.id}
                component={selectedComponent}
                countryCode={country}
                onDone={async () => {
                  await qc.invalidateQueries({
                    queryKey: ['admin', 'payroll', 'components', country],
                  });
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CreateComponentForm({
  countryCode,
  onDone,
  onCancel,
}: {
  countryCode: string;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Component['kind']>('earning');
  const [formula, setFormula] = useState<unknown>({ op: 'const', value: 0 });
  const [displayOrder, setDisplayOrder] = useState('0');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch('/admin/payroll/components', {
        method: 'POST',
        body: JSON.stringify({
          countryCode,
          code,
          name,
          kind,
          formula,
          displayOrder: Number(displayOrder),
          active,
        }),
      });
      await onDone();
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <h3 className="font-semibold text-green-700">New component</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Code
          </label>
          <input
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={80}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm font-mono outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Name
          </label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Kind
          </label>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as Component['kind'])}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            {COMPONENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Display order
          </label>
          <input
            type="number"
            value={displayOrder}
            onChange={(e) => setDisplayOrder(e.target.value)}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-green-700">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300"
        />
        Active
      </label>
      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Formula
        </label>
        <FormulaEditor value={formula} onChange={setFormula} countryCode={countryCode} />
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-neutral-50"
        >
          <X size={12} /> Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <Check size={12} /> {saving ? 'Saving…' : 'Create'}
        </button>
      </div>
    </form>
  );
}

function EditComponentForm({
  component,
  countryCode,
  onDone,
}: {
  component: Component;
  countryCode: string;
  onDone: () => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState(component.name);
  const [kind, setKind] = useState<Component['kind']>(component.kind);
  const [formula, setFormula] = useState<unknown>(component.formula);
  const [displayOrder, setDisplayOrder] = useState(String(component.displayOrder));
  const [active, setActive] = useState(component.active);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/admin/payroll/components/${component.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, kind, formula, displayOrder: Number(displayOrder), active }),
      });
      await onDone();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-green-700">{component.name}</h3>
          <p className="font-mono text-xs text-neutral-400">{component.code}</p>
        </div>
        <Pencil size={14} className="text-neutral-400" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Name
          </label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Kind
          </label>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as Component['kind'])}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          >
            {COMPONENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            Display order
          </label>
          <input
            type="number"
            value={displayOrder}
            onChange={(e) => setDisplayOrder(e.target.value)}
            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none"
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-green-700">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300"
        />
        Active
      </label>
      <div>
        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          Formula
        </label>
        <FormulaEditor value={formula} onChange={setFormula} countryCode={countryCode} />
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      <button
        type="submit"
        disabled={saving}
        className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
      >
        <Check size={14} /> {saving ? 'Saving…' : saved ? 'Saved!' : 'Save changes'}
      </button>
    </form>
  );
}
