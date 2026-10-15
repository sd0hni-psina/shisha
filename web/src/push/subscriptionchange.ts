import { decodeAccessToken } from '../api/client';

// pushsubscriptionchange (tech.md §10 v12, T11): the browser revoked the subscription on its own and
// handed the service worker a chance to replace it before the next push is lost. The service worker
// has no access token, so it trades the refresh cookie under the lock the page's own refresh shares,
// the same way the Android notification buttons of src/push/action.ts do.

export type SubscriptionChangeDeps = {
  fetch: typeof fetch;
  lock: <T>(fn: () => Promise<T>) => Promise<T>;
};

/** The two subscriptions PushSubscriptionChangeEvent carries; both may be null per the spec. */
export type SubscriptionChangeEvent = {
  oldSubscription: { options: PushSubscriptionOptions | null } | null;
  newSubscription: { toJSON: () => PushSubscriptionJSON } | null;
};

async function accessToken(deps: SubscriptionChangeDeps): Promise<string | null> {
  const res = await deps.fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!res.ok) {
    return null;
  }
  return decodeAccessToken(await res.json()).access_token;
}

/**
 * Re-subscribes using newSubscription, or by asking for a fresh one with oldSubscription's own
 * options when the browser left that step to us, and saves it. Failures are silent: a session still
 * open when the app next comes to the foreground gets another try from watchPushOnForeground.
 */
export async function handleSubscriptionChange(
  deps: SubscriptionChangeDeps,
  event: SubscriptionChangeEvent,
  pushManager: { subscribe: (options: PushSubscriptionOptionsInit) => Promise<{ toJSON: () => PushSubscriptionJSON }> },
): Promise<void> {
  let sub = event.newSubscription;
  if (sub === null) {
    const options = event.oldSubscription?.options;
    if (options === null || options === undefined) {
      return;
    }
    try {
      sub = await pushManager.subscribe(options);
    } catch {
      return;
    }
  }
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (json.endpoint === undefined || p256dh === undefined || auth === undefined) {
    return;
  }
  try {
    const token = await deps.lock(() => accessToken(deps));
    if (token === null) {
      return;
    }
    await deps.fetch('/api/v1/push/subscriptions', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ endpoint: json.endpoint, keys: { p256dh, auth }, standalone: true }),
    });
  } catch {
    // Offline or the server is down: the next foreground return retries (tech.md §10 v12, T11).
  }
}
