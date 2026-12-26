import { create } from 'zustand';

import { getAccessToken, onAccessToken, onSessionEnd, refreshAccessToken, setAccessToken } from '../api/client';
import * as api from '../api/endpoints';
import { ApiError } from '../api/errors';
import { tokenExpiresAt } from '../api/token';
import type { AccountSession, JoinSession } from '../api/types';
import { closeNotifications } from '../push/notifications';
import { clearBadge } from '../push/registration';
import type { PushSyncDeps } from '../push/sync';
import { serverNow } from '../ws/clock';
import { useMeStore } from './me';
import { deviceId } from './prefs';

/**
 * checking — the launch asks the refresh cookie for a session; unreachable — the server did not answer,
 * so nothing is known about the session yet; anonymous — no session; authenticated — a token is in memory.
 */
export type SessionStatus = 'checking' | 'unreachable' | 'anonymous' | 'authenticated';

/** What enablePush needs from the API: the VAPID key and the place to store the subscription. */
export const pushApi: PushSyncDeps = {
  vapidKey: () => api.getVapidKey().then((r) => r.public_key),
  save: (subscription) => api.saveSubscription(subscription),
};

export type RegisterInput = { email: string; password: string; display_name: string; venue_name: string };

type SessionState = {
  status: SessionStatus;
  /** Logs in by the refresh cookie at launch (tech.md §17 slice 1 "автологин по cookie"). */
  start: () => Promise<void>;
  join: (code: string, displayName: string) => Promise<JoinSession>;
  login: (email: string, password: string) => Promise<AccountSession>;
  register: (input: RegisterInput) => Promise<AccountSession>;
  logout: () => Promise<void>;
};

function signedIn(token: string): void {
  // A new identity must not see the previous member's profile.
  useMeStore.getState().reset();
  setAccessToken(token);
  useSessionStore.setState({ status: 'authenticated' });
}

function signedOut(): void {
  setAccessToken(null);
  useMeStore.getState().reset();
  useSessionStore.setState({ status: 'anonymous' });
}

export const useSessionStore = create<SessionState>(() => ({
  status: 'checking',
  start: async () => {
    useSessionStore.setState({ status: 'checking' });
    try {
      const renewed = await refreshAccessToken();
      useSessionStore.setState({ status: renewed ? 'authenticated' : 'anonymous' });
    } catch {
      useSessionStore.setState({ status: 'unreachable' });
    }
  },
  join: async (code, displayName) => {
    const session = await api.join({ code, display_name: displayName, device_id: deviceId() });
    signedIn(session.access_token);
    return session;
  },
  login: async (email, password) => {
    const session = await api.login({ email, password });
    signedIn(session.access_token);
    return session;
  },
  register: async (input) => {
    const session = await api.register(input);
    signedIn(session.access_token);
    return session;
  },
  logout: async () => {
    // tech.md §12 v13, T6: cleared before the store and token, so the device shows nothing of a
    // session that is already gone even if the server call that follows fails.
    await Promise.all([closeNotifications(() => true), clearBadge()]);
    await api.logout();
    signedOut();
  },
}));

// The token is renewed this long before it expires, so a WS reconnect never carries a dead one.
export const REFRESH_LEAD_MS = 60_000;
// After a failed attempt with the server out of reach, the next one comes this much later.
const RETRY_MS = 30_000;

type Timers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

type Visibility = {
  readonly visibilityState: string;
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
  removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
};

const browserTimers: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * Keeps the access token fresh while the app runs: a timer renews it a minute before exp, and coming
 * back from the background renews it at once if the timer slept through (iOS freezes timers there).
 * A refused refresh ends the session; an unreachable server is retried. Returns a stop function.
 */
export function keepSessionFresh(
  timers: Timers = browserTimers,
  doc: Visibility | undefined = typeof document === 'undefined' ? undefined : document,
): () => void {
  let timer: unknown = null;

  const dueIn = (token: string | null): number | null => {
    if (token === null) {
      return null;
    }
    const exp = tokenExpiresAt(token);
    return exp === null ? null : exp - REFRESH_LEAD_MS - serverNow();
  };

  const schedule = (ms: number | null) => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
    if (ms !== null) {
      timer = timers.setTimeout(renew, Math.max(ms, 0));
    }
  };

  const renew = () => {
    timer = null;
    refreshAccessToken().then(
      (ok) => {
        if (!ok) {
          signedOut();
        }
      },
      (err: unknown) => {
        // A 5xx or a network failure says nothing about the session: try again later.
        if (!(err instanceof ApiError) || err.status >= 500) {
          schedule(RETRY_MS);
        }
      },
    );
  };

  const offToken = onAccessToken((token) => schedule(dueIn(token)));
  const offEnd = onSessionEnd(() => {
    schedule(null);
    signedOut();
  });
  const onVisible = () => {
    const due = dueIn(getAccessToken());
    if (doc?.visibilityState === 'visible' && due !== null && due <= 0) {
      renew();
    }
  };
  doc?.addEventListener('visibilitychange', onVisible);
  schedule(dueIn(getAccessToken()));

  return () => {
    offToken();
    offEnd();
    doc?.removeEventListener('visibilitychange', onVisible);
    schedule(null);
  };
}

// tech.md §19 §7 (T19): a cold start with no network used to wait for a tap on «Повторить» forever.
const COLD_START_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];

type Online = {
  addEventListener: (type: 'online', listener: () => void) => void;
  removeEventListener: (type: 'online', listener: () => void) => void;
};

/**
 * Retries an unreachable server on a backoff of 1, 2, 4 and 8 seconds, capping there, and at once on
 * 'online' or a visible return. Stops backing off and resets once the session resolves either way;
 * a component that renders only while unreachable would lose its own backoff state every time a retry
 * briefly flips the status to 'checking', so this lives independently of any screen. Returns a stop
 * function.
 */
export function retryWhenUnreachable(
  timers: Timers = browserTimers,
  doc: Visibility | undefined = typeof document === 'undefined' ? undefined : document,
  win: Online | undefined = typeof window === 'undefined' ? undefined : window,
): () => void {
  let timer: unknown = null;
  let attempt = 0;

  const clear = () => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
  };

  const retryNow = () => {
    clear();
    void useSessionStore.getState().start();
  };

  const unsubscribe = useSessionStore.subscribe((state, prev) => {
    if (state.status === 'unreachable' && prev.status !== 'unreachable') {
      const last = COLD_START_RETRY_DELAYS_MS.length - 1;
      const delay = COLD_START_RETRY_DELAYS_MS[Math.min(attempt, last)] ?? COLD_START_RETRY_DELAYS_MS[last] ?? 8_000;
      attempt += 1;
      timer = timers.setTimeout(retryNow, delay);
    } else if (state.status === 'authenticated' || state.status === 'anonymous') {
      attempt = 0;
      clear();
    }
  });

  const onRetrySignal = () => {
    if (useSessionStore.getState().status === 'unreachable') {
      retryNow();
    }
  };
  const onVisibleRetry = () => {
    if (doc?.visibilityState === 'visible') {
      onRetrySignal();
    }
  };
  win?.addEventListener('online', onRetrySignal);
  doc?.addEventListener('visibilitychange', onVisibleRetry);

  return () => {
    unsubscribe();
    clear();
    win?.removeEventListener('online', onRetrySignal);
    doc?.removeEventListener('visibilitychange', onVisibleRetry);
  };
}
