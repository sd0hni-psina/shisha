// Device-local settings (tech.md §3: interface settings live in localStorage). Storage can be missing
// or throw in private mode and after Safari evicts site data; every read here survives that.

const DEVICE_KEY = 'device.id';
const HALL_KEY = 'hall.selected';
const STATION_KEY = 'station.enabled';
// tech.md §8 v4: 8 to 64 characters of [A-Za-z0-9_-].
const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;

let memoryDeviceId: string | null = null;

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch {
    // Without storage the value lives for this launch only; the next launch starts over.
  }
}

function newDeviceId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') {
    return c.randomUUID();
  }
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The id POST /join keys the session by. It survives restarts, so rejoining from the same phone
 * renews one session instead of piling up new ones (tech.md §8 v4).
 */
export function deviceId(): string {
  const stored = read(DEVICE_KEY);
  if (stored !== null && DEVICE_ID.test(stored)) {
    return stored;
  }
  memoryDeviceId ??= newDeviceId();
  write(DEVICE_KEY, memoryDeviceId);
  return memoryDeviceId;
}

/** The hall the master picked on /join, or null before the first pick. */
export function readSelectedHall(): string | null {
  return read(HALL_KEY);
}

export function storeSelectedHall(hallId: string): void {
  write(HALL_KEY, hallId);
}

/** The hall to open: the stored pick while the venue still has it, otherwise the first one. */
export function pickHall<T extends { id: string }>(halls: readonly T[]): T | undefined {
  const selected = readSelectedHall();
  return halls.find((h) => h.id === selected) ?? halls[0];
}

/** Station mode (tech.md §10 v12, P6): this device only, never sent to the server. Off by default. */
export function stationEnabled(): boolean {
  return read(STATION_KEY) === '1';
}

export function setStationEnabled(enabled: boolean): void {
  write(STATION_KEY, enabled ? '1' : '0');
}
