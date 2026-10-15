import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import authFixture from '../../../contracts/fixtures/auth.json';
import meFixture from '../../../contracts/fixtures/me.json';
import { confirmSession, decodeAccessToken, getAccessToken, isRequestInFlight, onSessionEnd, refreshAccessToken, request, setAccessToken } from './client';
import { DecodeError, decodeAccountSession, decodeJoinSession, decodeMe } from './endpoints';
import { ApiError, NetworkError, parseErrorBody } from './errors';

const response = (meFixture as { response: unknown }).response;

type Loose = Record<string, unknown>;
type MutableMe = { staff: Loose; venue: Loose; halls: Loose[]; [key: string]: unknown };
const clone = (): MutableMe => structuredClone(response) as MutableMe;

// Client half of the vertical's contract test; the server checks its live response against the same file.
describe('decodeMe against contracts/fixtures/me.json', () => {
  it('accepts the fixture and keeps every field', () => {
    expect(decodeMe(response)).toEqual(response);
  });

  it.each([
    ['a missing staff field', (m: MutableMe) => delete m.staff.theme],
    ['a role outside the list', (m: MutableMe) => (m.staff.role = 'boss')],
    ['blocked as a string', (m: MutableMe) => (m.staff.blocked = 'false')],
    ['a missing join_code', (m: MutableMe) => delete m.venue.join_code],
    ['a fractional field size', (m: MutableMe) => (m.halls[0] = { ...m.halls[0], field_w: 1.5 })],
    ['halls as an object', (m: MutableMe) => (m.halls = {} as Loose[])],
    ['no venue', (m: MutableMe) => (m.venue = undefined as unknown as Loose)],
  ])('rejects %s', (_name, mutate) => {
    const m = clone();
    mutate(m);
    expect(() => decodeMe(m)).toThrow(DecodeError);
  });
});

describe('request', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken(null);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  const answer = (status: number, body: string) => fetchMock.mockResolvedValueOnce(new Response(body, { status }));

  it('sends the bearer token only when there is one', async () => {
    answer(200, '{}');
    answer(200, '{}');
    await request('/me', {}, (u) => u);
    setAccessToken('tok');
    await request('/me', {}, (u) => u);
    const headers = fetchMock.mock.calls.map((c) => (c[1]?.headers as Record<string, string>).Authorization);
    expect(headers).toEqual([undefined, 'Bearer tok']);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/me');
  });

  it('turns the unified error body into ApiError with its code', async () => {
    answer(401, '{"error":{"code":"unauthorized","message":"Нужен вход"}}');
    await expect(request('/me', {}, (u) => u)).rejects.toMatchObject({ name: 'ApiError', status: 401, code: 'unauthorized' });
  });

  it('carries error details', async () => {
    answer(429, '{"error":{"code":"rate_limited","message":"x","details":{"retry_after_sec":30}}}');
    const err = await request('/join', { method: 'POST', body: {} }, (u) => u).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).details).toEqual({ retry_after_sec: 30 });
  });

  it('treats a gateway page as a network failure, not an API answer', async () => {
    answer(502, '<html>Bad Gateway</html>');
    await expect(request('/me', {}, (u) => u)).rejects.toBeInstanceOf(NetworkError);
  });

  it('treats a code outside the closed list as a network failure', async () => {
    answer(500, '{"error":{"code":"kaboom","message":"x"}}');
    await expect(request('/me', {}, (u) => u)).rejects.toBeInstanceOf(NetworkError);
  });

  it('reports a failed fetch as NetworkError', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(request('/me', {}, (u) => u)).rejects.toBeInstanceOf(NetworkError);
  });

  // tech.md §12 v12, T18: a request with no answer at all must fail, not spin forever.
  it('sends an abort signal with every request and reports its firing as NetworkError', async () => {
    fetchMock.mockImplementationOnce((_input, init) => {
      expect((init as globalThis.RequestInit).signal).toBeInstanceOf(AbortSignal);
      return Promise.reject(new DOMException('The operation was aborted.', 'TimeoutError'));
    });
    await expect(request('/me', {}, (u) => u)).rejects.toBeInstanceOf(NetworkError);
  });

  it('aborts when the caller\'s own signal fires, same as the built-in timeout', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce((_input, init) => {
      const signal = (init as globalThis.RequestInit).signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    });
    const pending = request('/me', { signal: controller.signal }, (u) => u);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(NetworkError);
  });

  it('runs the decoder on success', async () => {
    answer(200, JSON.stringify(response));
    await expect(request('/me', {}, decodeMe)).resolves.toEqual(response);
  });

  // tech.md §12 v12, T20: the update prompt checks this before applying a build silently.
  it('is in flight only while a request is actually running, success or failure alike', async () => {
    let resolveFetch!: (res: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (resolveFetch = resolve)));
    expect(isRequestInFlight()).toBe(false);
    const pending = request('/me', {}, (u) => u);
    expect(isRequestInFlight()).toBe(true);
    resolveFetch(new Response('{}', { status: 200 }));
    await pending;
    expect(isRequestInFlight()).toBe(false);

    answer(500, '{"error":{"code":"kaboom","message":"x"}}');
    await request('/me', {}, (u) => u).catch(() => undefined);
    expect(isRequestInFlight()).toBe(false);
  });
});

describe('parseErrorBody', () => {
  it('returns null for bodies outside the format', () => {
    expect(parseErrorBody(null)).toBeNull();
    expect(parseErrorBody({ error: 'x' })).toBeNull();
    expect(parseErrorBody({ code: 'not_found' })).toBeNull();
  });
});

const auth = authFixture as Record<'register' | 'login' | 'refresh' | 'join', unknown>;

