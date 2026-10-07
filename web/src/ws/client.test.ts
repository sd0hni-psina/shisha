import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getOffsetMs, resetClockForTests } from './clock';
import { FORBIDDEN_CLOSE, hallSocketUrl, PING_INTERVAL_MS, PROBE_TIMEOUT_MS, WsClient, type SocketLike, type WsStatus } from './client';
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

function setup(token: string | null = 'tok', onForbidden?: () => void) {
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
      { v: 1, type: 'subscribe', data: { hall_id: 'vip' } },
    ]);
    last().drop();
    vi.advanceTimersByTime(1000);
    last().open();
    expect(last().sent).toEqual([{ v: 1, type: 'subscribe', data: { hall_id: 'vip' } }]);
  });

  it('subscribes a socket that was still connecting to the hall picked meanwhile', () => {
    const { client, last } = setup();
    client.start();
    client.setHall('vip');
    last().open();
    expect(last().sent).toEqual([{ v: 1, type: 'subscribe', data: { hall_id: 'vip' } }]);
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
    expect(last().sent).toEqual([{ v: 1, type: 'subscribe', data: { hall_id: 'h' } }]);
    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('does not connect without a token', () => {
    const { client, sockets, statuses } = setup(null);
    client.start();
    expect(sockets).toHaveLength(0);
    expect(statuses).toEqual(['closed']);
  });

  it('pings every 20 seconds and syncs the clock from the round trip', () => {
    const { client, last } = setup();
    client.start();
    last().open();
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(last().types()).toEqual(['subscribe', 'ping']);
    // Reply 200 ms later; the server clock runs 10 minutes ahead of the device.
    vi.advanceTimersByTime(200);
    last().receive({ ...envBase, type: 'pong', seq: 0, ts: '2026-09-23T18:10:20.100Z', data: { server_time: '2026-09-23T18:10:20.100Z' } });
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
    expect(last().types()).toEqual(['subscribe']);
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
      plan: { version: 1, steps: [], warn_before_sec: 60, grace_sec: 120, missed_after_sec: 600, push_repeat_sec: 120, push_max_attempts: 3 },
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

  it('probes an "open" socket on return and replaces it when no pong comes in 5 seconds', () => {
    const { client, sockets, last, doc } = setup();
    client.start();
    last().open();
    doc.fire('visibilitychange');
    expect(last().types()).toEqual(['subscribe', 'ping']);
    vi.advanceTimersByTime(PROBE_TIMEOUT_MS - 1);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.closed).toBe(true);
  });

  it('keeps a socket that answers the probe', () => {
    const { client, sockets, last, doc } = setup();
    client.start();
    last().open();
    doc.fire('visibilitychange');
    last().receive({ ...envBase, type: 'pong', seq: 0, ts: '2026-09-23T18:00:00Z', data: { server_time: '2026-09-23T18:00:00Z' } });
    vi.advanceTimersByTime(PROBE_TIMEOUT_MS * 2);
    expect(sockets).toHaveLength(1);
  });

  it('ignores visibility changes to hidden', () => {
    const { client, sockets, last, doc } = setup();
    client.start();
    last().open();
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    expect(last().types()).toEqual(['subscribe']);
    expect(sockets).toHaveLength(1);
  });

  it('reconnects at once when the network comes back', () => {
    const { client, sockets, last, win } = setup();
    client.start();
    last().drop();
    win.fire('online');
    expect(sockets).toHaveLength(2);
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
    expect(last().sent.slice(1)).toEqual([
      { v: 1, type: 'subscribe', data: { hall_id: 'h' } },
      { v: 1, type: 'echo', data: { payload: { text: 'ping' } } },
    ]);
  });
});
