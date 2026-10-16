import { describe, expect, it } from 'vitest';

import planCasesJson from '../../../contracts/fixtures/plan_cases.json';
import planInvalidCasesJson from '../../../contracts/fixtures/plan_invalid_cases.json';
import statusCasesJson from '../../../contracts/fixtures/status_cases.json';
import { clockTime, dateTime, elapsedMs, formatClock, remainingMs, splitDuration, timeThenDate } from './countdown';
import { parsePlanCases, parsePlanInvalidCases, parseStatusCases } from './fixtures';
import { materializePlan, validatePlan } from './plan';
import { tableStatus } from './status';

// The same fixtures drive the Go tests: a rule change that reaches only one side fails here.
describe('materializePlan against contracts/fixtures/plan_cases.json', () => {
  const cases = parsePlanCases(planCasesJson);

  it('reads a non-empty fixture', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const got = materializePlan(c.plan, c.started_at);
    expect(got.map((e) => [e.seq, e.kind, e.title])).toEqual(c.expected.map((e) => [e.seq, e.kind, e.title]));
    // JS dates hold milliseconds, Go nanoseconds: compare instants, not strings.
    expect(got.map((e) => Date.parse(e.due_at))).toEqual(c.expected.map((e) => Date.parse(e.due_at)));
  });
});

// tech.md §7 v8: the editor marks the same field the server names in plan_invalid.
describe('validatePlan against contracts/fixtures/plan_invalid_cases.json', () => {
  const cases = parsePlanInvalidCases(planInvalidCasesJson);

  it('reads a non-empty fixture', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(validatePlan(c.plan)).toEqual(c.expected);
  });
});

describe('tableStatus against contracts/fixtures/status_cases.json', () => {
  const cases = parseStatusCases(statusCasesJson);

  it('reads a non-empty fixture', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(
      tableStatus({
        hookah: c.hookah,
        nowMs: Date.parse(c.now),
        warnBeforeSec: c.warn_before_sec,
        graceSec: c.grace_sec,
      }),
    ).toBe(c.expected);
  });
});

describe('countdown', () => {
  it.each([
    ['zero', 0, '00:00'],
    ['under a minute', 59_000, '00:59'],
    ['a minute', 60_000, '01:00'],
    ['just under an hour', 3_599_000, '59:59'],
    ['an hour switches to h:mm:ss', 3_600_000, '1:00:00'],
    ['the 1:20 hookah lifetime', 4_800_000, '1:20:00'],
    ['partial seconds round down', 42_999, '00:42'],
    ['negative values show their absolute value', -130_000, '02:10'],
  ])('formatClock: %s', (_name, ms, want) => {
    expect(formatClock(ms)).toBe(want);
  });

  it('splitDuration marks negative durations and splits the absolute value', () => {
    expect(splitDuration(-3_725_500)).toEqual({ negative: true, hours: 1, minutes: 2, seconds: 5 });
    expect(splitDuration(65_000)).toEqual({ negative: false, hours: 0, minutes: 1, seconds: 5 });
  });

  it('clockTime shows the venue clock, not the phone one, and survives an unknown zone', () => {
    const at = Date.parse('2026-09-23T15:58:00Z');
    expect(clockTime(at, 'Asia/Atyrau')).toBe('20:58');
    expect(clockTime(at, 'UTC')).toBe('15:58');
    expect(clockTime(at, 'Mars/Olympus')).toBe('15:58');
  });

  it('dateTime shows day, month and the venue clock, and survives an unknown zone', () => {
    const at = Date.parse('2026-09-23T20:58:00Z');
    expect(dateTime(at, 'Asia/Atyrau')).toBe('24.09 01:58');
    expect(dateTime(at, 'UTC')).toBe('23.09 20:58');
    expect(dateTime(at, 'Mars/Olympus')).toBe('23.09 20:58');
  });

  it('timeThenDate shows the venue clock then day and month, and survives an unknown zone', () => {
    const at = Date.parse('2026-09-23T20:58:00Z');
    expect(timeThenDate(at, 'Asia/Atyrau')).toBe('01:58 24.09');
    expect(timeThenDate(at, 'UTC')).toBe('20:58 23.09');
    expect(timeThenDate(at, 'Mars/Olympus')).toBe('20:58 23.09');
  });

  it('remainingMs turns negative after the deadline and elapsedMs counts from the start', () => {
    expect(remainingMs(10_000, 4_000)).toBe(6_000);
    expect(remainingMs(10_000, 12_000)).toBe(-2_000);
    expect(elapsedMs(4_000, 10_000)).toBe(6_000);
  });
});
