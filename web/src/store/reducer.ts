import type { Hall, HallObject, HallState, Hookah, ServiceEvent, TableStatus } from '../api/types';
import { REPLY_TYPES, type ServerEnvelope } from '../ws/envelope';
import type { WsStatus } from '../ws/client';

// The only place that knows the WS envelope (CLAUDE.md §5): components read the store through selectors.

export type EchoRecord = { payload: unknown; from_staff_id: string; seq: number };

/** The last task that fell due over WS in this hall, for the in-app banner (tech.md §10 v7). */
export type DueAlert = { eventId: string; hookahId: string; objectId: string; kind: ServiceEvent['kind']; title: string; seq: number };

export type HallStoreState = {
  hallId: string | null;
  connection: WsStatus;
  /** seq of the last applied message; null until a snapshot arrives on the current connection. */
  seq: number | null;
  state: HallState | null;
  lastEcho: EchoRecord | null;
  lastError: { code: string; message: string } | null;
  /** The store fell out of step with the server and must take a fresh snapshot. */
  needsResync: boolean;
  /** Set by service.due only: a snapshot never raises a banner for tasks it merely contains. */
  dueAlert: DueAlert | null;
  /**
   * A shaped message this build could not parse (tech.md §9 v12, T17): the connection is fine, this
   * build is behind. Sticky once set, because the actual fix is a reload, not a resync.
   */
  staleClient: boolean;
};

export const initialHallState: HallStoreState = {
  hallId: null,
  connection: 'closed',
  seq: null,
  state: null,
  lastEcho: null,
  lastError: null,
  needsResync: false,
  dueAlert: null,
  staleClient: false,
};

