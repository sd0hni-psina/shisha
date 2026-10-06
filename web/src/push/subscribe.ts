import { serviceWorkerContainer } from './container';

/** The browser cannot subscribe here: no service worker, no registration or no PushManager. */
export class PushUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PushUnsupportedError';
  }
}

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** Decodes the base64url VAPID public key served by GET /push/vapid-key. */
function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  if (!BASE64URL.test(value)) {
    throw new Error('push: VAPID public key is not base64url');
  }
  const base64 = value.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sameKey(stored: ArrayBuffer | null | undefined, key: Uint8Array): boolean {
  if (stored === null || stored === undefined || stored.byteLength !== key.length) {
    return false;
  }
  const bytes = new Uint8Array(stored);
  return bytes.every((byte, i) => byte === key[i]);
}

// Returns null instead of throwing where push is missing: an iOS tab has a service worker but no PushManager.
async function pushRegistration(needActive: boolean): Promise<ServiceWorkerRegistration | null> {
  const container = serviceWorkerContainer();
  if (container === undefined || typeof container.getRegistration !== 'function') {
    return null;
  }
  // getRegistration, not ready: ready never settles when nothing is registered, as in the dev server.
  const registration = await container.getRegistration('/');
  if (registration === undefined || !registration.pushManager) {
    return null;
  }
  // subscribe() fails on a registration whose worker is still installing; reading does not.
  return registration.active || !needActive ? registration : container.ready;
}

/**
 * Subscribes this browser to Web Push with the server VAPID key and returns the subscription for
 * POST /push/subscriptions. A subscription made with the same key is reused; one made with another
 * key is dropped first, since the push service rejects a second key for the same registration.
 */
export async function subscribePush(vapidPublicKey: string): Promise<PushSubscriptionJSON> {
  const key = base64UrlToBytes(vapidPublicKey);
  const registration = await pushRegistration(true);
  if (registration === null) {
    throw new PushUnsupportedError('push: no service worker registration with PushManager');
  }
  const existing = await registration.pushManager.getSubscription();
  if (existing !== null) {
    if (sameKey(existing.options.applicationServerKey, key)) {
      return existing.toJSON();
    }
    await existing.unsubscribe();
  }
  // userVisibleOnly is mandatory in Chrome and Safari: every push must show a notification.
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return subscription.toJSON();
}

/** The current subscription of this browser, or null when there is none or push is unsupported. */
export async function currentSubscription(): Promise<PushSubscriptionJSON | null> {
  const registration = await pushRegistration(false);
  if (registration === null) {
    return null;
  }
  const subscription = await registration.pushManager.getSubscription();
  return subscription === null ? null : subscription.toJSON();
}
