import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deviceNow, getOffsetMs, resetClockForTests, serverNow, syncClock, toServerTime } from './clock';

const SERVER_TIME = '2026-09-23T18:04:05.000Z';
const SERVER_MS = Date.parse(SERVER_TIME);
const TEN_MINUTES = 10 * 60 * 1000;
const TOLERANCE_MS = 5;

describe('server clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetClockForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetClockForTests();
  });

  it('moves a device stamp onto server time by the current offset', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);
    expect(toServerTime(1_000)).toBe(1_000);
    syncClock(SERVER_TIME);
    const stamp = SERVER_MS - TEN_MINUTES - 60_000;
    expect(Math.abs(toServerTime(stamp) - (SERVER_MS - 60_000))).toBeLessThanOrEqual(TOLERANCE_MS);
  });

  it('follows the device clock until the first sync', () => {
    vi.setSystemTime(SERVER_MS);

    expect(getOffsetMs()).toBe(0);
    expect(serverNow()).toBe(SERVER_MS);
  });

  it('shows server time on a device that runs 10 minutes behind', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);

    syncClock(SERVER_TIME);

    expect(Math.abs(getOffsetMs() - TEN_MINUTES)).toBeLessThanOrEqual(TOLERANCE_MS);
    expect(Math.abs(serverNow() - SERVER_MS)).toBeLessThanOrEqual(TOLERANCE_MS);
  });

  it('keeps the offset while device time advances', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);
    syncClock(SERVER_TIME);

    vi.advanceTimersByTime(90_000);

    expect(Math.abs(serverNow() - (SERVER_MS + 90_000))).toBeLessThanOrEqual(TOLERANCE_MS);
  });

  it('does not pull the offset backward from a one-sided estimate alone', () => {
    // A device that runs ahead would need offset to drop; a one-sided ts cannot do that on its own
    // (tech.md §7 v12, T22), so it stays wherever it was until a two-sided pong corrects it.
    vi.setSystemTime(SERVER_MS + TEN_MINUTES);

    syncClock(SERVER_TIME);

    expect(getOffsetMs()).toBe(0);
  });

  it('corrects a device that runs ahead once a two-sided pong arrives', () => {
    vi.setSystemTime(SERVER_MS + TEN_MINUTES);
    syncClock(SERVER_TIME); // one-sided, rejected: offset would have to move backward

    const sentAt = SERVER_MS + TEN_MINUTES;
    vi.setSystemTime(sentAt);
    syncClock(SERVER_TIME, sentAt, sentAt);

    expect(Math.abs(serverNow() - SERVER_MS)).toBeLessThanOrEqual(TOLERANCE_MS);
  });

  it('accepts a one-sided estimate that moves the offset forward', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);

    syncClock(SERVER_TIME);

    expect(Math.abs(getOffsetMs() - TEN_MINUTES)).toBeLessThanOrEqual(TOLERANCE_MS);
  });

  it('ignores a later one-sided estimate that would move the offset backward', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);
    syncClock(SERVER_TIME);
    const forward = getOffsetMs();

    // The device clock has not moved, but this message says the offset should shrink: a message
    // delayed on the network, not a real correction.
    syncClock(new Date(SERVER_MS - 60_000).toISOString());

    expect(getOffsetMs()).toBe(forward);
  });

  it('always accepts a two-sided pong estimate, forward or backward', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);
    syncClock(SERVER_TIME);
    const forward = getOffsetMs();

    const sentAt = SERVER_MS - TEN_MINUTES;
    const receivedAt = sentAt + 100;
    vi.setSystemTime(receivedAt);
    // A genuinely smaller offset, delivered as a round trip: trusted even though it is backward.
    syncClock(new Date(SERVER_MS - 60_000).toISOString(), sentAt, receivedAt);

    expect(getOffsetMs()).not.toBe(forward);
  });

  it('places the server stamp at the midpoint of a round trip', () => {
    const sentAt = SERVER_MS - TEN_MINUTES;
    const receivedAt = sentAt + 400;
    vi.setSystemTime(receivedAt);

    syncClock(SERVER_TIME, sentAt, receivedAt);

    expect(getOffsetMs()).toBe(SERVER_MS - (sentAt + 200));
    expect(serverNow()).toBe(SERVER_MS + 200);
  });

  it('uses the current device time as the receive stamp when it is omitted', () => {
    const sentAt = SERVER_MS - 300;
    vi.setSystemTime(SERVER_MS + 300);

    syncClock(SERVER_TIME, sentAt);

    expect(getOffsetMs()).toBe(0);
  });

  it('uses an explicit receive stamp without a send stamp', () => {
    vi.setSystemTime(SERVER_MS + 5_000);

    syncClock(SERVER_TIME, undefined, SERVER_MS - 1_000);

    expect(getOffsetMs()).toBe(1_000);
  });

  it('accepts the nanosecond precision and offsets that Go emits', () => {
    vi.setSystemTime(SERVER_MS);

    syncClock('2026-09-23T23:04:06.123456789+05:00');

    expect(getOffsetMs()).toBe(1_123);
  });

  it.each([
    ['an empty string', ''],
    ['a word', 'not a date'],
    ['a bare number', '1'],
    ['a date without time', '2026-09-23'],
    ['an impossible date', '2026-13-45T25:61:61Z'],
  ])('ignores %s and keeps the last good offset', (_name, garbage) => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);
    syncClock(SERVER_TIME);
    const before = getOffsetMs();

    syncClock(garbage);

    expect(getOffsetMs()).toBe(before);
  });

  it('ignores a round trip with non-finite or reversed stamps', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);
    syncClock(SERVER_TIME);
    const before = getOffsetMs();

    syncClock(SERVER_TIME, Number.NaN, SERVER_MS);
    syncClock(SERVER_TIME, SERVER_MS, Number.POSITIVE_INFINITY);
    syncClock(SERVER_TIME, SERVER_MS + 500, SERVER_MS);

    expect(getOffsetMs()).toBe(before);
  });

  it('exposes the raw device clock for round-trip stamps', () => {
    vi.setSystemTime(SERVER_MS - TEN_MINUTES);
    syncClock(SERVER_TIME);

    expect(deviceNow()).toBe(SERVER_MS - TEN_MINUTES);
  });
});
