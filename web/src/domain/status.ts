import type { EventState, HookahState, TableStatus } from '../api/types';

export type StatusEventInput = { state: EventState; due_at: string };
export type StatusHookahInput = { state: HookahState; events: StatusEventInput[] };

export type StatusInput = {
  hookah: StatusHookahInput | null;
  nowMs: number;
  // Both come from the hookah's plan_snapshot, never from the venue's current plan.
  warnBeforeSec: number;
  graceSec: number;
};

/**
 * Colour of an object on the map, tech.md §7 "Статус стола". The first matching rule wins:
 * 1. no hookah or a finished one → free;
 * 2. an event in due with now >= due_at + grace → red;
 * 3. the hookah is expired → red;
 * 4. an event in due → yellow;
 * 5. an event in pending with due_at - now <= warn_before → yellow;
 * 6. otherwise → green.
 *
 * Mirrors domain.TableStatus on the server; contracts/fixtures/status_cases.json keeps both in step.
 * The client recomputes it between messages so a deadline turns the map yellow without a new event.
 */
export function tableStatus({ hookah, nowMs, warnBeforeSec, graceSec }: StatusInput): TableStatus {
  if (hookah === null || hookah.state === 'finished') {
    return 'free';
  }
  const graceMs = graceSec * 1000;
  const warnMs = warnBeforeSec * 1000;
  const dueMs = (e: StatusEventInput) => Date.parse(e.due_at);

  if (hookah.events.some((e) => e.state === 'due' && nowMs >= dueMs(e) + graceMs)) {
    return 'red';
  }
  if (hookah.state === 'expired') {
    return 'red';
  }
  if (hookah.events.some((e) => e.state === 'due')) {
    return 'yellow';
  }
  if (hookah.events.some((e) => e.state === 'pending' && dueMs(e) - nowMs <= warnMs)) {
    return 'yellow';
  }
  return 'green';
}
