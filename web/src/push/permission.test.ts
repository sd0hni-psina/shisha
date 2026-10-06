import { afterEach, describe, expect, it, vi } from 'vitest';

import { permissionState, pushSupport, requestPermission } from './permission';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

type Permission = 'granted' | 'denied' | 'default';

function stubDisplayMode(standalone: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' && standalone }));
}

function stubNotification(permission: Permission, answer: Promise<Permission> = Promise.resolve('granted')) {
  const requestPermission = vi.fn(() => answer);
  vi.stubGlobal('Notification', { permission, requestPermission });
  return requestPermission;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pushSupport', () => {
  it('reports every API as missing without throwing in a bare environment', () => {
    vi.stubGlobal('navigator', undefined);
    vi.stubGlobal('matchMedia', undefined);
    vi.stubGlobal('Notification', undefined);
    vi.stubGlobal('PushManager', undefined);
    expect(pushSupport()).toEqual({ serviceWorker: false, pushManager: false, notification: false, standalone: false });
  });

  it('reports what an installed app with push exposes', () => {
    vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME, serviceWorker: {} });
    vi.stubGlobal('PushManager', function PushManager() {});
    stubNotification('default');
    stubDisplayMode(true);
    expect(pushSupport()).toEqual({ serviceWorker: true, pushManager: true, notification: true, standalone: true });
  });

  it('reports an iOS Safari tab as having no push, which is what iOS exposes there', () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, serviceWorker: {}, standalone: false });
    vi.stubGlobal('PushManager', undefined);
    vi.stubGlobal('Notification', undefined);
    stubDisplayMode(false);
    expect(pushSupport()).toEqual({ serviceWorker: true, pushManager: false, notification: false, standalone: false });
  });
});

describe('permissionState', () => {
  it('is unsupported without the Notification API', () => {
    vi.stubGlobal('Notification', undefined);
    expect(permissionState()).toBe('unsupported');
  });

  it.each(['granted', 'denied', 'default'] as const)('passes %s through', (permission) => {
    stubNotification(permission);
    expect(permissionState()).toBe(permission);
  });
});

describe('requestPermission', () => {
  it('asks an iOS tab to install first and never calls the system prompt, which iOS would not show', async () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: false });
    stubDisplayMode(false);
    const prompt = stubNotification('default');
    await expect(requestPermission()).resolves.toBe('needs_install');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('asks an iOS tab to install even when Notification is missing there', async () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, maxTouchPoints: 5 });
    stubDisplayMode(false);
    vi.stubGlobal('Notification', undefined);
    await expect(requestPermission()).resolves.toBe('needs_install');
  });

  it('calls the system prompt in an installed iOS app', async () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: true });
    stubDisplayMode(true);
    const prompt = stubNotification('default', Promise.resolve('granted'));
    await expect(requestPermission()).resolves.toBe('granted');
    expect(prompt).toHaveBeenCalledOnce();
  });

  it('calls the system prompt in an Android tab, where push works without install', async () => {
    vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME, maxTouchPoints: 5 });
    stubDisplayMode(false);
    const prompt = stubNotification('default', Promise.resolve('denied'));
    await expect(requestPermission()).resolves.toBe('denied');
    expect(prompt).toHaveBeenCalledOnce();
  });

  it('is unsupported in an installed iOS app older than 16.4, which has no Notification API', async () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: true });
    stubDisplayMode(true);
    vi.stubGlobal('Notification', undefined);
    await expect(requestPermission()).resolves.toBe('unsupported');
  });

  it('is unsupported and does not throw without navigator and Notification', async () => {
    vi.stubGlobal('navigator', undefined);
    vi.stubGlobal('matchMedia', undefined);
    vi.stubGlobal('Notification', undefined);
    await expect(requestPermission()).resolves.toBe('unsupported');
  });

  it.each(['granted', 'denied'] as const)('returns a settled %s answer without prompting again', async (permission) => {
    vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME });
    stubDisplayMode(true);
    const prompt = stubNotification(permission);
    await expect(requestPermission()).resolves.toBe(permission);
    expect(prompt).not.toHaveBeenCalled();
  });

  it('falls back to the current state when the prompt fails', async () => {
    vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME });
    stubDisplayMode(true);
    stubNotification('default', Promise.reject(new DOMException('no gesture', 'NotAllowedError')));
    await expect(requestPermission()).resolves.toBe('default');
  });
});
