import { serviceWorkerContainer } from './container';
import { parsePushData, parsePushPayload, type PushData, type PushPayload } from './payload';

// Shown notifications and the messages the service worker sends the page (tech.md §10 v7). Notification
// and ServiceWorkerRegistration are missing in part of the browsers, so every call checks first.

/** The message type of a push forwarded to a visible page. */
export const PUSH_MESSAGE = 'push';

export type PushMessage = { type: typeof PUSH_MESSAGE; payload: PushPayload };

/** tech.md §10 v12 (T15): the service worker asks an existing window to route, instead of reloading it. */
export const NAVIGATE_MESSAGE = 'navigate';

export type NavigateMessage = { type: typeof NAVIGATE_MESSAGE; url: string };

type MessageTarget = Pick<ServiceWorkerContainer, 'addEventListener' | 'removeEventListener'>;

/**
 * Calls listener with every push the service worker forwarded to this page instead of a notification.
 * A message outside the contract is dropped. Returns the unsubscribe function.
 */
export function onPushMessage(listener: (payload: PushPayload) => void, container: MessageTarget | undefined = serviceWorkerContainer()): () => void {
  if (container === undefined || typeof container.addEventListener !== 'function') {
    return () => undefined;
  }
  const handler = (event: Event) => {
    const data = (event as MessageEvent).data as unknown;
    if (typeof data !== 'object' || data === null || !('type' in data) || data.type !== PUSH_MESSAGE || !('payload' in data)) {
      return;
    }
    const payload = parsePushPayload(data.payload);
    if (payload !== null) {
      listener(payload);
    }
  };
  container.addEventListener('message', handler);
  return () => container.removeEventListener('message', handler);
}

/**
 * Calls listener with the url of every navigate message the service worker sent this page after a
 * notification tap (tech.md §10 v12, T15): the page moves through its own router, no reload. A
 * message outside the contract is dropped. Returns the unsubscribe function.
 */
export function onNavigateMessage(listener: (url: string) => void, container: MessageTarget | undefined = serviceWorkerContainer()): () => void {
  if (container === undefined || typeof container.addEventListener !== 'function') {
    return () => undefined;
  }
  const handler = (event: Event) => {
    const data = (event as MessageEvent).data as unknown;
    if (typeof data !== 'object' || data === null || !('type' in data) || data.type !== NAVIGATE_MESSAGE || !('url' in data) || typeof data.url !== 'string') {
      return;
    }
    listener(data.url);
  };
  container.addEventListener('message', handler);
  return () => container.removeEventListener('message', handler);
}

type NotificationLike = { data: unknown; close: () => void };
type RegistrationSource = { getRegistration: (scope: string) => Promise<{ getNotifications?: () => Promise<NotificationLike[]> } | undefined> };

/**
 * Closes the shown notifications of this app whose data matches shouldClose, for example tasks another
 * master already confirmed. Resolves the number closed; 0 where notifications cannot be listed.
 */
export async function closeNotifications(
  shouldClose: (data: PushData) => boolean,
  container: RegistrationSource | undefined = serviceWorkerContainer(),
): Promise<number> {
  if (container === undefined || typeof container.getRegistration !== 'function') {
    return 0;
  }
  try {
    const registration = await container.getRegistration('/');
    if (registration === undefined || typeof registration.getNotifications !== 'function') {
      return 0;
    }
    let closed = 0;
    for (const n of await registration.getNotifications()) {
      const data = parsePushData(n.data);
      if (data !== null && shouldClose(data)) {
        n.close();
        closed += 1;
      }
    }
    return closed;
  } catch {
    return 0;
  }
}

type VisibilitySource = { visibilityState?: string };

/** True while the page is on screen: only then a banner and a sound make sense. */
export function isPageVisible(doc: VisibilitySource | undefined = (globalThis as { document?: VisibilitySource }).document): boolean {
  return doc?.visibilityState === 'visible';
}
