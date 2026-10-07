// Web Locks serialize the token refresh of the page and the service worker (tech.md §10 v7): the server
// rotates the refresh cookie, and two refreshes with the same cookie would end the session of the open
// tab. The API exists in pages and in workers, but not in every browser.

/** The slice of LockManager this module uses. */
export type LockManagerLike = {
  request: (name: string, callback: () => Promise<unknown>) => Promise<unknown>;
};

/** Name of the lock every refresh of the access token holds. */
export const REFRESH_LOCK = 'hk-refresh';

function currentLocks(): LockManagerLike | undefined {
  const nav = (globalThis as { navigator?: { locks?: LockManagerLike | null } }).navigator;
  const locks = nav?.locks;
  return locks !== undefined && locks !== null && typeof locks.request === 'function' ? locks : undefined;
}

/**
 * Runs fn while holding the named lock, shared by every page and the service worker of this origin.
 * Without Web Locks fn runs at once: a rare race costs a new login, a missing feature costs nothing.
 */
export async function withLock<T>(name: string, fn: () => Promise<T>, locks: LockManagerLike | undefined = currentLocks()): Promise<T> {
  if (locks === undefined) {
    return fn();
  }
  let result: T | undefined;
  await locks.request(name, async () => {
    result = await fn();
  });
  return result as T;
}
