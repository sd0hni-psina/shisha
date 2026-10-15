import { afterEach, describe, expect, it } from 'vitest';

import { setStationEnabled, stationEnabled } from './prefs';

afterEach(() => {
  localStorage.clear();
});

// tech.md §10 v12 (P6): Station mode lives only on this device, off until the master turns it on.
describe('stationEnabled', () => {
  it('is off by default', () => {
    expect(stationEnabled()).toBe(false);
  });

  it('remembers the choice across reads', () => {
    setStationEnabled(true);
    expect(stationEnabled()).toBe(true);
    setStationEnabled(false);
    expect(stationEnabled()).toBe(false);
  });
});
