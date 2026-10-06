/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

import { ru } from './i18n/ru';
import { applyBadge } from './push/badge';
import { parsePushPayload, resolveDeepLink, type PushAction } from './push/payload';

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
    const options: ShowOptions = {
      body: payload.body,
      // One notification per event: a repeat replaces the previous one instead of stacking (CLAUDE.md §7).
      tag: payload.tag,
      renotify: true,
      data: payload.data,
      icon: ICON,
      badge: BADGE,
    };
    // iOS has no notification buttons; Android shows them as an extra path, never the only one.
    if (payload.actions !== undefined && maxActions() > 0) {
      options.actions = payload.actions;
    }
    await self.registration.showNotification(payload.title, options);
  }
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
    let target: WindowClient | null = null;
    try {
      // navigate() first: it needs no user activation, while focus() may be refused.
      target = await existing.navigate(url);
    } catch {
      // An uncontrolled window refuses navigate(); a fresh window still opens the right screen.
    }
    if (target !== null) {
      await target.focus().catch(() => undefined);
      return;
    }
  }
  await self.clients.openWindow(url);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // The Android buttons "Беру" and "Выполнено" open the object like a tap on the body until slice 4
  // gives them their own requests; the master confirms in the app with one tap.
  const url = resolveDeepLink(deepLinkOf(event.notification.data), self.location.origin);
  event.waitUntil(openApp(url).then(refreshBadge));
});

self.addEventListener('notificationclose', (event) => {
  event.waitUntil(refreshBadge());
});
