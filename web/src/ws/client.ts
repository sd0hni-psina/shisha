import { awaitPendingRefresh, isRefreshPending } from '../api/client';
import { deviceNow, syncClock } from './clock';
import { encodeClientMessage, parseEnvelope, type ClientMessage, type ServerEnvelope } from './envelope';
import { backoffDelay } from './reconnect';

export type WsStatus = 'connecting' | 'open' | 'closed';

/** The part of WebSocket the client uses, so tests can drive a fake one. */
export type SocketLike = {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
};

type Listening = {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

export type WsDeps = {
  createSocket: (url: string) => SocketLike;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  document?: Listening & { readonly visibilityState: string };
  window?: Listening;
  random?: () => number;
};

export type WsClientOptions = {
  /** Socket URL with the access token, or null when there is no token: then nothing connects. */
  url: () => string | null;
  hallId: string;
  onEnvelope: (env: ServerEnvelope) => void;
  onStatus: (status: WsStatus) => void;
  /** The server closed the socket with FORBIDDEN_CLOSE: the member may be blocked (tech.md §9 v8). */
  onForbidden?: () => void;
  /** A shaped message this build cannot parse: the server moved ahead of it (tech.md §9 v12, T17). */
  onStaleClient?: () => void;
  /**
   * The app was hidden for at least LONG_BACKGROUND_MS before coming back (tech.md §9 v12, T16): the
   * store should drop its stale state and show an honest loading screen until the next snapshot,
   * rather than a map that may already be minutes out of date.
   */
  onLongBackground?: () => void;
};

/** Close code of a blocked member's sockets (tech.md §9 v8). */
export const FORBIDDEN_CLOSE = 4403;

const OPEN = 1;
// tech.md §9: the client pings every 20 s, the server drops a socket silent for 60 s.
export const PING_INTERVAL_MS = 20_000;
// tech.md §9 v12 (T10): every ping, not just the one after a background return, waits this long for
// its pong before the socket counts as dead.
export const PONG_TIMEOUT_MS = 10_000;
// tech.md §9 v12 (T10): a socket silent for this long, pong or anything else, is dead even if
// readyState still says OPEN. A flaky Wi-Fi access point switch can leave a socket half-open for
// minutes without ever closing it.
export const IDLE_TIMEOUT_MS = 45_000;
// tech.md §9 v12 (T16): a background spell this long or longer is treated as long enough that the
// store's cached state may already be stale, not just the connection.
export const LONG_BACKGROUND_MS = 20_000;
// tech.md §9 v12 (T16): resubscribe repeated faster than this on one connection is dropped.
export const RESUBSCRIBE_THROTTLE_MS = 5_000;

/**
 * One hall connection: subscribe on open, ping, reconnect with backoff, and an immediate check when
 * the app comes back to the foreground, because iOS freezes the socket in the background and may
 * still report it as open (CLAUDE.md §6).
 */
export class WsClient {
  private socket: SocketLike | null = null;
  private attempt = 0;
  private stopped = true;
  private reconnectTimer: unknown = null;
  private pingTimer: unknown = null;
  private pongTimer: unknown = null;
  private idleTimer: unknown = null;
  private pingSentAt: number | null = null;
  private hallId: string;
  // tech.md §9 v12 (T16): guards against a second connect() superseding one still awaiting a token
  // refresh, so the two never both go on to open a socket.
  private connectSeq = 0;
  // tech.md §9 v12 (T16): device time the page was last hidden, to measure how long it stayed that way.
  private hiddenAt: number | null = null;

  constructor(
    private readonly opts: WsClientOptions,
    private readonly deps: WsDeps,
  ) {
    this.hallId = opts.hallId;
  }

  start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.deps.document?.addEventListener('visibilitychange', this.onVisibility);
    this.deps.window?.addEventListener('online', this.reconnectNow);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.deps.document?.removeEventListener('visibilitychange', this.onVisibility);
    this.deps.window?.removeEventListener('online', this.reconnectNow);
    this.clearTimers();
    this.dropSocket();
    this.opts.onStatus('closed');
  }

  /** Asks for a fresh snapshot: the answer to subscribe is always state.snapshot (tech.md §9). */
  resubscribe(): void {
    this.send({ v: 1, type: 'subscribe', data: { hall_id: this.hallId } });
  }

  /**
   * Moves the connection to another hall room (tech.md §9 v8): the open socket subscribes at once, a
   * closed one subscribes to the new hall when it opens. No new handshake on a slow hall network.
   */
  setHall(hallId: string): void {
    this.hallId = hallId;
    this.resubscribe();
  }

  sendEcho(payload: unknown): void {
    this.send({ v: 1, type: 'echo', data: { payload } });
  }

  private send(msg: ClientMessage): boolean {
    if (this.socket?.readyState !== OPEN) {
      return false;
    }
    this.socket.send(encodeClientMessage(msg));
    return true;
  }

  private connect(): void {
    const seq = ++this.connectSeq;
    // tech.md §9 v12 (T16): never dial while a token refresh is in flight, so a reconnect on
    // background return cannot race keepSessionFresh's own refresh of the same stale token. The
    // common case (no refresh running) stays fully synchronous, exactly as before T16.
    if (isRefreshPending()) {
      void awaitPendingRefresh().then(() => this.resumeConnect(seq));
      return;
    }
    this.resumeConnect(seq);
  }

  private resumeConnect(seq: number): void {
    if (this.stopped || this.connectSeq !== seq) {
      // Stopped, or a later connect() (another reconnectNow while this one awaited) has taken over.
      return;
    }
    const url = this.opts.url();
    if (url === null) {
      this.opts.onStatus('closed');
      return;
    }
    this.opts.onStatus('connecting');
    const socket = this.deps.createSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) {
        return;
      }
      this.opts.onStatus('open');
      this.resubscribe();
      // tech.md §9 v12 (T22): the first ping goes out now, not after a 20 s wait, so the first
      // offset estimate does not sit on a stale guess for a fifth of a minute.
      this.ping();
      this.schedulePing();
      this.scheduleIdle();
    };
    socket.onmessage = (ev) => {
      if (this.socket === socket) {
        this.onMessage(ev.data);
      }
    };
    socket.onclose = (ev) => {
      if (this.socket !== socket) {
        return;
      }
      this.onClosed();
      // The reconnect stays scheduled: a session check that finds the member unblocked lets it through,
      // one that ends the session stops the client by leaving the hall route.
      if (ev.code === FORBIDDEN_CLOSE) {
        this.opts.onForbidden?.();
      }
    };
    socket.onerror = () => undefined;
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string') {
      return;
    }
    // tech.md §9 v12 (T10): any message, even one that fails to parse, proves the socket is alive.
    this.scheduleIdle();
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const parsed = parseEnvelope(raw);
    if (parsed.kind === 'invalid') {
      return;
    }
    if (parsed.kind === 'stale_client') {
      // The socket is fine; this build just does not understand what the server just sent it
      // (tech.md §9 v12, T17).
      this.opts.onStaleClient?.();
      return;
    }
    const env = parsed.envelope;
    const receivedAt = deviceNow();
    if (env.type === 'pong') {
      // The round trip of our own ping gives the best estimate: server time sits at its midpoint.
      syncClock(env.data.server_time, this.pingSentAt ?? undefined, receivedAt);
      this.pingSentAt = null;
      this.clearPongTimer();
    } else {
      // tech.md §9: ts is the send time of every message, the offset follows it.
      syncClock(env.ts, undefined, receivedAt);
    }
    if (env.type === 'state.snapshot') {
      this.attempt = 0;
    }
    this.opts.onEnvelope(env);
  }

  private onClosed(): void {
    this.socket = null;
    this.clearTimers();
    if (this.stopped) {
      return;
    }
    this.opts.onStatus('closed');
    const delay = backoffDelay(this.attempt, this.deps.random);
    this.attempt += 1;
    this.reconnectTimer = this.deps.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  // tech.md §9 v12 (T10): every ping, not only the one after a background return, arms its own
  // pong deadline. A ping sent while the socket is not open skips the deadline: nothing will answer it.
  private ping(): void {
    if (this.send({ v: 1, type: 'ping', data: {} })) {
      this.pingSentAt = deviceNow();
      this.clearPongTimer();
      this.pongTimer = this.deps.setTimeout(() => {
        this.pongTimer = null;
        this.reconnectNow();
      }, PONG_TIMEOUT_MS);
    }
  }

  private schedulePing(): void {
    this.pingTimer = this.deps.setTimeout(() => {
      this.ping();
      this.schedulePing();
    }, PING_INTERVAL_MS);
  }

  // tech.md §9 v12 (T10): the idle watchdog is the backstop for a socket that answers nothing at all,
  // not even to confirm it is dead; 45 s of total silence reconnects regardless of readyState.
  private scheduleIdle(): void {
    if (this.idleTimer !== null) {
      this.deps.clearTimeout(this.idleTimer);
    }
    this.idleTimer = this.deps.setTimeout(() => {
      this.idleTimer = null;
      this.reconnectNow();
    }, IDLE_TIMEOUT_MS);
  }

  private readonly onVisibility = (): void => {
    if (this.stopped) {
      return;
    }
    if (this.deps.document?.visibilityState !== 'visible') {
      this.hiddenAt = deviceNow();
      return;
    }
    // tech.md §9 v12 (T16): a long enough spell hidden means the store's cached state, not only the
    // connection, may be stale: the master could have missed minutes of confirmations by other masters.
    if (this.hiddenAt !== null && deviceNow() - this.hiddenAt >= LONG_BACKGROUND_MS) {
      this.opts.onLongBackground?.();
    }
    this.hiddenAt = null;
    if (this.socket?.readyState !== OPEN) {
      this.reconnectNow();
      return;
    }
    // Open on paper; a ping with its usual 10 s pong deadline tells whether it still is (tech.md §9
    // v12): iOS freezes the socket in the background and may still report it as open.
    this.ping();
  };

  private readonly reconnectNow = (): void => {
    if (this.stopped) {
      return;
    }
    this.clearTimers();
    this.dropSocket();
    this.attempt = 0;
    this.connect();
  };

  private dropSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (socket !== null) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }
  }

  private clearPongTimer(): void {
    if (this.pongTimer !== null) {
      this.deps.clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private clearTimers(): void {
    for (const t of [this.reconnectTimer, this.pingTimer, this.idleTimer]) {
      if (t !== null) {
        this.deps.clearTimeout(t);
      }
    }
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.idleTimer = null;
    this.clearPongTimer();
  }
}

/** Socket URL on the page's own origin: Caddy proxies /api, so no CORS and no extra host. */
export function hallSocketUrl(token: string | null, loc: { protocol: string; host: string }): string | null {
  if (token === null) {
    return null;
  }
  const scheme = loc.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${loc.host}/api/v1/ws?access_token=${encodeURIComponent(token)}`;
}
