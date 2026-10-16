import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { refreshAccessToken } from '../api/client';
import { getOffsetMs, resetClockForTests } from './clock';
import { FORBIDDEN_CLOSE, hallSocketUrl, IDLE_TIMEOUT_MS, LONG_BACKGROUND_MS, PING_INTERVAL_MS, PONG_TIMEOUT_MS, WsClient, type SocketLike, type WsStatus } from './client';
import type { ServerEnvelope } from './envelope';

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: unknown[] = [];
  closed = false;
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  receive(msg: object): void {
    this.onmessage?.({ data: JSON.stringify(msg) } as MessageEvent);
  }
  drop(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code } as CloseEvent);
  }
  types(): string[] {
    return this.sent.map((m) => (m as { type: string }).type);
  }
}

class Listeners {
  visibilityState = 'visible';
  private map = new Map<string, Set<() => void>>();
  addEventListener(type: string, fn: () => void) {
    if (!this.map.has(type)) this.map.set(type, new Set());
    this.map.get(type)?.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.map.get(type)?.delete(fn);
  }
  fire(type: string) {
    for (const fn of this.map.get(type) ?? []) fn();
  }
}

const envBase = { v: 1, venue_id: 'v', hall_id: 'h' };

function setup(token: string | null = 'tok', onForbidden?: () => void, onStaleClient?: () => void, onLongBackground?: () => void) {
  const sockets: FakeSocket[] = [];
  const doc = new Listeners();
  const win = new Listeners();
  const statuses: WsStatus[] = [];
  const envelopes: ServerEnvelope[] = [];
  const client = new WsClient(
    {
      url: () => hallSocketUrl(token, { protocol: 'https:', host: 'timer.example.kz' }),
      hallId: 'h',
      onEnvelope: (e) => envelopes.push(e),
      onStatus: (s) => statuses.push(s),
      onForbidden,
      onStaleClient,
      onLongBackground,
    },
    {
      createSocket: (url) => {
        const s = new FakeSocket(url);
        sockets.push(s);
        return s;
      },
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
      document: doc,
      window: win,
      random: () => 0,
    },
  );
  const last = () => sockets[sockets.length - 1]!;
  return { client, sockets, last, doc, win, statuses, envelopes };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2026-09-23T18:00:00.000Z'));
  resetClockForTests();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('WsClient', () => {
  it('moves an open socket to another hall without a new handshake (tech.md §9 v8)', () => {
    const { client, sockets, last } = setup();
    client.start();
    last().open();
    client.setHall('vip');
    expect(sockets).toHaveLength(1);
    expect(last().sent).toEqual([
      { v: 1, type: 'subscribe', data: { hall_id: 'h' } },
      { v: 1, type: 'ping', data: {} },
      { v: 1, type: 'subscribe', data: { hall_id: 'vip' } },
    ]);
    last().drop();
    vi.advanceTimersByTime(1000);
    last().open();
    expect(last().sent).toEqual([{ v: 1, type: 'subscribe', data: { hall_id: 'vip' } }, { v: 1, type: 'ping', data: {} }]);
  });

  it('subscribes a socket that was still connecting to the hall picked meanwhile', () => {
    const { client, last } = setup();
    client.start();
    client.setHall('vip');
    last().open();
    expect(last().sent).toEqual([{ v: 1, type: 'subscribe', data: { hall_id: 'vip' } }, { v: 1, type: 'ping', data: {} }]);
  });

  it('asks for a session check on a 4403 close and keeps the reconnect scheduled', () => {
    const onForbidden = vi.fn();
    const { client, sockets, last } = setup('tok', onForbidden);
    client.start();
    last().open();
    last().drop();
    expect(onForbidden).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    last().open();
    last().drop(FORBIDDEN_CLOSE);
    expect(onForbidden).toHaveBeenCalledTimes(1);
    // No snapshot reset the backoff, so the second retry waits 2 seconds.
    vi.advanceTimersByTime(2000);
    expect(sockets).toHaveLength(3);
  });

  it('connects to the same origin with the token and subscribes on open', () => {
    const { client, last, statuses } = setup();
    client.start();
    expect(last().url).toBe('wss://timer.example.kz/api/v1/ws?access_token=tok');
    last().open();
    expect(last().sent).toEqual([{ v: 1, type: 'subscribe', data: { hall_id: 'h' } }, { v: 1, type: 'ping', data: {} }]);
    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('does not connect without a token', () => {
    const { client, sockets, statuses } = setup(null);
    client.start();
    expect(sockets).toHaveLength(0);
    expect(statuses).toEqual(['closed']);
  });

  it('pings right on open, then every 20 seconds, and syncs the clock from the round trip', () => {
    const { client, last } = setup();
    client.start();
    last().open();
    // tech.md §9 v12 (T22): the first ping goes out immediately, not after a 20 s wait.
    expect(last().types()).toEqual(['subscribe', 'ping']);
    // Reply 200 ms later; the server clock runs 10 minutes ahead of the device.
    vi.advanceTimersByTime(200);
    last().receive({ ...envBase, type: 'pong', seq: 0, ts: '2026-09-23T18:10:00.100Z', data: { server_time: '2026-09-23T18:10:00.100Z' } });
    expect(getOffsetMs()).toBe(10 * 60_000);
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(last().types()).toEqual(['subscribe', 'ping', 'ping']);
  });

  it('reconnects with backoff after a drop and subscribes again', () => {
    const { client, sockets, last, statuses } = setup();
    client.start();
    last().open();
    last().drop();
    expect(statuses.at(-1)).toBe('closed');
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    last().drop();
    vi.advanceTimersByTime(1999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    last().open();
    expect(last().types()).toEqual(['subscribe', 'ping']);
  });

  it('resets the backoff once a snapshot arrives', () => {
    const { client, sockets, last } = setup();
    client.start();
    last().drop();
    vi.advanceTimersByTime(1000);
    last().drop();
    vi.advanceTimersByTime(2000);
    last().open();
    last().receive({ ...envBase, type: 'state.snapshot', seq: 3, ts: '2026-09-23T18:00:03Z', data: {
      server_time: '2026-09-23T18:00:03Z',
      hall: { id: 'h', venue_id: 'v', name: 'Зал', field_w: 160, field_h: 100, sort_order: 0 },
      plan: { version: 1, steps: [], warn_before_sec: 60, grace_sec: 120, missed_after_sec: 600, escalate_after_sec: 180, push_repeat_sec: 120, push_max_attempts: 3 },
      objects: [], hookahs: [], staff_online: [],
    } });
    last().drop();
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(4);
  });

  it('reconnects at once when the app returns to the foreground with a dead socket', () => {
    const { client, sockets, last, doc } = setup();
    client.start();
    last().open();
    last().drop();
    expect(sockets).toHaveLength(1);
    doc.fire('visibilitychange');
    expect(sockets).toHaveLength(2);
  });

  it('pings an "open" socket on return and replaces it when no pong comes in 10 seconds', () => {
    const { client, sockets, last, doc } = setup();
    client.start();
    last().open();
    doc.fire('visibilitychange');
    // The open() ping plus the visibility-triggered one, which restarts the pong deadline.
    expect(last().types()).toEqual(['subscribe', 'ping', 'ping']);
    vi.advanceTimersByTime(PONG_TIMEOUT_MS - 1);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.closed).toBe(true);
  });

  it('keeps a socket that answers the ping sent on return', () => {
    const { client, sockets, last, doc } = setup();
    client.start();
    last().open();
    doc.fire('visibilitychange');
    last().receive({ ...envBase, type: 'pong', seq: 0, ts: '2026-09-23T18:00:00Z', data: { server_time: '2026-09-23T18:00:00Z' } });
    vi.advanceTimersByTime(PONG_TIMEOUT_MS * 2);
    expect(sockets).toHaveLength(1);
  });

  // tech.md §9 v12 (T10): every scheduled ping carries the same 10 s pong deadline, not only the one
  // after a background return. A Wi-Fi switch that kills the socket between pings is caught this way.
  it('reconnects after a regular scheduled ping gets no pong, not only one sent on return', () => {
    const { client, sockets, last } = setup();
    client.start();
    last().open();
    // Answer the opening ping, so only the next, regularly scheduled one is left unanswered.
    last().receive({ ...envBase, type: 'pong', seq: 0, ts: '2026-09-23T18:00:00Z', data: { server_time: '2026-09-23T18:00:00Z' } });
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(last().types()).toEqual(['subscribe', 'ping', 'ping']);
    vi.advanceTimersByTime(PONG_TIMEOUT_MS - 1);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
  });

  // tech.md §9 v12 (T10): a socket that answers nothing at all for 45 s reconnects even if nothing
  // ever told it the socket was dead, such as a background tab throttling the ping timer itself.
  it('reconnects after 45 seconds of total silence even if no ping ever went unanswered', () => {
    const { client, sockets, last } = setup();
    client.start();
    const socket = last();
    socket.open();
    // Answer the opening ping so its pong timer clears normally; this also resets the idle clock.
    socket.receive({ ...envBase, type: 'pong', seq: 0, ts: '2026-09-23T18:00:00Z', data: { server_time: '2026-09-23T18:00:00Z' } });
    // Now the socket stops working without ever firing onclose: every later ping's send() fails,
    // so no new pong timer is ever armed, and the idle watchdog is the only thing left watching.
    socket.readyState = 0;

    vi.advanceTimersByTime(IDLE_TIMEOUT_MS - 1);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
  });

  it('ignores visibility changes to hidden', () => {
    const { client, sockets, last, doc } = setup();
    client.start();
    last().open();
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    expect(last().types()).toEqual(['subscribe', 'ping']);
    expect(sockets).toHaveLength(1);
  });

  // tech.md §9 v12, T16: a spell hidden of LONG_BACKGROUND_MS or more means the store's cached state
  // may be stale too, not only the connection.
  it('calls onLongBackground after a hidden spell of 20 seconds or more', () => {
    const onLongBackground = vi.fn();
    const { client, last, doc } = setup('tok', undefined, undefined, onLongBackground);
    client.start();
    last().open();

    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    vi.advanceTimersByTime(LONG_BACKGROUND_MS);
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange');

    expect(onLongBackground).toHaveBeenCalledTimes(1);
  });

  it('does not call onLongBackground after a short hidden spell', () => {
    const onLongBackground = vi.fn();
    const { client, last, doc } = setup('tok', undefined, undefined, onLongBackground);
    client.start();
    last().open();

    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    vi.advanceTimersByTime(LONG_BACKGROUND_MS - 1);
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange');

    expect(onLongBackground).not.toHaveBeenCalled();
  });

  it('reconnects at once when the network comes back', () => {
    const { client, sockets, last, win } = setup();
    client.start();
    last().drop();
    win.fire('online');
    expect(sockets).toHaveLength(2);
  });

  // tech.md §9 v12, T16: a reconnect must not dial with a token keepSessionFresh is in the middle of
  // replacing on the same background-return event.
  it('waits out a refresh already in flight before dialing', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    let resolveFetch!: (res: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );

    const refreshPromise = refreshAccessToken();
    const { client, sockets } = setup();
    client.start();
    expect(sockets).toHaveLength(0);

    resolveFetch(new Response(JSON.stringify({ access_token: 'renewed' }), { status: 200 }));
    await refreshPromise;
    // connect() chains its own .then() past the refresh settling; a few microtask turns cover it
    // without depending on how deep that chain happens to be.
    for (let i = 0; i < 5; i += 1) {
      await Promise.resolve();
    }
    expect(sockets).toHaveLength(1);

    vi.unstubAllGlobals();
  });

  it('passes valid envelopes on and drops garbage', () => {
    const { client, last, envelopes } = setup();
    client.start();
    last().open();
    last().onmessage?.({ data: 'not json' } as MessageEvent);
    last().receive({ v: 9 });
    last().receive({ ...envBase, type: 'echo', seq: 1, ts: '2026-09-23T18:00:01Z', data: { payload: 'hi', from_staff_id: 's1' } });
    expect(envelopes.map((e) => e.type)).toEqual(['echo']);
  });

  // tech.md §9 v12, T17: a shaped envelope with an unrecognized type reports staleness, not a drop.
  it('calls onStaleClient for a shaped envelope this build does not understand, without reconnecting', () => {
    const onStaleClient = vi.fn();
    const { client, sockets, last, envelopes } = setup('tok', undefined, onStaleClient);
    client.start();
    last().open();
    last().receive({ ...envBase, type: 'hookah.exploded', seq: 1, ts: '2026-09-23T18:00:01Z', data: {} });
    expect(onStaleClient).toHaveBeenCalledTimes(1);
    expect(envelopes).toEqual([]);
    expect(sockets).toHaveLength(1);
  });

  it('sends nothing and reconnects no more after stop', () => {
    const { client, sockets, last, statuses } = setup();
    client.start();
    last().open();
    client.stop();
    expect(last().closed).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(statuses.at(-1)).toBe('closed');
  });

  it('asks for a fresh snapshot on resubscribe', () => {
    const { client, last } = setup();
    client.start();
    last().open();
    client.resubscribe();
    client.sendEcho({ text: 'ping' });
    expect(last().sent.slice(2)).toEqual([
      { v: 1, type: 'subscribe', data: { hall_id: 'h' } },
      { v: 1, type: 'echo', data: { payload: { text: 'ping' } } },
    ]);
  });
});
