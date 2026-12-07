import type { Session } from '@supabase/supabase-js';
import { recordApiTiming, routeTemplate } from './api-timing';

export const apiBaseUrl =
  import.meta.env.VITE_API_BASE_URL ?? import.meta.env.VITE_API_URL ?? 'http://localhost:8787';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, message: string, path: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.path = path;
  }
}

const messageForStatus = (status: number, path: string) => {
  const message =
    status === 401
      ? 'Tu sesión expiró. Vuelve a iniciar sesión.'
      : status === 403
        ? 'No tienes permisos para realizar esta acción.'
        : status >= 500
          ? 'Habitta no pudo completar la solicitud. Intenta nuevamente.'
          : 'No se pudo completar la solicitud.';

  return import.meta.env.VITE_APP_ENV === 'development'
    ? `${message} [${status} ${path}]`
    : message;
};

const publicMessageFromResponse = async (response: Response) => {
  try {
    const payload = (await response.clone().json()) as { publicMessage?: unknown } | null;
    return typeof payload?.publicMessage === 'string' && payload.publicMessage.trim()
      ? payload.publicMessage.trim()
      : null;
  } catch {
    return null;
  }
};

export async function apiRequest<T>(path: string, session: Session, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${session.access_token}`);
  if (init?.body && !(init.body instanceof FormData))
    headers.set('Content-Type', 'application/json');

  const method = (init?.method ?? 'GET').toUpperCase();
  const startedAt = performance.now();
  const response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers });
  recordApiTiming({
    route: routeTemplate(path),
    method,
    status: response.status,
    durationMs: performance.now() - startedAt,
    startedAt,
  });
  // A write can change any reference list of that condominium; never serve it stale afterwards.
  if (method !== 'GET') invalidateCachedRequests(condominiumPrefix(path));

  if (!response.ok) {
    const publicMessage = await publicMessageFromResponse(response);
    throw new ApiRequestError(
      response.status,
      publicMessage ?? messageForStatus(response.status, path),
      path,
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

/*
 * Epic #515 point 6: reference catalogs (units, buildings, concepts) were fetched again by every
 * panel of a module. They are now shared for a short time per user and path, deduplicating
 * requests that are in flight, and any write to the same condominium drops them.
 */
const REFERENCE_TTL_MS = 60_000;
type CachedEntry = { expiresAt: number; promise: Promise<unknown> };
const referenceCache = new Map<string, CachedEntry>();

function condominiumPrefix(path: string): string {
  const match = /^\/v1\/condominiums\/[^/?#]+/.exec(path);
  return match ? match[0] : '';
}

export function invalidateCachedRequests(pathPrefix = ''): void {
  for (const key of referenceCache.keys()) {
    const path = key.slice(key.indexOf('|') + 1);
    if (!pathPrefix || path.startsWith(pathPrefix)) referenceCache.delete(key);
  }
}

export function apiCachedRequest<T>(
  path: string,
  session: Session,
  ttlMs = REFERENCE_TTL_MS,
): Promise<T> {
  const key = `${session.user.id}|${path}`;
  const now = Date.now();
  const cached = referenceCache.get(key);
  if (cached && cached.expiresAt > now) return cached.promise as Promise<T>;
  const promise = apiRequest<T>(path, session);
  referenceCache.set(key, { expiresAt: now + ttlMs, promise });
  promise.catch(() => {
    if (referenceCache.get(key)?.promise === promise) referenceCache.delete(key);
  });
  return promise;
}
