import { REFRESH_LOCK, withLock } from '../push/lock';
import { ApiError, NetworkError, parseErrorBody } from './errors';
import type { AccessToken } from './types';

// The access token lives only in memory (tech.md §3): a reload drops it and the refresh cookie restores it.
let accessToken: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();
const sessionEndListeners = new Set<() => void>();

// tech.md §12 v12 (T20): the update prompt checks this before applying a ready build silently, so a
// reload never cuts a request's retry or decode step short mid-flight.
let requestsInFlight = 0;

export function isRequestInFlight(): boolean {
  return requestsInFlight > 0;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  for (const listener of tokenListeners) {
    listener(token);
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Calls listener on every new token, so the session can schedule its next refresh. */
export function onAccessToken(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
}

/** Calls listener when the server ends the session: the refresh cookie is dead or the member is blocked. */
export function onSessionEnd(listener: () => void): () => void {
  sessionEndListeners.add(listener);
  return () => sessionEndListeners.delete(listener);
}

const BASE = '/api/v1';

// tech.md §12 v12 (T18): a request with no answer at all must fail like one the server refused,
// instead of spinning until the master gives up and retries with a stale idempotency key in a sheet
// that may itself be gone.
const REQUEST_TIMEOUT_MS = 12_000;

export type RequestInit = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Aborts the request early, such as on a component unmount; the timeout below applies either way. */
  signal?: AbortSignal;
  /** Extra request headers, such as Idempotency-Key of a hookah start (tech.md §8). */
  headers?: Record<string, string>;
};

type Answer = { status: number; ok: boolean; body: unknown };

async function send(path: string, init: RequestInit, token: string | null): Promise<Answer> {
  const headers: Record<string, string> = { ...init.headers, Accept: 'application/json' };
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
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
      signal: init.signal === undefined ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : AbortSignal.any([init.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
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
  return { status: res.status, ok: res.ok, body };
}

function apiError(answer: Answer): Error {
  const parsed = parseErrorBody(answer.body);
  if (parsed === null) {
    return new NetworkError(`unexpected error response ${answer.status}`);
  }
  return new ApiError(answer.status, parsed.code, parsed.message, parsed.details);
}

/** Strict decoder of POST /auth/refresh (tech.md §11 v4). */
export function decodeAccessToken(u: unknown): AccessToken {
  if (typeof u !== 'object' || u === null || !('access_token' in u) || typeof u.access_token !== 'string' || u.access_token === '') {
    throw new Error('response does not match the contract at access_token');
  }
  return { access_token: u.access_token };
}

let refreshing: Promise<boolean> | null = null;

/**
 * Trades the hk_rt cookie for a new access token (tech.md §8 v4). Concurrent callers share one call:
 * the server rotates the cookie, so a second parallel refresh with the old one would end the session.
 * Resolves false when the server ends the session (401 or 403) and throws NetworkError when it is
 * unreachable, which says nothing about the session.
 */
export function refreshAccessToken(): Promise<boolean> {
  refreshing ??= runRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** True while a refresh is in flight: the WS client checks this before reconnecting (tech.md §9 v12, T16). */
export function isRefreshPending(): boolean {
  return refreshing !== null;
}

/**
 * Resolves once a refresh already in flight settles, or at once when none is running. Does not start
 * one itself.
 */
export function awaitPendingRefresh(): Promise<void> {
  return refreshing === null ? Promise.resolve() : refreshing.then(() => undefined, () => undefined);
}

async function runRefresh(): Promise<boolean> {
  // The service worker trades the same cookie for the Android notification buttons; the shared lock keeps
  // the two trades apart, or the rotated cookie would end this session (tech.md §10 v7).
  const answer = await withLock(REFRESH_LOCK, () => send('/auth/refresh', { method: 'POST' }, null));
  if (answer.ok) {
    setAccessToken(decodeAccessToken(answer.body).access_token);
    return true;
  }
  if (answer.status === 401 || answer.status === 403) {
    setAccessToken(null);
    return false;
  }
  throw apiError(answer);
}

/**
 * Checks the session after the server cut the socket off with 4403 (tech.md §9 v8): a refused refresh
 * ends the session and the guards lead to /join; an unreachable server says nothing and changes nothing.
 */
export async function confirmSession(): Promise<void> {
  try {
    if (!(await refreshAccessToken())) {
      endSession();
    }
  } catch {
    // The reconnect tries again and lands here once more if the block stands.
  }
}

function endSession(): void {
  setAccessToken(null);
  for (const listener of sessionEndListeners) {
    listener();
  }
}

/**
 * One request to the API. The body is parsed as unknown and handed to decode, so a response that
 * breaks the contract fails here instead of deep inside a screen. Errors come out as ApiError with a
 * code of the closed list, or NetworkError when the server was not reached.
 *
 * A 401 on a request that carried a token gets one refresh and one retry, so an expired access token
 * never reaches a screen (tech.md §8 v4). The /auth routes are exempt: they are the refresh itself.
 */
export async function request<T>(path: string, init: RequestInit, decode: (u: unknown) => T): Promise<T> {
  requestsInFlight += 1;
  try {
    const sent = accessToken;
    let answer = await send(path, init, sent);

    if (answer.status === 401 && sent !== null && !path.startsWith('/auth/')) {
      // Another request may have renewed the token while this one was in flight.
      const renewed = accessToken !== null && accessToken !== sent ? true : await refreshAccessToken();
      if (!renewed) {
        endSession();
        throw apiError(answer);
      }
      answer = await send(path, init, accessToken);
      if (answer.status === 401) {
        endSession();
      }
    }

    if (!answer.ok) {
      throw apiError(answer);
    }
    return decode(answer.body);
  } finally {
    requestsInFlight -= 1;
  }
}
