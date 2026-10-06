import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

import { currentSubscription, PushUnsupportedError, subscribePush } from './subscribe';

// A 65-byte uncompressed P-256 point, the shape of a VAPID public key.
function keyBytes(seed: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(65);
  bytes[0] = 4;
  for (let i = 1; i < bytes.length; i += 1) {
    bytes[i] = (seed + i * 7) % 256;
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

type FakeSubscription = {
  options: { applicationServerKey: ArrayBuffer | null; userVisibleOnly: boolean };
  toJSON: () => PushSubscriptionJSON;
  unsubscribe: Mock<() => Promise<boolean>>;
};

function fakeSubscription(endpoint: string, key: Uint8Array<ArrayBuffer> | null): FakeSubscription {
  return {
    options: { applicationServerKey: key === null ? null : key.slice().buffer, userVisibleOnly: true },
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'p256dh', auth: 'auth' } }),
    unsubscribe: vi.fn(() => Promise.resolve(true)),
  };
}

function stubServiceWorker(options: { existing: FakeSubscription | null; fresh?: FakeSubscription; active?: boolean }) {
  const pushManager = {
    getSubscription: vi.fn(() => Promise.resolve(options.existing)),
    subscribe: vi.fn(() => Promise.resolve(options.fresh ?? fakeSubscription('https://push.example/fresh', null))),
  };
  const registration = { active: options.active === false ? null : {}, pushManager };
  const readyRegistration = { active: {}, pushManager };
  const container = {
    getRegistration: vi.fn(() => Promise.resolve(registration)),
    ready: Promise.resolve(readyRegistration),
  };
  vi.stubGlobal('navigator', { serviceWorker: container });
  return { pushManager, container };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('subscribePush', () => {
  const vapidKey = keyBytes(1);

  it('reuses the existing subscription made with the same VAPID key', async () => {
    const existing = fakeSubscription('https://push.example/existing', vapidKey);
    const { pushManager } = stubServiceWorker({ existing });
    const json = await subscribePush(toBase64Url(vapidKey));
    expect(json.endpoint).toBe('https://push.example/existing');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(existing.unsubscribe).not.toHaveBeenCalled();
  });

  it('unsubscribes a subscription made with another key before subscribing again', async () => {
    const existing = fakeSubscription('https://push.example/old', keyBytes(2));
    const fresh = fakeSubscription('https://push.example/new', vapidKey);
    const { pushManager } = stubServiceWorker({ existing, fresh });
    const order: string[] = [];
    existing.unsubscribe.mockImplementation(() => {
      order.push('unsubscribe');
      return Promise.resolve(true);
    });
    pushManager.subscribe.mockImplementation(() => {
      order.push('subscribe');
      return Promise.resolve(fresh);
    });

    const json = await subscribePush(toBase64Url(vapidKey));

    expect(json.endpoint).toBe('https://push.example/new');
    expect(order).toEqual(['unsubscribe', 'subscribe']);
  });

  it('treats a subscription without a stored key as foreign', async () => {
    const existing = fakeSubscription('https://push.example/old', null);
    const { pushManager } = stubServiceWorker({ existing });
    await subscribePush(toBase64Url(vapidKey));
    expect(existing.unsubscribe).toHaveBeenCalledOnce();
    expect(pushManager.subscribe).toHaveBeenCalledOnce();
  });

  it('subscribes with userVisibleOnly and the decoded key when there is no subscription', async () => {
    const { pushManager } = stubServiceWorker({ existing: null });
    await subscribePush(toBase64Url(vapidKey));
    expect(pushManager.subscribe).toHaveBeenCalledOnce();
    const [options] = pushManager.subscribe.mock.calls[0] as unknown as [PushSubscriptionOptionsInit];
    expect(options.userVisibleOnly).toBe(true);
    expect(Array.from(options.applicationServerKey as Uint8Array)).toEqual(Array.from(vapidKey));
  });

  it('accepts a padded base64url key', async () => {
    const { pushManager } = stubServiceWorker({ existing: null });
    const padded = toBase64Url(vapidKey) + '='.repeat((4 - (toBase64Url(vapidKey).length % 4)) % 4);
    await subscribePush(padded);
    const [options] = pushManager.subscribe.mock.calls[0] as unknown as [PushSubscriptionOptionsInit];
    expect(Array.from(options.applicationServerKey as Uint8Array)).toEqual(Array.from(vapidKey));
  });

  it('waits for an active worker when the registration is still installing', async () => {
    const { pushManager, container } = stubServiceWorker({ existing: null, active: false });
    await subscribePush(toBase64Url(vapidKey));
    expect(container.getRegistration).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledOnce();
  });

  it('rejects a key that is not base64url before touching the push service', async () => {
    const { pushManager } = stubServiceWorker({ existing: null });
    await expect(subscribePush('not a key!')).rejects.toThrow();
    await expect(subscribePush('')).rejects.toThrow();
    expect(pushManager.getSubscription).not.toHaveBeenCalled();
  });

  it('rejects with PushUnsupportedError without navigator.serviceWorker', async () => {
    vi.stubGlobal('navigator', {});
    await expect(subscribePush(toBase64Url(vapidKey))).rejects.toBeInstanceOf(PushUnsupportedError);
  });

  it('rejects with PushUnsupportedError when no service worker is registered, as in dev', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: () => Promise.resolve(undefined) } });
    await expect(subscribePush(toBase64Url(vapidKey))).rejects.toBeInstanceOf(PushUnsupportedError);
  });

  it('rejects with PushUnsupportedError when the registration has no PushManager, as in an iOS tab', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: () => Promise.resolve({ active: {} }) } });
    await expect(subscribePush(toBase64Url(vapidKey))).rejects.toBeInstanceOf(PushUnsupportedError);
  });
});

describe('currentSubscription', () => {
  it('returns the subscription as JSON', async () => {
    stubServiceWorker({ existing: fakeSubscription('https://push.example/existing', keyBytes(1)) });
    await expect(currentSubscription()).resolves.toMatchObject({ endpoint: 'https://push.example/existing' });
  });

  it('returns null when the browser holds no subscription', async () => {
    stubServiceWorker({ existing: null });
    await expect(currentSubscription()).resolves.toBeNull();
  });

  it('returns null and does not throw when the APIs are missing', async () => {
    vi.stubGlobal('navigator', undefined);
    await expect(currentSubscription()).resolves.toBeNull();
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: () => Promise.resolve({ active: {} }) } });
    await expect(currentSubscription()).resolves.toBeNull();
  });
});
