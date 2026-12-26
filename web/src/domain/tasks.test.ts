import { describe, expect, it } from 'vitest';

import type { EventKind, EventState, HallObject, Hookah, ServiceEvent } from '../api/types';
import { confirmableEvents, hallStats, hallTasks, hookahStatus, lifeProgress, missedCount, missedTasks, objectCaption, objectStatuses, upcomingTasks } from './tasks';

const T0 = Date.parse('2026-09-23T18:00:00Z');
const at = (minutes: number, seconds = 0) => T0 + minutes * 60_000 + seconds * 1000;
const iso = (t: number) => new Date(t).toISOString();

const object = (id: string, kind: HallObject['kind'] = 'table'): HallObject => ({
  id, hall_id: 'h', kind, label: id, shape: 'rect', x: 0, y: 0, w: 8, h: 6, rotation: 0, seats: 4,
});
const objects = [object('2'), object('10'), object('15'), object('Б1', 'bar_seat'), object('wall', 'partition')];

let n = 0;
const ev = (minute: number, state: EventState, kind: EventKind = 'shake', title = 'Стряхните угли'): ServiceEvent => ({
  id: `e${(n += 1)}`, hookah_id: 'k', seq: n, kind, title, due_at: iso(at(minute)), state,
  claimed_by: null, claimed_by_name: null, claimed_at: null, confirmed_by: null, confirmed_by_name: null, confirmed_at: null, confirmed_early: false,
});

// A hookah started at T0 under the default thresholds: warn 60 s, grace 120 s, life 1:20.
const hookah = (id: string, objectId: string, events: ServiceEvent[], over: Partial<Hookah> = {}): Hookah => ({
  id, object_id: objectId, hall_id: 'h', state: 'active', started_at: iso(T0), expires_at: iso(at(80)), finished_at: null,
  started_by: 's', started_by_name: 'Ерлан', started_offset_sec: 0, status: 'green', warn_before_sec: 60, grace_sec: 120,
  events: events.map((e) => ({ ...e, hookah_id: id })), ...over,
});

const summary = (tasks: ReturnType<typeof hallTasks>) => tasks.map((t) => [t.objectId, t.kind, t.tone]);

