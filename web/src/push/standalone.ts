// Installed or not decides whether push is possible at all on iOS (tech.md §10), so every check here
// tolerates a missing API instead of throwing: the install screen must render in any browser.

export type NavigatorLike = {
  userAgent?: string;
  maxTouchPoints?: number;
  // Safari-only flag, set by iOS for an app launched from the home screen.
  standalone?: boolean;
};

function currentNavigator(): NavigatorLike | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator);
}

function matchesMedia(query: string): boolean {
  if (typeof globalThis.matchMedia !== 'function') {
    return false;
  }
  try {
    return globalThis.matchMedia(query).matches;
  } catch {
    return false;
  }
}

/** True when the app runs from the home screen, not in a browser tab. */
export function isStandalone(): boolean {
  if (matchesMedia('(display-mode: standalone)')) {
    return true;
  }
  return currentNavigator()?.standalone === true;
}

/** True on iPhone and iPad, including iPadOS that reports itself as a Mac. */
export function isIos(nav: NavigatorLike | undefined = currentNavigator()): boolean {
  const ua = nav?.userAgent ?? '';
  if (/iPhone|iPad|iPod/.test(ua)) {
    return true;
  }
  // iPadOS 13+ sends the desktop Safari user agent; only the touch screen tells it from a Mac.
  return ua.includes('Macintosh') && (nav?.maxTouchPoints ?? 0) > 1;
}
