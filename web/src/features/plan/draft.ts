import type { EventKind, Plan, PlanStep } from '../../api/types';
import { materializePlan, PLAN_LIMITS } from '../../domain/plan';

// Pure edits of the plan draft of /settings/plan (tech.md §12 v8). The draft is a Plan in seconds;
// the screen shows minutes and never rounds a value it did not change.

export type AddableKind = Exclude<EventKind, 'expire'>;

export const ADDABLE_KINDS: readonly AddableKind[] = ['check', 'shake', 'replace', 'bowl', 'custom'];

/** A new step lands before the expire step, without a repeat, 300 seconds before the end and at 60 at least. */
export const NEW_STEP_LEAD_SEC = 300;

/** Steps the preview of tech.md §12 v8 shows. */
export const PREVIEW_SIZE = 10;

export const toMinutes = (sec: number) => sec / 60;
export const fromMinutes = (min: number) => Math.round(min * 60);

function withoutRepeat(step: PlanStep): PlanStep {
  return { kind: step.kind, title: step.title, offset_sec: step.offset_sec };
}

export function updateStep(plan: Plan, index: number, patch: Partial<Omit<PlanStep, 'repeat_every_sec'>>): Plan {
  return { ...plan, steps: plan.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) };
}

/** Turns the repeat of a step on with the step's own offset as the interval, or off. */
export function setRepeat(plan: Plan, index: number, repeat: number | null): Plan {
  return {
    ...plan,
    steps: plan.steps.map((s, i) => (i !== index ? s : repeat === null ? withoutRepeat(s) : { ...s, repeat_every_sec: repeat })),
  };
}

/** The interval a step gets when «Повторять» is picked: its offset, but never under the minimum repeat. */
export function defaultRepeat(step: PlanStep): number {
  return Math.max(PLAN_LIMITS.repeat.min, step.offset_sec);
}

export function addStep(plan: Plan, kind: AddableKind, title: string): Plan {
  const expireAt = plan.steps.findIndex((s) => s.kind === 'expire');
  const end = expireAt < 0 ? undefined : plan.steps[expireAt];
  const offset = Math.max(PLAN_LIMITS.offset.min, (end?.offset_sec ?? PLAN_LIMITS.offset.min + NEW_STEP_LEAD_SEC) - NEW_STEP_LEAD_SEC);
  const step: PlanStep = { kind, title, offset_sec: offset };
  const at = expireAt < 0 ? plan.steps.length : expireAt;
  return { ...plan, steps: [...plan.steps.slice(0, at), step, ...plan.steps.slice(at)] };
}

/** Removes a step; the expire step stays, a plan without it is never valid. */
export function removeStep(plan: Plan, index: number): Plan {
  if (plan.steps[index]?.kind === 'expire') {
    return plan;
  }
  return { ...plan, steps: plan.steps.filter((_, i) => i !== index) };
}

/** Whether the draft differs from the saved plan; an absent repeat and a missing key are the same. */
export function samePlan(a: Plan, b: Plan): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export type PreviewRow = { offsetSec: number; kind: EventKind; title: string };

const EPOCH = '2000-01-01T00:00:00.000Z';

/** The first tasks of a hookah started on the draft, by time (tech.md §17 slice 5). */
export function preview(plan: Plan, size = PREVIEW_SIZE): PreviewRow[] {
  const start = Date.parse(EPOCH);
  return materializePlan(plan, EPOCH)
    .slice(0, size)
    .map((e) => ({ offsetSec: (Date.parse(e.due_at) - start) / 1000, kind: e.kind, title: e.title }));
}

/** Time from the start as «ч:мм», the left column of the preview. */
export function offsetLabel(sec: number): string {
  const minutes = Math.floor(sec / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}
