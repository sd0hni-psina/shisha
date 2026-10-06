// Badging API is missing in Firefox and in Safari tabs, and on iOS it works only for the installed app.
// Both the page (Navigator) and the service worker (WorkerNavigator) go through this one guard.
export type BadgeTarget = {
  setAppBadge?: (contents?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

/**
 * Shows `count` on the app icon, or clears the badge when `count` is not positive.
 * Resolves false when the API is absent or the browser refuses: the badge only mirrors the task
 * counter, so a missing badge must never break the caller.
 */
export async function applyBadge(target: BadgeTarget | undefined, count: number): Promise<boolean> {
  if (target === undefined || typeof target.setAppBadge !== 'function') {
    return false;
  }
  const n = Number.isFinite(count) ? Math.floor(count) : 0;
  try {
    if (n > 0) {
      await target.setAppBadge(n);
    } else if (typeof target.clearAppBadge === 'function') {
      await target.clearAppBadge();
    } else {
      await target.setAppBadge(0);
    }
    return true;
  } catch {
    // NotAllowedError without notification permission, InvalidStateError outside an installed app.
    return false;
  }
}
