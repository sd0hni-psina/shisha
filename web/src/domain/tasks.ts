import type { EventKind, HallObject, Hookah, ServiceEvent, TableStatus } from '../api/types';
import { tableStatus } from './status';

// Tasks, counters and map captions of a hall, tech.md §7 v6 "Задачи зала". Pure: time comes in as
// serverNow(), thresholds from each hookah, and the UI adds the words from ru.ts.

/** red: overdue past grace or an expired hookah; yellow: due or close; neutral: later, in «Дальше». */
export type TaskTone = 'red' | 'yellow' | 'neutral';

export type Task = {
  /** The event id, or "expired:<hookah id>" for the one task of an expired hookah. */
  key: string;
  objectId: string;
  hookahId: string;
  kind: EventKind;
  title: string;
  deadlineMs: number;
  tone: TaskTone;
  /** The event «Беру» and «Выполнено» act on; null when nobody can take it any more. */
  eventId: string | null;
  /** Name of the master who took the task. */
  claimedBy: string | null;
  /** v12 (P5): whether the current master is the one who claimed it. Always false when nobody did. */
  claimedByMe: boolean;
  /** Whether «Выполнено» applies: never to the expire event, whose answer is a finish (tech.md §7 v7). */
  confirmable: boolean;
};

const ms = (iso: string) => Date.parse(iso);

/** Status of a live hookah at nowMs under its own plan_snapshot thresholds (tech.md §11 v6). */
export function hookahStatus(h: Hookah, nowMs: number): TableStatus {
  return tableStatus({ hookah: h, nowMs, warnBeforeSec: h.warn_before_sec, graceSec: h.grace_sec });
}

/** Status of every object that holds a hookah; an object missing from the map is free. */
export function objectStatuses(hookahs: Hookah[], nowMs: number): Record<string, TableStatus> {
  const out: Record<string, TableStatus> = {};
  for (const h of hookahs) {
    out[h.object_id] = hookahStatus(h, nowMs);
  }
  return out;
}

/** Labels of the tables and bar seats; partitions never give tasks or counts. */
function serviceable(objects: HallObject[]): Map<string, string> {
  return new Map(objects.filter((o) => o.kind !== 'partition').map((o) => [o.id, o.label]));
}

const open = (e: ServiceEvent) => e.state === 'due' || e.state === 'pending';

/**
 * Events of an active hookah the server confirms now (tech.md §7 v7): every due event and the nearest
 * pending event of each kind, earliest due_at then lowest seq, never the expire event. An expired hookah
 * offers none: its answer is a finish or a replacement.
 */
export function confirmableEvents(h: Hookah): Set<string> {
  const out = new Set<string>();
  if (h.state !== 'active') {
    return out;
  }
  const nearest = new Map<EventKind, ServiceEvent>();
  for (const e of h.events) {
    if (e.kind === 'expire') {
      continue;
    }
    if (e.state === 'due') {
      out.add(e.id);
    } else if (e.state === 'pending') {
      const best = nearest.get(e.kind);
      if (best === undefined || ms(e.due_at) < ms(best.due_at) || (ms(e.due_at) === ms(best.due_at) && e.seq < best.seq)) {
        nearest.set(e.kind, e);
      }
    }
  }
  for (const e of nearest.values()) {
    out.add(e.id);
  }
  return out;
}

function tasksOf(h: Hookah, nowMs: number, staffId: string | null): Task[] {
  const base = { objectId: h.object_id, hookahId: h.id };
  if (h.state === 'expired') {
    const expire = h.events.find((e) => e.kind === 'expire');
    const takeable = expire !== undefined && open(expire);
    return [
      {
        ...base,
        key: `expired:${h.id}`,
        kind: 'expire',
        title: expire?.title ?? '',
        deadlineMs: ms(h.expires_at),
        tone: 'red',
        eventId: takeable ? expire.id : null,
        claimedBy: takeable ? expire.claimed_by_name : null,
        claimedByMe: takeable && staffId !== null && expire.claimed_by === staffId,
        confirmable: false,
      },
    ];
  }
  if (h.state !== 'active') {
    return [];
  }
  const confirmable = confirmableEvents(h);
  const out: Task[] = [];
  for (const e of h.events) {
    const due = ms(e.due_at);
    const event = {
      key: e.id,
      kind: e.kind,
      title: e.title,
      deadlineMs: due,
      eventId: e.id,
      claimedBy: e.claimed_by_name,
      claimedByMe: staffId !== null && e.claimed_by === staffId,
      confirmable: confirmable.has(e.id),
    };
    if (e.state === 'due') {
      out.push({ ...base, ...event, tone: nowMs >= due + h.grace_sec * 1000 ? 'red' : 'yellow' });
    } else if (e.state === 'pending' && due - nowMs <= h.warn_before_sec * 1000) {
      out.push({ ...base, ...event, tone: 'yellow' });
    }
  }
  return out;
}

function byUrgency(labels: Map<string, string>) {
  return (a: Task, b: Task) =>
    a.deadlineMs - b.deadlineMs || (labels.get(a.objectId) ?? '').localeCompare(labels.get(b.objectId) ?? '', 'ru', { numeric: true });
}

