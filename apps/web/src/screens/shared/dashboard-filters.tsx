/**
 * Global dashboard filter bar for the admin dashboard (HR-13).
 *
 * Three selectors: Time window, Country, Cost center.
 * Renders above all 7 cards and drives their React Query keys.
 */

export type TimeWindow = 'week' | 'month' | 'year';

export interface DashboardFilterState {
  window: TimeWindow;
  country: string;
  costCenter: string;
}

export const EMPTY_DASH_FILTER: DashboardFilterState = {
  window: 'month',
  country: '',
  costCenter: '',
};

interface Props {
  filters: DashboardFilterState;
  onChange: (next: DashboardFilterState) => void;
  countries: string[];
  costCenters: string[];
  t: (key: string) => string;
}

const TIME_WINDOWS: TimeWindow[] = ['week', 'month', 'year'];

const WINDOW_LABEL_KEYS: Record<TimeWindow, string> = {
  week: 'dashFilterWindowWeek',
  month: 'dashFilterWindowMonth',
  year: 'dashFilterWindowYear',
};

export function DashboardFilters({ filters, onChange, countries, costCenters, t }: Props) {
  function handleWindow(value: TimeWindow) {
    onChange({ ...filters, window: value });
  }

  function handleCountry(value: string) {
    onChange({ ...filters, country: value });
  }

  function handleCostCenter(value: string) {
    onChange({ ...filters, costCenter: value });
  }

  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200 bg-white p-4">
      {/* Time window toggle */}
      <div className="flex items-center gap-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('dashFilterTimeWindow')}
        </span>
        <div className="flex overflow-hidden rounded-lg border border-neutral-200">
          {TIME_WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => handleWindow(w)}
              className={`px-3 py-1 text-sm font-medium transition-colors ${
                filters.window === w
                  ? 'bg-green-600 text-white'
                  : 'bg-white text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              {t(WINDOW_LABEL_KEYS[w])}
            </button>
          ))}
        </div>
      </div>

      {/* Country dropdown */}
      <div className="flex items-center gap-1.5">
        <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('dashFilterCountry')}
        </label>
        <select
          value={filters.country}
          onChange={(e) => handleCountry(e.target.value)}
          className="rounded-lg border border-neutral-200 px-2 py-1 text-sm text-neutral-700 focus:outline-none focus:ring-2 focus:ring-green-500"
        >
          <option value="">{t('dashFilterAll')}</option>
          {countries.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Cost center dropdown */}
      <div className="flex items-center gap-1.5">
        <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('dashFilterCostCenter')}
        </label>
        <select
          value={filters.costCenter}
          onChange={(e) => handleCostCenter(e.target.value)}
          className="rounded-lg border border-neutral-200 px-2 py-1 text-sm text-neutral-700 focus:outline-none focus:ring-2 focus:ring-green-500"
        >
          <option value="">{t('dashFilterAll')}</option>
          {costCenters.map((cc) => (
            <option key={cc} value={cc}>
              {cc}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