export function reduce(s: HallStoreState, env: ServerEnvelope): HallStoreState {
  // tech.md §9 v8: after a hall switch on the same socket the old room may still have messages in flight,
  // a snapshot among them. Only messages without a room, such as an error before subscribe, pass.
  if (env.hall_id !== null && s.hallId !== null && env.hall_id !== s.hallId) {
    return s;
  }
  if (env.type === 'state.snapshot') {
    // Replace, never merge: a snapshot is the whole truth at its seq (CLAUDE.md §6).
    return { ...s, state: env.data, seq: env.seq, needsResync: false };
  }
  if (env.type === 'pong') {
    return s;
  }
  if (env.type === 'error') {
    return { ...s, lastError: env.data };
  }

  // Everything else is a room broadcast and advances the seq by one.
  if (REPLY_TYPES.has(env.type) || s.seq === null) {
    // Before the first snapshot of this connection the store has nothing to apply it to.
    return s;
  }
  if (env.seq <= s.seq) {
    // Already part of the snapshot or a duplicate: the snapshot is newer.
    return s;
  }
  if (env.seq > s.seq + 1) {
    return { ...s, needsResync: true };
  }

  const seq = env.seq;
  const state = s.state;
  if (state === null) {
    return { ...s, seq };
  }
  switch (env.type) {
    case 'echo':
      return { ...s, seq, lastEcho: { payload: env.data.payload, from_staff_id: env.data.from_staff_id, seq } };
    case 'layout.updated': {
      // tech.md §9 v5: the event holds every live object and the hall, so it replaces them outright.
      if (env.data.hall_id !== state.hall.id) {
        return { ...s, seq };
      }
      return { ...s, seq, state: { ...state, hall: env.data.hall, objects: env.data.objects } };
    }
    case 'hookah.started': {
      // tech.md §9 v6: the list travels in events, hookah.events is empty.
      const h: Hookah = { ...env.data.hookah, events: env.data.events, status: env.data.status };
      if (h.hall_id !== state.hall.id) {
        return { ...s, seq };
      }
      return { ...s, seq, state: { ...state, hookahs: upsertHookah(state.hookahs, h) } };
    }
    case 'hookah.transferred': {
      const { hookah_id, to_object_id, status } = env.data;
      const known = state.hookahs.some((h) => h.id === hookah_id);
      const staysHere = state.objects.some((o) => o.id === to_object_id);
      if (!known) {
        // A hookah moved in from another hall: the event has no times or tasks, the snapshot has.
        return staysHere ? { ...s, seq, needsResync: true } : { ...s, seq };
      }
      if (!staysHere) {
        return { ...s, seq, state: withoutHookah(state, hookah_id) };
      }
      return { ...s, seq, state: withHookah(state, hookah_id, (h) => ({ ...h, object_id: to_object_id, status })) };
    }
    case 'hookah.expired':
      return { ...s, seq, state: withHookah(state, env.data.hookah_id, (h) => ({ ...h, state: 'expired', status: env.data.status })) };
    case 'hookah.finished':
      return { ...s, seq, state: withoutHookah(state, env.data.hookah_id) };
    case 'service.due': {
      const { event, status, hookah_id } = env.data;
      const next = withHookah(state, hookah_id, (h) => withEvent(h, event.id, () => event, status));
      if (next === state) {
        return { ...s, seq };
      }
      const hookah = next.hookahs.find((h) => h.id === hookah_id);
      const dueAlert: DueAlert = { eventId: event.id, hookahId: hookah_id, objectId: hookah?.object_id ?? env.data.object_id, kind: event.kind, title: event.title, seq };
      return { ...s, seq, state: next, dueAlert };
    }
    case 'service.missed': {
      const { event_id, status } = env.data;
      return { ...s, seq, state: withHookah(state, env.data.hookah_id, (h) => withEvent(h, event_id, (e) => ({ ...e, state: 'missed' }), status)) };
    }
    case 'service.claimed': {
      const { event_id, claimed_by, claimed_by_name, claimed_at } = env.data;
      return {
        ...s,
        seq,
        state: withHookah(state, env.data.hookah_id, (h) => withEvent(h, event_id, (e) => ({ ...e, claimed_by, claimed_by_name, claimed_at }), h.status)),
      };
    }
    // tech.md §9 v13 (P3/P4): a shift ending or a stale claim expiring undoes service.claimed, the
    // event's state and the object's status unchanged.
    case 'service.unclaimed': {
      const { event_id } = env.data;
      return {
        ...s,
        seq,
        state: withHookah(state, env.data.hookah_id, (h) =>
          withEvent(h, event_id, (e) => ({ ...e, claimed_by: null, claimed_by_name: null, claimed_at: null }), h.status),
        ),
      };
    }
    case 'staff.updated':
      // tech.md §9 v14: nothing of the hall changes; src/store/hall.ts reads GET /me again for its own member.
      return { ...s, seq };
    case 'plan.updated':
      // tech.md §9 v8: live hookahs carry their own thresholds, so only the plan of the hall changes.
      return { ...s, seq, state: { ...state, plan: env.data.plan } };
    case 'service.confirmed': {
      const { event_id, confirmed_by, confirmed_by_name, confirmed_at, confirmed_early, status } = env.data;
      const done = (e: ServiceEvent): ServiceEvent => ({ ...e, state: 'confirmed', confirmed_by, confirmed_by_name, confirmed_at, confirmed_early });
      return { ...s, seq, state: withHookah(state, env.data.hookah_id, (h) => withEvent(h, event_id, done, status)) };
    }
    default:
      // A type the store does not know yet: a fresh snapshot absorbs whatever it changed.
      return { ...s, seq, needsResync: true };
  }
}

function upsertHookah(list: Hookah[], h: Hookah): Hookah[] {
  return list.some((x) => x.id === h.id) ? list.map((x) => (x.id === h.id ? h : x)) : [...list, h];
}

/**
 * Applies change to one hookah. An event about a hookah the store does not hold is skipped: the snapshot
 * was taken after its commit and already left the hookah out (tech.md §9 v6).
 */
