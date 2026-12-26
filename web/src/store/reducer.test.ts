import { describe, expect, it } from 'vitest';

import type { HallObject, HallState, Hookah, ServiceEvent } from '../api/types';
import type { ServerEnvelope } from '../ws/envelope';
import {
  initialHallState,
  reduce,
  withConnection,
  withEventAnswer,
  withHookahAnswer,
  withLayoutAnswer,
  withLongBackground,
  withStaleClient,
  type HallStoreState,
} from './reducer';

const base = { v: 1 as const, ts: '2026-09-23T18:00:00Z', venue_id: 'v', hall_id: 'h' };

const hall = (name: string): HallState => ({
  server_time: '2026-09-23T18:00:00Z',
  hall: { id: 'h', venue_id: 'v', name, field_w: 160, field_h: 100, sort_order: 0 },
  plan: { version: 1, steps: [], warn_before_sec: 60, grace_sec: 120, missed_after_sec: 600, escalate_after_sec: 180, push_repeat_sec: 120, push_max_attempts: 3 },
  objects: [],
  hookahs: [],
  staff_online: [],
});

const snapshot = (seq: number, name = 'Зал'): ServerEnvelope => ({ ...base, type: 'state.snapshot', seq, data: hall(name) });
const echo = (seq: number, payload: unknown = seq): ServerEnvelope => ({ ...base, type: 'echo', seq, data: { payload, from_staff_id: 's1' } });
const pong = (seq: number): ServerEnvelope => ({ ...base, type: 'pong', seq, data: { server_time: base.ts } });
const error = (seq: number): ServerEnvelope => ({ ...base, type: 'error', seq, data: { code: 'not_found', message: 'x' } });
const claimed = (seq: number): ServerEnvelope => ({
  ...base,
  type: 'service.claimed',
  seq,
  data: { event_id: 'e', hookah_id: 'k', claimed_by: 's1', claimed_by_name: 'Ерлан', claimed_at: base.ts },
});

