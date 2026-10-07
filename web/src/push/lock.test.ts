import { describe, expect, it } from 'vitest';

import { withLock, type LockManagerLike } from './lock';

/** A lock manager that runs one holder at a time, like the browser's. */
function fakeLocks(): LockManagerLike & { log: string[] } {
  let tail: Promise<unknown> = Promise.resolve();
  const log: string[] = [];
  return {
    log,
    request: (name, callback) => {
      const run = tail.then(() => {
        log.push(`take ${name}`);
        return callback().finally(() => log.push(`free ${name}`));
      });
      tail = run.catch(() => undefined);
      return run;
    },
  };
}

describe('withLock', () => {
  it('runs one holder at a time and hands back its result', async () => {
    const locks = fakeLocks();
    const order: string[] = [];
    const slow = withLock('hk-refresh', async () => {
      order.push('page starts');
      await Promise.resolve();
      order.push('page ends');
      return 'page';
    }, locks);
    const fast = withLock('hk-refresh', () => {
      order.push('worker runs');
      return Promise.resolve('worker');
    }, locks);
    await expect(Promise.all([slow, fast])).resolves.toEqual(['page', 'worker']);
    expect(order).toEqual(['page starts', 'page ends', 'worker runs']);
  });

  it('releases the lock when the holder fails', async () => {
    const locks = fakeLocks();
    await expect(withLock('hk-refresh', () => Promise.reject(new Error('offline')), locks)).rejects.toThrow('offline');
    await expect(withLock('hk-refresh', () => Promise.resolve(1), locks)).resolves.toBe(1);
    expect(locks.log).toEqual(['take hk-refresh', 'free hk-refresh', 'take hk-refresh', 'free hk-refresh']);
  });

  it('runs at once where the browser has no Web Locks', async () => {
    await expect(withLock('hk-refresh', () => Promise.resolve('direct'), undefined)).resolves.toBe('direct');
  });
});
