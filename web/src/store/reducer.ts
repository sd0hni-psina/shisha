import type { HallState } from '../api/types';
import { REPLY_TYPES, type ServerEnvelope } from '../ws/envelope';
import type { WsStatus } from '../ws/client';

// The only place that knows the WS envelope (CLAUDE.md §5): components read the store through selectors.

export type EchoRecord = { payload: unknown; from_staff_id: string; seq: number };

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
};

export const initialHallState: HallStoreState = {
  hallId: null,
  connection: 'closed',
  seq: null,
  state: null,
  lastEcho: null,
  lastError: null,
  needsResync: false,
};

export function reduce(s: HallStoreState, env: ServerEnvelope): HallStoreState {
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

  switch (env.type) {
    case 'echo':
      return { ...s, seq: env.seq, lastEcho: { payload: env.data.payload, from_staff_id: env.data.from_staff_id, seq: env.seq } };
    default:
      // Hookah, service, plan and layout events get real handlers in slices 2-5. Until then a fresh
      // snapshot is the correct way to absorb them.
      return { ...s, seq: env.seq, needsResync: true };
  }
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
