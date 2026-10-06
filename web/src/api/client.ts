import { ApiError, NetworkError, parseErrorBody } from './errors';

// The access token lives only in memory (tech.md §3): a reload drops it and the refresh cookie restores it.
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

const BASE = '/api/v1';

export type RequestInit = { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; signal?: AbortSignal };

/**
 * One request to the API. The body is parsed as unknown and handed to decode, so a response that
 * breaks the contract fails here instead of deep inside a screen. Errors come out as ApiError with a
 * code of the closed list, or NetworkError when the server was not reached.
 */
export async function request<T>(path: string, init: RequestInit, decode: (u: unknown) => T): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (accessToken !== null) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
      credentials: 'same-origin',
    });
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : 'fetch failed');
  }

  const text = await res.text();
  let body: unknown = undefined;
  if (text !== '') {
    try {
      body = JSON.parse(text);
    } catch {
      // A gateway page (502 from Caddy, a captive portal) is not our API talking.
      throw new NetworkError(`non-JSON response ${res.status}`);
    }
  }

  if (!res.ok) {
    const parsed = parseErrorBody(body);
    if (parsed === null) {
      throw new NetworkError(`unexpected error response ${res.status}`);
    }
    throw new ApiError(res.status, parsed.code, parsed.message, parsed.details);
  }
  return decode(body);
}
