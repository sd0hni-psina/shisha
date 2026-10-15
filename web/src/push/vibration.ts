// navigator.vibrate through a checked wrapper (CLAUDE.md §7): iOS and some desktop browsers have no
// such API, and this module is the only place allowed to call it directly.

export type VibrateTarget = { vibrate?: (pattern: number | number[]) => boolean };

/** True once the call goes through; false where the API is absent or refuses. */
export function applyVibrate(target: VibrateTarget | undefined, pattern: number | number[]): boolean {
  if (target === undefined || typeof target.vibrate !== 'function') {
    return false;
  }
  try {
    return target.vibrate(pattern);
  } catch {
    return false;
  }
}

const BANNER_PATTERN_MS = 200;

/** Vibrates for a task banner (tech.md §10 v12, P6): Android only, iOS exposes no vibrate at all. */
export function vibrateForBanner(): boolean {
  return applyVibrate(typeof navigator === 'undefined' ? undefined : navigator, BANNER_PATTERN_MS);
}
