import { decodeHall, decodeHallObjects, decodeHallState, decodeHookah, decodeServiceEvent, STATUSES } from '../api/endpoints';
import type { FinishReason, HallState, Hookah, LayoutUpdated, Plan, ServiceEvent, TableStatus } from '../api/types';

// WS envelope of tech.md §9. The socket is a network boundary: every message is parsed from unknown
// here before the store sees it.

type Envelope<T extends string, D> = {
  v: 1;
  type: T;
  seq: number;
  ts: string;
  venue_id: string;
  hall_id: string | null;
  data: D;
};

export type ServerEnvelope =
  | Envelope<'state.snapshot', HallState>
  | Envelope<'hookah.started', { hookah: Hookah; events: ServiceEvent[]; status: TableStatus }>
  | Envelope<'hookah.transferred', { hookah_id: string; from_object_id: string; to_object_id: string; moved_by: string; status: TableStatus }>
  | Envelope<'hookah.expired', { hookah_id: string; object_id: string; status: TableStatus }>
  | Envelope<'hookah.finished', { hookah_id: string; object_id: string; reason: FinishReason; finished_by: string }>
  | Envelope<'service.due', { event: ServiceEvent; hookah_id: string; object_id: string; object_label: string; status: TableStatus }>
  | Envelope<'service.claimed', { event_id: string; hookah_id: string; claimed_by: string; claimed_by_name: string; claimed_at: string }>
  | Envelope<
      'service.confirmed',
      { event_id: string; hookah_id: string; confirmed_by: string; confirmed_by_name: string; confirmed_at: string; confirmed_early: boolean; status: TableStatus }
    >
  | Envelope<'service.missed', { event_id: string; hookah_id: string; object_id: string; status: TableStatus }>
  | Envelope<'service.unclaimed', { event_id: string; hookah_id: string }>
  | Envelope<'plan.updated', { plan: Plan }>
  | Envelope<'layout.updated', LayoutUpdated>
  | Envelope<'staff.updated', { staff_id: string }>
  | Envelope<'pong', { server_time: string }>
  | Envelope<'error', { code: string; message: string }>
  | Envelope<'echo', { payload: unknown; from_staff_id: string }>;

export type ServerType = ServerEnvelope['type'];

/** Replies to one connection: they carry the room's seq but never advance it (tech.md §9 v3). */
export const REPLY_TYPES: ReadonlySet<ServerType> = new Set<ServerType>(['state.snapshot', 'pong', 'error']);

const SERVER_TYPES: ReadonlySet<string> = new Set<ServerType>([
  'state.snapshot',
  'hookah.started',
  'hookah.transferred',
  'hookah.expired',
  'hookah.finished',
  'service.due',
  'service.claimed',
  'service.confirmed',
  'service.missed',
  'service.unclaimed',
  'plan.updated',
  'layout.updated',
  'staff.updated',
  'pong',
  'error',
  'echo',
]);

export type ClientMessage =
  | { v: 1; type: 'subscribe'; data: { hall_id: string } }
  | { v: 1; type: 'ping'; data: Record<string, never> }
  | { v: 1; type: 'echo'; data: { payload: unknown } };

export function encodeClientMessage(msg: ClientMessage): string {
  return JSON.stringify(msg);
}

type Obj = Record<string, unknown>;
const isObj = (u: unknown): u is Obj => typeof u === 'object' && u !== null && !Array.isArray(u);
const isStr = (u: unknown): u is string => typeof u === 'string';

const isStatus = (u: unknown) => isStr(u) && (STATUSES as readonly string[]).includes(u);
const FINISH_REASONS: readonly string[] = ['guest_left', 'replaced', 'mistake', 'shift_end'];

