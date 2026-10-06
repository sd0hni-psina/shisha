import type { CSSProperties } from 'react';

import type { TableStatus } from '../api/types';
import { ru } from '../i18n/ru';
import type { IconName } from './icons';

/** Tone of Badge, Stat, TaskCard, TaskRow and Toast (tech.md §12). */
export type Tone = 'neutral' | 'green' | 'yellow' | 'red' | 'accent';

export const TONES: readonly Tone[] = ['neutral', 'green', 'yellow', 'red', 'accent'];

/** A free object has no status color, so it maps to the neutral tone. */
export function statusTone(status: TableStatus): Tone {
  switch (status) {
    case 'free':
      return 'neutral';
    case 'green':
      return 'green';
    case 'yellow':
      return 'yellow';
    case 'red':
      return 'red';
  }
}

/** Color token of each tone, for SVG strokes and inline custom properties. */
export const TONE_COLOR: Readonly<Record<Tone, string>> = {
  neutral: 'var(--mu)',
  green: 'var(--gr)',
  yellow: 'var(--ye)',
  red: 'var(--re)',
  accent: 'var(--ac)',
};

/** Inline --tone for a component's CSS module, which colors itself through var(--tone). */
export function toneVars(tone: Tone): CSSProperties {
  return { '--tone': TONE_COLOR[tone] } as CSSProperties;
}

export type StatusShape = 'circle' | 'diamond' | 'triangle';

/** Map pip shape per status (tech.md §7): color is never the only carrier of meaning. */
export const STATUS_SHAPE: Readonly<Record<TableStatus, StatusShape | null>> = {
  free: null,
  green: 'circle',
  yellow: 'diamond',
  red: 'triangle',
};

export type StatusWordKey = keyof typeof ru.ui.status;

/** Key of the status word in ru.ui.status: «Свободен», «Идёт», «Скоро», «Просрочен». */
export const STATUS_WORD_KEY: Readonly<Record<TableStatus, StatusWordKey>> = {
  free: 'free',
  green: 'green',
  yellow: 'yellow',
  red: 'red',
};

export function statusWord(status: TableStatus): string {
  return ru.ui.status[STATUS_WORD_KEY[status]];
}

/** Icon that repeats a status next to its color, as in the mockup badges. Free has none. */
export const STATUS_ICON: Readonly<Record<TableStatus, IconName | null>> = {
  free: null,
  green: 'flame',
  yellow: 'clock',
  red: 'alert',
};

/**
 * Icon that repeats a task tone next to its color: alert for overdue, clock for upcoming,
 * check for done. Used by TaskCard and TaskRow.
 */
export const TONE_ICON: Readonly<Record<Tone, IconName>> = {
  neutral: 'clock',
  green: 'check',
  yellow: 'clock',
  red: 'alert',
  accent: 'clock',
};
