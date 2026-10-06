import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import authFixture from '../../../contracts/fixtures/auth.json';
import meFixture from '../../../contracts/fixtures/me.json';
import { getAccessToken, request, setAccessToken } from '../api/client';
import type { AccountSession, JoinSession, Me } from '../api/types';
import { useMeStore } from './me';
import { REFRESH_LEAD_MS, keepSessionFresh, useSessionStore } from './session';

const api = vi.hoisted(() => ({
  join: vi.fn<(b: { code: string; display_name: string; device_id: string }) => Promise<JoinSession>>(),
  login: vi.fn<(b: { email: string; password: string }) => Promise<AccountSession>>(),
  register: vi.fn(),
  logout: vi.fn<() => Promise<void>>(),
}));
vi.mock('../api/endpoints', () => api);

const joined = (authFixture as { join: JoinSession }).join;
const me = (meFixture as { response: Me }).response;
const fetchMock = vi.fn<typeof fetch>();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const b64url = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwtExpiring = (atMs: number) => `h.${b64url({ sub: 's', exp: atMs / 1000 })}.sig`;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  setAccessToken(null);
  useSessionStore.setState({ status: 'checking' });
  useMeStore.setState({ status: 'ready', me, error: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fetchMock.mockReset();
  Object.values(api).forEach((m) => m.mockReset());
});

describe('session start', () => {
  it('logs in by the refresh cookie without a screen', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { access_token: 'from-cookie' }));
    await useSessionStore.getState().start();
    expect(useSessionStore.getState().status).toBe('authenticated');
    expect(getAccessToken()).toBe('from-cookie');
  });

  it('is anonymous when the cookie is missing or dead', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'unauthorized', message: 'x' } }));
    await useSessionStore.getState().start();
    expect(useSessionStore.getState().status).toBe('anonymous');
  });

  it('says unreachable instead of logging out when the server does not answer', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await useSessionStore.getState().start();
    expect(useSessionStore.getState().status).toBe('unreachable');
  });
});

describe('join and logout', () => {
  it('joins with a device id that survives restarts and forgets the previous member', async () => {
    api.join.mockResolvedValue(joined);
    await useSessionStore.getState().join('4815', 'Дамир');
    await useSessionStore.getState().join('4815', 'Дамир');
    const [first, second] = api.join.mock.calls.map((c) => c[0]);
    expect(first).toMatchObject({ code: '4815', display_name: 'Дамир' });
    expect(first?.device_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(second?.device_id).toBe(first?.device_id);
    expect(getAccessToken()).toBe(joined.access_token);
    expect(useSessionStore.getState().status).toBe('authenticated');
    expect(useMeStore.getState().me).toBeNull();
  });

  it('logs out on the server first and then forgets the token', async () => {
    setAccessToken('t');
    useSessionStore.setState({ status: 'authenticated' });
    api.logout.mockResolvedValue();
    await useSessionStore.getState().logout();
    expect(getAccessToken()).toBeNull();
    expect(useSessionStore.getState().status).toBe('anonymous');
    expect(useMeStore.getState().me).toBeNull();
  });
});

describe('keepSessionFresh', () => {
  function fakeTimers() {
    const pending: { fn: () => void; ms: number }[] = [];
    return {
      pending,
      timers: {
        setTimeout: (fn: () => void, ms: number) => pending.push({ fn, ms }) - 1,
        clearTimeout: (id: unknown) => {
          pending[id as number] = { fn: () => undefined, ms: -1 };
        },
      },
    };
  }

  function fakeDocument() {
    let listener: () => void = () => undefined;
    return {
      visibilityState: 'visible',
      addEventListener: (_: 'visibilitychange', l: () => void) => {
        listener = l;
      },
      removeEventListener: () => undefined,
      fire: () => listener(),
    };
  }

  const NOW = Date.UTC(2026, 9, 6, 12, 0, 0);

  it('renews the token a minute before it expires', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { pending, timers } = fakeTimers();
    const stop = keepSessionFresh(timers, fakeDocument());
    setAccessToken(jwtExpiring(NOW + 30 * 60_000));
    expect(pending.at(-1)?.ms).toBe(30 * 60_000 - REFRESH_LEAD_MS);

    const next = jwtExpiring(NOW + 60 * 60_000);
    fetchMock.mockResolvedValueOnce(json(200, { access_token: next }));
    pending.at(-1)?.fn();
    await vi.waitFor(() => expect(getAccessToken()).toBe(next));
    // waitFor moves the fake clock by its polling interval, so allow a second of drift.
    expect(pending.at(-1)?.ms).toBeLessThanOrEqual(60 * 60_000 - REFRESH_LEAD_MS);
    expect(pending.at(-1)?.ms).toBeGreaterThan(60 * 60_000 - REFRESH_LEAD_MS - 1000);
    stop();
  });

  it('ends the session when the cookie is refused', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { pending, timers } = fakeTimers();
    useSessionStore.setState({ status: 'authenticated' });
    const stop = keepSessionFresh(timers, fakeDocument());
    setAccessToken(jwtExpiring(NOW + 30 * 60_000));
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'unauthorized', message: 'x' } }));
    pending.at(-1)?.fn();
    await vi.waitFor(() => expect(useSessionStore.getState().status).toBe('anonymous'));
    stop();
  });

  it('retries later when the server is out of reach', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { pending, timers } = fakeTimers();
    useSessionStore.setState({ status: 'authenticated' });
    const stop = keepSessionFresh(timers, fakeDocument());
    setAccessToken(jwtExpiring(NOW + 30 * 60_000));
    const scheduled = pending.length;
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    pending.at(-1)?.fn();
    await vi.waitFor(() => expect(pending.length).toBe(scheduled + 1));
    expect(pending.at(-1)?.ms).toBe(30_000);
    expect(useSessionStore.getState().status).toBe('authenticated');
    stop();
  });

  it('renews at once when the app returns from the background after the timer slept', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { timers } = fakeTimers();
    const doc = fakeDocument();
    const stop = keepSessionFresh(timers, doc);
    setAccessToken(jwtExpiring(NOW + 30 * 60_000));
    vi.setSystemTime(NOW + 40 * 60_000);
    fetchMock.mockResolvedValueOnce(json(200, { access_token: 'renewed' }));
    doc.fire();
    await vi.waitFor(() => expect(getAccessToken()).toBe('renewed'));
    stop();
  });

  it('turns a session ended by a request into anonymous', async () => {
    const { timers } = fakeTimers();
    useSessionStore.setState({ status: 'authenticated' });
    const stop = keepSessionFresh(timers, fakeDocument());
    setAccessToken('t');
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: 'unauthorized', message: 'x' } }))
      .mockResolvedValueOnce(json(401, { error: { code: 'unauthorized', message: 'x' } }));
    await expect(request('/me', {}, (u) => u)).rejects.toThrow();
    expect(useSessionStore.getState().status).toBe('anonymous');
    stop();
  });
});
