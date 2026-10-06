import { useId } from 'react';

import { ru } from '../i18n/ru';
import { Icon } from './icons';
import styles from './Stepper.module.css';

export type StepperProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
};

/** − value + row of the layout inspector (width, height, seats). Buttons stop at the bounds. */
export function Stepper({ label, value, min, max, step, onChange }: StepperProps) {
  const id = useId();
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  return (
    <div className={styles.stepper} role="group" aria-labelledby={id}>
      <span id={id} className={styles.label}>
        {label}
      </span>
      <div className={styles.controls}>
        <button
          type="button"
          className={styles.button}
          onClick={() => set(value - step)}
          disabled={value <= min}
          aria-label={`${ru.ui.decrease}: ${label}`}
        >
          <Icon name="minus" size={14} />
        </button>
        <output className={styles.value} aria-live="polite">
          {value}
        </output>
        <button
          type="button"
          className={styles.button}
          onClick={() => set(value + step)}
          disabled={value >= max}
          aria-label={`${ru.ui.increase}: ${label}`}
        >
          <Icon name="plus" size={14} />
        </button>
      </div>
    </div>
  );
}
