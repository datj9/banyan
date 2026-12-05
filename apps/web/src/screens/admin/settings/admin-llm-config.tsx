import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, RefreshCw, Wifi, Zap } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';

const LLM_PROVIDER_KINDS = [
  'gemini',
  'openai',
  'claude',
  'openai-compatible',
  'anthropic-compatible',
] as const;

type LlmProviderKind = (typeof LLM_PROVIDER_KINDS)[number];

const COMPATIBLE_KINDS: ReadonlySet<string> = new Set([
  'openai-compatible',
  'anthropic-compatible',
]);

const PROVIDER_LABELS: Record<LlmProviderKind, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  claude: 'Anthropic Claude',
  'openai-compatible': 'OpenAI-compatible (LiteLLM, OpenRouter, Azure, local)',
  'anthropic-compatible': 'Anthropic-compatible (proxy)',
};

interface LlmConfigData {
  provider: LlmProviderKind;
  model: string;
  fastModel: string;
  baseUrl: string | null;
  maskedApiKey: string | null;
  hasApiKey: boolean;
}

interface LlmModelListResponse {
  provider: LlmProviderKind;
  baseUrl: string;
  models: string[];
  latencyMs: number;
}

interface LlmProviderCheckResponse {
  ok: true;
  provider: LlmProviderKind;
  baseUrl: string;
  modelCount: number;
  latencyMs: number;
}

interface LlmModelCheckResponse {
  ok: true;
  provider: LlmProviderKind;
  baseUrl: string;
  model: string;
  latencyMs: number;
}

