import { isIos, isStandalone } from './standalone';

export type PushSupport = {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  standalone: boolean;
};

export type PermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export type PermissionRequestResult = PermissionState | 'needs_install';

type NotificationApi = {
  permission?: unknown;
  requestPermission?: () => Promise<unknown> | undefined;
};

// Notification is absent in iOS Safari tabs and in some embedded browsers, so it is read off
// globalThis instead of being referenced directly.
function notificationApi(): NotificationApi | undefined {
  const api = (globalThis as { Notification?: NotificationApi }).Notification;
  return api === undefined || api === null ? undefined : api;
}

function normalize(value: unknown): PermissionState | null {
  return value === 'granted' || value === 'denied' || value === 'default' ? value : null;
}

/** Which parts of Web Push this browser exposes right now. */
export function pushSupport(): PushSupport {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as { serviceWorker?: unknown });
  const pushManager = (globalThis as { PushManager?: unknown }).PushManager;
  return {
    serviceWorker: nav !== undefined && nav.serviceWorker !== undefined && nav.serviceWorker !== null,
    pushManager: typeof pushManager === 'function',
    notification: notificationApi() !== undefined,
    standalone: isStandalone(),
  };
}

/** Notification permission, or 'unsupported' when the browser has no Notification API. */
export function permissionState(): PermissionState {
  const api = notificationApi();
  if (api === undefined) {
    return 'unsupported';
  }
  return normalize(api.permission) ?? 'default';
}

/**
 * Asks for notification permission. An iOS tab gets 'needs_install' without a prompt: iOS offers
 * push only to an app installed on the home screen (tech.md §10), and a prompt there would never show,
 * so the caller leads the master to /install instead.
 */
export async function requestPermission(): Promise<PermissionRequestResult> {
  if (isIos() && !isStandalone()) {
    return 'needs_install';
  }
  const api = notificationApi();
  if (api === undefined || typeof api.requestPermission !== 'function') {
    return 'unsupported';
  }
  const current = normalize(api.permission);
  // A settled answer never shows the prompt again; only the browser settings can change it.
  if (current === 'granted' || current === 'denied') {
    return current;
  }
  try {
    return normalize(await api.requestPermission()) ?? permissionState();
  } catch {
    // Safari rejects a prompt outside a user gesture; the permission stays as it was.
    return permissionState();
  }
}
