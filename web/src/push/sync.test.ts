import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { enablePush, RESUBSCRIBE_INTERVAL_MS, watchPushOnForeground } from './sync';

const subscribePush = vi.hoisted(() => vi.fn<(key: string) => Promise<PushSubscriptionJSON>>());
vi.mock('./subscribe', async (importOriginal) => ({ ...(await importOriginal<object>()), subscribePush }));

const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

type Permission = 'granted' | 'denied' | 'default';

let order: string[] = [];

type BrowserStub = { standalone?: boolean; permission?: Permission; answer?: Permission; push?: boolean };

function stubBrowser({ standalone = true, permission = 'default', answer = 'granted', push = true }: BrowserStub = {}) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' && standalone }));
  vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME, serviceWorker: {} });
  vi.stubGlobal('PushManager', push ? function PushManager() {} : undefined);
  const requestPermission = vi.fn(() => {
    order.push('prompt');
    return Promise.resolve(answer);
  });
  vi.stubGlobal('Notification', { permission, requestPermission });
  return requestPermission;
}

const subscription: PushSubscriptionJSON = { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'BKey', auth: 'secret' } };

function deps(key = 'BPublicKey') {
  return {
    vapidKey: vi.fn(() => {
      order.push('vapid');
      return Promise.resolve(key);
    }),
    save: vi.fn(() => Promise.resolve()),
  };
}

beforeEach(() => {
  order = [];
  subscribePush.mockResolvedValue(subscription);
});
afterEach(() => {
  vi.unstubAllGlobals();
  subscribePush.mockReset();
});

describe('enablePush', () => {
  it('asks first, while the tap still counts as a gesture, then subscribes and stores the subscription', async () => {
    stubBrowser();
    const d = deps();
    await expect(enablePush(d, { prompt: true })).resolves.toBe('subscribed');
    expect(order).toEqual(['prompt', 'vapid']);
    expect(subscribePush).toHaveBeenCalledWith('BPublicKey');
    expect(d.save).toHaveBeenCalledWith({ endpoint: subscription.endpoint, keys: { p256dh: 'BKey', auth: 'secret' }, standalone: true });
  });

  it('renews an allowed subscription for a new session without asking', async () => {
    const ask = stubBrowser({ permission: 'granted' });
    const d = deps();
    await expect(enablePush(d, { prompt: false })).resolves.toBe('subscribed');
    expect(ask).not.toHaveBeenCalled();
    expect(d.save).toHaveBeenCalledTimes(1);
  });

  it('never asks outside the installed app: iOS would show no prompt there', async () => {
    const ask = stubBrowser({ standalone: false });
    await expect(enablePush(deps(), { prompt: true })).resolves.toBe('needs_install');
    expect(ask).not.toHaveBeenCalled();
  });

  it('does not ask without prompt', async () => {
    const ask = stubBrowser();
    const d = deps();
    await expect(enablePush(d, { prompt: false })).resolves.toBe('default');
    expect(ask).not.toHaveBeenCalled();
    expect(d.save).not.toHaveBeenCalled();
  });

  it('reports a refusal and stores nothing', async () => {
    stubBrowser({ answer: 'denied' });
    const d = deps();
    await expect(enablePush(d, { prompt: true })).resolves.toBe('denied');
    expect(d.save).not.toHaveBeenCalled();
  });

  it('reports a browser without PushManager as unsupported', async () => {
    stubBrowser({ push: false });
    await expect(enablePush(deps(), { prompt: true })).resolves.toBe('unsupported');
  });

  it('stops when the server sends no real pushes', async () => {
    stubBrowser({ permission: 'granted' });
    const d = deps('');
    await expect(enablePush(d, { prompt: false })).resolves.toBe('no_vapid');
    expect(subscribePush).not.toHaveBeenCalled();
  });

  it('turns a failed save into an outcome instead of breaking the login', async () => {
    stubBrowser({ permission: 'granted' });
    const d = deps();
    d.save.mockRejectedValueOnce(new Error('offline'));
    await expect(enablePush(d, { prompt: false })).resolves.toBe('failed');
  });
});

// tech.md §10 v12, T11: a subscription can go quiet without the page ever hearing about it.
describe('watchPushOnForeground', () => {
  function fakeDocument() {
    let listener: () => void = () => undefined;
    return {
      visibilityState: 'visible',
      addEventListener: (_: 'visibilitychange', l: () => void) => {
        listener = l;
      },
      removeEventListener: () => undefined,
      fire: () => listener(),
    };
  }

  it('renews without asking on the first foreground return, then not again inside the interval', async () => {
    stubBrowser({ permission: 'granted' });
    const d = deps();
    let now = 0;
    const doc = fakeDocument();
    watchPushOnForeground(d, doc, () => now);

    doc.fire();
    await vi.waitFor(() => expect(d.save).toHaveBeenCalledTimes(1));

    now += RESUBSCRIBE_INTERVAL_MS - 1;
    doc.fire();
    expect(d.save).toHaveBeenCalledTimes(1);
  });

  it('renews again once the interval has passed', async () => {
    stubBrowser({ permission: 'granted' });
    const d = deps();
    let now = 0;
    const doc = fakeDocument();
    watchPushOnForeground(d, doc, () => now);

    doc.fire();
    await vi.waitFor(() => expect(d.save).toHaveBeenCalledTimes(1));
    now += RESUBSCRIBE_INTERVAL_MS;
    doc.fire();
    await vi.waitFor(() => expect(d.save).toHaveBeenCalledTimes(2));
  });

  it('ignores a visibility change to hidden', async () => {
    stubBrowser({ permission: 'granted' });
    const d = deps();
    const doc = fakeDocument();
    doc.visibilityState = 'hidden';
    watchPushOnForeground(d, doc, () => 0);

    doc.fire();
    await Promise.resolve();
    expect(d.save).not.toHaveBeenCalled();
  });

  it('stops watching once told to', () => {
    stubBrowser({ permission: 'granted' });
    const d = deps();
    const doc = fakeDocument();
    const removeEventListener = vi.fn();
    const stop = watchPushOnForeground(d, { ...doc, removeEventListener }, () => 0);
    stop();
    expect(removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });
});
