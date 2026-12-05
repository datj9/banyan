import { Plus, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useClaimCategories, nameFor as nameForCategory } from '@/lib/categories';
import { LEAVE_TYPES } from '@/lib/data';
import type { Lang } from '@/lib/i18n';
import { formatAmount } from '@/lib/currency';
import { apiFetch } from '@/lib/api';
import type { RequestType } from '@hr/shared';
export type { RequestType };
export type Op = 'eq' | 'gt' | 'gte' | 'lt' | 'lte';

export interface Rule {
  field: string;
  op: Op;
  value: string | number | boolean;
}

interface FieldDef {
  key: string;
  labelKey: string;
  type: 'number' | 'string' | 'boolean' | 'enum';
  unit?: 'idr' | 'days' | 'km';
  enumSource?: 'leaveType' | 'category' | 'country';
}

interface CountryLite {
  code: string;
  name: string;
}

const COUNTRY_FIELD: FieldDef = {
  key: 'countryCode',
  labelKey: 'fieldCountry',
  type: 'enum',
  enumSource: 'country',
};
const FALLBACK_COUNTRIES: readonly CountryLite[] = [
  { code: 'ID', name: 'Indonesia' },
  { code: 'VN', name: 'Vietnam' },
  { code: 'SA', name: 'Saudi Arabia' },
];

const FIELDS_BY_TYPE: Record<RequestType, readonly FieldDef[]> = {
  reimbursement: [
    COUNTRY_FIELD,
    { key: 'amountIdr', labelKey: 'fieldAmount', type: 'number', unit: 'idr' },
    { key: 'category', labelKey: 'fieldCategory', type: 'enum', enumSource: 'category' },
  ],
  leave: [
    COUNTRY_FIELD,
    { key: 'leaveType', labelKey: 'fieldLeaveType', type: 'enum', enumSource: 'leaveType' },
    { key: 'days', labelKey: 'fieldDays', type: 'number', unit: 'days' },
    { key: 'halfDay', labelKey: 'fieldHalfDay', type: 'boolean' },
  ],
  travel: [
    COUNTRY_FIELD,
    { key: 'destination', labelKey: 'fieldDestination', type: 'string' },
    { key: 'isInternational', labelKey: 'fieldInternational', type: 'boolean' },
    { key: 'km', labelKey: 'fieldKm', type: 'number', unit: 'km' },
  ],
  overtime: [COUNTRY_FIELD],
  personal_data: [COUNTRY_FIELD],
};

const NUM_OPS: ReadonlyArray<{ v: Op; labelKey: string }> = [
  { v: 'gt', labelKey: 'opGt' },
  { v: 'gte', labelKey: 'opGte' },
  { v: 'lt', labelKey: 'opLt' },
  { v: 'lte', labelKey: 'opLte' },
  { v: 'eq', labelKey: 'opEq' },
];

const SCALAR_OPS: ReadonlyArray<{ v: Op; labelKey: string }> = [{ v: 'eq', labelKey: 'opEq' }];

function fieldDef(rt: RequestType, key: string): FieldDef | undefined {
  return FIELDS_BY_TYPE[rt].find((f) => f.key === key);
}

function opsForField(f: FieldDef): ReadonlyArray<{ v: Op; labelKey: string }> {
  return f.type === 'number' ? NUM_OPS : SCALAR_OPS;
}

export function parseConditions(
  raw: string | null | undefined,
  rt: RequestType,
): { rules: Rule[]; unrecognized: number } {
  if (!raw || raw.trim() === '') return { rules: [], unrecognized: 0 };
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { rules: [], unrecognized: 1 };
  }
  const rules: Rule[] = [];
  let unrecognized = 0;
  for (const [k, v] of Object.entries(obj)) {
    const m = /^(.+?)_(eq|gt|gte|lt|lte)$/.exec(k);
    const field = m ? m[1]! : k;
    const op = m ? (m[2] as Op) : 'eq';
    const def = fieldDef(rt, field);
    if (!def) {
      unrecognized++;
      continue;
    }
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
      unrecognized++;
      continue;
    }
    rules.push({ field, op, value: v });
  }
  return { rules, unrecognized };
}

export function serializeConditions(rules: readonly Rule[]): string | undefined {
  if (rules.length === 0) return undefined;
  const obj: Record<string, string | number | boolean> = {};
  for (const r of rules) {
    if (r.field === '' || r.value === '') continue;
    const key = r.op === 'eq' ? `${r.field}_eq` : `${r.field}_${r.op}`;
    obj[key] = r.value;
  }
  return JSON.stringify(obj);
}

