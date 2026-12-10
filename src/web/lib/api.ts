import { url } from './config.ts';

/** An error response from Helm's server, with its stable code and readable message. */
export class ApiError extends Error {
  status: number;
  code: string;
  /** The full error body, for responses that carry details (e.g. a conflict's current state). */
  data: Record<string, unknown> | null;
  constructor(
    status: number,
    code: string,
    message: string,
    data: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function api<T = unknown>(
  path: string,
  init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url(path), {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(
      0,
      'network_error',
      "Can't reach Helm. Check your connection and try again.",
    );
  }
  const data = res.headers.get('content-type')?.includes('application/json')
    ? ((await res.json()) as Record<string, unknown>)
    : null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data?.error === 'string' ? data.error : 'http_error',
      typeof data?.message === 'string' ? data.message : `Request failed (${res.status}).`,
      data,
    );
  }
  return data as T;
}

export const isApiError = (err: unknown, code?: string): err is ApiError =>
  err instanceof ApiError && (code === undefined || err.code === code);

/** A message safe to show the user for any thrown value. */
export const errorMessage = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Something went wrong. Try again.';