function withHookah(state: HallState, id: string, change: (h: Hookah) => Hookah): HallState {
  if (!state.hookahs.some((h) => h.id === id)) {
    return state;
  }
  return { ...state, hookahs: state.hookahs.map((h) => (h.id === id ? change(h) : h)) };
}

/** Removes one hookah; the state keeps its identity when the hookah is not there, so nothing re-renders. */
function withoutHookah(state: HallState, id: string): HallState {
  if (!state.hookahs.some((h) => h.id === id)) {
    return state;
  }
  return { ...state, hookahs: state.hookahs.filter((h) => h.id !== id) };
}

function withEvent(h: Hookah, eventId: string, change: (e: ServiceEvent) => ServiceEvent, status: TableStatus): Hookah {
  return { ...h, status, events: h.events.map((e) => (e.id === eventId ? change(e) : e)) };
}

/**
 * Puts the answer of a hookah request on the map at once (tech.md §12 v6). Its own WS event follows and
 * gives the same store; until then, or while the socket is down, the screen does not lag behind.
 */
export function withHookahAnswer(s: HallStoreState, h: Hookah): HallStoreState {
  const state = s.state;
  if (state === null) {
    return s;
  }
  const gone = h.state === 'finished' || h.hall_id !== state.hall.id;
  return { ...s, state: gone ? withoutHookah(state, h.id) : { ...state, hookahs: upsertHookah(state.hookahs, h) } };
}

/**
 * Puts the answer of «Беру» or «Выполнено» on screen at once (tech.md §9 v7): the event replaces its
 * namesake. Its own WS event follows and gives the same store.
 */
export function withEventAnswer(s: HallStoreState, e: ServiceEvent): HallStoreState {
  const state = s.state;
  if (state === null) {
    return s;
  }
  const next = withHookah(state, e.hookah_id, (h) => withEvent(h, e.id, () => e, h.status));
  return next === state ? s : { ...s, state: next };
}

/** What a layout request answered: saved objects, archived ids, a saved hall. */
export type LayoutAnswer = { upsert?: HallObject[]; remove?: string[]; hall?: Hall };

/**
 * Puts a REST answer of the editor on the map at once. Its own layout.updated follows and replaces the
 * list with the same content; until then, or while the socket is down, the map does not lag behind.
 */
export function withLayoutAnswer(s: HallStoreState, a: LayoutAnswer): HallStoreState {
  const state = s.state;
  if (state === null) {
    return s;
  }
  const hall = a.hall !== undefined && a.hall.id === state.hall.id ? a.hall : state.hall;
  const upsert = (a.upsert ?? []).filter((o) => o.hall_id === state.hall.id);
  const gone = new Set([...(a.remove ?? []), ...upsert.map((o) => o.id)]);
  const objects = [...state.objects.filter((o) => !gone.has(o.id)), ...upsert];
  return { ...s, state: { ...state, hall, objects } };
}

/**
 * Connection changes. A new connection starts without a seq: until its snapshot arrives the old state
 * stays on screen, but no broadcast is applied on top of it.
 */
export function withConnection(s: HallStoreState, status: WsStatus): HallStoreState {
  if (status === 'connecting') {
    return { ...s, connection: status, seq: null, needsResync: false };
  }
  return { ...s, connection: status };
}

/** tech.md §9 v12 (T17): marks the build stale. Idempotent, so a repeat costs nothing. */
export function withStaleClient(s: HallStoreState): HallStoreState {
  return s.staleClient ? s : { ...s, staleClient: true };
}

/**
 * Drops the cached snapshot after a long spell in the background (tech.md §9 v12, T16): the map
 * would otherwise keep showing minutes-old positions while a fresh one is on its way. HallScreen
 * already shows a Spinner for state === null, so this reuses that path rather than a new one.
 */
export function withLongBackground(s: HallStoreState): HallStoreState {
  return { ...s, state: null, seq: null, needsResync: false };
}
