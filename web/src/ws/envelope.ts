import { decodeHall, decodeHallObjects } from '../api/endpoints';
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
  | Envelope<'plan.updated', { plan: Plan }>
  | Envelope<'layout.updated', LayoutUpdated>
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
  'plan.updated',
  'layout.updated',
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

// Deep enough for what the store reads in this slice; types the store does not apply yet are taken as
// a resync signal (src/store/reducer.ts), so their payload only needs to be an object.
function dataValid(type: string, d: unknown): boolean {
  if (!isObj(d)) {
    return false;
  }
  switch (type) {
    case 'state.snapshot':
      return (
        isStr(d.server_time) &&
        isObj(d.hall) &&
        isStr(d.hall.id) &&
        isStr(d.hall.name) &&
        isObj(d.plan) &&
        Array.isArray(d.objects) &&
        Array.isArray(d.hookahs) &&
        Array.isArray(d.staff_online)
      );
    case 'pong':
      return isStr(d.server_time);
    case 'error':
      return isStr(d.code) && isStr(d.message);
    case 'echo':
      return 'payload' in d && isStr(d.from_staff_id);
    case 'layout.updated':
      // The store replaces its objects with this list, so every object is checked like a REST answer.
      return isStr(d.hall_id) && decodes(() => (decodeHall(d.hall), decodeHallObjects(d.objects)));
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

/** Returns the envelope or null for anything outside tech.md §9. */
export function parseEnvelope(raw: unknown): ServerEnvelope | null {
  if (!isObj(raw)) {
    return null;
  }
  const { v, type, seq, ts, venue_id, hall_id, data } = raw;
  if (v !== 1 || !isStr(type) || !SERVER_TYPES.has(type)) {
    return null;
  }
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0 || !isStr(ts) || !isStr(venue_id)) {
    return null;
  }
  if (hall_id !== null && !isStr(hall_id)) {
    return null;
  }
  if (!dataValid(type, data)) {
    return null;
  }
  return raw as ServerEnvelope;
}
