import { describe, expect, it, vi } from 'vitest';

import { canPromptInstall, detectPlatform, listenForInstallPrompt, promptInstall } from './install';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0',
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};

describe('detectPlatform', () => {
  it.each([
    ['Safari on iPhone', UA.iphoneSafari, 5, 'ios-safari'],
    ['Chrome on iPhone', UA.iphoneChrome, 5, 'ios-other'],
    ['an in-app browser on iPhone', UA.iphoneInstagram, 5, 'ios-other'],
    ['an iPad in desktop mode', UA.ipadDesktop, 5, 'ios-safari'],
    ['Chrome on Android', UA.androidChrome, 5, 'android'],
    ['Chrome on a Mac', UA.macChrome, 0, 'desktop'],
    ['Safari on a Mac', UA.ipadDesktop, 0, 'desktop'],
    ['an empty user agent', '', 0, 'desktop'],
  ])('%s', (_name, ua, touch, want) => {
    expect(detectPlatform(ua, touch)).toBe(want);
  });
});

describe('install prompt', () => {
  it('keeps the deferred prompt, shows it once and reports the choice', async () => {
    const target = new EventTarget();
    listenForInstallPrompt(target);
    expect(canPromptInstall()).toBe(false);

    const prompt = vi.fn(() => Promise.resolve());
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(canPromptInstall()).toBe(true);

    await expect(promptInstall()).resolves.toBe('accepted');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(canPromptInstall()).toBe(false);
    await expect(promptInstall()).resolves.toBe('unavailable');
  });
});
