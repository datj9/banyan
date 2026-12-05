import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import {
  ChevronLeft,
  Save,
  CheckCircle2,
  Archive,
  Sparkles,
  Loader2,
  Copy,
  ChevronDown,
  GitPullRequest,
  ExternalLink,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { StatusPill } from '@/screens/admin/reports/admin-upgrade-plans';

type PlanStatus = 'draft' | 'confirmed' | 'applied' | 'archived';

interface PatchFile {
  path: string;
  action: 'create' | 'update' | 'delete';
  newContent: string | null;
  reason: string;
}

interface PatchJson {
  summary: string;
  files: PatchFile[];
}

interface Plan {
  id: string;
  title: string;
  planMd: string;
  status: PlanStatus;
  llmModel: string;
  patchJson: PatchJson | null;
  patchGeneratedAt: string | null;
  generatedAt: string;
  confirmedAt: string | null;
  appliedAt: string | null;
  mrUrl: string | null;
}

interface AttachedFeedback {
  id: string;
  title: string;
  body: string;
  submittedByEmail: string;
  submittedByRole: string;
  submittedAt: string;
}

interface DetailResponse {
  plan: Plan;
  feedback: AttachedFeedback[];
}

export function AdminUpgradePlanDetail() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { id } = useParams({ strict: false }) as { id: string };

  const detailQ = useQuery({
    queryKey: ['admin', 'upgradePlans', id],
    queryFn: () => apiFetch<DetailResponse>(`/admin/upgrade-plans/${id}`),
  });

  const plan = detailQ.data?.plan;
  const feedback = detailQ.data?.feedback ?? [];

  const [title, setTitle] = useState('');
  const [planMd, setPlanMd] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'confirm' | 'archive' | 'patch' | 'mr' | null>(null);

  useEffect(() => {
    if (plan) {
      setTitle(plan.title);
      setPlanMd(plan.planMd);
    }
  }, [plan]);

  const isLocked = plan && (plan.status === 'applied' || plan.status === 'archived');

  const mutate = async (label: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setError(null);
    setBusy(label);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['admin', 'upgradePlans'] });
    } catch (err) {
      setError(getUserMessage(err, t, t('errorSaveFailed')));
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    mutate('save', async () => {
      await apiFetch(`/admin/upgrade-plans/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: title.trim(), planMd }),
      });
      setEditing(false);
    });

  const confirm = () =>
    mutate('confirm', async () => {
      await apiFetch(`/admin/upgrade-plans/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed' }),
      });
    });

  const reopenForEdit = () =>
    mutate('save', async () => {
      await apiFetch(`/admin/upgrade-plans/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'draft' }),
      });
    });

  const archive = () =>
    mutate('archive', async () => {
      if (!window.confirm(t('upgradePlanConfirmArchive'))) return;
      await apiFetch(`/admin/upgrade-plans/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'archived' }),
      });
      navigate({ to: '/admin/upgrade-plans' });
    });

  const generatePatch = () =>
    mutate('patch', async () => {
      await apiFetch(`/admin/upgrade-plans/${id}/generate-patch`, {
        method: 'POST',
      });
    });

  const openMr = () =>
    mutate('mr', async () => {
      if (!window.confirm(t('upgradePlanConfirmOpenMr'))) return;
      await apiFetch(`/admin/upgrade-plans/${id}/open-mr`, {
        method: 'POST',
      });
    });

  if (detailQ.isLoading) {
    return <p className="text-sm text-neutral-500">{t('loading')}</p>;
  }
  if (detailQ.error || !plan) {
    return (
      <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
        {detailQ.error ? getUserMessage(detailQ.error, t) : t('upgradePlanNotFound')}
      </p>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate({ to: '/admin/upgrade-plans' })}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1">
          {editing ? (
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-base font-bold text-green-700 outline-none"
            />
          ) : (
            <h1 className="text-xl font-bold tracking-tight text-green-700">{plan.title}</h1>
          )}
          <div className="mt-1 flex items-center gap-2">
            <StatusPill status={plan.status} />
            <span className="font-mono text-[10px] text-neutral-400">{plan.llmModel}</span>
          </div>
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <section className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {t('upgradePlanBodyHeading')}
          </h2>
          {!isLocked && !editing && plan.status === 'draft' && (
            <button
              onClick={() => setEditing(true)}
              className="text-xs font-semibold text-green-700 underline"
            >
              {t('edit')}
            </button>
          )}
        </div>
        {editing ? (
          <textarea
            value={planMd}
            onChange={(e) => setPlanMd(e.target.value)}
            rows={20}
            className="w-full resize-y rounded-lg border border-neutral-200 bg-white p-3 font-mono text-xs leading-relaxed outline-none"
          />
        ) : (
          <pre className="max-h-[600px] overflow-auto whitespace-pre-wrap rounded-lg bg-neutral-50 p-3 font-mono text-xs leading-relaxed text-neutral-700">
            {plan.planMd}
          </pre>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {editing && (
            <>
              <button
                onClick={save}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
              >
                <Save size={14} /> {busy === 'save' ? t('saving') : t('save')}
              </button>
              <button
                onClick={() => {
                  setEditing(false);
                  setTitle(plan.title);
                  setPlanMd(plan.planMd);
                }}
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                {t('cancel')}
              </button>
            </>
          )}
          {!editing && plan.status === 'draft' && (
            <button
              onClick={confirm}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber px-3 py-2 text-xs font-semibold text-white hover:bg-amber disabled:opacity-40"
            >
              <CheckCircle2 size={14} />
              {busy === 'confirm' ? t('saving') : t('upgradePlanConfirm')}
            </button>
          )}
          {!editing && plan.status === 'confirmed' && (
            <button
              onClick={reopenForEdit}
              disabled={busy !== null}
              className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
            >
              {t('upgradePlanReopen')}
            </button>
          )}
          {!isLocked && (
            <button
              onClick={archive}
              disabled={busy !== null}
              className="ms-auto inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-600 hover:bg-danger-bg hover:text-danger disabled:opacity-40"
            >
              <Archive size={14} /> {t('archive')}
            </button>
          )}
        </div>
      </section>

      <PatchSection
        plan={plan}
        busyPatch={busy === 'patch'}
        busyMr={busy === 'mr'}
        onGenerate={generatePatch}
        onOpenMr={openMr}
      />

      <section className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('upgradePlanFeedbackHeading').replace('{n}', String(feedback.length))}
        </h2>
        {feedback.length === 0 && (
          <p className="rounded-xl border border-dashed border-neutral-200 px-4 py-6 text-center text-sm text-neutral-500">
            {t('upgradePlanFeedbackEmpty')}
          </p>
        )}
        {feedback.map((f) => (
          <article key={f.id} className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold text-green-700">{f.title}</p>
              <span className="font-mono text-[10px] text-neutral-400">{f.submittedByRole}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-600">{f.body}</p>
            <p className="mt-2 text-[11px] text-neutral-400">
              {f.submittedByEmail} · {new Date(f.submittedAt).toLocaleString()}
            </p>
          </article>
        ))}
      </section>
    </div>
  );
}