/**
 * The «Требуют внимания» list: due events, pending ones within warn_before_sec, one task per expired
 * hookah, by deadline then by object label. The tab bar counter is its length. staffId decides
 * Task.claimedByMe (v12, P5); omit it where the UI only needs the count or the taker's name.
 */
export function hallTasks(objects: HallObject[], hookahs: Hookah[], nowMs: number, staffId: string | null = null): Task[] {
  const labels = serviceable(objects);
  return hookahs
    .filter((h) => labels.has(h.object_id))
    .flatMap((h) => tasksOf(h, nowMs, staffId))
    .sort(byUrgency(labels));
}

/** The «Дальше» group: the nearest pending event of each active hookah that has no task yet. */
export function upcomingTasks(objects: HallObject[], hookahs: Hookah[], tasks: Task[]): Task[] {
  const labels = serviceable(objects);
  const busy = new Set(tasks.map((t) => t.hookahId));
  const out: Task[] = [];
  for (const h of hookahs) {
    if (h.state !== 'active' || busy.has(h.id) || !labels.has(h.object_id)) {
      continue;
    }
    const next = h.events.filter((e) => e.state === 'pending').sort((a, b) => ms(a.due_at) - ms(b.due_at))[0];
    if (next !== undefined) {
      out.push({
        key: next.id,
        objectId: h.object_id,
        hookahId: h.id,
        kind: next.kind,
        title: next.title,
        deadlineMs: ms(next.due_at),
        tone: 'neutral',
        eventId: next.id,
        claimedBy: next.claimed_by_name,
        // «Дальше» never gets a confirm button, whoever claimed it (tech.md §12 v12, P5).
        claimedByMe: false,
        confirmable: confirmableEvents(h).has(next.id),
      });
    }
  }
  return out.sort(byUrgency(labels));
}

/**
 * The «Пропущено» group (tech.md §12 v13, P3): one informational row per missed event, by deadline then
 * by object label like the other groups. Nothing here is actionable, so eventId stays null: a missed
 * event offers neither a claim nor a confirm.
 */
export function missedTasks(objects: HallObject[], hookahs: Hookah[]): Task[] {
  const labels = serviceable(objects);
  const out: Task[] = [];
  for (const h of hookahs) {
    if (!labels.has(h.object_id)) {
      continue;
    }
    for (const e of h.events) {
      if (e.state === 'missed') {
        out.push({
          key: e.id,
          objectId: h.object_id,
          hookahId: h.id,
          kind: e.kind,
          title: e.title,
          deadlineMs: ms(e.due_at),
          tone: 'red',
          eventId: null,
          claimedBy: null,
          claimedByMe: false,
          confirmable: false,
        });
      }
    }
  }
  return out.sort(byUrgency(labels));
}

export type HallStats = { occupied: number; serviceable: number; soon: number; late: number };

/** The three Stat of the landscape layout: «Занято» N/M, «Скоро» and «Просрочено» by object status. */
export function hallStats(objects: HallObject[], hookahs: Hookah[], nowMs: number): HallStats {
  const labels = serviceable(objects);
  const stats: HallStats = { occupied: 0, serviceable: labels.size, soon: 0, late: 0 };
  for (const h of hookahs) {
    if (!labels.has(h.object_id)) {
      continue;
    }
    stats.occupied += 1;
    const status = hookahStatus(h, nowMs);
    if (status === 'yellow') {
      stats.soon += 1;
    } else if (status === 'red') {
      stats.late += 1;
    }
  }
  return stats;
}

/**
 * Count of missed events across every live hookah, for the hall bar's «Пропущено N» badge (tech.md
 * §12 v13, P3). A missed event stays missed for the rest of the hookah's life, so unlike hallStats
 * this needs no nowMs: the server already decided which events are missed.
 */
export function missedCount(hookahs: Hookah[]): number {
  let n = 0;
  for (const h of hookahs) {
    for (const e of h.events) {
      if (e.state === 'missed') {
        n += 1;
      }
    }
  }
  return n;
}

export type ObjectCaption = { minutes: number; overdue: boolean };

/**
 * The caption under the label of a busy object, in whole minutes rounded down: a red object counts from
 * its earliest deadline among due events and the expiry, any other from the start.
 */
export function objectCaption(h: Hookah, nowMs: number): ObjectCaption {
  if (hookahStatus(h, nowMs) === 'red') {
    const deadlines = h.events.filter((e) => e.state === 'due').map((e) => ms(e.due_at));
    if (h.state === 'expired') {
      deadlines.push(ms(h.expires_at));
    }
    const since = Math.min(...deadlines);
    return { minutes: Math.floor(Math.max(0, nowMs - since) / 60_000), overdue: true };
  }
  return { minutes: Math.floor(Math.max(0, nowMs - ms(h.started_at)) / 60_000), overdue: false };
}

/** Share of the hookah's life already gone, 0 to 1, for the ring of the object sheet. */
export function lifeProgress(h: Hookah, nowMs: number): number {
  const start = ms(h.started_at);
  const life = ms(h.expires_at) - start;
  if (!(life > 0)) {
    return 1;
  }
  return Math.min(1, Math.max(0, (nowMs - start) / life));
}
