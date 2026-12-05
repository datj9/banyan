import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Save } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import type { AppRole } from '@hr/shared';

const ROLES: AppRole[] = [
  'employee',
  'manager',
  'hr',
  'director',
  'system_admin',
  'finance',
  'interviewer',
];

const GROUP_LABELS: Record<string, string> = {
  general: 'General',
  'self-service': 'Self-service',
  approvals: 'Approvals',
  'admin-org': 'Admin — Organisation',
  'admin-payroll': 'Admin — Payroll',
  'admin-recruitment': 'Admin — Recruitment',
  'admin-reports': 'Admin — Reports',
  'admin-system': 'Admin — System',
};

interface RouteEntry {
  key: string;
  path: string;
  group: string;
  label: string;
}

interface CatalogResponse {
  catalog: RouteEntry[];
}

interface MatrixResponse {
  matrix: Record<AppRole, string[]>;
}

function buildMatrix(matrix: Record<AppRole, string[]>): Record<AppRole, Set<string>> {
  const result = {} as Record<AppRole, Set<string>>;
  for (const role of ROLES) {
    result[role] = new Set(matrix[role] ?? []);
  }
  return result;
}

interface EditorProps {
  catalog: RouteEntry[];
  serverMatrix: Record<AppRole, string[]>;
  onSave: (localMatrix: Record<AppRole, Set<string>>) => Promise<void>;
  saving: boolean;
  saveError: string | null;
  saveSuccess: boolean;
  isLoading: boolean;
  isError: Error | null;
}

function PermissionsEditor({
  catalog,
  serverMatrix,
  onSave,
  saving,
  saveError,
  saveSuccess,
  isLoading,
  isError,
}: EditorProps) {
  const t = useT();
  const navigate = useNavigate();

  const [localMatrix, setLocalMatrix] = useState<Record<AppRole, Set<string>>>(() =>
    buildMatrix(serverMatrix),
  );

  const groups = Array.from(new Set(catalog.map((entry) => entry.group)));

  function toggle(role: AppRole, key: string) {
    setLocalMatrix((prev) => {
      const next = { ...prev, [role]: new Set(prev[role]) };
      if (next[role].has(key)) next[role].delete(key);
      else next[role].add(key);
      return next;
    });
  }

  function toggleGroup(role: AppRole, groupKeys: string[], checked: boolean) {
    setLocalMatrix((prev) => {
      const next = new Set(prev[role]);
      for (const key of groupKeys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
      return { ...prev, [role]: next };
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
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
            {t('rolePermissions')}
          </h1>
          <p className="text-sm text-neutral-500">{t('rolePermissionsDesc')}</p>
        </div>
        <button
          onClick={() => void onSave(localMatrix)}
          disabled={saving || isLoading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 enabled:hover:bg-green-800"
        >
          <Save size={15} /> {saving ? t('saving') : t('saveChanges')}
        </button>
      </div>

      {saveSuccess && (
        <div className="rounded-md border border-success-border bg-success-bg px-4 py-2 text-sm text-success">
          {t('permissionsSaved')}
        </div>
      )}
      {saveError && (
        <div className="rounded-md border border-danger-border bg-danger-bg px-4 py-2 text-sm text-danger">
          {saveError}
        </div>
      )}

      {isLoading && <p className="text-sm text-neutral-500">{t('loading')}</p>}
      {isError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(isError, t)}
        </p>
      )}

      {!isLoading && !isError && (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50">
              <tr>
                <th className="sticky left-0 bg-neutral-50 px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                  Page
                </th>
                {ROLES.map((role) => (
                  <th
                    key={role}
                    className="px-3 py-3 text-center text-[11px] font-semibold uppercase tracking-wide text-neutral-500"
                  >
                    {role.replace('_', ' ')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => {
                const groupEntries = catalog.filter((entry) => entry.group === group);
                const groupKeys = groupEntries.map((entry) => entry.key);
                return (
                  <>
                    <tr
                      key={`group-${group}`}
                      className="border-t border-neutral-200 bg-neutral-50"
                    >
                      <td className="sticky left-0 bg-neutral-50 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-neutral-600">
                        {GROUP_LABELS[group] ?? group}
                      </td>
                      {ROLES.map((role) => {
                        const current = localMatrix[role] ?? new Set();
                        const allChecked = groupKeys.every((k) => current.has(k));
                        const someChecked = groupKeys.some((k) => current.has(k));
                        return (
                          <td key={role} className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={allChecked}
                              ref={(el) => {
                                if (el) el.indeterminate = someChecked && !allChecked;
                              }}
                              onChange={(e) => toggleGroup(role, groupKeys, e.target.checked)}
                              className="h-4 w-4 cursor-pointer rounded border-neutral-300 accent-green-700"
                              title={`Toggle all ${GROUP_LABELS[group] ?? group} for ${role}`}
                            />
                          </td>
                        );
                      })}
                    </tr>
                    {groupEntries.map((entry) => (
                      <tr key={entry.key} className="border-t border-neutral-100">
                        <td className="sticky left-0 bg-white px-4 py-2.5">
                          <span className="font-medium text-neutral-800">{entry.label}</span>
                          <span className="ms-2 font-mono text-[11px] text-neutral-400">
                            {entry.path}
                          </span>
                        </td>
                        {ROLES.map((role) => {
                          const checked = (localMatrix[role] ?? new Set()).has(entry.key);
                          return (
                            <td key={role} className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggle(role, entry.key)}
                                className="h-4 w-4 cursor-pointer rounded border-neutral-300 accent-green-700"
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AdminPermissions() {
  const t = useT();
  const qc = useQueryClient();

  const catalogQ = useQuery({
    queryKey: ['permissions', 'catalog'],
    queryFn: () => apiFetch<CatalogResponse>('/permissions/admin/catalog'),
  });

  const matrixQ = useQuery({
    queryKey: ['permissions', 'matrix'],
    queryFn: () => apiFetch<MatrixResponse>('/permissions/admin/matrix'),
  });

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const isLoading = catalogQ.isLoading || matrixQ.isLoading;
  const isError = catalogQ.error ?? matrixQ.error;

  async function save(localMatrix: Record<AppRole, Set<string>>) {
    if (!matrixQ.data) return;
    setSaving(true);
    setSaveError(null);
    setSaveSuccess(false);
    try {
      const original = matrixQ.data.matrix;
      for (const role of ROLES) {
        const orig = new Set(original[role] ?? []);
        const curr = localMatrix[role] ?? new Set();
        const same = orig.size === curr.size && [...orig].every((k) => curr.has(k));
        if (!same) {
          await apiFetch(`/permissions/admin/matrix/${role}`, {
            method: 'PUT',
            body: JSON.stringify({ routeKeys: Array.from(curr) }),
          });
        }
      }
      await qc.invalidateQueries({ queryKey: ['permissions', 'matrix'] });
      setSaveSuccess(true);
    } catch (err) {
      setSaveError(getUserMessage(err, t, t('permissionsSaveFailed')));
    } finally {
      setSaving(false);
    }
  }

  // Use serverMatrix as key so PermissionsEditor re-mounts (resetting edit state) after save.
  const serverMatrix = matrixQ.data?.matrix ?? ({} as Record<AppRole, string[]>);
  const editorKey = JSON.stringify(serverMatrix);

  return (
    <PermissionsEditor
      key={editorKey}
      catalog={catalogQ.data?.catalog ?? []}
      serverMatrix={serverMatrix}
      onSave={save}
      saving={saving}
      saveError={saveError}
      saveSuccess={saveSuccess}
      isLoading={isLoading}
      isError={isError}
    />
  );
}
