import type { EventKind, Plan } from '../api/types';

export type PlannedEvent = { seq: number; kind: EventKind; title: string; due_at: string };

// Same-second collisions keep the higher kind, tech.md §7 rule 3.
const PRIORITY: Record<EventKind, number> = {
  expire: 6,
  bowl: 5,
  replace: 4,
  shake: 3,
  check: 2,
  custom: 1,
};

type Candidate = { offset: number; step: number; kind: EventKind; title: string };

// Kind priority decides; for two steps of one kind, which tech.md does not rank, the step listed
// first wins so the output stays deterministic (rule 5). Mirrors the server.
function beats(c: Candidate, o: Candidate): boolean {
  if (PRIORITY[c.kind] !== PRIORITY[o.kind]) {
    return PRIORITY[c.kind] > PRIORITY[o.kind];
  }
  return c.step < o.step;
}

/**
 * Expands a plan into the service events of a hookah started at startedAtIso (tech.md §7
 * "Материализация плана"), the same way domain.MaterializePlan does on the server. The client uses it
 * for the schedule preview of the plan editor; live hookahs always come with server-made events.
 */
export function materializePlan(plan: Plan, startedAtIso: string): PlannedEvent[] {
  const expire = plan.steps.find((s) => s.kind === 'expire');
  if (expire === undefined) {
    return [];
  }
  const end = expire.offset_sec;
  const byOffset = new Map<number, Candidate>();
  const consider = (c: Candidate) => {
    const current = byOffset.get(c.offset);
    if (current === undefined || beats(c, current)) {
      byOffset.set(c.offset, c);
    }
  };

  plan.steps.forEach((s, step) => {
    if (s.kind === 'expire') {
      return;
    }
    for (let off = s.offset_sec; off < end; ) {
      consider({ offset: off, step, kind: s.kind, title: s.title });
      if (s.repeat_every_sec === undefined || s.repeat_every_sec <= 0) {
        break;
      }
      off += s.repeat_every_sec;
    }
  });
  consider({ offset: end, step: -1, kind: 'expire', title: expire.title });

  const startMs = Date.parse(startedAtIso);
  return [...byOffset.keys()]
    .sort((a, b) => a - b)
    .map((off, i) => {
      const c = byOffset.get(off) as Candidate;
      return { seq: i + 1, kind: c.kind, title: c.title, due_at: new Date(startMs + off * 1000).toISOString() };
    });
}
