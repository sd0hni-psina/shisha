// The server is the only source of time (tech.md §7). A phone clock can be minutes off, so every
// countdown and status runs on serverNow(): the device clock shifted by the last measured offset.
// This module is the only place allowed to read the device clock; eslint enforces it.

let offsetMs = 0;

// Go marshals time.Time as RFC 3339 with up to nine fractional digits. Date.parse alone is too
// lenient: it turns "1" into the year 2001.
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function parseServerTime(iso: string): number | null {
  if (!RFC3339.test(iso)) {
    return null;
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Raw device time. Use it only to stamp a request and its reply for syncClock;
 * countdowns and statuses must use serverNow().
 */
export function deviceNow(): number {
  return Date.now();
}

/**
 * Updates the offset from a server timestamp (`pong.server_time`, `state.snapshot.server_time`,
 * envelope `ts`). With a send stamp the server time is taken as the midpoint of the round trip,
 * which cancels symmetric network latency. Unparseable input leaves the last good offset in place.
 *
 * tech.md §7 v12 (T22): a one-sided estimate (no send stamp, e.g. a plain envelope's ts) is accepted
 * only if it moves the offset forward. One message delayed longer than usual on the hall Wi-Fi would
 * otherwise drag the offset backward and make two phones disagree on a status for a second or two.
 * A two-sided pong estimate is trusted either way: the round trip is far less exposed to that skew.
 */
export function syncClock(serverTimeIso: string, sentAtLocal?: number, receivedAtLocal?: number): void {
  const serverMs = parseServerTime(serverTimeIso);
  if (serverMs === null) {
    return;
  }
  const receivedAt = receivedAtLocal ?? Date.now();
  if (!Number.isFinite(receivedAt)) {
    return;
  }
  if (sentAtLocal === undefined) {
    const oneSided = serverMs - receivedAt;
    if (oneSided > offsetMs) {
      offsetMs = oneSided;
    }
    return;
  }
  // A reply stamped before its request means the device clock jumped mid-flight.
  if (!Number.isFinite(sentAtLocal) || sentAtLocal > receivedAt) {
    return;
  }
  offsetMs = serverMs - (sentAtLocal + receivedAt) / 2;
}

/** Current server time in epoch milliseconds. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/**
 * A moment the device stamped with its own clock, such as the receipt of a push, moved onto server time
 * by the current offset, so the profile can set it next to times the server sent (tech.md §10 v7).
 */
export function toServerTime(deviceMs: number): number {
  return deviceMs + offsetMs;
}

/** Server time minus device time, in milliseconds. */
export function getOffsetMs(): number {
  return offsetMs;
}

export function resetClockForTests(): void {
  offsetMs = 0;
}
