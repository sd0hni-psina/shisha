import { describe, expect, it } from 'vitest';

import type { Plan } from '../../api/types';
import { validatePlan } from '../../domain/plan';
import { addStep, defaultRepeat, fromMinutes, offsetLabel, preview, removeStep, samePlan, setRepeat, toMinutes, updateStep } from './draft';

const plan: Plan = {
  version: 1,
  steps: [
    { kind: 'check', title: 'Проверьте кальян', offset_sec: 300 },
    { kind: 'shake', title: 'Стряхните угли', offset_sec: 900, repeat_every_sec: 900 },
    { kind: 'replace', title: 'Замените угли', offset_sec: 1800, repeat_every_sec: 1800 },
    { kind: 'bowl', title: 'Замените чашу', offset_sec: 3600 },
    { kind: 'expire', title: 'Кальян отработал ресурс', offset_sec: 4800 },
  ],
  warn_before_sec: 60,
  grace_sec: 120,
  missed_after_sec: 600,
  escalate_after_sec: 180,
  push_repeat_sec: 120,
  push_max_attempts: 3,
};

describe('plan draft', () => {
  it('previews the first ten tasks of the default plan by time (tech.md §17 slice 5)', () => {
    const rows = preview(plan);
    expect(rows.map((r) => [offsetLabel(r.offsetSec), r.kind])).toEqual([
      ['0:05', 'check'],
      ['0:15', 'shake'],
      ['0:30', 'replace'],
      ['0:45', 'shake'],
      ['1:00', 'bowl'],
      ['1:15', 'shake'],
      ['1:20', 'expire'],
    ]);
  });

  it('cuts the preview at ten tasks', () => {
    const often = setRepeat(updateStep(plan, 1, { offset_sec: 120 }), 1, 120);
    expect(preview(often)).toHaveLength(10);
  });

  it('moves shakes to every 12 minutes, the change of the slice 5 criterion', () => {
    const twelve = setRepeat(updateStep(plan, 1, { offset_sec: fromMinutes(12) }), 1, fromMinutes(12));
    expect(validatePlan(twelve)).toBeNull();
    expect(preview(twelve).filter((r) => r.kind === 'shake').map((r) => offsetLabel(r.offsetSec))).toEqual(['0:12', '0:24', '0:36', '0:48', '1:12']);
  });

  it('keeps an off-grid value as a fraction of a minute', () => {
    expect(toMinutes(330)).toBe(5.5);
    expect(fromMinutes(toMinutes(330) + 1)).toBe(390);
  });

  it('adds a step before the expire step, five minutes before the end', () => {
    const next = addStep(plan, 'custom', '');
    expect(next.steps[4]).toEqual({ kind: 'custom', title: '', offset_sec: 4500 });
    expect(next.steps[5]?.kind).toBe('expire');
    expect(addStep({ ...plan, steps: [{ kind: 'expire', title: 'Конец', offset_sec: 120 }] }, 'check', 'П').steps[0]?.offset_sec).toBe(60);
  });

  it('never removes the expire step', () => {
    expect(removeStep(plan, 4)).toBe(plan);
    expect(removeStep(plan, 0).steps.map((s) => s.kind)).toEqual(['shake', 'replace', 'bowl', 'expire']);
  });

  it('turns a repeat off without leaving the key behind', () => {
    const once = setRepeat(plan, 1, null);
    expect('repeat_every_sec' in (once.steps[1] ?? {})).toBe(false);
    expect(samePlan(setRepeat(once, 1, 900), plan)).toBe(true);
    expect(defaultRepeat({ kind: 'check', title: 'x', offset_sec: 60 })).toBe(120);
  });

  it('sees no change in a draft equal to the saved plan', () => {
    expect(samePlan(structuredClone(plan), plan)).toBe(true);
    expect(samePlan(updateStep(plan, 0, { title: 'Другое' }), plan)).toBe(false);
  });
});
