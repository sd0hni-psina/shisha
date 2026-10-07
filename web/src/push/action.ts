import { decodeAccessToken } from '../api/client';

// The Android buttons «Беру» and «Выполнено» of a notification (tech.md §10 v7). The service worker has
// no access token: it trades the refresh cookie for one under the lock the page uses for the same
// trade, then calls the task endpoint. Any failure leaves the master to the app, which the caller opens.

export type NotificationAction = 'claim' | 'confirm';

export function isNotificationAction(u: unknown): u is NotificationAction {
  return u === 'claim' || u === 'confirm';
}

export type ActionDeps = {
  fetch: typeof fetch;
  /** Runs fn under the refresh lock shared with the pages of the app. */
  lock: <T>(fn: () => Promise<T>) => Promise<T>;
};

async function accessToken(deps: ActionDeps): Promise<string | null> {
  const res = await deps.fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!res.ok) {
    return null;
  }
  return decodeAccessToken(await res.json()).access_token;
}

/** Claims or confirms the event. Resolves false on any failure, so the caller opens the app instead. */
export async function runNotificationAction(deps: ActionDeps, action: NotificationAction, eventId: string): Promise<boolean> {
  try {
    const token = await deps.lock(() => accessToken(deps));
    if (token === null) {
      return false;
    }
    const res = await deps.fetch(`/api/v1/service-events/${encodeURIComponent(eventId)}/${action}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}
