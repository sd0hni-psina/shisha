import type { EventKind, Plan, PlanInvalidDetails, PlanInvalidReason, PlanStep } from '../api/types';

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

/** A plan whose step kinds are still unchecked strings, as validatePlan takes it. Every Plan is one. */
export type PlanToCheck = Omit<Plan, 'steps'> & { steps: readonly (Omit<PlanStep, 'kind'> & { kind: string })[] };

const KINDS: readonly string[] = Object.keys(PRIORITY);

// Limits of tech.md §7 and §7 v8, the same numbers as domain/plan.go.
export const PLAN_LIMITS = {
  steps: { min: 1, max: 12 },
  title: { min: 1, max: 120 },
  offset: { min: 60, max: 86400 },
  repeat: { min: 120, max: 86400 },
  grace: { min: 30, max: 900 },
  warn: { min: 0, max: 300 },
  missedMax: 3600,
  // v13: counted from when a task turns red (due_at + grace_sec), not from due_at.
  escalateAfter: { min: 30, max: 3600 },
  pushRepeat: { min: 60, max: 900 },
  pushAttempts: { min: 1, max: 10 },
} as const;

const outside = (v: number, r: { min: number; max: number }) => v < r.min || v > r.max;

// Go counts runes after strings.TrimSpace; spreading a string counts code points, the same thing.
const titleLength = (title: string) => [...title.trim()].length;

function stepIssue(s: PlanToCheck['steps'][number]): [PlanInvalidReason, string] | null {
  if (!KINDS.includes(s.kind)) {
    return ['step_kind_invalid', 'kind'];
  }
  if (outside(titleLength(s.title), PLAN_LIMITS.title)) {
    return ['step_title_length', 'title'];
  }
  if (outside(s.offset_sec, PLAN_LIMITS.offset)) {
    return ['step_offset_range', 'offset_sec'];
  }
  if (s.repeat_every_sec !== undefined && outside(s.repeat_every_sec, PLAN_LIMITS.repeat)) {
    return ['step_repeat_range', 'repeat_every_sec'];
  }
  return null;
}

const issue = (reason: PlanInvalidReason, field: string): PlanInvalidDetails => ({ reason, field });

/**
 * The first rule of tech.md §7 v8 the plan breaks, with the field that carries it, or null for a valid
 * plan. Checks run in the order of the v8 table, as domain.ValidatePlan does on the server; both read
 * /contracts/fixtures/plan_invalid_cases.json, so the plan editor marks the field the server would.
 */
export function validatePlan(p: PlanToCheck): PlanInvalidDetails | null {
  if (outside(p.steps.length, PLAN_LIMITS.steps)) {
    return issue('steps_count', 'steps');
  }
  for (const [i, s] of p.steps.entries()) {
    const found = stepIssue(s);
    if (found !== null) {
      return issue(found[0], `steps[${i}].${found[1]}`);
    }
  }
  let expireIdx = -1;
  for (const [i, s] of p.steps.entries()) {
    if (s.kind !== 'expire') {
      continue;
    }
    if (expireIdx >= 0) {
      return issue('expire_duplicate', `steps[${i}].kind`);
    }
    expireIdx = i;
  }
  const expire = p.steps[expireIdx];
  if (expire === undefined) {
    return issue('expire_missing', 'steps');
  }
  if (expire.repeat_every_sec !== undefined) {
    return issue('expire_repeat', `steps[${expireIdx}].repeat_every_sec`);
  }
  const late = p.steps.findIndex((s, i) => i !== expireIdx && s.offset_sec >= expire.offset_sec);
  if (late >= 0) {
    return issue('expire_not_last', `steps[${late}].offset_sec`);
  }
  if (outside(p.grace_sec, PLAN_LIMITS.grace)) {
    return issue('grace_range', 'grace_sec');
  }
  if (outside(p.warn_before_sec, PLAN_LIMITS.warn)) {
    return issue('warn_before_range', 'warn_before_sec');
  }
  if (p.missed_after_sec <= p.grace_sec || p.missed_after_sec > PLAN_LIMITS.missedMax) {
    return issue('missed_after_range', 'missed_after_sec');
  }
  if (outside(p.push_repeat_sec, PLAN_LIMITS.pushRepeat)) {
    return issue('push_repeat_range', 'push_repeat_sec');
  }
  if (outside(p.push_max_attempts, PLAN_LIMITS.pushAttempts)) {
    return issue('push_attempts_range', 'push_max_attempts');
  }
  if (outside(p.escalate_after_sec, PLAN_LIMITS.escalateAfter) || p.grace_sec + p.escalate_after_sec >= p.missed_after_sec) {
    return issue('escalate_after_range', 'escalate_after_sec');
  }
  return null;
}
