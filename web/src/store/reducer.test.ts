import { describe, expect, it } from 'vitest';

import type { HallState } from '../api/types';
import type { ServerEnvelope } from '../ws/envelope';
import { initialHallState, reduce, withConnection, type HallStoreState } from './reducer';

const base = { v: 1 as const, ts: '2026-09-23T18:00:00Z', venue_id: 'v', hall_id: 'h' };

const hall = (name: string): HallState => ({
  server_time: '2026-09-23T18:00:00Z',
  hall: { id: 'h', venue_id: 'v', name, field_w: 160, field_h: 100, sort_order: 0 },
  plan: { version: 1, steps: [], warn_before_sec: 60, grace_sec: 120, missed_after_sec: 600, push_repeat_sec: 120, push_max_attempts: 3 },
  objects: [],
  hookahs: [],
  staff_online: [],
});

const snapshot = (seq: number, name = 'Зал'): ServerEnvelope => ({ ...base, type: 'state.snapshot', seq, data: hall(name) });
const echo = (seq: number, payload: unknown = seq): ServerEnvelope => ({ ...base, type: 'echo', seq, data: { payload, from_staff_id: 's1' } });
const pong = (seq: number): ServerEnvelope => ({ ...base, type: 'pong', seq, data: { server_time: base.ts } });
const error = (seq: number): ServerEnvelope => ({ ...base, type: 'error', seq, data: { code: 'not_found', message: 'x' } });
const expired = (seq: number): ServerEnvelope => ({
  ...base,
  type: 'hookah.expired',
  seq,
  data: { hookah_id: 'k', object_id: 'o', status: 'red' },
});

const run = (envs: ServerEnvelope[], from: HallStoreState = initialHallState) => envs.reduce(reduce, from);

describe('hall reducer', () => {
  it('replaces the whole state with each snapshot instead of merging', () => {
    const s = run([snapshot(5, 'Старый'), echo(6), snapshot(9, 'Новый')]);
    expect(s.state?.hall.name).toBe('Новый');
    expect(s.seq).toBe(9);
  });

  it('applies consecutive broadcasts after the snapshot', () => {
    const s = run([snapshot(5), echo(6, 'a'), echo(7, 'b')]);
    expect(s.seq).toBe(7);
    expect(s.lastEcho).toEqual({ payload: 'b', from_staff_id: 's1', seq: 7 });
    expect(s.needsResync).toBe(false);
  });

  it('ignores broadcasts that arrive before the first snapshot', () => {
    const s = run([echo(3), echo(4)]);
    expect(s.seq).toBeNull();
    expect(s.lastEcho).toBeNull();
  });

  it('skips a broadcast the snapshot already contains or a duplicate', () => {
    const s = run([snapshot(5), echo(5, 'old'), echo(6, 'new'), echo(6, 'dup')]);
    expect(s.lastEcho?.payload).toBe('new');
    expect(s.seq).toBe(6);
  });

  it('asks for a snapshot on a seq gap and applies nothing past it', () => {
    const s = run([snapshot(5), echo(7, 'after gap')]);
    expect(s.needsResync).toBe(true);
    expect(s.seq).toBe(5);
    expect(s.lastEcho).toBeNull();
  });

  it('clears the resync flag with the next snapshot', () => {
    const s = run([snapshot(5), echo(9), snapshot(9)]);
    expect(s.needsResync).toBe(false);
    expect(s.seq).toBe(9);
  });

  it('takes a snapshot for events this slice does not apply yet', () => {
    const s = run([snapshot(5), expired(6)]);
    expect(s.needsResync).toBe(true);
    expect(s.seq).toBe(6);
  });

  it('never moves the seq on pong or error replies', () => {
    const s = run([snapshot(5), pong(5), error(5), echo(6)]);
    expect(s.seq).toBe(6);
    expect(s.needsResync).toBe(false);
    expect(s.lastError).toEqual({ code: 'not_found', message: 'x' });
  });

  it('forgets the seq on a new connection until its snapshot arrives, keeping the old state visible', () => {
    const before = run([snapshot(5, 'Зал'), echo(6)]);
    const reconnecting = withConnection(before, 'connecting');
    expect(reconnecting.seq).toBeNull();
    expect(reconnecting.state?.hall.name).toBe('Зал');
    // The server restarted: seq starts over, and the snapshot is the new baseline.
    const after = run([echo(2), snapshot(1, 'Зал после рестарта'), echo(2)], reconnecting);
    expect(after.state?.hall.name).toBe('Зал после рестарта');
    expect(after.seq).toBe(2);
  });
});