function PatchSection({
  plan,
  busyPatch,
  busyMr,
  onGenerate,
  onOpenMr,
}: {
  plan: Plan;
  busyPatch: boolean;
  busyMr: boolean;
  onGenerate: () => void;
  onOpenMr: () => void;
}) {
  const t = useT();
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const canGenerate = plan.status === 'confirmed';
  const canOpenMr = plan.status === 'confirmed' && plan.patchJson !== null && !plan.mrUrl;
  const patch = plan.patchJson;

  const copyJson = async () => {
    if (!patch) return;
    await navigator.clipboard.writeText(JSON.stringify(patch, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section className="rounded-xl border border-neutral-border bg-neutral-bg/40 p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold text-neutral">
            <Sparkles size={14} /> {t('upgradePlanPatchHeading')}
          </p>
          <p className="mt-1 text-xs text-neutral-600">{t('upgradePlanPatchSubtitle')}</p>
        </div>
        {canGenerate && (
          <button
            onClick={onGenerate}
            disabled={busyPatch || busyMr}
            className="inline-flex items-center gap-1.5 rounded-lg bg-neutral px-3 py-2 text-xs font-semibold text-white hover:bg-neutral disabled:opacity-40"
          >
            {busyPatch ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {busyPatch
              ? t('upgradePlanPatchGenerating')
              : patch
                ? t('upgradePlanPatchRegenerate')
                : t('upgradePlanPatchGenerate')}
          </button>
        )}
      </div>

      {plan.mrUrl && (
        <a
          href={plan.mrUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-success-border bg-success-bg px-3 py-2 text-xs font-semibold text-success-strong hover:bg-success-bg"
        >
          <ExternalLink size={12} /> {t('upgradePlanMrOpen')}
        </a>
      )}

      {!canGenerate && !patch && (
        <p className="mt-3 text-xs text-neutral-500">{t('upgradePlanPatchLocked')}</p>
      )}

      {patch && (
        <div className="mt-4 space-y-3">
          <div className="flex items-start justify-between gap-3 rounded-lg border border-neutral-border bg-white px-3 py-2 text-xs">
            <p className="text-neutral-700">{patch.summary}</p>
            <button
              onClick={copyJson}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <Copy size={12} /> {copied ? t('copied') : t('copyJson')}
            </button>
          </div>

          <div className="space-y-1.5">
            {patch.files.map((f) => {
              const isOpen = openFile === f.path;
              return (
                <div
                  key={f.path}
                  className="overflow-hidden rounded-lg border border-neutral-200 bg-white"
                >
                  <button
                    onClick={() => setOpenFile(isOpen ? null : f.path)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-neutral-50"
                  >
                    <ActionTag action={f.action} />
                    <span className="flex-1 truncate font-mono text-[11px] text-neutral-700">
                      {f.path}
                    </span>
                    <ChevronDown
                      size={14}
                      className={`shrink-0 text-neutral-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {isOpen && (
                    <div className="border-t border-neutral-100 bg-neutral-50 p-3">
                      <p className="mb-2 text-[11px] italic text-neutral-600">{f.reason}</p>
                      <pre className="max-h-[400px] overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-[10px] leading-relaxed text-neutral-700">
                        {f.newContent ?? `(${t('upgradePlanPatchDeletedFile')})`}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-neutral-border pt-3">
            {canOpenMr && (
              <button
                onClick={onOpenMr}
                disabled={busyPatch || busyMr}
                className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3 py-2 text-xs font-semibold text-white hover:bg-success disabled:opacity-40"
              >
                {busyMr ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <GitPullRequest size={14} />
                )}
                {busyMr ? t('upgradePlanMrOpening') : t('upgradePlanMrOpenButton')}
              </button>
            )}
            <p className="text-[11px] text-neutral-500">{t('upgradePlanMrHint')}</p>
          </div>
        </div>
      )}
    </section>
  );
}

function ActionTag({ action }: { action: PatchFile['action'] }) {
  const styles: Record<PatchFile['action'], string> = {
    create: 'bg-success-bg text-success',
    update: 'bg-amber-bg text-amber',
    delete: 'bg-danger-bg text-danger',
  };
  return (
    <span
      className={[
        'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase',
        styles[action],
      ].join(' ')}
    >
      {action}
    </span>
  );
}
