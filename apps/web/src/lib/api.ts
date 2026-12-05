import { ApiError } from '@/lib/errors';

export interface User {
  id: string;
  email: string;
  role: 'employee' | 'manager' | 'hr' | 'director' | 'system_admin' | 'finance' | 'interviewer';
  extraRoles?: User['role'][];
}

/**
 * Response shape of `GET /employees/me` / `PATCH /employees/me`.
 * Mirrors backend `EmployeesController#me` — extraRoles unions with primary
 * role to form the effective permission set (see RolesGuard).
 */
export interface MeResponse {
  employee: { id: string };
  role: User['role'];
  extraRoles?: User['role'][];
}

let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

export const AUTH_SESSION_INVALID_EVENT = 'hr-portal:auth-session-invalid' as const;

export interface AuthSessionInvalidDetail {
  status: 401;
  path: string;
  message: string;
}

function emitAuthSessionInvalid(path: string, message: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<AuthSessionInvalidDetail>(AUTH_SESSION_INVALID_EVENT, {
      detail: { status: 401, path, message },
    }),
  );
}

export function setAccessToken(t: string | null) {
  accessToken = t;
}

export function getAccessToken(): string | null {
  return accessToken;
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { accessToken: string };
      accessToken = data.accessToken;
      return accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function apiFetch<T = unknown>(
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type') && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch('/api' + path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retry) {
    const fresh = await refreshAccessToken();
    if (fresh) return apiFetch<T>(path, init, false);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let parsedBody: unknown = undefined;
    try {
      parsedBody = JSON.parse(text);
    } catch {
      // non-JSON body — ApiError will handle gracefully
    }
    if (res.status === 401) emitAuthSessionInvalid(path, text || res.statusText);
    throw new ApiError(res.status, text || res.statusText, undefined, parsedBody);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export async function apiStreamFetch(
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  // Don't set Content-Type for FormData — browser adds multipart boundary

  const res = await fetch('/api' + path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retry) {
    const fresh = await refreshAccessToken();
    if (fresh) {
      // Recurse instead of reusing `init` — a consumed body (e.g. FormData)
      // cannot be re-read, so we must rebuild the request from scratch.
      return apiStreamFetch(path, init, false);
    }
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let parsedBody: unknown = undefined;
    try {
      parsedBody = JSON.parse(text);
    } catch {
      // non-JSON body — ApiError will handle gracefully
    }
    if (res.status === 401) emitAuthSessionInvalid(path, text || res.statusText);
    throw new ApiError(res.status, text || res.statusText, undefined, parsedBody);
  }

  return res;
}

export async function login(email: string, password: string): Promise<User> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    // 401 on login means invalid credentials, not an expired session
    const messageKey = res.status === 401 ? 'errorLoginFailed' : undefined;
    let parsedBody: unknown = undefined;
    try {
      parsedBody = JSON.parse(text);
    } catch {
      // non-JSON body — ApiError will handle gracefully
    }
    throw new ApiError(res.status, text || 'Login failed', messageKey, parsedBody);
  }
  const data = (await res.json()) as { user: User; accessToken: string };
  accessToken = data.accessToken;
  return data.user;
}

export async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
  accessToken = null;
}

export async function fetchMyRoutes(): Promise<string[]> {
  try {
    const data = await apiFetch<{ routeKeys: string[] }>('/permissions/me');
    return data.routeKeys;
  } catch {
    return [];
  }
}

export async function fetchMe(): Promise<User | null> {
  try {
    if (!accessToken) {
      const t = await refreshAccessToken();
      if (!t) return null;
    }
    const data = await apiFetch<{ user: User }>('/auth/me');
    return data.user;
  } catch {
    return null;
  }
}