describe('hallTasks (tech.md §7 v6)', () => {
  it('lists due events and pending ones within warn_before_sec, nothing else', () => {
    const h = hookah('k', '15', [ev(5, 'confirmed', 'check'), ev(15, 'due'), ev(16, 'pending', 'custom'), ev(30, 'pending', 'replace'), ev(80, 'pending', 'expire')]);
    expect(summary(hallTasks(objects, [h], at(15, 30)))).toEqual([
      ['15', 'shake', 'yellow'],
      ['15', 'custom', 'yellow'],
    ]);
  });

  it('turns a due task red once grace_sec has passed', () => {
    const h = hookah('k', '15', [ev(15, 'due')]);
    expect(hallTasks(objects, [h], at(16, 59))[0]?.tone).toBe('yellow');
    expect(hallTasks(objects, [h], at(17))[0]?.tone).toBe('red');
  });

  it('uses the thresholds of the hookah, not of the venue', () => {
    const h = hookah('k', '15', [ev(15, 'pending')], { warn_before_sec: 300 });
    expect(hallTasks(objects, [h], at(10))).toHaveLength(1);
    expect(hallTasks(objects, [{ ...h, warn_before_sec: 60 }], at(10))).toHaveLength(0);
  });

  it('gives an expired hookah one red task with the expire title, counted from expires_at', () => {
    const h = hookah('k', '15', [ev(75, 'due'), ev(80, 'missed', 'expire', 'Кальян отработал ресурс')], { state: 'expired' });
    const tasks = hallTasks(objects, [h], at(95));
    expect(tasks).toEqual([
      {
        key: 'expired:k',
        objectId: '15',
        hookahId: 'k',
        kind: 'expire',
        title: 'Кальян отработал ресурс',
        deadlineMs: at(80),
        tone: 'red',
        // A missed expire event can no longer be taken; the master finishes or replaces the hookah.
        eventId: null,
        claimedBy: null,
        claimedByMe: false,
        confirmable: false,
      },
    ]);
  });

  it('lets the master take the due expire event of an expired hookah, never confirm it (tech.md §7 v7)', () => {
    const end = { ...ev(80, 'due', 'expire', 'Кальян отработал ресурс'), claimed_by: 's2', claimed_by_name: 'Тимур' };
    const h = hookah('k', '15', [ev(75, 'due'), end], { state: 'expired' });
    const [task] = hallTasks(objects, [h], at(81));
    expect(task).toMatchObject({ key: 'expired:k', eventId: end.id, claimedBy: 'Тимур', confirmable: false });
  });

  it('sets claimedByMe on an expired hookah too, once the taker matches staffId', () => {
    const end = { ...ev(80, 'due', 'expire', 'Кальян отработал ресурс'), claimed_by: 's1', claimed_by_name: 'Я' };
    const h = hookah('k', '15', [ev(75, 'due'), end], { state: 'expired' });
    const [task] = hallTasks(objects, [h], at(81), 's1');
    expect(task?.claimedByMe).toBe(true);
  });

  it('carries the event, its taker and whether «Выполнено» applies (tech.md §12 v7)', () => {
    const taken = { ...ev(15, 'due'), claimed_by: 's2', claimed_by_name: 'Тимур' };
    const soon = ev(16, 'pending', 'custom');
    const end = ev(16, 'pending', 'expire', 'Кальян отработал ресурс');
    const h = hookah('k', '15', [taken, soon, end]);
    expect(hallTasks(objects, [h], at(15, 30)).map((t) => [t.eventId, t.claimedBy, t.confirmable])).toEqual([
      [taken.id, 'Тимур', true],
      [soon.id, null, true],
      [end.id, null, false],
    ]);
  });

  // tech.md §12 v12, P5: the strip and the lists swap the taker's badge for a «Выполнено» button on
  // a task the current master claimed themselves.
  it('sets claimedByMe only for the event the given staffId itself claimed', () => {
    const mine = { ...ev(15, 'due'), claimed_by: 's1', claimed_by_name: 'Я' };
    const theirs = { ...ev(15, 'due', 'check'), claimed_by: 's2', claimed_by_name: 'Тимур' };
    const unclaimed = ev(15, 'due', 'bowl');
    const h = hookah('k', '15', [mine, theirs, unclaimed]);
    expect(hallTasks(objects, [h], at(15, 30), 's1').map((t) => [t.eventId, t.claimedByMe])).toEqual([
      [mine.id, true],
      [theirs.id, false],
      [unclaimed.id, false],
    ]);
  });

  it('never sets claimedByMe when no staffId is given', () => {
    const mine = { ...ev(15, 'due'), claimed_by: 's1', claimed_by_name: 'Я' };
    const h = hookah('k', '15', [mine]);
    expect(hallTasks(objects, [h], at(15, 30))[0]?.claimedByMe).toBe(false);
  });

  it('drops missed and confirmed events: they need no action', () => {
    const h = hookah('k', '15', [ev(5, 'missed', 'check'), ev(15, 'confirmed')]);
    expect(hallTasks(objects, [h], at(20))).toEqual([]);
  });

  it('sorts by deadline, then by object label in numeric order', () => {
    const hookahs = [
      hookah('a', '15', [ev(15, 'due')]),
      hookah('b', '10', [ev(10, 'due')]),
      hookah('c', '2', [ev(15, 'due')]),
      hookah('d', 'Б1', [ev(16, 'pending')]),
    ];
    expect(hallTasks(objects, hookahs, at(15, 30)).map((t) => t.objectId)).toEqual(['10', '2', '15', 'Б1']);
  });

  it('ignores hookahs on objects the hall does not hold or on a partition', () => {
    const hookahs = [hookah('a', 'gone', [ev(15, 'due')]), hookah('b', 'wall', [ev(15, 'due')])];
    expect(hallTasks(objects, hookahs, at(16))).toEqual([]);
  });
});

describe('upcomingTasks', () => {
  it('shows the nearest pending event of each hookah without a task, by deadline', () => {
    const busy = hookah('a', '15', [ev(15, 'due'), ev(30, 'pending')]);
    const calm = hookah('b', '10', [ev(45, 'pending'), ev(30, 'pending', 'replace')]);
    const calmer = hookah('c', '2', [ev(60, 'pending', 'bowl')]);
    const now = at(16);
    const tasks = hallTasks(objects, [busy, calm, calmer], now);
    expect(upcomingTasks(objects, [busy, calm, calmer], tasks).map((t) => [t.objectId, t.kind, t.tone])).toEqual([
      ['10', 'replace', 'neutral'],
      ['2', 'bowl', 'neutral'],
    ]);
  });

  it('leaves out expired hookahs and partitions', () => {
    const hookahs = [hookah('a', '15', [ev(80, 'pending', 'expire')], { state: 'expired' }), hookah('b', 'wall', [ev(30, 'pending')])];
    expect(upcomingTasks(objects, hookahs, [])).toEqual([]);
  });
});

