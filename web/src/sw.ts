/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

import { ru } from './i18n/ru';
import { isNotificationAction, runNotificationAction } from './push/action';
import { applyBadge } from './push/badge';
import { REFRESH_LOCK, withLock } from './push/lock';
import { NAVIGATE_MESSAGE, PUSH_MESSAGE, type NavigateMessage, type PushMessage } from './push/notifications';
import { parsePushData, parsePushPayload, resolveDeepLink, type PushAction, type PushPayload } from './push/payload';
import { recordReceipt } from './push/receipt';
import { handleSubscriptionChange } from './push/subscriptionchange';
import { deviceNow } from './ws/clock';

declare let self: ServiceWorkerGlobalScope;

const ICON = '/icons/icon-192.png';
const BADGE = '/icons/badge-96.png';

// A new build takes control at once (tech.md §12); the page then shows "Доступна новая версия"
// and reloads on the master's tap.
self.addEventListener('install', () => {
  void self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Precache holds the shell, fonts, icons and sound only (vite.config.ts globPatterns).
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Every navigation gets the precached shell, so the app and its entry screen open without network.
// /api and /healthz have no route on purpose: they stay network-only. A hall state served from a cache
// would show the master hookahs that no longer exist (CLAUDE.md §7).
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/healthz/] }));

// NotificationOptions in the TS lib lacks the two fields tech.md §10 relies on.
type ShowOptions = NotificationOptions & { renotify?: boolean; actions?: PushAction[] };

function maxActions(): number {
  const api = (self as { Notification?: { maxActions?: number } }).Notification;
  return typeof api?.maxActions === 'number' ? api.maxActions : 0;
}

async function refreshBadge(): Promise<void> {
  const open = await self.registration.getNotifications();
  await applyBadge(self.navigator, open.length);
}

function readJson(data: PushMessageData | null): unknown {
  try {
    return data?.json();
  } catch {
    return null;
  }
}

/** Windows of the app the master looks at right now. */
async function visibleWindows(): Promise<WindowClient[]> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return windows.filter((c) => c.visibilityState === 'visible');
}

async function showTask(payload: PushPayload): Promise<void> {
  const visible = await visibleWindows();
  const options: ShowOptions = {
    body: payload.body,
    // One notification per event: a repeat replaces the previous one instead of stacking (CLAUDE.md §7).
    tag: payload.tag,
    renotify: true,
    data: payload.data,
    icon: ICON,
    badge: BADGE,
    silent: visible.length > 0,
  };
  // iOS has no notification buttons; Android shows them as an extra path, never the only one.
  if (payload.actions !== undefined && maxActions() > 0) {
    options.actions = payload.actions;
  }
  // Safari revokes a subscription after pushes that show nothing, and Chrome shows its own notice instead,
  // so the notification is always shown. With the app on screen it closes at once and the page raises its
  // banner and sound: no duplicate (tech.md §10 v7).
  await self.registration.showNotification(payload.title, options);
  if (visible.length === 0) {
    return;
  }
  for (const n of await self.registration.getNotifications({ tag: payload.tag })) {
    n.close();
  }
  const message: PushMessage = { type: PUSH_MESSAGE, payload };
  for (const c of visible) {
    c.postMessage(message);
  }
}

async function showPush(data: PushMessageData | null): Promise<void> {
  const payload = parsePushPayload(readJson(data));
  if (payload === null) {
    // Chrome and Safari demand a visible notification for every push; the task list stays the truth.
    await self.registration.showNotification(ru.pwa.push.fallbackTitle, {
      body: ru.pwa.push.fallbackBody,
      icon: ICON,
      badge: BADGE,
      tag: 'push-fallback',
    });
  } else {
    await showTask(payload);
  }
  // The profile shows when this device last got a push next to when the server sent one.
  await recordReceipt(deviceNow(), self.caches);
  await refreshBadge();
}

self.addEventListener('push', (event) => {
  event.waitUntil(showPush(event.data));
});

function deepLinkOf(data: unknown): string {
  if (typeof data === 'object' && data !== null && 'deep_link' in data && typeof data.deep_link === 'string') {
    return data.deep_link;
  }
  return '/';
}

async function openApp(url: string): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const existing = windows.find((c) => new URL(c.url).origin === self.location.origin);
  if (existing !== undefined) {
    // tech.md §10 v12 (T15): the page moves through its own router, so a tap on a notification does
    // not reload the document and throw away the in-memory access token (T14 forgives the cookie,
    // but it still costs a round trip and a spinner the master would rather not see). A failed
    // focus() afterward is cosmetic, not a reason to also fall through to navigate() below: that
    // path is for when postMessage itself has nothing listening, not for a refused focus.
    let messaged = false;
    try {
      const message: NavigateMessage = { type: NAVIGATE_MESSAGE, url };
      existing.postMessage(message);
      messaged = true;
    } catch {
      // An uncontrolled window has no listener for this message.
    }
    if (messaged) {
      await existing.focus().catch(() => undefined);
      return;
    }
    try {
      // navigate() needs no user activation, while focus() below may still be refused.
      const target = await existing.navigate(url);
      if (target !== null) {
        await target.focus().catch(() => undefined);
        return;
      }
    } catch {
      // An uncontrolled window refuses navigate() too; a fresh window still opens the right screen.
    }
  }
  await self.clients.openWindow(url);
}

/** «Беру» or «Выполнено» from an Android notification; when the request fails, the app opens instead. */
async function act(action: 'claim' | 'confirm', eventId: string, url: string): Promise<void> {
  const done = await runNotificationAction({ fetch: (input, init) => fetch(input, init), lock: (fn) => withLock(REFRESH_LOCK, fn) }, action, eventId);
  if (!done) {
    await openApp(url);
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = resolveDeepLink(deepLinkOf(event.notification.data), self.location.origin);
  const data = parsePushData(event.notification.data);
  // event.action is empty for a tap on the body, and always on iOS, which has no buttons.
  const action: unknown = event.action;
  if (isNotificationAction(action) && data !== null) {
    event.waitUntil(act(action, data.event_id, url).then(refreshBadge));
    return;
  }
  event.waitUntil(openApp(url).then(refreshBadge));
});

self.addEventListener('notificationclose', (event) => {
  event.waitUntil(refreshBadge());
});

// tech.md §10 v12, T11: the browser revoked the subscription on its own; replace it before the next
// push is lost, instead of waiting for the page to notice on its next foreground return.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    handleSubscriptionChange(
      { fetch: (input, init) => fetch(input, init), lock: (fn) => withLock(REFRESH_LOCK, fn) },
      { oldSubscription: event.oldSubscription, newSubscription: event.newSubscription },
      self.registration.pushManager,
    ),
  );
});
