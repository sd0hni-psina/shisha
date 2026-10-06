import { isIos } from './standalone';

/** Which install instruction /install shows (tech.md §12 v4). */
export type InstallPlatform = 'ios-safari' | 'ios-other' | 'android' | 'desktop';

// Chrome, Firefox, Edge, Opera and Yandex on iOS, plus in-app browsers that cannot add to the home screen.
const IOS_NOT_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|GSA\/|Instagram|FBAN|FBAV|Telegram|WhatsApp/;

/** Picks the install instruction for a user agent; pure, so every branch is unit-tested. */
export function detectPlatform(userAgent: string, maxTouchPoints: number): InstallPlatform {
  if (isIos({ userAgent, maxTouchPoints })) {
    return IOS_NOT_SAFARI.test(userAgent) ? 'ios-other' : 'ios-safari';
  }
  if (/Android/.test(userAgent)) {
    return 'android';
  }
  return 'desktop';
}

/** The platform of this browser; a missing navigator counts as desktop. */
export function currentPlatform(): InstallPlatform {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return detectPlatform(nav?.userAgent ?? '', nav?.maxTouchPoints ?? 0);
}

// beforeinstallprompt is Chromium-only and missing from the DOM typings.
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function isPromptEvent(e: Event): e is InstallPromptEvent {
  return 'prompt' in e && typeof (e as { prompt?: unknown }).prompt === 'function';
}

/**
 * Keeps Chrome's install prompt for the install button. Call it once at startup: the event fires
 * shortly after load, before /install may be on screen.
 */
export function listenForInstallPrompt(target: EventTarget | undefined = typeof window === 'undefined' ? undefined : window): void {
  target?.addEventListener('beforeinstallprompt', (e) => {
    if (!isPromptEvent(e)) {
      return;
    }
    // Without this Chrome shows its own mini-infobar, which the install screen replaces.
    e.preventDefault();
    deferred = e;
    notify();
  });
  target?.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

export function canPromptInstall(): boolean {
  return deferred !== null;
}

export function onInstallPromptChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shows Chrome's install dialog; a prompt can be used once, so it is dropped afterwards. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = deferred;
  if (event === null) {
    return 'unavailable';
  }
  deferred = null;
  notify();
  await event.prompt();
  return (await event.userChoice).outcome;
}
