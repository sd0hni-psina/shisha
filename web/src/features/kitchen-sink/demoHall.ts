import type { HallObject, Shape, TableStatus } from '../../api/types';

// Hall data of the "Дым" mockup, so the kitchen sink looks like the screens it stands in for.
type Row = [label: string, shape: Shape, x: number, y: number, w: number, h: number, rotation: number, status: TableStatus];

const TABLES: Row[] = [
  ['1', 'rect', 8, 24, 8, 6, 0, 'free'],
  ['2', 'rect', 22, 24, 8, 6, 0, 'green'],
  ['3', 'circle', 36, 22, 9, 9, 0, 'yellow'],
  ['4', 'rect', 50, 24, 8, 6, 0, 'red'],
  ['5', 'circle', 8, 40, 9, 9, 0, 'green'],
  ['6', 'rect', 24, 40, 8, 8, 0, 'free'],
  ['7', 'rect', 40, 42, 10, 6, 0, 'green'],
  ['8', 'circle', 58, 40, 9, 9, 0, 'red'],
  ['9', 'rect', 76, 40, 8, 8, 0, 'yellow'],
  ['10', 'rect', 8, 58, 8, 6, 0, 'green'],
  ['11', 'circle', 24, 58, 9, 9, 0, 'free'],
  ['12', 'rect', 42, 58, 8, 8, 45, 'yellow'],
  ['13', 'rect', 60, 60, 10, 6, 0, 'green'],
  ['14', 'circle', 78, 58, 9, 9, 0, 'free'],
  ['15', 'rect', 10, 76, 8, 6, 0, 'green'],
  ['16', 'rect', 26, 76, 8, 6, 0, 'free'],
  ['17', 'circle', 42, 76, 9, 9, 0, 'green'],
  ['18', 'rect', 60, 78, 10, 6, 0, 'free'],
  ['V1', 'circle', 106, 42, 14, 14, 0, 'green'],
  ['V2', 'circle', 126, 42, 14, 14, 0, 'free'],
  ['V3', 'rect', 108, 64, 20, 8, 0, 'green'],
  ['V4', 'rect', 108, 78, 16, 8, 0, 'yellow'],
];

const BARS: Row[] = [
  ['Б1', 'rect', 6, 6, 16, 8, 0, 'green'],
  ['Б2', 'rect', 22, 6, 16, 8, 0, 'free'],
  ['Б3', 'rect', 38, 6, 16, 8, 0, 'yellow'],
];

const WALLS: [number, number, number, number][] = [
  [58, 4, 2, 30],
  [98, 34, 2, 60],
  [98, 34, 44, 2],
];

const toObject = (kind: HallObject['kind']) => ([label, shape, x, y, w, h, rotation]: Row): HallObject => ({
  id: `${kind}-${label}`,
  hall_id: 'demo',
  kind,
  label,
  shape,
  x,
  y,
  w,
  h,
  rotation,
  seats: kind === 'bar_seat' ? 1 : 4,
});

export const DEMO_FIELD = { w: 160, h: 100 };

export const DEMO_OBJECTS: HallObject[] = [
  ...WALLS.map(([x, y, w, h], i): HallObject => ({
    id: `partition-${i}`,
    hall_id: 'demo',
    kind: 'partition',
    label: '',
    shape: 'rect',
    x,
    y,
    w,
    h,
    rotation: 0,
    seats: 0,
  })),
  ...BARS.map(toObject('bar_seat')),
  ...TABLES.map(toObject('table')),
];

export const DEMO_STATUSES: Record<string, TableStatus> = Object.fromEntries(
  [...BARS.map((r) => [`bar_seat-${r[0]}`, r[7]] as const), ...TABLES.map((r) => [`table-${r[0]}`, r[7]] as const)],
);

// Captions of the mockup map (tech.md §7 v6): minutes from the start, overdue minutes when red.
export const DEMO_BADGES: Record<string, string> = {
  'table-2': '18м',
  'table-3': '31м',
  'table-4': '+2м',
  'table-5': '40м',
  'table-7': '9м',
  'table-8': '+5м',
  'table-9': '52м',
  'table-10': '7м',
  'table-12': '48м',
  'table-13': '22м',
  'table-15': '33м',
  'table-17': '15м',
  'table-V1': '35м',
  'table-V3': '12м',
  'table-V4': '55м',
  'bar_seat-Б1': '25м',
  'bar_seat-Б3': '44м',
};
