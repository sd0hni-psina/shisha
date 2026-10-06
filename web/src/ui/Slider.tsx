import type { CSSProperties } from 'react';

import { cx } from './cx';
import styles from './Slider.module.css';

export type SliderProps = {
  value: number;
  min: number;
  max: number;
  step: number;
  /** Draw a tick per step, every third one taller (rotation in 15° steps: a major tick each 45°). */
  ticks?: boolean;
  onChange: (value: number) => void;
};

/** Native range input styled like the mockup, so keyboard and screen readers work out of the box. */
export function Slider({ value, min, max, step, ticks = false, onChange }: SliderProps) {
  const span = max - min;
  const fill = span > 0 ? ((value - min) / span) * 100 : 0;
  const count = ticks && step > 0 ? Math.floor(span / step) + 1 : 0;
  return (
    <div className={styles.slider} style={{ '--fill': `${fill}%` } as CSSProperties}>
      <input
        type="range"
        className={styles.input}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
      />
      {count > 0 && (
        <div className={styles.ticks} aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <i
              key={i}
              className={cx(styles.tick, i % 3 === 0 && styles.major)}
              style={{ left: `${count === 1 ? 0 : (i / (count - 1)) * 100}%` }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
