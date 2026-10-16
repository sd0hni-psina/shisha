import styles from './icons.module.css';

/** The icon set of tech.md §12. Icon libraries are banned; add a name here and to §12 together. */
export type IconName =
  | 'check'
  | 'close'
  | 'plus'
  | 'minus'
  | 'back'
  | 'flame'
  | 'clock'
  | 'alert'
  | 'hand'
  | 'swap'
  | 'stop'
  | 'settings'
  | 'user'
  | 'grid'
  | 'list'
  | 'trash'
  | 'undo'
  | 'redo'
  | 'copy'
  | 'cursor'
  | 'wall'
  | 'bar'
  | 'circle'
  | 'square'
  | 'rect'
  | 'pinch'
  | 'save'
  | 'wifi'
  | 'door'
  | 'share'
  | 'chevron'
  | 'edit';

// Stroke paths on a 24×24 grid, copied from the "Дым" mockup; share (v4) mirrors the iOS share button.
const PATHS: Readonly<Record<IconName, readonly string[]>> = {
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  back: ['M15 5l-7 7 7 7'],
  flame: ['M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.7 1.2 2.7 2.5 3-1-3 0-6 0-8z'],
  clock: ['M12 7v5l3 2', 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z'],
  alert: [
    'M12 8v5',
    'M12 16.5v.5',
    'M10.3 3.9L2.5 17.5A2 2 0 0 0 4.2 20.5h15.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  ],
  hand: [
    'M8 12V6.5a1.5 1.5 0 0 1 3 0V11',
    'M11 10.5V5a1.5 1.5 0 0 1 3 0v6',
    'M14 10.5V7a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 4 16.5L5 13a1.5 1.5 0 0 1 3-.5',
  ],
  swap: ['M4 8h14l-3-3', 'M20 16H6l3 3'],
  stop: ['M7 7h10v10H7z'],
  settings: [
    'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
    'M12 2v3',
    'M12 19v3',
    'M4.2 4.2l2.1 2.1',
    'M17.7 17.7l2.1 2.1',
    'M2 12h3',
    'M19 12h3',
    'M4.2 19.8l2.1-2.1',
    'M17.7 6.3l2.1-2.1',
  ],
  user: ['M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z', 'M4 21a8 8 0 0 1 16 0'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.5', 'M4 12h.5', 'M4 18h.5'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  undo: ['M9 14L4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'],
  redo: ['M15 14l5-5-5-5', 'M20 9H10a6 6 0 0 0 0 12h3'],
  copy: ['M9 9h11v11H9z', 'M5 15V5h10'],
  cursor: ['M5 3l14 8-6 2-2 6z'],
  wall: ['M3 10h18v4H3z'],
  bar: ['M3 7h18v3H3z', 'M6 10v9', 'M18 10v9'],
  circle: ['M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16z'],
  square: ['M5 5h14v14H5z'],
  rect: ['M3 7h18v10H3z'],
  pinch: ['M9 15l-4 4', 'M15 9l4-4', 'M5 15h4v4', 'M19 9h-4V5'],
  save: ['M5 12.5l4.5 4.5L19 7.5'],
  wifi: ['M5 12.5a10 10 0 0 1 14 0', 'M8.5 16a5 5 0 0 1 7 0', 'M12 19.5h.01'],
  door: ['M6 3h12v18H6z', 'M14 12h.01'],
  share: ['M12 3v12', 'M8 7l4-4 4 4', 'M6 11H5v10h14V11h-1'],
  // v8: the bar title that opens a list.
  chevron: ['M6 9l6 6 6-6'],
  // v13: «Переименовать» on the staff screen, a pencil.
  edit: ['M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z'],
};

export const ICON_NAMES = Object.keys(PATHS) as readonly IconName[];

export type IconProps = {
  name: IconName;
  /** Rendered size in px; the drawing stays on its 24×24 grid. */
  size?: number;
};

/**
 * Decorative stroke icon in currentColor. It is always aria-hidden: meaning comes from the text or
 * the aria-label of the control that holds it.
 */
export function Icon({ name, size = 20 }: IconProps) {
  return (
    <svg
      className={styles.icon}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-icon={name}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