// Client half of the auth contract test; the server checks its live responses against the same file.
describe('auth decoders against contracts/fixtures/auth.json', () => {
  it('accepts every response of the fixture and keeps every field', () => {
    expect(decodeAccountSession(auth.register)).toEqual(auth.register);
    expect(decodeAccountSession(auth.login)).toEqual(auth.login);
    expect(decodeAccessToken(auth.refresh)).toEqual(auth.refresh);
    expect(decodeJoinSession(auth.join)).toEqual(auth.join);
  });

  it.each([
    ['an empty access token', () => decodeAccountSession({ ...(auth.login as object), access_token: '' })],
    ['a join without halls', () => decodeJoinSession({ ...(auth.join as object), halls: undefined })],
    ['a join with a broken hall', () => decodeJoinSession({ ...(auth.join as object), halls: [{ id: 'x' }] })],
    ['a session without venue', () => decodeAccountSession({ access_token: 't' })],
    ['a refresh with a numeric token', () => decodeAccessToken({ access_token: 1 })],
  ])('rejects %s', (_name, run) => {
    expect(run).toThrow();
  });
});

describe('transparent refresh', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let ended = 0;
  let off: () => void = () => undefined;
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('old');
    ended = 0;
    off = onSessionEnd(() => {
      ended += 1;
    });
  });
  afterEach(() => {
    off();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    setAccessToken(null);
  });

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const unauthorized = () => json(401, { error: { code: 'unauthorized', message: 'x' } });
  // request() always passes the URL as a string.
  const url = (input: Parameters<typeof fetch>[0]) => input as string;
  const calls = () => fetchMock.mock.calls.map((c) => `${c[1]?.method ?? 'GET'} ${url(c[0])} ${(c[1]?.headers as Record<string, string>).Authorization ?? '-'}`);

  it('renews an expired token by the cookie and repeats the request once', async () => {
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(json(200, { access_token: 'new' }))
      .mockResolvedValueOnce(json(200, { ok: true }));
    await expect(request('/me', {}, (u) => u)).resolves.toEqual({ ok: true });
    expect(calls()).toEqual(['GET /api/v1/me Bearer old', 'POST /api/v1/auth/refresh -', 'GET /api/v1/me Bearer new']);
    expect(getAccessToken()).toBe('new');
    expect(ended).toBe(0);
  });

  it('shares one refresh between parallel requests, since the cookie rotates', async () => {
    let release: (r: Response) => void = () => undefined;
    fetchMock.mockImplementation((input) => {
      const path = url(input);
      if (path.endsWith('/auth/refresh')) {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      const auth = (fetchMock.mock.lastCall?.[1]?.headers as Record<string, string>).Authorization;
      return Promise.resolve(auth === 'Bearer new' ? json(200, { path }) : unauthorized());
    });
    const all = Promise.all([request('/me', {}, (u) => u), request('/halls/1/state', {}, (u) => u)]);
    await vi.waitFor(() => expect(calls().filter((c) => c.includes('/auth/refresh'))).toHaveLength(1));
    release(json(200, { access_token: 'new' }));
    await expect(all).resolves.toHaveLength(2);
    expect(calls().filter((c) => c.includes('/auth/refresh'))).toHaveLength(1);
  });

  it('ends the session when the cookie is dead', async () => {
    fetchMock.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized());
    await expect(request('/me', {}, (u) => u)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(getAccessToken()).toBeNull();
    expect(ended).toBe(1);
  });

  it('ends the session of a blocked member', async () => {
    fetchMock.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(json(403, { error: { code: 'forbidden', message: 'x' } }));
    await expect(request('/me', {}, (u) => u)).rejects.toBeInstanceOf(ApiError);
    expect(ended).toBe(1);
  });

  it('keeps the session when the server is unreachable during the refresh', async () => {
    fetchMock.mockResolvedValueOnce(unauthorized()).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(request('/me', {}, (u) => u)).rejects.toBeInstanceOf(NetworkError);
    expect(getAccessToken()).toBe('old');
    expect(ended).toBe(0);
  });

  it('never refreshes for the auth routes themselves or without a token', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(unauthorized()));
    await expect(request('/auth/login', { method: 'POST', body: {} }, (u) => u)).rejects.toMatchObject({ code: 'unauthorized' });
    setAccessToken(null);
    await expect(request('/me', {}, (u) => u)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(calls()).toEqual(['POST /api/v1/auth/login Bearer old', 'GET /api/v1/me -']);
    expect(ended).toBe(0);
  });

  it('refreshes once for many callers and reports the outcome to each', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { access_token: 'next' }));
    await expect(Promise.all([refreshAccessToken(), refreshAccessToken()])).resolves.toEqual([true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('same-origin');
  });
});

// tech.md §9 v8: a 4403 close makes the app ask the refresh cookie whether the session stands.
describe('confirmSession', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let ended = 0;
  let off: () => void = () => undefined;
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('old');
    ended = 0;
    off = onSessionEnd(() => {
      ended += 1;
    });
  });
  afterEach(() => {
    off();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    setAccessToken(null);
  });

  const forbidden = { error: { code: 'forbidden', message: 'x' } };

  it('ends the session when the refresh is refused, as for a blocked member', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(forbidden), { status: 403 }));
    await confirmSession();
    expect(ended).toBe(1);
    expect(getAccessToken()).toBeNull();
  });

  it('keeps the session when the refresh succeeds, as after an unblock', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'new' }), { status: 200 }));
    await confirmSession();
    expect(ended).toBe(0);
    expect(getAccessToken()).toBe('new');
  });

  it('changes nothing when the server is out of reach', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await confirmSession();
    expect(ended).toBe(0);
    expect(getAccessToken()).toBe('old');
  });
});
