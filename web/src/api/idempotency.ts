// Idempotency-Key of a hookah start (tech.md §8): a UUID made before the first attempt and reused by
// every retry of that attempt, so a lost answer never starts a second hookah.

const hex = (bytes: Uint8Array, from: number, to: number) => Array.from(bytes.subarray(from, to), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * A random UUID v4. crypto.randomUUID exists only in secure contexts, and a phone on the dev server over
 * the LAN is not one, so the fallback builds the same format from getRandomValues.
 */
export function newIdempotencyKey(random: Pick<Crypto, 'getRandomValues'> & Partial<Pick<Crypto, 'randomUUID'>> = globalThis.crypto): string {
  if (typeof random.randomUUID === 'function') {
    return random.randomUUID();
  }
  const b = new Uint8Array(16);
  random.getRandomValues(b);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  return `${hex(b, 0, 4)}-${hex(b, 4, 6)}-${hex(b, 6, 8)}-${hex(b, 8, 10)}-${hex(b, 10, 16)}`;
}
