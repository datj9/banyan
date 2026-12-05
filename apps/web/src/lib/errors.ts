/** Non-PII param values permitted in error payloads. */
export type ErrorParams = Record<string, string | number | boolean | null>;

interface ParsedErrorBody {
  code?: string;
  field?: string;
  params?: ErrorParams;
  message?: string;
}

/**
 * Custom API error that carries both the raw technical message (for logging)
 * and a user-friendly message key (for display), plus optional structured
 * fields from the RFC 7807-lite error contract (code, field, params).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly userMessage: string;
  readonly code: string | undefined;
  readonly field: string | undefined;
  readonly params: ErrorParams | undefined;

  constructor(status: number, rawBody: string, userMessageOverride?: string, parsedBody?: unknown) {
    super(`${status}: ${rawBody}`);
    this.name = 'ApiError';
    this.status = status;
    this.userMessage = userMessageOverride ?? mapStatusToMessage(status);

    const parsed = resolveBodyJson(rawBody, parsedBody);
    this.code = parsed?.code;
    this.field = parsed?.field;
    this.params = parsed?.params;
  }
}

function resolveBodyJson(rawBody: string, parsedBody?: unknown): ParsedErrorBody | null {
  // Prefer pre-parsed body when provided (avoids double-parsing)
  if (parsedBody !== null && parsedBody !== undefined) {
    return extractParsedFields(parsedBody);
  }
  // Fall back to parsing rawBody as JSON — non-JSON bodies (e.g. nginx 502
  // plaintext) must silently no-op without throwing.
  try {
    const parsed: unknown = JSON.parse(rawBody);
    return extractParsedFields(parsed);
  } catch {
    return null;
  }
}

function extractParsedFields(value: unknown): ParsedErrorBody | null {
  if (typeof value !== 'object' || value === null) return null;
  const obj = value as Record<string, unknown>;
  return {
    code: typeof obj.code === 'string' ? obj.code : undefined,
    field: typeof obj.field === 'string' ? obj.field : undefined,
    params: isErrorParams(obj.params) ? obj.params : undefined,
    message: typeof obj.message === 'string' ? obj.message : undefined,
  };
}

function isErrorParams(value: unknown): value is ErrorParams {
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value as Record<string, unknown>).every(
    (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null,
  );
}

function mapStatusToMessage(status: number): string {
  if (status === 400) return 'invalidRequest';
  if (status === 401) return 'sessionExpired';
  if (status === 403) return 'noPermission';
  if (status === 404) return 'notFoundError';
  if (status === 409) return 'conflictError';
  if (status === 422) return 'validationError';
  if (status === 429) return 'tooManyRequests';
  if (status >= 500) return 'serverError';
  return 'unexpectedError';
}

/**
 * Replace `{name}` tokens in a template string with values from params.
 * Unknown tokens (no matching key in params) are left intact — never throws.
 */
export function interpolate(template: string, params?: ErrorParams): string {
  if (!params) return template;
  return template.replace(/\{([^}]+)\}/g, (match, key: string) => {
    const value = params[key];
    if (value === undefined) return match; // leave token intact
    if (value === null) return '';
    return String(value);
  });
}

/**
 * Resolve the best user-facing error message from an unknown error value.
 * Returns both `text` (for display) and `field` (so the screen can choose
 * banner vs inline rendering) — see grill §US-1 fallback chain.
 *
 * Resolution order:
 * 1. `errors_<CODE>` i18n key (with `{param}` interpolation) — if code is known
 * 2. Backend `message` string from the parsed error body
 * 3. Caller-supplied `fallback`
 * 4. `t('unexpectedError')`
 */
export function resolveErrorMessage(
  error: unknown,
  t: (key: string) => string,
  fallback?: string,
): { text: string; field?: string } {
  if (!(error instanceof ApiError)) {
    return { text: fallback ?? t('unexpectedError') };
  }

  if (error.code) {
    const i18nKey = `errors_${error.code}`;
    const translated = t(i18nKey);
    // t() returns the key itself when the key is not found (per makeT implementation)
    if (translated !== i18nKey) {
      return {
        text: interpolate(translated, error.params),
        field: error.field,
      };
    }
  }

  // Fall through: use backend message if available
  const parsed = tryParseBackendMessage(error.message);
  if (parsed) {
    return { text: parsed, field: error.field };
  }

  return { text: fallback ?? t('unexpectedError') };
}

function tryParseBackendMessage(rawMessage: string): string | null {
  // error.message is `"<status>: <rawBody>"` — extract the body part
  const colonIndex = rawMessage.indexOf(': ');
  if (colonIndex === -1) return null;
  const body = rawMessage.slice(colonIndex + 2);
  // Only extract a message from a valid JSON response body — never treat
  // a plain HTTP status text (e.g. "Bad Gateway") as a backend message.
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed === 'object' && parsed !== null) {
      const msg = (parsed as Record<string, unknown>).message;
      if (typeof msg === 'string' && msg.length > 0) return msg;
    }
  } catch {
    // non-JSON body — not a structured backend response, skip
  }
  return null;
}

/**
 * Extract a user-friendly error message from an unknown error.
 *
 * - If the error is an `ApiError`, returns the i18n key via `t()`.
 * - Otherwise returns the provided fallback (already translated).
 *
 * @deprecated Prefer `resolveErrorMessage` for new screens — it returns
 * both `text` and `field` for inline vs banner rendering.
 */
export function getUserMessage(
  error: unknown,
  t: (key: string) => string,
  fallback?: string,
): string {
  if (error instanceof ApiError && error.code) {
    const i18nKey = `errors_${error.code}`;
    const translated = t(i18nKey);
    if (translated !== i18nKey) return interpolate(translated, error.params);
  }
  if (error instanceof ApiError) return fallback ?? t(error.userMessage);
  return fallback ?? t('unexpectedError');
}
