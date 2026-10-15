import type { PushSubscriptionInput } from '../api/types';
import { deviceNow } from '../ws/clock';
import { permissionState, pushSupport, requestPermission } from './permission';
import { isStandalone } from './standalone';
import { PushUnsupportedError, subscribePush } from './subscribe';

/** What enablePush ended with; the caller shows it, the login itself never depends on it. */
export type PushOutcome = 'subscribed' | 'needs_install' | 'unsupported' | 'default' | 'denied' | 'no_vapid' | 'failed';

export type PushSyncDeps = {
  vapidKey: () => Promise<string>;
  save: (subscription: PushSubscriptionInput) => Promise<void>;
};

function toInput(json: PushSubscriptionJSON): PushSubscriptionInput | null {
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (json.endpoint === undefined || p256dh === undefined || auth === undefined) {
    return null;
  }
  return { endpoint: json.endpoint, keys: { p256dh, auth }, standalone: true };
}

/**
 * Subscribes this device to Web Push and stores the subscription for the current session
 * (tech.md §12 v4). With prompt, it may ask for permission, so call it straight from a tap: iOS shows
 * the prompt only inside a user gesture. Without prompt, it only renews a subscription already
 * allowed, which a fresh session needs because the server binds the subscription to the session.
 *
 * The permission request comes first, before any network call, so the tap still counts as a gesture.
 * Outside the installed app nothing is asked: iOS would show no prompt there (CLAUDE.md §7).
 */
export async function enablePush(deps: PushSyncDeps, { prompt }: { prompt: boolean }): Promise<PushOutcome> {
  if (!isStandalone()) {
    return 'needs_install';
  }
  const support = pushSupport();
  if (!support.serviceWorker || !support.pushManager) {
    return 'unsupported';
  }
  let permission = permissionState();
  if (permission === 'default' && prompt) {
    const asked = await requestPermission();
    if (asked === 'needs_install') {
      return 'needs_install';
    }
    permission = asked;
  }
  if (permission !== 'granted') {
    return permission;
  }

  try {
    const key = await deps.vapidKey();
    if (key === '') {
      return 'no_vapid';
    }
    const input = toInput(await subscribePush(key));
    if (input === null) {
      return 'failed';
    }
    await deps.save(input);
    return 'subscribed';
  } catch (err) {
    return err instanceof PushUnsupportedError ? 'unsupported' : 'failed';
  }
}

// tech.md §10 v12 (T11): a push subscription can go quiet without the page ever hearing about it
// (iOS keeps a standalone app running for a whole shift). Re-saving it on every foreground return,
// not only at login, catches that without waiting for the next cold start.
export const RESUBSCRIBE_INTERVAL_MS = 10 * 60 * 1000;

type Visibility = {
  readonly visibilityState: string;
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
  removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
};

/**
 * Renews the subscription without asking on every return from the background, at most once every
 * RESUBSCRIBE_INTERVAL_MS. POST /push/subscriptions is idempotent by endpoint (tech.md §8 v4), so a
 * renewal that changed nothing costs the server no more than a no-op upsert. Returns a stop function.
 */
export function watchPushOnForeground(
  deps: PushSyncDeps,
  doc: Visibility | undefined = typeof document === 'undefined' ? undefined : document,
  now: () => number = deviceNow,
): () => void {
  let lastAt: number | null = null;
  const onVisible = () => {
    if (doc?.visibilityState !== 'visible') {
      return;
    }
    const at = now();
    if (lastAt !== null && at - lastAt < RESUBSCRIBE_INTERVAL_MS) {
      return;
    }
    lastAt = at;
    void enablePush(deps, { prompt: false });
  };
  doc?.addEventListener('visibilitychange', onVisible);
  return () => doc?.removeEventListener('visibilitychange', onVisible);
}
