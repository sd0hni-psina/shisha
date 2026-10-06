import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../contracts/fixtures/me.json';
import { request, setAccessToken } from './client';
import { DecodeError, decodeMe } from './endpoints';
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

  it('runs the decoder on success', async () => {
    answer(200, JSON.stringify(response));
    await expect(request('/me', {}, decodeMe)).resolves.toEqual(response);
  });
});

describe('parseErrorBody', () => {
  it('returns null for bodies outside the format', () => {
    expect(parseErrorBody(null)).toBeNull();
    expect(parseErrorBody({ error: 'x' })).toBeNull();
    expect(parseErrorBody({ code: 'not_found' })).toBeNull();
  });
});
