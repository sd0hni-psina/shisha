import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import authFixture from '../../../contracts/fixtures/auth.json';
import meFixture from '../../../contracts/fixtures/me.json';
import { getAccessToken, request, setAccessToken } from '../api/client';
import type { AccountSession, JoinSession, Me } from '../api/types';
import { useMeStore } from './me';
import { REFRESH_LEAD_MS, keepSessionFresh, retryWhenUnreachable, useSessionStore } from './session';

const api = vi.hoisted(() => ({
  join: vi.fn<(b: { code: string; display_name: string; device_id: string }) => Promise<JoinSession>>(),
  login: vi.fn<(b: { email: string; password: string }) => Promise<AccountSession>>(),
  register: vi.fn(),
  logout: vi.fn<() => Promise<void>>(),
}));
vi.mock('../api/endpoints', () => api);

const push = vi.hoisted(() => ({
  closeNotifications: vi.fn<(shouldClose: (d: unknown) => boolean) => Promise<number>>(),
  clearBadge: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('../push/notifications', () => ({ closeNotifications: push.closeNotifications }));
vi.mock('../push/registration', () => ({ clearBadge: push.clearBadge }));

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
  push.closeNotifications.mockReset();
  push.clearBadge.mockReset();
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

  // tech.md §12 v13, T6: the device must show nothing of a session already gone, even before the
  // server confirms the logout.
  it('clears shown notifications and the app badge before the server call', async () => {
    const order: string[] = [];
    push.closeNotifications.mockImplementation(() => {
      order.push('notifications');
      return Promise.resolve(0);
    });
    push.clearBadge.mockImplementation(() => {
      order.push('badge');
      return Promise.resolve(true);
    });
    api.logout.mockImplementation(() => {
      order.push('server');
      return Promise.resolve();
    });
    setAccessToken('t');
    useSessionStore.setState({ status: 'authenticated' });
    await useSessionStore.getState().logout();
    expect(order).toEqual(['notifications', 'badge', 'server']);
    expect(push.closeNotifications).toHaveBeenCalled();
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

// tech.md §19 slice 7 §7 (T19): a cold start with no network used to wait for a tap on «Повторить» forever.
describe('retryWhenUnreachable', () => {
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

  function fakeWindow() {
    let listener: () => void = () => undefined;
    return {
      addEventListener: (_: 'online', l: () => void) => {
        listener = l;
      },
      removeEventListener: () => undefined,
      fire: () => listener(),
    };
  }

  const network = () => fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

  it('retries on a backoff of 1, 2, 4 then 8 seconds, capping there', async () => {
    const { pending, timers } = fakeTimers();
    useSessionStore.setState({ status: 'checking' });
    const stop = retryWhenUnreachable(timers, fakeDocument(), fakeWindow());

    network();
    await useSessionStore.getState().start();
    expect(useSessionStore.getState().status).toBe('unreachable');
    expect(pending.at(-1)?.ms).toBe(1000);

    for (const want of [2000, 4000, 8000, 8000]) {
      network();
      pending.at(-1)?.fn();
      await vi.waitFor(() => expect(useSessionStore.getState().status).toBe('unreachable'));
      expect(pending.at(-1)?.ms).toBe(want);
    }
    stop();
  });

  it('stops backing off and resets once the server answers', async () => {
    const { pending, timers } = fakeTimers();
    useSessionStore.setState({ status: 'checking' });
    const stop = retryWhenUnreachable(timers, fakeDocument(), fakeWindow());

    network();
    await useSessionStore.getState().start();
    network();
    pending.at(-1)?.fn();
    await vi.waitFor(() => expect(pending.at(-1)?.ms).toBe(2000));

    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'unauthorized', message: 'x' } }));
    pending.at(-1)?.fn();
    await vi.waitFor(() => expect(useSessionStore.getState().status).toBe('anonymous'));

    // A later outage starts the backoff over, not from where the previous one left off.
    const before = pending.length;
    network();
    await useSessionStore.getState().start();
    expect(pending.length).toBe(before + 1);
    expect(pending.at(-1)?.ms).toBe(1000);
    stop();
  });

  it('retries at once on "online" without waiting for the backoff timer', async () => {
    const { timers } = fakeTimers();
    useSessionStore.setState({ status: 'checking' });
    const win = fakeWindow();
    const stop = retryWhenUnreachable(timers, fakeDocument(), win);

    network();
    await useSessionStore.getState().start();
    expect(useSessionStore.getState().status).toBe('unreachable');

    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'unauthorized', message: 'x' } }));
    win.fire();
    await vi.waitFor(() => expect(useSessionStore.getState().status).toBe('anonymous'));
    stop();
  });

  it('retries at once on a visible return, but not on a hidden one', async () => {
    const { timers } = fakeTimers();
    useSessionStore.setState({ status: 'checking' });
    const doc = fakeDocument();
    const stop = retryWhenUnreachable(timers, doc, fakeWindow());

    network();
    await useSessionStore.getState().start();

    doc.visibilityState = 'hidden';
    doc.fire();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    doc.visibilityState = 'visible';
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'unauthorized', message: 'x' } }));
    doc.fire();
    await vi.waitFor(() => expect(useSessionStore.getState().status).toBe('anonymous'));
    stop();
  });

  it('does nothing to a session that is not unreachable', () => {
    const { pending, timers } = fakeTimers();
    useSessionStore.setState({ status: 'authenticated' });
    const win = fakeWindow();
    const stop = retryWhenUnreachable(timers, fakeDocument(), win);
    win.fire();
    expect(pending).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    stop();
  });
});