export interface ConditionBuilderProps {
  rt: RequestType;
  rules: Rule[];
  onChange: (next: Rule[]) => void;
  t: (k: string) => string;
  lang: Lang;
}

export function ConditionBuilder({ rt, rules, onChange, t, lang }: ConditionBuilderProps) {
  const fields = FIELDS_BY_TYPE[rt];
  const catsQ = useClaimCategories();
  const countriesQ = useQuery({
    queryKey: ['admin', 'payroll', 'countries'],
    queryFn: () => apiFetch<{ countries: CountryLite[] }>('/admin/payroll/countries'),
  });
  const cats = catsQ.data?.categories ?? [];
  const loadedCountries = countriesQ.data?.countries ?? [];
  const countries = loadedCountries.length > 0 ? loadedCountries : FALLBACK_COUNTRIES;

  if (fields.length === 0) {
    return (
      <p className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-500">
        {t('conditionsNoFields')}
      </p>
    );
  }

  const addRule = () => {
    const f = fields[0]!;
    const op = opsForField(f)[0]!.v;
    const value = defaultValueFor(f);
    onChange([...rules, { field: f.key, op, value }]);
  };

  const updateRule = (i: number, patch: Partial<Rule>) =>
    onChange(
      rules.map((r, idx) => {
        if (idx !== i) return r;
        const next = { ...r, ...patch };
        if (patch.field && patch.field !== r.field) {
          const nf = fieldDef(rt, patch.field);
          if (nf) {
            next.op = opsForField(nf)[0]!.v;
            next.value = defaultValueFor(nf);
          }
        }
        return next;
      }),
    );

  const removeRule = (i: number) => onChange(rules.filter((_, idx) => idx !== i));

  return (
    <div className="space-y-2">
      {rules.length === 0 ? (
        <p className="text-xs text-neutral-500">{t('conditionsEmpty')}</p>
      ) : (
        <p className="text-[11px] uppercase tracking-wide text-neutral-500">
          {t('conditionsMatchAll')}
        </p>
      )}

      {rules.map((r, i) => {
        const f = fieldDef(rt, r.field);
        return (
          <div
            key={i}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-white p-2"
          >
            <select
              value={r.field}
              onChange={(e) => updateRule(i, { field: e.target.value })}
              className="h-9 min-w-[120px] flex-1 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
            >
              {fields.map((fd) => (
                <option key={fd.key} value={fd.key}>
                  {t(fd.labelKey)}
                </option>
              ))}
            </select>
            {f && (
              <select
                value={r.op}
                onChange={(e) => updateRule(i, { op: e.target.value as Op })}
                className="h-9 min-w-[110px] rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
              >
                {opsForField(f).map((o) => (
                  <option key={o.v} value={o.v}>
                    {t(o.labelKey)}
                  </option>
                ))}
              </select>
            )}
            {f && (
              <ValueInput
                field={f}
                value={r.value}
                onChange={(v) => updateRule(i, { value: v })}
                t={t}
                lang={lang}
                cats={cats}
                countries={countries}
              />
            )}
            <button
              type="button"
              onClick={() => removeRule(i)}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-neutral-200 text-danger hover:bg-danger-bg"
              aria-label={t('removeRule')}
            >
              <Trash2 size={13} />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        onClick={addRule}
        className="inline-flex items-center gap-1 rounded-lg border border-dashed border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:border-green-700 hover:text-green-700"
      >
        <Plus size={14} /> {t('addCondition')}
      </button>

      {rules.length > 0 && (
        <p className="rounded-md border border-success-border bg-success-bg px-3 py-2 text-[11px] text-success">
          {summarizeConditions(rules, rt, lang, t, cats, countries)}
        </p>
      )}
    </div>
  );
}

interface ClaimCategoryLite {
  code: string;
  nameEn: string;
  nameId: string;
}

function ValueInput({
  field,
  value,
  onChange,
  t,
  lang,
  cats,
  countries,
}: {
  field: FieldDef;
  value: string | number | boolean;
  onChange: (v: string | number | boolean) => void;
  t: (k: string) => string;
  lang: Lang;
  cats: ClaimCategoryLite[];
  countries: readonly CountryLite[];
}) {
  if (field.type === 'boolean') {
    return (
      <select
        value={String(value)}
        onChange={(e) => onChange(e.target.value === 'true')}
        className="h-9 min-w-[100px] rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
      >
        <option value="true">{t('boolTrue')}</option>
        <option value="false">{t('boolFalse')}</option>
      </select>
    );
  }
  if (field.type === 'enum' && field.enumSource === 'leaveType') {
    return (
      <select
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-[160px] flex-1 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
      >
        <option value="">— {t('pick')} —</option>
        {LEAVE_TYPES.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label[lang]}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === 'enum' && field.enumSource === 'category') {
    return (
      <select
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-[160px] flex-1 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
      >
        <option value="">— {t('pick')} —</option>
        {cats.map((c) => (
          <option key={c.code} value={c.code}>
            {nameForCategory(c, lang)}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === 'enum' && field.enumSource === 'country') {
    return (
      <select
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-[160px] flex-1 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
      >
        <option value="">— {t('pick')} —</option>
        {countries.map((country) => (
          <option key={country.code} value={country.code}>
            {country.name} ({country.code})
          </option>
        ))}
      </select>
    );
  }
  if (field.type === 'number') {
    const placeholder = field.unit === 'idr' ? '5000000' : field.unit === 'days' ? '3' : '50';
    return (
      <div className="flex items-center gap-1">
        <input
          inputMode="numeric"
          value={String(value)}
          onChange={(e) => {
            const cleaned = e.target.value.replace(/[^0-9.]/g, '');
            const n = cleaned === '' ? '' : Number(cleaned);
            onChange(typeof n === 'number' && Number.isFinite(n) ? n : '');
          }}
          placeholder={placeholder}
          className="h-9 w-32 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
        />
        {field.unit && (
          <span className="text-[10px] uppercase tracking-wide text-neutral-500">
            {field.unit === 'idr' ? 'IDR' : field.unit === 'days' ? t('days') : 'KM'}
          </span>
        )}
      </div>
    );
  }
  return (
    <input
      value={String(value)}
      onChange={(e) => onChange(e.target.value)}
      placeholder={t('valuePlaceholder')}
      className="h-9 min-w-[160px] flex-1 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
    />
  );
}

function defaultValueFor(f: FieldDef): string | number | boolean {
  if (f.type === 'number') return 0;
  if (f.type === 'boolean') return true;
  return '';
}

function opLabel(op: Op, t: (k: string) => string): string {
  return t(NUM_OPS.find((x) => x.v === op)?.labelKey ?? 'opEq');
}

export function summarizeConditions(
  rules: readonly Rule[],
  rt: RequestType,
  lang: Lang,
  t: (k: string) => string,
  cats: ClaimCategoryLite[],
  countries: readonly CountryLite[] = FALLBACK_COUNTRIES,
): string {
  if (rules.length === 0) return t('conditionsAlways');
  const parts = rules.map((r) => describeRule(r, rt, lang, t, cats, countries)).filter(Boolean);
  return `${t('triggersWhen')}: ${parts.join(` ${t('and')} `)}`;
}

function describeRule(
  r: Rule,
  rt: RequestType,
  lang: Lang,
  t: (k: string) => string,
  cats: ClaimCategoryLite[],
  countries: readonly CountryLite[],
): string {
  const f = fieldDef(rt, r.field);
  if (!f) return `${r.field} ${r.op} ${String(r.value)}`;
  const left = t(f.labelKey);
  const op = opLabel(r.op, t);
  const right = formatRuleValue(f, r.value, lang, cats, countries);
  return `${left} ${op} ${right}`;
}

function formatRuleValue(
  f: FieldDef,
  v: string | number | boolean,
  lang: Lang,
  cats: ClaimCategoryLite[],
  countries: readonly CountryLite[],
): string {
  if (f.type === 'boolean') return v ? 'true' : 'false';
  if (f.type === 'enum' && f.enumSource === 'leaveType') {
    const found = LEAVE_TYPES.find((l) => l.id === v);
    return found ? found.label[lang] : String(v);
  }
  if (f.type === 'enum' && f.enumSource === 'category') {
    const found = cats.find((c) => c.code === v);
    return found ? nameForCategory(found, lang) : String(v);
  }
  if (f.type === 'enum' && f.enumSource === 'country') {
    const found = countries.find((c) => c.code === v);
    return found ? `${found.name} (${found.code})` : String(v);
  }
  if (f.type === 'number') {
    if (typeof v !== 'number') return String(v);
    if (f.unit === 'idr') return formatAmount(v, 'IDR');
    if (f.unit === 'days') return `${v} ${v === 1 ? 'day' : 'days'}`;
    if (f.unit === 'km') return `${v} km`;
    return String(v);
  }
  return String(v);
}
