import { describe, expect, it, vi } from 'vitest';

import { applyVibrate } from './vibration';

describe('applyVibrate', () => {
  it('reports false and does not throw when the Vibration API is absent', () => {
    expect(applyVibrate(undefined, 200)).toBe(false);
    expect(applyVibrate({}, 200)).toBe(false);
  });

  it('vibrates with the given pattern', () => {
    const target = { vibrate: vi.fn(() => true) };
    expect(applyVibrate(target, 200)).toBe(true);
    expect(target.vibrate).toHaveBeenCalledWith(200);
  });

  it('reports false when the browser throws instead of refusing quietly', () => {
    const target = {
      vibrate: vi.fn(() => {
        throw new DOMException('denied', 'NotAllowedError');
      }),
    };
    expect(applyVibrate(target, 200)).toBe(false);
  });
});
