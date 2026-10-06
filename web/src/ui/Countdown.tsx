import { elapsedMs, formatClock, remainingMs } from '../domain/countdown';
import { ru } from '../i18n/ru';
import { TONE_COLOR, type Tone } from './tokens';
import { useServerSecond } from './useServerSecond';
import styles from './Countdown.module.css';

export type CountdownProps = {
  /** ISO time from the API. */
  target: string;
  from?: string;
  /** down: time left until target, "+" after it; up: time since from, or since target without from. */
  mode: 'up' | 'down';
  tone?: Tone;
};

/** Ticking timer on server time (tech.md §7 "Время"): never the device clock. */
export function Countdown({ target, from, mode, tone }: CountdownProps) {
  const now = useServerSecond();
  const ms = mode === 'down' ? remainingMs(Date.parse(target), now) : elapsedMs(Date.parse(from ?? target), now);
  const overdue = mode === 'down' && ms < 0;
  return (
    <time
      className={styles.countdown}
      dateTime={target}
      style={tone === undefined || tone === 'neutral' ? undefined : { color: TONE_COLOR[tone] }}
    >
      {overdue ? ru.map.overdueSign : ''}
      {formatClock(ms)}
    </time>
  );
}
