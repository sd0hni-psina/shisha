import { describe, expect, it, vi } from 'vitest';

import pushFixture from '../../../contracts/fixtures/push.json';
import { closeNotifications, isPageVisible, NAVIGATE_MESSAGE, onNavigateMessage, onPushMessage, PUSH_MESSAGE } from './notifications';

const fx = pushFixture as { payload: { data: { event_id: string } }; payload_expire: { data: { event_id: string } } };

class FakeContainer extends EventTarget {
  send(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

describe('onPushMessage', () => {
  it('hands over pushes the service worker forwarded and drops anything else', () => {
    const container = new FakeContainer();
    const listener = vi.fn();
    const stop = onPushMessage(listener, container);
    container.send({ type: PUSH_MESSAGE, payload: fx.payload });
    container.send({ type: PUSH_MESSAGE, payload: { ...fx.payload, tag: 'other' } });
    container.send({ type: 'skip-waiting' });
    container.send('push');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(fx.payload);

    stop();
    container.send({ type: PUSH_MESSAGE, payload: fx.payload });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does nothing where service workers are missing', () => {
    expect(() => onPushMessage(vi.fn(), undefined)()).not.toThrow();
  });
});

// tech.md §10 v12, T15: the service worker asks an open window to route, instead of reloading it.
describe('onNavigateMessage', () => {
  it('hands over the url of a navigate message and drops anything else', () => {
    const container = new FakeContainer();
    const listener = vi.fn();
    const stop = onNavigateMessage(listener, container);
    container.send({ type: NAVIGATE_MESSAGE, url: '/hall/h1/object/o1' });
    container.send({ type: NAVIGATE_MESSAGE, url: 7 });
    container.send({ type: PUSH_MESSAGE, payload: fx.payload });
    container.send('navigate');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('/hall/h1/object/o1');

    stop();
    container.send({ type: NAVIGATE_MESSAGE, url: '/hall/h1' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does nothing where service workers are missing', () => {
    expect(() => onNavigateMessage(vi.fn(), undefined)()).not.toThrow();
  });
});

describe('closeNotifications', () => {
  it('closes the notifications the predicate picks and keeps the rest', async () => {
    const shown = [
      { data: fx.payload.data, close: vi.fn() },
      { data: fx.payload_expire.data, close: vi.fn() },
      { data: { not: 'ours' }, close: vi.fn() },
    ];
    const container = { getRegistration: () => Promise.resolve({ getNotifications: () => Promise.resolve(shown) }) };
    await expect(closeNotifications((d) => d.event_id === fx.payload.data.event_id, container)).resolves.toBe(1);
    expect(shown.map((n) => n.close.mock.calls.length)).toEqual([1, 0, 0]);
  });

  it('closes nothing where notifications cannot be listed', async () => {
    await expect(closeNotifications(() => true, undefined)).resolves.toBe(0);
    await expect(closeNotifications(() => true, { getRegistration: () => Promise.resolve(undefined) })).resolves.toBe(0);
    await expect(closeNotifications(() => true, { getRegistration: () => Promise.resolve({}) })).resolves.toBe(0);
    await expect(closeNotifications(() => true, { getRegistration: () => Promise.reject(new Error('x')) })).resolves.toBe(0);
  });
});

describe('isPageVisible', () => {
  it('is true only for a visible document', () => {
    expect(isPageVisible({ visibilityState: 'visible' })).toBe(true);
    expect(isPageVisible({ visibilityState: 'hidden' })).toBe(false);
    expect(isPageVisible(undefined)).toBe(false);
  });
});
