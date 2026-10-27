import type { Connection } from './types';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, code?: string) {
    super(code ?? `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export class UnauthorizedError extends ApiError {
  constructor() {
    super(401);
    this.name = 'UnauthorizedError';
  }
}

/** A slow connection gives up after this long, so saved data stays on screen instead of a long wait. */
export const REQUEST_TIMEOUT_MS = 15_000;

export class TimeoutError extends Error {
  constructor() {
    super('Request timed out');
    this.name = 'TimeoutError';
  }
}

export async function apiFetch<T>(conn: Connection, path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
    Authorization: `Bearer ${conn.token}`,
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  init.signal?.addEventListener('abort', () => ctrl.abort());
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${conn.url.replace(/\/+$/, '')}${path}`, { ...init, headers, signal: ctrl.signal });
    if (res.status === 401) throw new UnauthorizedError();
    text = await res.text();
  } catch (e) {
    if (ctrl.signal.aborted && !init.signal?.aborted) throw new TimeoutError();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    const code = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : undefined;
    throw new ApiError(res.status, code);
  }
  return body as T;
}
