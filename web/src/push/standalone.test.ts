import { afterEach, describe, expect, it, vi } from 'vitest';

import { isIos, isStandalone } from './standalone';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_MODE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

function stubMatchMedia(standalone: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(display-mode: standalone)' && standalone,
    media: query,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isStandalone', () => {
  it('is true when display-mode is standalone', () => {
    stubMatchMedia(true);
    vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME });
    expect(isStandalone()).toBe(true);
  });

  it('is true for an iOS home screen app that reports navigator.standalone', () => {
    stubMatchMedia(false);
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, standalone: true });
    expect(isStandalone()).toBe(true);
  });

  it('is false in a browser tab', () => {
    stubMatchMedia(false);
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, standalone: false });
    expect(isStandalone()).toBe(false);
  });

  it('is false and does not throw without matchMedia and navigator', () => {
    vi.stubGlobal('matchMedia', undefined);
    vi.stubGlobal('navigator', undefined);
    expect(isStandalone()).toBe(false);
  });

  it('is false when matchMedia throws', () => {
    vi.stubGlobal('matchMedia', () => {
      throw new Error('blocked');
    });
    vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME });
    expect(isStandalone()).toBe(false);
  });
});

describe('isIos', () => {
  it('detects an iPhone', () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE_SAFARI, maxTouchPoints: 5 });
    expect(isIos()).toBe(true);
  });

  it('detects an iPad that asks for the desktop site', () => {
    vi.stubGlobal('navigator', { userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 5 });
    expect(isIos()).toBe(true);
  });

  it('does not mistake a Mac for an iPad', () => {
    vi.stubGlobal('navigator', { userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 0 });
    expect(isIos()).toBe(false);
  });

  it('does not mistake Android for iOS', () => {
    vi.stubGlobal('navigator', { userAgent: ANDROID_CHROME, maxTouchPoints: 5 });
    expect(isIos()).toBe(false);
  });

  it('is false and does not throw without navigator', () => {
    vi.stubGlobal('navigator', undefined);
    expect(isIos()).toBe(false);
  });
});