export function AdminLlmConfig() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const configQ = useQuery({
    queryKey: ['admin', 'llmConfig'],
    queryFn: () => apiFetch<LlmConfigData>('/admin/llm-config'),
  });

  const [draftProvider, setDraftProvider] = useState<LlmProviderKind>('gemini');
  const [draftModel, setDraftModel] = useState('');
  const [draftFastModel, setDraftFastModel] = useState('');
  const [draftBaseUrl, setDraftBaseUrl] = useState('');
  const [draftApiKey, setDraftApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [checkingProvider, setCheckingProvider] = useState(false);
  const [checkingModel, setCheckingModel] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [providerCheck, setProviderCheck] = useState<string | null>(null);
  const [modelCheck, setModelCheck] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const baseUrlRequired = COMPATIBLE_KINDS.has(draftProvider);

  useEffect(() => {
    if (!configQ.data) return;
    setDraftProvider(configQ.data.provider);
    setDraftModel(configQ.data.model);
    setDraftFastModel(configQ.data.fastModel);
    setDraftBaseUrl(configQ.data.baseUrl ?? '');
    // api key field starts empty — user must retype to change it
    setDraftApiKey('');
    setAvailableModels([]);
    setProviderCheck(null);
    setModelCheck(null);
  }, [configQ.data]);

  useEffect(() => {
    setAvailableModels([]);
    setProviderCheck(null);
    setModelCheck(null);
  }, [draftProvider, draftBaseUrl]);

  const buildProbeBody = () => {
    const body: Record<string, string> = { provider: draftProvider };
    if (draftBaseUrl.trim()) body['baseUrl'] = draftBaseUrl.trim();
    if (draftApiKey) body['apiKey'] = draftApiKey;
    return body;
  };

  const loadModels = async () => {
    setError(null);
    setProviderCheck(null);
    setLoadingModels(true);
    try {
      const result = await apiFetch<LlmModelListResponse>('/admin/llm-config/models', {
        method: 'POST',
        body: JSON.stringify(buildProbeBody()),
      });
      setAvailableModels(result.models);
      setProviderCheck(
        `Provider connection OK. ${result.models.length} models loaded from ${result.baseUrl} in ${result.latencyMs}ms.`,
      );
    } catch (err) {
      setError(getUserMessage(err, t, 'Failed to load models from provider'));
    } finally {
      setLoadingModels(false);
    }
  };

  const checkProvider = async () => {
    setError(null);
    setProviderCheck(null);
    setCheckingProvider(true);
    try {
      const result = await apiFetch<LlmProviderCheckResponse>('/admin/llm-config/check-provider', {
        method: 'POST',
        body: JSON.stringify(buildProbeBody()),
      });
      setProviderCheck(
        `Provider connection OK. ${result.modelCount} models available from ${result.baseUrl} in ${result.latencyMs}ms.`,
      );
    } catch (err) {
      setError(getUserMessage(err, t, 'Provider connection check failed'));
    } finally {
      setCheckingProvider(false);
    }
  };

  const checkModel = async () => {
    setError(null);
    setModelCheck(null);
    if (!draftModel.trim()) {
      setError('Model is required.');
      return;
    }
    setCheckingModel(true);
    try {
      const result = await apiFetch<LlmModelCheckResponse>('/admin/llm-config/check-model', {
        method: 'POST',
        body: JSON.stringify({ ...buildProbeBody(), model: draftModel.trim() }),
      });
      setModelCheck(`Model connection OK. ${result.model} responded in ${result.latencyMs}ms.`);
    } catch (err) {
      setError(getUserMessage(err, t, 'Model connection check failed'));
    } finally {
      setCheckingModel(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (!draftModel.trim()) {
      setError('Model is required.');
      return;
    }
    if (!draftFastModel.trim()) {
      setError('Fast model is required.');
      return;
    }
    if (baseUrlRequired && !draftBaseUrl.trim()) {
      setError('Base URL is required for this provider.');
      return;
    }

    setSaving(true);
    try {
      const body: Record<string, string> = {
        provider: draftProvider,
        model: draftModel.trim(),
        fastModel: draftFastModel.trim(),
      };
      if (draftBaseUrl.trim()) {
        body['baseUrl'] = draftBaseUrl.trim();
      }
      // Only send apiKey when the admin typed one — omitting it preserves the stored cipher.
      if (draftApiKey) {
        body['apiKey'] = draftApiKey;
      }

      await apiFetch('/admin/llm-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      await qc.invalidateQueries({ queryKey: ['admin', 'llmConfig'] });
      setDraftApiKey('');
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(getUserMessage(err, t, 'Failed to save LLM configuration'));
    } finally {
      setSaving(false);
    }
  };

  const maskedKey = configQ.data?.maskedApiKey ?? null;
  const hasApiKey = configQ.data?.hasApiKey ?? false;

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
          <h1 className="text-xl font-bold tracking-tight text-green-700">LLM Provider</h1>
          <p className="text-sm text-neutral-500">
            Configure the AI language model provider, model IDs, and API key.
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {configQ.isLoading && <p className="text-sm text-neutral-400">Loading…</p>}

      {configQ.data && (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-neutral-600">
            Provider Configuration
          </h2>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {/* Provider dropdown */}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-600">Provider</span>
              <select
                value={draftProvider}
                onChange={(e) => setDraftProvider(e.target.value as LlmProviderKind)}
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
              >
                {LLM_PROVIDER_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {PROVIDER_LABELS[kind]}
                  </option>
                ))}
              </select>
            </label>

            {/* Model */}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-600">Model ID</span>
              <input
                type="text"
                value={draftModel}
                onChange={(e) => setDraftModel(e.target.value)}
                maxLength={200}
                list="llm-provider-models"
                placeholder="e.g. gemini-2.0-flash-preview"
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
              />
              <datalist id="llm-provider-models">
                {availableModels.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </label>

            {/* Fast model */}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-600">Fast Model ID</span>
              <input
                type="text"
                value={draftFastModel}
                onChange={(e) => setDraftFastModel(e.target.value)}
                maxLength={200}
                list="llm-provider-models"
                placeholder="e.g. gemini-2.0-flash-lite-preview"
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-600">
                Base URL {baseUrlRequired ? '' : '(optional)'}
              </span>
              <input
                type="url"
                value={draftBaseUrl}
                onChange={(e) => setDraftBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
              />
              <p className="mt-1 text-xs text-neutral-400">
                {baseUrlRequired
                  ? 'Required for OpenAI-compatible and Anthropic-compatible providers.'
                  : 'Leave blank to use the provider default endpoint, or set a proxy/custom endpoint.'}
              </p>
            </label>

            <div className="flex flex-wrap gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
              <button
                type="button"
                onClick={() => void checkProvider()}
                disabled={checkingProvider || loadingModels}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
              >
                <Wifi size={14} />
                {checkingProvider ? 'Checking…' : 'Check provider'}
              </button>
              <button
                type="button"
                onClick={() => void loadModels()}
                disabled={loadingModels || checkingProvider}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
              >
                <RefreshCw size={14} />
                {loadingModels ? 'Loading…' : 'Load models'}
              </button>
              <button
                type="button"
                onClick={() => void checkModel()}
                disabled={checkingModel}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
              >
                <Zap size={14} />
                {checkingModel ? 'Checking…' : 'Check model'}
              </button>
              {providerCheck && (
                <p className="basis-full text-xs text-green-700">{providerCheck}</p>
              )}
              {modelCheck && <p className="basis-full text-xs text-green-700">{modelCheck}</p>}
              {availableModels.length > 0 && (
                <p className="basis-full text-xs text-neutral-500">
                  {availableModels.length} provider models are available in the model field
                  suggestions.
                </p>
              )}
              {availableModels.length > 0 && (
                <label className="basis-full">
                  <span className="mb-1 block text-xs font-medium text-neutral-600">
                    Available models
                  </span>
                  <select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) setDraftModel(e.target.value);
                    }}
                    className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
                  >
                    <option value="">Select a model…</option>
                    {availableModels.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {/* API key — write-only, shows masked existing value */}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-600">API Key</span>
              {hasApiKey && !draftApiKey && (
                <p className="mb-1 text-xs text-neutral-400">
                  Current key:{' '}
                  <code className="rounded bg-neutral-100 px-1">{maskedKey ?? '••••'}</code> — leave
                  blank to keep the existing key.
                </p>
              )}
              <input
                type="password"
                value={draftApiKey}
                onChange={(e) => setDraftApiKey(e.target.value)}
                maxLength={500}
                placeholder={hasApiKey ? 'Enter new key to replace…' : 'Enter API key…'}
                autoComplete="new-password"
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm outline-none focus:border-green-700"
              />
              <p className="mt-1 text-xs text-neutral-400">
                Write-only. Leave blank to preserve the stored key when only updating model IDs.
              </p>
            </label>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </form>

          {success && <p className="mt-3 text-xs text-green-700">LLM configuration saved.</p>}
        </div>
      )}
    </div>
  );
}
