import { useEffect, useState, useRef, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Upload, Trash2, ImageIcon } from 'lucide-react';
import { apiFetch, getAccessToken } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

type AiBudgetType = 'per_user' | 'org_pool';

interface OrgSettingsData {
  companyName: string;
  logoUrl: string | null;
  allowGoogleLogin: boolean;
  aiBudgetType: AiBudgetType;
  aiBudgetUsdCentsPerUserMonth: number;
  aiBudgetUsdCentsOrgMonth: number;
}

export function AdminOrgSettings() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const settingsQ = useQuery({
    queryKey: ['admin', 'orgSettings'],
    queryFn: () => apiFetch<OrgSettingsData>('/admin/org-settings'),
  });

  const logoUrl = settingsQ.data?.logoUrl ?? null;
  const companyName = settingsQ.data?.companyName ?? 'Your Company';

  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const [draftName, setDraftName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameSuccess, setNameSuccess] = useState(false);
  const [savingGoogleToggle, setSavingGoogleToggle] = useState(false);
  const [draftAiBudgetType, setDraftAiBudgetType] = useState<AiBudgetType>('per_user');
  const [draftAiBudgetPerUserCents, setDraftAiBudgetPerUserCents] = useState('50');
  const [draftAiBudgetOrgCents, setDraftAiBudgetOrgCents] = useState('5000');
  const [savingAiBudget, setSavingAiBudget] = useState(false);
  const [aiBudgetSuccess, setAiBudgetSuccess] = useState(false);

  // Sync draft name from loaded settings (only on first successful load)
  useEffect(() => {
    if (settingsQ.data?.companyName && !draftName) {
      setDraftName(settingsQ.data.companyName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsQ.data?.companyName]);

  useEffect(() => {
    if (!settingsQ.data) return;
    setDraftAiBudgetType(settingsQ.data.aiBudgetType ?? 'per_user');
    setDraftAiBudgetPerUserCents(String(settingsQ.data.aiBudgetUsdCentsPerUserMonth ?? 50));
    setDraftAiBudgetOrgCents(String(settingsQ.data.aiBudgetUsdCentsOrgMonth ?? 5000));
  }, [
    settingsQ.data,
    settingsQ.data?.aiBudgetType,
    settingsQ.data?.aiBudgetUsdCentsPerUserMonth,
    settingsQ.data?.aiBudgetUsdCentsOrgMonth,
  ]);

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    setError(null);
    setNameSuccess(false);
    setSavingName(true);
    try {
      await apiFetch('/admin/org-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName: trimmed }),
      });
      await qc.invalidateQueries({ queryKey: ['org', 'settings'] });
      await qc.invalidateQueries({ queryKey: ['admin', 'orgSettings'] });
      setNameSuccess(true);
      setTimeout(() => setNameSuccess(false), 3000);
    } catch (err) {
      setError(getUserMessage(err, t, 'Failed to save company name'));
    } finally {
      setSavingName(false);
    }
  };

  const handleFileSelect = async (file: File) => {
    setError(null);
    setPreview(URL.createObjectURL(file));
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('logo', file);
      const token = getAccessToken();
      const res = await fetch('/api/admin/org-settings/logo', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(text || 'Upload failed');
      }
      await qc.invalidateQueries({ queryKey: ['org', 'settings'] });
      await qc.invalidateQueries({ queryKey: ['admin', 'orgSettings'] });
      setPreview(null);
    } catch (err) {
      setError(getUserMessage(err, t, 'Upload failed'));
      setPreview(null);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleGoogleLoginToggle = async (enabled: boolean) => {
    setSavingGoogleToggle(true);
    setError(null);
    try {
      await apiFetch('/admin/org-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowGoogleLogin: enabled }),
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'orgSettings'] });
    } catch (err) {
      setError(getUserMessage(err, t, 'Failed to update Google login setting'));
    } finally {
      setSavingGoogleToggle(false);
    }
  };

  const handleSaveAiBudget = async (e: FormEvent) => {
    e.preventDefault();
    const validCents = /^\d+$/;
    const perUserCents = Number(draftAiBudgetPerUserCents);
    const orgCents = Number(draftAiBudgetOrgCents);
    if (
      !validCents.test(draftAiBudgetPerUserCents) ||
      !validCents.test(draftAiBudgetOrgCents) ||
      perUserCents > 100_000 ||
      orgCents > 100_000
    ) {
      setError('AI budgets must be whole cents between 0 and 100000.');
      return;
    }
    setSavingAiBudget(true);
    setAiBudgetSuccess(false);
    setError(null);
    try {
      await apiFetch('/admin/org-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiBudgetType: draftAiBudgetType,
          aiBudgetUsdCentsPerUserMonth: perUserCents,
          aiBudgetUsdCentsOrgMonth: orgCents,
        }),
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'orgSettings'] });
      setAiBudgetSuccess(true);
      setTimeout(() => setAiBudgetSuccess(false), 3000);
    } catch (err) {
      setError(getUserMessage(err, t, 'Failed to save AI budget setting'));
    } finally {
      setSavingAiBudget(false);
    }
  };

  const handleRemove = async () => {
    setError(null);
    setRemoving(true);
    try {
      await apiFetch('/admin/org-settings/logo', { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['org', 'settings'] });
      await qc.invalidateQueries({ queryKey: ['admin', 'orgSettings'] });
    } catch (err) {
      setError(getUserMessage(err, t, 'Remove failed'));
    } finally {
      setRemoving(false);
    }
  };

  const displayUrl = preview ?? logoUrl;
  const displayName = draftName.trim() || companyName;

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
          <h1 className="text-xl font-bold tracking-tight text-green-700">Organization Branding</h1>
          <p className="text-sm text-neutral-500">
            Upload your company logo to personalize the login page and sidebar.
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-neutral-600">
          Company Logo
        </h2>

        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          {/* Logo preview */}
          <div className="flex h-32 w-32 items-center justify-center rounded-xl border-2 border-dashed border-neutral-200 bg-neutral-50">
            {displayUrl ? (
              <img
                src={displayUrl}
                alt={displayName}
                className="h-full w-full rounded-xl object-contain p-2"
              />
            ) : (
              <ImageIcon size={40} className="text-neutral-300" />
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-3">
            <p className="text-sm text-neutral-500">
              Recommended: PNG or SVG, at least 200×200px. Max 2 MB.
            </p>

            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelect(file);
              }}
            />

            <div className="flex gap-2">
              <button
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
              >
                <Upload size={16} />
                {uploading ? 'Uploading…' : 'Upload Logo'}
              </button>

              {logoUrl && (
                <button
                  onClick={() => void handleRemove()}
                  disabled={removing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-3 py-2 text-sm font-semibold text-danger hover:bg-danger-bg disabled:opacity-50"
                >
                  <Trash2 size={16} />
                  {removing ? 'Removing…' : 'Remove'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Company Name */}
      <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-neutral-600">
          Company Name
        </h2>
        <form onSubmit={(e) => void handleSaveName(e)} className="flex gap-3">
          <input
            type="text"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            maxLength={120}
            placeholder="e.g. Your Company"
            className="h-10 flex-1 rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
          />
          <button
            type="submit"
            disabled={savingName || !draftName.trim()}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
          >
            {savingName ? 'Saving…' : 'Save'}
          </button>
        </form>
        {nameSuccess && <p className="mt-2 text-xs text-green-700">Company name updated.</p>}
      </div>

      {/* Google Login */}
      <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-600">
          Google Login (SSO)
        </h2>
        <p className="mb-4 text-sm text-neutral-500">
          Allow employees to sign in with their Google account. Requires{' '}
          <code className="rounded bg-neutral-100 px-1 text-xs">GOOGLE_OAUTH_CLIENT_ID</code> env
          vars to be configured on the server.
        </p>
        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={settingsQ.data?.allowGoogleLogin ?? false}
            disabled={savingGoogleToggle}
            onChange={(e) => void handleGoogleLoginToggle(e.target.checked)}
            className="h-4 w-4 rounded border-neutral-300 accent-green-700"
          />
          <span className="text-sm text-neutral-700">Allow Google Login</span>
          {savingGoogleToggle && <span className="text-xs text-neutral-400">Saving…</span>}
        </label>
      </div>

      {/* AI Budget */}
      <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-600">
          AI Usage Budget
        </h2>
        <p className="mb-4 text-sm text-neutral-500">
          Choose whether AI spend is capped per user or shared by the organization each month.
        </p>
        <form onSubmit={(e) => void handleSaveAiBudget(e)} className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-neutral-700">Budget mode</legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 p-3">
              <input
                type="radio"
                name="aiBudgetType"
                value="per_user"
                checked={draftAiBudgetType === 'per_user'}
                onChange={() => setDraftAiBudgetType('per_user')}
                className="mt-1 h-4 w-4 accent-green-700"
              />
              <span>
                <span className="block text-sm font-semibold text-neutral-800">
                  Per-user monthly cap
                </span>
                <span className="block text-xs text-neutral-500">
                  Each user gets their own monthly spend cap.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 p-3">
              <input
                type="radio"
                name="aiBudgetType"
                value="org_pool"
                checked={draftAiBudgetType === 'org_pool'}
                onChange={() => setDraftAiBudgetType('org_pool')}
                className="mt-1 h-4 w-4 accent-green-700"
              />
              <span>
                <span className="block text-sm font-semibold text-neutral-800">
                  Organization monthly pool
                </span>
                <span className="block text-xs text-neutral-500">
                  All users share one monthly spend cap.
                </span>
              </span>
            </label>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-600">
                Per-user cap, USD cents/month
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={100000}
                step={1}
                value={draftAiBudgetPerUserCents}
                onChange={(e) => setDraftAiBudgetPerUserCents(e.target.value)}
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-600">
                Organization pool cap, USD cents/month
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={100000}
                step={1}
                value={draftAiBudgetOrgCents}
                onChange={(e) => setDraftAiBudgetOrgCents(e.target.value)}
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
              />
            </label>
          </div>

          <p className="text-xs text-neutral-500">
            Set the selected mode cap to 0 to disable AI features for that mode.
          </p>
          <button
            type="submit"
            disabled={savingAiBudget}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
          >
            {savingAiBudget ? 'Saving…' : 'Save'}
          </button>
        </form>
        {aiBudgetSuccess && <p className="mt-2 text-xs text-green-700">AI budget updated.</p>}
      </div>

      {/* Live preview */}
      <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-neutral-600">
          Preview
        </h2>
        <div className="flex items-center gap-4 rounded-lg bg-neutral-50 p-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-neutral-200 bg-white">
            {displayUrl ? (
              <img src={displayUrl} alt={displayName} className="h-10 w-10 object-contain" />
            ) : (
              <ImageIcon size={24} className="text-neutral-300" />
            )}
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-neutral-400">
              HR Portal
            </p>
            <p className="text-lg font-bold tracking-tight text-green-700">{displayName}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
