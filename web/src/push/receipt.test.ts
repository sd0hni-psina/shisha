import { describe, expect, it } from 'vitest';

import { readReceipt, recordReceipt, type CacheStorageLike } from './receipt';

function fakeCaches(): CacheStorageLike & { names: string[] } {
  const stores = new Map<string, Map<string, string>>();
  return {
    names: [],
    open(name) {
      this.names.push(name);
      const store = stores.get(name) ?? new Map<string, string>();
      stores.set(name, store);
      return Promise.resolve({
        put: async (key, response) => {
          store.set(key, await response.text());
        },
        match: (key) => {
          const text = store.get(key);
          return Promise.resolve(text === undefined ? undefined : new Response(text));
        },
      });
    },
  };
}

describe('push receipt', () => {
  it('reads back the time of the last push received on this device', async () => {
    const caches = fakeCaches();
    await expect(readReceipt(caches)).resolves.toBeNull();
    await recordReceipt(1_790_000_000_000, caches);
    await recordReceipt(1_790_000_060_000, caches);
    await expect(readReceipt(caches)).resolves.toBe(1_790_000_060_000);
    expect(new Set(caches.names)).toEqual(new Set(['hk-push']));
  });

  it('stays quiet where Cache Storage is missing or broken', async () => {
    await expect(recordReceipt(1, undefined)).resolves.toBeUndefined();
    await expect(readReceipt(undefined)).resolves.toBeNull();
    const broken: CacheStorageLike = { open: () => Promise.reject(new Error('SecurityError')) };
    await expect(recordReceipt(1, broken)).resolves.toBeUndefined();
    await expect(readReceipt(broken)).resolves.toBeNull();
  });
});