const twelveMinutes = {
  ...hall('Зал').plan,
  steps: [
    { kind: 'shake' as const, title: 'Стряхните угли', offset_sec: 720, repeat_every_sec: 720 },
    { kind: 'expire' as const, title: 'Кальян отработал ресурс', offset_sec: 4800 },
  ],
};
const planUpdated = (seq: number): ServerEnvelope => ({ ...base, type: 'plan.updated', seq, data: { plan: twelveMinutes } });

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

  it('replaces the plan with plan.updated and leaves the hookahs alone (tech.md §9 v8)', () => {
    const before = run([snapshot(5)]);
    const s = run([planUpdated(6)], before);
    expect(s.state?.plan).toEqual(twelveMinutes);
    expect(s.state?.hookahs).toBe(before.state?.hookahs);
    expect(s.needsResync).toBe(false);
    expect(s.seq).toBe(6);
    expect(run([planUpdated(6)], s)).toEqual(s);
  });

  it('only advances the seq on staff.updated (tech.md §9 v14)', () => {
    const before = run([snapshot(5)]);
    expect(run([{ ...base, type: 'staff.updated', seq: 6, data: { staff_id: 's1' } }], before)).toEqual({ ...before, seq: 6 });
  });

  it('drops envelopes of another hall, a late snapshot of the old room too (tech.md §9 v8)', () => {
    const other = { ...base, hall_id: 'old' };
    const switched: HallStoreState = { ...initialHallState, hallId: 'h' };
    const s = run(
      [
        { ...other, type: 'state.snapshot', seq: 40, data: { ...hall('Старый'), hall: { ...hall('Старый').hall, id: 'old' } } },
        { ...other, type: 'echo', seq: 41, data: { payload: 'old', from_staff_id: 's1' } },
        snapshot(3, 'Новый'),
        { ...other, type: 'echo', seq: 42, data: { payload: 'old', from_staff_id: 's1' } },
        echo(4, 'new'),
      ],
      switched,
    );
    expect(s.state?.hall.name).toBe('Новый');
    expect(s.seq).toBe(4);
    expect(s.lastEcho?.payload).toBe('new');
    expect(s.needsResync).toBe(false);
  });

  it('takes an error sent before any room, as a refused subscribe is', () => {
    const s = run([{ ...base, hall_id: null, type: 'error', seq: 0, data: { code: 'not_found', message: 'x' } }], { ...initialHallState, hallId: 'h' });
    expect(s.lastError?.code).toBe('not_found');
  });

  it('applies a claim about a hookah it does not hold as a no-op', () => {
    const before = run([snapshot(5)]);
    const s = run([claimed(6)], before);
    expect(s.state).toBe(before.state);
    expect(s.seq).toBe(6);
    expect(s.needsResync).toBe(false);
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

// tech.md §9 v12, T17: the socket is fine, this build just does not understand a message.
describe('withStaleClient', () => {
  it('sets staleClient and stays true once set', () => {
    const once = withStaleClient(initialHallState);
    expect(once.staleClient).toBe(true);
    const twice = withStaleClient(once);
    expect(twice.staleClient).toBe(true);
    expect(twice).toBe(once); // idempotent: no new object when it was already set
  });

  it('does not disturb the rest of the state', () => {
    const before = run([snapshot(5, 'Зал')]);
    const after = withStaleClient(before);
    expect(after.state).toBe(before.state);
    expect(after.seq).toBe(before.seq);
  });
});

// tech.md §9 v12, T16: a long background spell drops the cached snapshot, not just the connection.
describe('withLongBackground', () => {
  it('clears state and seq so HallScreen falls back to its loading Spinner', () => {
    const before = run([snapshot(5, 'Зал')]);
    const after = withLongBackground(before);
    expect(after.state).toBeNull();
    expect(after.seq).toBeNull();
    expect(after.needsResync).toBe(false);
  });

  it('leaves the connection, hallId and staleClient alone', () => {
    const before = withStaleClient({ ...run([snapshot(5, 'Зал')]), connection: 'open', hallId: 'h' });
    const after = withLongBackground(before);
    expect(after.connection).toBe('open');
    expect(after.hallId).toBe('h');
    expect(after.staleClient).toBe(true);
  });
});

const table = (id: string, x: number): HallObject => ({ id, hall_id: 'h', kind: 'table', label: id, shape: 'rect', x, y: 0, w: 8, h: 6, rotation: 0, seats: 4 });
const layout = (seq: number, objects: HallObject[], name = 'Зал', fieldW = 160): ServerEnvelope => ({
  ...base,
  type: 'layout.updated',
  seq,
  data: { hall_id: 'h', hall: { id: 'h', venue_id: 'v', name, field_w: fieldW, field_h: 100, sort_order: 0 }, objects },
});
const withObjects = (seq: number, objects: HallObject[]): ServerEnvelope => {
  const s = snapshot(seq);
  return s.type === 'state.snapshot' ? { ...s, data: { ...s.data, objects } } : s;
};

// tech.md §9 v5: layout.updated replaces the objects and the hall; it never merges.
describe('layout.updated in the hall reducer', () => {
  it('replaces the objects, so a removed object leaves the map', () => {
    const s = run([withObjects(5, [table('1', 0), table('2', 10)]), layout(6, [table('2', 20), table('3', 30)])]);
    expect(s.state?.objects).toEqual([table('2', 20), table('3', 30)]);
    expect(s.seq).toBe(6);
    expect(s.needsResync).toBe(false);
  });

  it('takes the new name and field size of the hall', () => {
    const s = run([snapshot(5), layout(6, [], 'Терраса', 120)]);
    expect(s.state?.hall).toMatchObject({ name: 'Терраса', field_w: 120 });
  });

  it('applies the same event twice to the same result', () => {
    const once = run([snapshot(5), layout(6, [table('1', 4)])]);
    expect(run([layout(6, [table('1', 9)])], once)).toBe(once);
  });

  it('keeps the rest of the hall state', () => {
    const s = run([snapshot(5, 'Зал'), echo(6, 'x'), layout(7, [table('1', 0)])]);
    expect(s.lastEcho?.payload).toBe('x');
    expect(s.state?.plan.grace_sec).toBe(120);
  });
});

// REST answers of the editor reach the map before their own layout.updated does.
describe('withLayoutAnswer', () => {
  it('puts saved objects in place and takes archived ones out', () => {
    const s = run([withObjects(5, [table('1', 0), table('2', 10)])]);
    const next = withLayoutAnswer(s, { upsert: [table('2', 30), table('3', 40)], remove: ['1'] });
    expect(next.state?.objects).toEqual([table('2', 30), table('3', 40)]);
    expect(next.seq).toBe(5);
  });

  it('ignores objects of another hall and a store without a snapshot', () => {
    const s = run([withObjects(5, [table('1', 0)])]);
    expect(withLayoutAnswer(s, { upsert: [{ ...table('9', 0), hall_id: 'other' }], remove: [] }).state?.objects).toEqual([table('1', 0)]);
    expect(withLayoutAnswer(initialHallState, { upsert: [table('1', 0)], remove: [] })).toBe(initialHallState);
  });

  it('takes a saved hall of the same id', () => {
    const s = run([snapshot(5)]);
    expect(withLayoutAnswer(s, { hall: { id: 'h', venue_id: 'v', name: 'Новое', field_w: 100, field_h: 80, sort_order: 0 } }).state?.hall.name).toBe('Новое');
  });
});

const event = (id: string, seq: number, state: ServiceEvent['state'], minute: number): ServiceEvent => ({
  id,
  hookah_id: 'k',
  seq,
  kind: 'shake',
  title: 'Стряхните угли',
  due_at: new Date(Date.parse('2026-09-23T18:00:00Z') + minute * 60_000).toISOString(),
  state,
  claimed_by: null,
  claimed_by_name: null,
  claimed_at: null,
  confirmed_by: null,
  confirmed_by_name: null,
  confirmed_at: null,
  confirmed_early: false,
});
const hookah = (id: string, objectId: string, over: Partial<Hookah> = {}): Hookah => ({
  id,
  object_id: objectId,
  hall_id: 'h',
  state: 'active',
  started_at: '2026-09-23T18:00:00Z',
  expires_at: '2026-09-23T19:20:00Z',
  finished_at: null,
  started_by: 's1',
  started_by_name: 'Ерлан',
  started_offset_sec: 0,
  status: 'green',
  warn_before_sec: 60,
  grace_sec: 120,
  events: [event('e1', 1, 'pending', 5), event('e2', 2, 'pending', 15)],
  ...over,
});
const hall2 = (seq: number, hookahs: Hookah[] = []): ServerEnvelope => {
  const s = withObjects(seq, [table('15', 0), table('22', 30)]);
  return s.type === 'state.snapshot' ? { ...s, data: { ...s.data, hookahs } } : s;
};
const started = (seq: number, h: Hookah): ServerEnvelope => ({
  ...base,
  type: 'hookah.started',
  seq,
  data: { hookah: { ...h, events: [] }, events: h.events, status: h.status },
});
const transferred = (seq: number, to: string, id = 'k'): ServerEnvelope => ({
  ...base,
  type: 'hookah.transferred',
  seq,
  data: { hookah_id: id, from_object_id: '15', to_object_id: to, moved_by: 's2', status: 'yellow' },
});
const due = (seq: number, e: ServiceEvent, status: Hookah['status'] = 'yellow', id = 'k'): ServerEnvelope => ({
  ...base,
  type: 'service.due',
  seq,
  data: { event: e, hookah_id: id, object_id: '15', object_label: '15', status },
});
const missed = (seq: number, eventId: string): ServerEnvelope => ({
  ...base,
  type: 'service.missed',
  seq,
  data: { event_id: eventId, hookah_id: 'k', object_id: '15', status: 'green' },
});
const unclaimed = (seq: number, eventId: string, hookahId = 'k'): ServerEnvelope => ({
  ...base,
  type: 'service.unclaimed',
  seq,
  data: { event_id: eventId, hookah_id: hookahId },
});
const expired = (seq: number, id = 'k'): ServerEnvelope => ({ ...base, type: 'hookah.expired', seq, data: { hookah_id: id, object_id: '15', status: 'red' } });
const finished = (seq: number, id = 'k'): ServerEnvelope => ({
  ...base,
  type: 'hookah.finished',
  seq,
  data: { hookah_id: id, object_id: '15', reason: 'guest_left', finished_by: 's2' },
});

// tech.md §9 v6: the store follows a hookah from start to finish without a snapshot in between.
describe('hookah events in the hall reducer', () => {
  it('builds the hookah of hookah.started from its three fields', () => {
    const s = run([hall2(5), started(6, hookah('k', '15'))]);
    expect(s.state?.hookahs).toEqual([hookah('k', '15')]);
    expect(s.seq).toBe(6);
    expect(s.needsResync).toBe(false);
  });

  it('raises a banner for a task that falls due, never for one a snapshot holds', () => {
    const fired = { ...event('e1', 1, 'due', 5) };
    const s = run([hall2(5, [hookah('k', '15', { events: [fired] })])]);
    expect(s.dueAlert).toBeNull();
    const due7 = run([hall2(5), started(6, hookah('k', '15')), due(7, fired)]);
    expect(due7.dueAlert).toEqual({ eventId: 'e1', hookahId: 'k', objectId: '15', kind: 'shake', title: 'Стряхните угли', seq: 7 });
    const skipped = run([due(8, event('x', 1, 'due', 5), 'yellow', 'gone')], due7);
    expect(skipped.dueAlert).toBe(due7.dueAlert);
  });

  it('follows a hookah through due, missed, expiry and finish', () => {
    const fired = { ...event('e1', 1, 'due', 5) };
    const s1 = run([hall2(5), started(6, hookah('k', '15')), due(7, fired)]);
    expect(s1.state?.hookahs[0]?.events[0]).toEqual(fired);
    expect(s1.state?.hookahs[0]?.status).toBe('yellow');

    const s2 = run([missed(8, 'e1'), expired(9)], s1);
    expect(s2.state?.hookahs[0]?.events[0]?.state).toBe('missed');
    expect(s2.state?.hookahs[0]?.state).toBe('expired');
    expect(s2.state?.hookahs[0]?.status).toBe('red');

    const s3 = run([finished(10)], s2);
    expect(s3.state?.hookahs).toEqual([]);
    expect(s3.seq).toBe(10);
  });

  // tech.md §9 v13 (P3/P4): service.unclaimed undoes a claim, by event id, without touching state or status.
  it('clears a claim on service.unclaimed without changing the event state or the object status', () => {
    const claimedEvent = { ...event('e1', 1, 'due', 5), claimed_by: 's1', claimed_by_name: 'Ерлан', claimed_at: base.ts };
    const s1 = run([hall2(5), started(6, hookah('k', '15', { events: [claimedEvent], status: 'yellow' }))]);
    expect(s1.state?.hookahs[0]?.events[0]?.claimed_by).toBe('s1');

    const s2 = run([unclaimed(7, 'e1')], s1);
    expect(s2.state?.hookahs[0]?.events[0]).toEqual({ ...claimedEvent, claimed_by: null, claimed_by_name: null, claimed_at: null });
    expect(s2.state?.hookahs[0]?.events[0]?.state).toBe('due');
    expect(s2.state?.hookahs[0]?.status).toBe('yellow');

    // tech.md §9 v6: a message about a hookah not in the store is ignored, the same rule every other type follows.
    const s3 = run([unclaimed(8, 'e1', 'gone')], s1);
    expect(s3.state).toEqual(s1.state);
  });

  it('moves a hookah inside the hall and keeps its times', () => {
    const s = run([hall2(5, [hookah('k', '15')]), transferred(6, '22')]);
    expect(s.state?.hookahs).toEqual([{ ...hookah('k', '15'), object_id: '22', status: 'yellow' }]);
  });

  it('drops a hookah that moved to another hall', () => {
    const s = run([hall2(5, [hookah('k', '15')]), transferred(6, 'v1-of-vip')]);
    expect(s.state?.hookahs).toEqual([]);
    expect(s.needsResync).toBe(false);
  });

  it('takes a snapshot when a hookah it does not know moves into the hall', () => {
    const s = run([hall2(5), transferred(6, '22', 'from-vip')]);
    expect(s.needsResync).toBe(true);
    expect(s.seq).toBe(6);
  });

  it('skips events about a hookah the snapshot already left out', () => {
    const before = run([hall2(5, [hookah('k', '15')])]);
    const s = run([finished(6, 'gone'), due(7, event('x', 1, 'due', 5), 'yellow', 'gone'), expired(8, 'gone'), transferred(9, 'v1', 'gone')], before);
    expect(s.state).toBe(before.state);
    expect(s.seq).toBe(9);
    expect(s.needsResync).toBe(false);
  });

  it('gives the same store when the snapshot already holds the started hookah', () => {
    const h = hookah('k', '15');
    const once = run([hall2(5, [h])]);
    const again = run([started(6, h)], once);
    expect(again.state?.hookahs).toEqual(once.state?.hookahs);
  });

  it('still asks for a snapshot on a gap before a hookah event', () => {
    const s = run([hall2(5), started(7, hookah('k', '15'))]);
    expect(s.needsResync).toBe(true);
    expect(s.state?.hookahs).toEqual([]);
  });
});

// tech.md §12 v6: the REST answer reaches the map before its WS event.
describe('withHookahAnswer', () => {
  it('adds a started hookah and replaces a known one', () => {
    const s = run([hall2(5)]);
    const added = withHookahAnswer(s, hookah('k', '15'));
    expect(added.state?.hookahs).toEqual([hookah('k', '15')]);
    expect(withHookahAnswer(added, hookah('k', '22')).state?.hookahs).toEqual([hookah('k', '22')]);
    expect(added.seq).toBe(5);
  });

  it('removes a finished hookah and one that left for another hall', () => {
    const s = run([hall2(5, [hookah('k', '15'), hookah('m', '22')])]);
    expect(withHookahAnswer(s, hookah('k', '15', { state: 'finished', status: 'free' })).state?.hookahs.map((h) => h.id)).toEqual(['m']);
    expect(withHookahAnswer(s, hookah('m', 'v1', { hall_id: 'vip' })).state?.hookahs.map((h) => h.id)).toEqual(['k']);
  });

  it('ignores an answer before the first snapshot', () => {
    expect(withHookahAnswer(initialHallState, hookah('k', '15'))).toBe(initialHallState);
  });

  it('agrees with the WS event that follows', () => {
    const s = run([hall2(5)]);
    const h = hookah('k', '15');
    expect(run([started(6, h)], withHookahAnswer(s, h)).state?.hookahs).toEqual(run([started(6, h)], s).state?.hookahs);
  });
});

const claimOf = (seq: number, eventId: string, name = 'Тимур'): ServerEnvelope => ({
  ...base,
  type: 'service.claimed',
  seq,
  data: { event_id: eventId, hookah_id: 'k', claimed_by: 's2', claimed_by_name: name, claimed_at: '2026-09-23T18:15:20Z' },
});
const confirmOf = (seq: number, eventId: string, early = false): ServerEnvelope => ({
  ...base,
  type: 'service.confirmed',
  seq,
  data: {
    event_id: eventId,
    hookah_id: 'k',
    confirmed_by: 's2',
    confirmed_by_name: 'Тимур',
    confirmed_at: '2026-09-23T18:16:30Z',
    confirmed_early: early,
    status: 'green',
  },
});

// tech.md §9 v7: claims and confirmations reach the store without a snapshot.
describe('claims and confirmations in the hall reducer', () => {
  const due15 = event('e2', 2, 'due', 15);
  const live = () => run([hall2(5, [hookah('k', '15', { status: 'yellow', events: [event('e1', 1, 'confirmed', 5), due15] })])]);

  it('names the taker of a task and keeps the color', () => {
    const s = run([claimOf(6, 'e2')], live());
    const e = s.state?.hookahs[0]?.events[1];
    expect(e).toEqual({ ...due15, claimed_by: 's2', claimed_by_name: 'Тимур', claimed_at: '2026-09-23T18:15:20Z' });
    expect(s.state?.hookahs[0]?.status).toBe('yellow');
    expect(s.needsResync).toBe(false);
  });

  it('marks a task done with its confirmer and takes the status of the event', () => {
    const s = run([claimOf(6, 'e2'), confirmOf(7, 'e2')], live());
    const e = s.state?.hookahs[0]?.events[1];
    expect(e).toMatchObject({
      state: 'confirmed',
      claimed_by_name: 'Тимур',
      confirmed_by: 's2',
      confirmed_by_name: 'Тимур',
      confirmed_at: '2026-09-23T18:16:30Z',
      confirmed_early: false,
      due_at: due15.due_at,
    });
    expect(s.state?.hookahs[0]?.status).toBe('green');
    expect(s.seq).toBe(7);
  });

  it('keeps the early flag of a confirmation ahead of time', () => {
    const s = run([confirmOf(6, 'e2', true)], live());
    expect(s.state?.hookahs[0]?.events[1]?.confirmed_early).toBe(true);
  });

  it('gives the same store when a confirmation arrives twice in a new snapshot', () => {
    const once = run([confirmOf(6, 'e2')], live());
    const snap = hall2(6, once.state?.hookahs ?? []);
    const again = run([snap, confirmOf(7, 'e2')], once);
    expect(again.state?.hookahs).toEqual(once.state?.hookahs);
  });
});

// tech.md §9 v7: the answer of claim and confirm reaches the screen before its WS event.
describe('withEventAnswer', () => {
  const due15 = event('e2', 2, 'due', 15);
  const live = () => run([hall2(5, [hookah('k', '15', { events: [event('e1', 1, 'pending', 5), due15] })])]);

  it('replaces the event of its hookah by id', () => {
    const answer = { ...due15, claimed_by: 's2', claimed_by_name: 'Тимур', claimed_at: '2026-09-23T18:15:20Z' };
    const s = withEventAnswer(live(), answer);
    expect(s.state?.hookahs[0]?.events).toEqual([event('e1', 1, 'pending', 5), answer]);
    expect(s.seq).toBe(5);
  });

  it('ignores an event of a hookah the store does not hold and a store without a snapshot', () => {
    const s = live();
    expect(withEventAnswer(s, { ...due15, hookah_id: 'gone' }).state).toBe(s.state);
    expect(withEventAnswer(initialHallState, due15)).toBe(initialHallState);
  });

  it('agrees with the WS event that follows', () => {
    const answer = { ...due15, claimed_by: 's2', claimed_by_name: 'Тимур', claimed_at: '2026-09-23T18:15:20Z' };
    expect(run([claimOf(6, 'e2')], withEventAnswer(live(), answer)).state?.hookahs).toEqual(run([claimOf(6, 'e2')], live()).state?.hookahs);
  });
});
