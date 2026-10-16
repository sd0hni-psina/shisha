// Pure duration arithmetic for timers. The UI adds the words ("просрочено", "через") from ru.ts and
// feeds these functions serverNow(), never the device clock.

export type DurationParts = { negative: boolean; hours: number; minutes: number; seconds: number };

/** Splits ms into whole hours, minutes and seconds of its absolute value; partial seconds round down. */
export function splitDuration(ms: number): DurationParts {
  const total = Math.floor(Math.abs(ms) / 1000);
  return {
    negative: ms < 0,
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "mm:ss" under an hour, "h:mm:ss" from an hour on. Absolute value, digits only. */
export function formatClock(ms: number): string {
  const { hours, minutes, seconds } = splitDuration(ms);
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

/** Time left until targetMs; negative once the deadline has passed. */
export function remainingMs(targetMs: number, nowMs: number): number {
  return targetMs - nowMs;
}

/** Time since fromMs; negative only if fromMs lies in the future. */
export function elapsedMs(fromMs: number, nowMs: number): number {
  return nowMs - fromMs;
}

/**
 * "ЧЧ:ММ" of an instant in the venue's time zone (tech.md §12 v6: «Старт 20:58»), not the phone's: a
 * master with a wrong zone still sees the hall's clock. An unknown zone falls back to UTC.
 */
export function clockTime(ms: number, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(ms);
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}

/**
 * "ДД.ММ ЧЧ:ММ" of an instant in the venue's time zone: the profile's last sent and received push
 * (tech.md §12 v7), which may be days old. An unknown zone falls back to UTC.
 */
export function dateTime(ms: number, timeZone: string): string {
  const format = (zone: string) => {
    const parts = new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    }).formatToParts(ms);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('day')}.${part('month')} ${part('hour')}:${part('minute')}`;
  };
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}

/**
 * "ЧЧ:ММ ДД.ММ" of an instant in the venue's time zone: a session's last_seen_at on the staff screen's
 * device list (tech.md §12 v13, T6). An unknown zone falls back to UTC.
 */
export function timeThenDate(ms: number, timeZone: string): string {
  const format = (zone: string) => {
    const parts = new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    }).formatToParts(ms);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('hour')}:${part('minute')} ${part('day')}.${part('month')}`;
  };
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}
