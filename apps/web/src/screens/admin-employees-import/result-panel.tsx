import { CheckCircle2 } from 'lucide-react';
import { useT } from '@/providers/ui-prefs';

interface CommitResult {
  index: number;
  email: string;
  ok: boolean;
  error?: string;
  employeeCode?: string;
  password?: string;
}

interface CommitSummary {
  total: number;
  created: number;
  failed: number;
}

interface ResultSuccessSectionProps {
  successes: CommitResult[];
}

function ResultSuccessSection({ successes }: ResultSuccessSectionProps) {
  const t = useT();

  return (
    <section className="rounded-xl border border-success-border bg-white p-5">
      <h2 className="mb-3 text-sm font-semibold text-success">
        {t('importBatchResultCreatedTitle').replace('{n}', String(successes.length))}
      </h2>
      <div className="overflow-x-auto rounded-lg border border-neutral-200">
        <table className="w-full font-mono text-xs">
          <thead className="bg-neutral-50 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-3 py-2 text-left">{t('importBatchResultColCode')}</th>
              <th className="px-3 py-2 text-left">{t('importBatchResultColEmail')}</th>
              <th className="px-3 py-2 text-left">{t('importBatchResultColPassword')}</th>
            </tr>
          </thead>
          <tbody>
            {successes.map((r) => (
              <tr key={r.index} className="border-t border-neutral-100">
                <td className="px-3 py-1.5">{r.employeeCode}</td>
                <td className="px-3 py-1.5">{r.email}</td>
                <td className="px-3 py-1.5">
                  <code className="rounded bg-neutral-100 px-2 py-0.5 text-neutral-800">
                    {r.password}
                  </code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[11px] text-success-strong">{t('importBatchResultPasswordHint')}</p>
    </section>
  );
}

interface ResultFailureSectionProps {
  failures: CommitResult[];
}

function ResultFailureSection({ failures }: ResultFailureSectionProps) {
  const t = useT();

  return (
    <section className="rounded-xl border border-danger-border bg-white p-5">
      <h2 className="mb-3 text-sm font-semibold text-danger">
        {t('importBatchResultFailedTitle').replace('{n}', String(failures.length))}
      </h2>
      <ul className="space-y-1 text-xs">
        {failures.map((r) => (
          <li key={r.index} className="rounded bg-danger-bg px-3 py-2 text-danger-strong">
            <b>Row {r.index + 1}</b> ({r.email || 'no email'}): {r.error}
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface ResultPanelProps {
  result: { summary: CommitSummary; results: CommitResult[] };
  onAnother: () => void;
  onDone: () => void;
}

export function ResultPanel({ result, onAnother, onDone }: ResultPanelProps) {
  const t = useT();
  const { summary, results } = result;
  const failures = results.filter((r) => !r.ok);
  const successes = results.filter((r) => r.ok);

  const summaryText =
    summary.failed > 0
      ? t('importBatchResultFailed').replace('{n}', String(summary.failed))
      : t('importBatchResultAllSucceeded');

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 bg-white p-5">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="text-success" size={24} />
          <div>
            <p className="text-sm font-semibold text-green-700">
              {t('importBatchResultImported')
                .replace('{created}', String(summary.created))
                .replace('{total}', String(summary.total))}
            </p>
            <p className="text-xs text-neutral-500">{summaryText}</p>
          </div>
        </div>
      </div>

      {successes.length > 0 && <ResultSuccessSection successes={successes} />}
      {failures.length > 0 && <ResultFailureSection failures={failures} />}

      <div className="flex gap-2">
        <button
          onClick={onAnother}
          className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-800"
        >
          {t('importBatchImportAnotherBtn')}
        </button>
        <button
          onClick={onDone}
          className="rounded-lg border border-neutral-200 bg-white px-5 py-2.5 text-sm font-semibold text-green-700 hover:bg-neutral-50"
        >
          {t('importBatchBackToDirectory')}
        </button>
      </div>
    </div>
  );
}
