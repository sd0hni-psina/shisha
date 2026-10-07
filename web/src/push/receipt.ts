// The service worker writes down when this device last got a push (tech.md §10 v7). The profile shows it
// next to the time the server sent one: a gap between the two is the iOS push channel gone quiet. Cache
// Storage is the one store both the worker and the page can reach.

/** The slice of CacheStorage this module uses. */
export type CacheStorageLike = {
  open: (name: string) => Promise<{
    put: (request: string, response: Response) => Promise<void>;
    match: (request: string) => Promise<Response | undefined>;
  }>;
};

const CACHE = 'hk-push';
const KEY = '/last-received';

function currentCaches(): CacheStorageLike | undefined {
  const storage = (globalThis as { caches?: CacheStorageLike | null }).caches;
  return storage === undefined || storage === null ? undefined : storage;
}

/** Stores the device time of a received push. A failure only loses this diagnostic line. */
export async function recordReceipt(atMs: number, storage: CacheStorageLike | undefined = currentCaches()): Promise<void> {
  if (storage === undefined || !Number.isFinite(atMs)) {
    return;
  }
  try {
    const cache = await storage.open(CACHE);
    await cache.put(KEY, new Response(String(Math.round(atMs)), { headers: { 'Content-Type': 'text/plain' } }));
  } catch {
    // Storage full or blocked: the push itself was shown, which is what matters.
  }
}

/** The device time of the last received push, or null when none was recorded here. */
export async function readReceipt(storage: CacheStorageLike | undefined = currentCaches()): Promise<number | null> {
  if (storage === undefined) {
    return null;
  }
  try {
    const answer = await (await storage.open(CACHE)).match(KEY);
    if (answer === undefined) {
      return null;
    }
    const ms = Number(await answer.text());
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  } catch {
    return null;
  }
}
