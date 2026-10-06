import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RegistrationModule = typeof import('./registration');

const THIRTY_MINUTES = 30 * 60 * 1000;

// Module state (the registration, the pending update) must not leak between cases.
async function load(): Promise<RegistrationModule> {
  vi.resetModules();
  return import('./registration');
}

function fakeContainer(options: { controlled: boolean }) {
  const registration = { update: vi.fn(() => Promise.resolve()) };
  const container = Object.assign(new EventTarget(), {
    controller: options.controlled ? {} : null,
    register: vi.fn(() => Promise.resolve(registration)),
  });
  return { container, registration };
}

function fakeDocument(visibilityState: 'visible' | 'hidden') {
  return Object.assign(new EventTarget(), { visibilityState });
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('PROD', true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('registerServiceWorker', () => {
  it('does nothing outside the production build, where no sw.js exists', async () => {
    vi.stubEnv('PROD', false);
    const { container } = fakeContainer({ controlled: false });
    vi.stubGlobal('navigator', { serviceWorker: container });
    const { registerServiceWorker } = await load();
    await expect(registerServiceWorker({ onUpdateReady: vi.fn() })).resolves.toBe(false);
    expect(container.register).not.toHaveBeenCalled();
  });

  it('reports false and does not throw without service worker support', async () => {
    vi.stubGlobal('navigator', {});
    const { registerServiceWorker } = await load();
    await expect(registerServiceWorker({ onUpdateReady: vi.fn() })).resolves.toBe(false);
    vi.stubGlobal('navigator', undefined);
    const again = await load();
    await expect(again.registerServiceWorker({ onUpdateReady: vi.fn() })).resolves.toBe(false);
  });

  it('registers /sw.js for the whole origin and bypasses the HTTP cache for it', async () => {
    const { container } = fakeContainer({ controlled: false });
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', fakeDocument('visible'));
    const { registerServiceWorker } = await load();
    await expect(registerServiceWorker({ onUpdateReady: vi.fn() })).resolves.toBe(true);
    expect(container.register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
  });

  it('does not offer an update when the first install takes control of the page', async () => {
    const { container } = fakeContainer({ controlled: false });
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', fakeDocument('visible'));
    const { registerServiceWorker } = await load();
    const onUpdateReady = vi.fn();
    await registerServiceWorker({ onUpdateReady });

    container.dispatchEvent(new Event('controllerchange'));
    expect(onUpdateReady).not.toHaveBeenCalled();

    container.dispatchEvent(new Event('controllerchange'));
    expect(onUpdateReady).toHaveBeenCalledOnce();
  });

  it('offers an update when a new worker replaces the one that controlled the page', async () => {
    const { container } = fakeContainer({ controlled: true });
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', fakeDocument('visible'));
    const { registerServiceWorker } = await load();
    const onUpdateReady = vi.fn();
    await registerServiceWorker({ onUpdateReady });

    container.dispatchEvent(new Event('controllerchange'));
    expect(onUpdateReady).toHaveBeenCalledOnce();
  });
});

describe('checkForUpdate', () => {
  it('does not throw before registration', async () => {
    const { checkForUpdate } = await load();
    await expect(checkForUpdate()).resolves.toBeUndefined();
  });

  it('asks the browser to fetch sw.js again', async () => {
    const { container, registration } = fakeContainer({ controlled: true });
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', fakeDocument('visible'));
    const { registerServiceWorker, checkForUpdate } = await load();
    await registerServiceWorker({ onUpdateReady: vi.fn() });
    await checkForUpdate();
    expect(registration.update).toHaveBeenCalledOnce();
  });

  it('survives a failed check while offline', async () => {
    const { container, registration } = fakeContainer({ controlled: true });
    registration.update.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', fakeDocument('visible'));
    const { registerServiceWorker, checkForUpdate } = await load();
    await registerServiceWorker({ onUpdateReady: vi.fn() });
    await expect(checkForUpdate()).resolves.toBeUndefined();
  });

  it('checks when the app returns from the background, because iOS rarely checks by itself', async () => {
    const { container, registration } = fakeContainer({ controlled: true });
    const doc = fakeDocument('hidden');
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', doc);
    const { registerServiceWorker } = await load();
    await registerServiceWorker({ onUpdateReady: vi.fn() });

    doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(registration.update).not.toHaveBeenCalled();

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(registration.update).toHaveBeenCalledOnce();
  });

  it('checks every 30 minutes while the app stays open', async () => {
    const { container, registration } = fakeContainer({ controlled: true });
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', fakeDocument('visible'));
    const { registerServiceWorker } = await load();
    await registerServiceWorker({ onUpdateReady: vi.fn() });

    vi.advanceTimersByTime(THIRTY_MINUTES - 1);
    expect(registration.update).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(registration.update).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(THIRTY_MINUTES);
    expect(registration.update).toHaveBeenCalledTimes(2);
  });

  it('offers a postponed update again on the next check instead of fetching sw.js', async () => {
    const { container, registration } = fakeContainer({ controlled: true });
    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('document', fakeDocument('visible'));
    const { registerServiceWorker, checkForUpdate } = await load();
    const onUpdateReady = vi.fn();
    await registerServiceWorker({ onUpdateReady });
    container.dispatchEvent(new Event('controllerchange'));
    expect(onUpdateReady).toHaveBeenCalledOnce();

    await checkForUpdate();
    expect(onUpdateReady).toHaveBeenCalledTimes(2);
    expect(registration.update).not.toHaveBeenCalled();
  });
});

describe('applyUpdate', () => {
  it('reloads the page so it runs the build the new worker serves', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    const { applyUpdate } = await load();
    applyUpdate();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not throw without location', async () => {
    vi.stubGlobal('location', undefined);
    const { applyUpdate } = await load();
    expect(() => applyUpdate()).not.toThrow();
  });
});

describe('setBadge and clearBadge', () => {
  it('go through the Badging API when it exists', async () => {
    const nav = { setAppBadge: vi.fn(() => Promise.resolve()), clearAppBadge: vi.fn(() => Promise.resolve()) };
    vi.stubGlobal('navigator', nav);
    const { setBadge, clearBadge } = await load();
    await expect(setBadge(4)).resolves.toBe(true);
    expect(nav.setAppBadge).toHaveBeenCalledWith(4);
    await expect(clearBadge()).resolves.toBe(true);
    expect(nav.clearAppBadge).toHaveBeenCalledOnce();
  });

  it('report false and do not throw without the Badging API', async () => {
    vi.stubGlobal('navigator', {});
    const { setBadge, clearBadge } = await load();
    await expect(setBadge(4)).resolves.toBe(false);
    await expect(clearBadge()).resolves.toBe(false);
    vi.stubGlobal('navigator', undefined);
    await expect(setBadge(4)).resolves.toBe(false);
  });
});
