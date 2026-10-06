import { useId, type HTMLAttributes } from 'react';

import { cx } from './cx';
import styles from './Input.module.css';

export type InputProps = {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  error?: string;
  inputMode?: HTMLAttributes<HTMLInputElement>['inputMode'];
  // v4: a password field hides its characters, and autocomplete lets the password manager fill the form.
  type?: 'text' | 'email' | 'password';
  autoComplete?: string;
  maxLength?: number;
};

export function Input({ value, onChange, label, error, inputMode, type = 'text', autoComplete, maxLength }: InputProps) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className={styles.field}>
      {label !== undefined && (
        <label className={styles.label} htmlFor={id}>
          {label}
        </label>
      )}
      <input
        id={id}
        className={cx(styles.input, error !== undefined && styles.invalid)}
        type={type}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        inputMode={inputMode}
        autoComplete={autoComplete}
        maxLength={maxLength}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error !== undefined ? errorId : undefined}
      />
      {error !== undefined && (
        <p id={errorId} className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
