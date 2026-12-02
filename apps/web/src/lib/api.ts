import type { ApiErrorBody } from '@certichain/shared';

const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export interface FieldIssue {
  path: string;
  message: string;
}

/** A failed API call, carrying the backend's error code and field-level details. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Field-level validation issues (`VALIDATION_ERROR` responses). */
  get fieldIssues(): FieldIssue[] {
    return Array.isArray(this.details)
      ? (this.details as unknown[]).filter(
          (d): d is FieldIssue =>
            typeof d === 'object' && d !== null && 'path' in d && 'message' in d,
        )
      : [];
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.') {
  if (isApiError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

type QueryValue = string | number | boolean | null | undefined;

export function buildUrl(path: string, query?: Record<string, QueryValue>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return `${API_URL}${path}${qs ? `?${qs}` : ''}`;
}

interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  signal?: AbortSignal;
}

async function send(method: string, path: string, opts: RequestOptions = {}): Promise<Response> {
  const isForm = opts.body instanceof FormData || opts.body instanceof Blob; // sent as-is
  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      credentials: 'include',
      signal: opts.signal,
      headers:
        opts.body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body:
        opts.body === undefined
          ? undefined
          : isForm
            ? (opts.body as FormData | Blob)
            : JSON.stringify(opts.body),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach CertiChain. Check your connection.');
  }

  if (!res.ok) {
    let body: Partial<ApiErrorBody> | null = null;
    try {
      body = (await res.json()) as ApiErrorBody;
    } catch {
      // non-JSON error body
    }
    throw new ApiError(
      res.status,
      body?.error?.code ?? `HTTP_${res.status}`,
      body?.error?.message ??
        ([502, 503, 504].includes(res.status)
          ? 'The CertiChain server is starting or temporarily unavailable. Please try again in a moment.'
          : `Request failed (${res.status})`),
      body?.error?.details,
    );
  }
  return res;
}

async function json<T>(method: string, path: string, opts?: RequestOptions): Promise<T> {
  const res = await send(method, path, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, query?: Record<string, QueryValue>, signal?: AbortSignal) =>
    json<T>('GET', path, { query, signal }),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
    json<T>('POST', path, { body: body ?? {}, signal }),
  put: <T>(path: string, body: unknown) => json<T>('PUT', path, { body }),
  patch: <T>(path: string, body: unknown) => json<T>('PATCH', path, { body }),
  postFile: <T>(path: string, file: Blob) => json<T>('POST', path, { body: file }),
  /** Raw file upload; the Blob's own type is the Content-Type. */
  putFile: <T>(path: string, file: Blob) => json<T>('PUT', path, { body: file }),
  delete: <T = void>(path: string) => json<T>('DELETE', path),
  /** Binary download (PDFs, CSV templates). */
  blob: async (path: string) => (await send('GET', path)).blob(),
};
