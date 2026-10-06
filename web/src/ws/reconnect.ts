// Reconnect schedule of tech.md §9: 1, 2, 4, 8, 16, then 30 seconds, plus up to 30% jitter so a hall
// full of phones does not reconnect in one burst after the server restarts.
const STEPS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];
const JITTER = 0.3;

/** Delay before reconnect attempt number `attempt` (0 for the first retry). */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const step = STEPS_MS[Math.min(Math.max(0, Math.floor(attempt)), STEPS_MS.length - 1)] ?? 30_000;
  return Math.round(step * (1 + random() * JITTER));
}
