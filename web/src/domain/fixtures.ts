// Type guards for the shared JSON fixtures in /contracts/fixtures. Test-only helpers, kept out of
// *.test.ts so both domain test files can import them; they never reach the app bundle.
import type { EventKind, EventState, HookahState, Plan, PlanStep, TableStatus } from '../api/types';

type Obj = Record<string, unknown>;

export const isObj = (u: unknown): u is Obj => typeof u === 'object' && u !== null && !Array.isArray(u);
const isStr = (u: unknown): u is string => typeof u === 'string';
const isNum = (u: unknown): u is number => typeof u === 'number' && Number.isFinite(u);

const EVENT_KINDS: readonly string[] = ['check', 'shake', 'replace', 'bowl', 'expire', 'custom'];
const EVENT_STATES: readonly string[] = ['pending', 'due', 'confirmed', 'missed', 'cancelled'];
const HOOKAH_STATES: readonly string[] = ['active', 'expired', 'finished'];
const STATUSES: readonly string[] = ['free', 'green', 'yellow', 'red'];

function fail(what: string): never {
  throw new Error(`fixture: invalid ${what}`);
}

function eventKind(u: unknown): EventKind {
  return isStr(u) && EVENT_KINDS.includes(u) ? (u as EventKind) : fail('event kind');
}

function planStep(u: unknown): PlanStep {
  if (!isObj(u) || !isStr(u.title) || !isNum(u.offset_sec)) fail('plan step');
  const step: PlanStep = { kind: eventKind(u.kind), title: u.title, offset_sec: u.offset_sec };
  if (u.repeat_every_sec !== undefined) {
    if (!isNum(u.repeat_every_sec)) fail('repeat_every_sec');
    step.repeat_every_sec = u.repeat_every_sec;
  }
  return step;
}

export function parsePlan(u: unknown): Plan {
  if (!isObj(u) || !Array.isArray(u.steps)) fail('plan');
  const nums = ['version', 'warn_before_sec', 'grace_sec', 'missed_after_sec', 'push_repeat_sec', 'push_max_attempts'] as const;
  for (const k of nums) if (!isNum(u[k])) fail(`plan.${k}`);
  return {
    version: u.version as number,
    steps: u.steps.map(planStep),
    warn_before_sec: u.warn_before_sec as number,
    grace_sec: u.grace_sec as number,
    missed_after_sec: u.missed_after_sec as number,
    push_repeat_sec: u.push_repeat_sec as number,
    push_max_attempts: u.push_max_attempts as number,
  };
}

export type PlanCase = {
  name: string;
  started_at: string;
  plan: Plan;
  expected: { seq: number; kind: EventKind; title: string; due_at: string }[];
};

export function parsePlanCases(u: unknown): PlanCase[] {
  if (!isObj(u) || !Array.isArray(u.cases)) fail('plan cases');
  return u.cases.map((c: unknown) => {
    if (!isObj(c) || !isStr(c.name) || !isStr(c.started_at) || !Array.isArray(c.expected)) fail('plan case');
    return {
      name: c.name,
      started_at: c.started_at,
      plan: parsePlan(c.plan),
      expected: c.expected.map((e: unknown) => {
        if (!isObj(e) || !isNum(e.seq) || !isStr(e.title) || !isStr(e.due_at)) fail('expected event');
        return { seq: e.seq, kind: eventKind(e.kind), title: e.title, due_at: e.due_at };
      }),
    };
  });
}

export type StatusCase = {
  name: string;
  now: string;
  warn_before_sec: number;
  grace_sec: number;
  hookah: { state: HookahState; events: { state: EventState; due_at: string }[] } | null;
  expected: TableStatus;
};

export function parseStatusCases(u: unknown): StatusCase[] {
  if (!isObj(u) || !Array.isArray(u.cases)) fail('status cases');
  return u.cases.map((c: unknown) => {
    if (!isObj(c) || !isStr(c.name) || !isStr(c.now) || !isNum(c.warn_before_sec) || !isNum(c.grace_sec)) fail('status case');
    if (!isStr(c.expected) || !STATUSES.includes(c.expected)) fail('expected status');
    let hookah: StatusCase['hookah'] = null;
    if (c.hookah !== null) {
      const h = c.hookah;
      if (!isObj(h) || !isStr(h.state) || !HOOKAH_STATES.includes(h.state) || !Array.isArray(h.events)) fail('hookah');
      hookah = {
        state: h.state as HookahState,
        events: h.events.map((e: unknown) => {
          if (!isObj(e) || !isStr(e.state) || !EVENT_STATES.includes(e.state) || !isStr(e.due_at)) fail('event');
          return { state: e.state as EventState, due_at: e.due_at };
        }),
      };
    }
    return {
      name: c.name,
      now: c.now,
      warn_before_sec: c.warn_before_sec,
      grace_sec: c.grace_sec,
      hookah,
      expected: c.expected as TableStatus,
    };
  });
}
