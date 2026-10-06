import { applyBadge, type BadgeTarget } from './badge';
import { serviceWorkerContainer } from './container';

// iOS checks sw.js for updates rarely while a home screen app stays open, and masters keep the app
// open for a whole shift. The app checks on its own so a deploy reaches them within half an hour.
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

let registration: ServiceWorkerRegistration | null = null;
let updateReady = false;
let announceUpdate: (() => void) | null = null;

export type RegisterOptions = {
  /** Called when a new build took control of the page and a reload is needed to run it. */
  onUpdateReady: () => void;
};

/**
 * Registers /sw.js in the production build. Resolves false when there is nothing to register:
 * the dev server has no sw.js, and some browsers have no service workers at all.
 */
export async function registerServiceWorker({ onUpdateReady }: RegisterOptions): Promise<boolean> {
  if (!import.meta.env.PROD) {
    return false;
  }
  const container = serviceWorkerContainer();
  if (container === undefined || typeof container.register !== 'function') {
    return false;
  }
  announceUpdate = onUpdateReady;
  let hadController = Boolean(container.controller);
  // sw.ts calls skipWaiting and clients.claim, so a new build takes control right after install.
  // The first claim on a fresh install is not an update: the page already runs that build.
  container.addEventListener('controllerchange', () => {
    if (hadController) {
      updateReady = true;
      onUpdateReady();
    }
    hadController = true;
  });
  // updateViaCache none: a stale sw.js in the HTTP cache would pin masters to an old build.
  registration = await container.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  watchForUpdates();
  return true;
}

function watchForUpdates(): void {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate();
      }
    });
  }
  setInterval(() => {
    void checkForUpdate();
  }, UPDATE_CHECK_INTERVAL_MS);
}

/**
 * Asks the browser to fetch sw.js again. An update the master postponed is offered again instead:
 * the new worker already controls the page, only a reload is missing.
 */
export async function checkForUpdate(): Promise<void> {
  if (updateReady) {
    announceUpdate?.();
    return;
  }
  if (registration === null) {
    return;
  }
  try {
    await registration.update();
  } catch {
    // Offline or the server is down: the next check retries, and the current build keeps working.
  }
}

/** Reloads the page so it runs the build the new worker serves. */
export function applyUpdate(): void {
  if (typeof location !== 'undefined' && typeof location.reload === 'function') {
    location.reload();
  }
}

function badgeTarget(): BadgeTarget | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator);
}

/** Shows the number of open tasks on the app icon where the Badging API exists. */
export function setBadge(count: number): Promise<boolean> {
  return applyBadge(badgeTarget(), count);
}

export function clearBadge(): Promise<boolean> {
  return applyBadge(badgeTarget(), 0);
}