// Every type the store applies is decoded as strictly as a REST answer: the store builds the map, the
// timers and the task list from these payloads. Types the store does not apply yet are taken as a
// resync signal (src/store/reducer.ts), so their payload only needs to be an object.
function dataValid(type: string, d: unknown): boolean {
  if (!isObj(d)) {
    return false;
  }
  switch (type) {
    case 'state.snapshot':
      return decodes(() => decodeHallState(d));
    case 'pong':
      return isStr(d.server_time);
    case 'error':
      return isStr(d.code) && isStr(d.message);
    case 'echo':
      return 'payload' in d && isStr(d.from_staff_id);
    case 'layout.updated':
      // The store replaces its objects with this list, so every object is checked like a REST answer.
      return isStr(d.hall_id) && decodes(() => (decodeHall(d.hall), decodeHallObjects(d.objects)));
    case 'hookah.started': {
      const events = d.events;
      return isStatus(d.status) && Array.isArray(events) && decodes(() => (decodeHookah(d.hookah), events.map((e) => decodeServiceEvent(e))));
    }
    case 'hookah.transferred':
      return isStr(d.hookah_id) && isStr(d.from_object_id) && isStr(d.to_object_id) && isStr(d.moved_by) && isStatus(d.status);
    case 'hookah.expired':
      return isStr(d.hookah_id) && isStr(d.object_id) && isStatus(d.status);
    case 'hookah.finished':
      return isStr(d.hookah_id) && isStr(d.object_id) && isStr(d.reason) && FINISH_REASONS.includes(d.reason) && isStr(d.finished_by);
    case 'service.due':
      return isStr(d.hookah_id) && isStr(d.object_id) && isStr(d.object_label) && isStatus(d.status) && decodes(() => decodeServiceEvent(d.event));
    case 'service.missed':
      return isStr(d.event_id) && isStr(d.hookah_id) && isStr(d.object_id) && isStatus(d.status);
    case 'staff.updated':
      return isStr(d.staff_id);
    case 'service.unclaimed':
      return isStr(d.event_id) && isStr(d.hookah_id);
    case 'service.claimed':
      return isStr(d.event_id) && isStr(d.hookah_id) && isStr(d.claimed_by) && isStr(d.claimed_by_name) && isStr(d.claimed_at);
    case 'service.confirmed':
      return (
        isStr(d.event_id) &&
        isStr(d.hookah_id) &&
        isStr(d.confirmed_by) &&
        isStr(d.confirmed_by_name) &&
        isStr(d.confirmed_at) &&
        typeof d.confirmed_early === 'boolean' &&
        isStatus(d.status)
      );
    default:
      return true;
  }
}

function decodes(check: () => unknown): boolean {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

/**
 * Result of parsing one message. tech.md §9 v12 (T17) splits what used to be a single null outcome
 * in two: a message whose v, type, seq, ts, venue_id and hall_id are all shaped correctly, but whose
 * type or data this build does not recognize, means the server moved ahead of this client, not that
 * the connection died. Anything else — not even an object, or one of those six fields missing or
 * malformed — is the older kind of garbage, a sign to treat as a connection problem instead.
 */
export type ParsedEnvelope = { kind: 'ok'; envelope: ServerEnvelope } | { kind: 'stale_client' } | { kind: 'invalid' };

/** Parses one message against tech.md §9. */
export function parseEnvelope(raw: unknown): ParsedEnvelope {
  if (!isObj(raw)) {
    return { kind: 'invalid' };
  }
  const { v, type, seq, ts, venue_id, hall_id, data } = raw;
  if (v !== 1 || !isStr(type)) {
    return { kind: 'invalid' };
  }
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0 || !isStr(ts) || !isStr(venue_id)) {
    return { kind: 'invalid' };
  }
  if (hall_id !== null && !isStr(hall_id)) {
    return { kind: 'invalid' };
  }
  // The shape every message carries is intact: from here, a problem means this build is behind, not
  // that the socket is dead.
  if (!SERVER_TYPES.has(type) || !dataValid(type, data)) {
    return { kind: 'stale_client' };
  }
  return { kind: 'ok', envelope: raw as ServerEnvelope };
}