// tech.md §12 v13, P3: a missed event stays missed, so the group never changes without a new snapshot.
describe('missedTasks', () => {
  it('lists one informational row per missed event, never claimed and never confirmable', () => {
    const missedEvent = ev(5, 'missed', 'check');
    const h = hookah('k', '15', [missedEvent, ev(15, 'due')]);
    expect(missedTasks(objects, [h])).toEqual([
      {
        key: missedEvent.id,
        objectId: '15',
        hookahId: 'k',
        kind: 'check',
        title: 'Стряхните угли',
        deadlineMs: at(5),
        tone: 'red',
        eventId: null,
        claimedBy: null,
        claimedByMe: false,
        confirmable: false,
      },
    ]);
  });

  it('sorts by deadline, then by object label, like the other groups', () => {
    const hookahs = [hookah('a', '15', [ev(15, 'missed')]), hookah('b', '10', [ev(10, 'missed')]), hookah('c', '2', [ev(15, 'missed')])];
    expect(missedTasks(objects, hookahs).map((t) => t.objectId)).toEqual(['10', '2', '15']);
  });

  it('ignores hookahs off the hall and events that are not missed', () => {
    const live = hookah('a', '15', [ev(5, 'due'), ev(10, 'confirmed'), ev(15, 'pending')]);
    const gone = hookah('b', 'gone', [ev(5, 'missed')]);
    expect(missedTasks(objects, [live, gone])).toEqual([]);
  });
});

describe('missedCount', () => {
  it('sums missed events across every hookah given', () => {
    const a = hookah('a', '15', [ev(5, 'missed'), ev(10, 'due')]);
    const b = hookah('b', '10', [ev(5, 'missed'), ev(15, 'missed')]);
    expect(missedCount([a, b])).toBe(3);
  });

  it('is zero without a missed event, partitions and all', () => {
    expect(missedCount([hookah('a', '15', [ev(5, 'due')])])).toBe(0);
    expect(missedCount([])).toBe(0);
  });
});

describe('statuses, stats and captions', () => {
  const green = hookah('a', '15', [ev(30, 'pending')]);
  const yellow = hookah('b', '10', [ev(15, 'due')]);
  const red = hookah('c', '2', [ev(5, 'due', 'check')]);
  const expired = hookah('d', 'Б1', [], { state: 'expired' });
  const now = at(15, 30);

  it('computes each status locally, the same as the server', () => {
    expect(objectStatuses([green, yellow, red, expired], now)).toEqual({ '15': 'green', '10': 'yellow', '2': 'red', Б1: 'red' });
    expect(hookahStatus(green, at(29))).toBe('yellow');
  });

  it('counts busy tables and bar seats against all of them, partitions aside', () => {
    expect(hallStats(objects, [green, yellow, red, expired], now)).toEqual({ occupied: 4, serviceable: 4, soon: 1, late: 2 });
    expect(hallStats(objects, [], now)).toEqual({ occupied: 0, serviceable: 4, soon: 0, late: 0 });
  });

  it('captions minutes from the start, or overdue minutes from the earliest deadline when red', () => {
    expect(objectCaption(green, now)).toEqual({ minutes: 15, overdue: false });
    expect(objectCaption(yellow, now)).toEqual({ minutes: 15, overdue: false });
    expect(objectCaption(red, now)).toEqual({ minutes: 10, overdue: true });
    expect(objectCaption(expired, at(83, 59))).toEqual({ minutes: 3, overdue: true });
  });

  it('measures the ring as the share of life gone', () => {
    expect(lifeProgress(green, T0)).toBe(0);
    expect(lifeProgress(green, at(20))).toBe(0.25);
    expect(lifeProgress(green, at(200))).toBe(1);
  });
});

// tech.md §7 v7 and §12 v7: the timeline offers «Выполнено» exactly where the server accepts it.
describe('confirmableEvents', () => {
  it('offers due events and the nearest pending event of each kind, never the expire event', () => {
    const due = ev(15, 'due');
    const shake30 = ev(30, 'pending');
    const shake45 = ev(45, 'pending');
    const replace = ev(30, 'pending', 'replace');
    const end = ev(80, 'pending', 'expire');
    const done = ev(5, 'confirmed', 'check');
    const missed = ev(10, 'missed', 'check');
    const h = hookah('k', '15', [done, missed, due, shake30, replace, shake45, end]);
    expect(confirmableEvents(h)).toEqual(new Set([due.id, shake30.id, replace.id]));
  });

  it('breaks a tie of two pending events of one kind by seq', () => {
    const first = ev(30, 'pending', 'custom');
    const second = ev(30, 'pending', 'custom');
    expect(confirmableEvents(hookah('k', '15', [second, first].sort((a, b) => b.seq - a.seq)))).toEqual(new Set([first.id]));
  });

  it('offers nothing on an expired hookah: it needs a finish or a replacement', () => {
    const h = hookah('k', '15', [ev(75, 'due'), ev(80, 'due', 'expire')], { state: 'expired' });
    expect(confirmableEvents(h)).toEqual(new Set());
  });
});
