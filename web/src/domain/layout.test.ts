import { describe, expect, it } from 'vitest';

import type { HallObject } from '../api/types';
import {
  addObject,
  applyEdits,
  dropCreated,
  dropPatched,
  dropPlaced,
  dropRemoved,
  duplicateObject,
  editCount,
  keepInside,
  labelIssues,
  newObject,
  nextLabel,
  NO_EDITS,
  outline,
  overlaps,
  placeCentered,
  removeObject,
  savePlan,
  shapeChoice,
  shapePatch,
  snapRotation,
  updateObject,
  type Edits,
} from './layout';

const obj = (id: string, over: Partial<HallObject> = {}): HallObject => ({
  id,
  hall_id: 'h',
  kind: 'table',
  label: id,
  shape: 'rect',
  x: 0,
  y: 0,
  w: 8,
  h: 6,
  rotation: 0,
  seats: 4,
  ...over,
});

const field = { w: 160, h: 100 };

// tech.md §17 slice 2: rotation sticks to 15°.
describe('snapRotation', () => {
  it.each([
    [0, 0],
    [7, 0],
    [8, 15],
    [44, 45],
    [352, 345],
    [353, 0],
    [360, 0],
    [-15, 345],
    [-7, 0],
    [725, 0],
    [Number.NaN, 0],
  ])('%d° snaps to %d°', (deg, want) => {
    expect(snapRotation(deg)).toBe(want);
  });
});

describe('nextLabel', () => {
  const hall = [
    obj('a', { label: '1' }),
    obj('b', { label: '18' }),
    obj('c', { label: 'V4' }),
    obj('d', { kind: 'bar_seat', label: 'Б1' }),
    obj('e', { kind: 'bar_seat', label: 'Б3' }),
    obj('f', { kind: 'partition', label: '99' }),
  ];

  it('gives a table the largest numeric label plus one, partitions aside', () => {
    expect(nextLabel(hall, 'table')).toBe('19');
  });
  it('gives a bar seat the next Б number', () => {
    expect(nextLabel(hall, 'bar_seat')).toBe('Б4');
  });
  it('gives a partition no label', () => {
    expect(nextLabel(hall, 'partition')).toBe('');
  });
  it('starts from one in an empty hall', () => {
    expect(nextLabel([], 'table')).toBe('1');
    expect(nextLabel([], 'bar_seat')).toBe('Б1');
  });
});

describe('draft over the server objects', () => {
  const base = [obj('1', { x: 8, y: 24 }), obj('2', { x: 22, y: 24 }), obj('w', { kind: 'partition', label: '', w: 2, h: 30 })];

  it('shows edits on top of the server objects', () => {
    let e: Edits = NO_EDITS;
    e = updateObject(base, e, '1', { x: 10 });
    e = removeObject(e, '2');
    e = addObject(e, obj('new-1', { label: '3' }));
    const shown = applyEdits(base, e);
    expect(shown.map((o) => o.id)).toEqual(['1', 'w', 'new-1']);
    expect(shown[0]?.x).toBe(10);
    expect(editCount(base, e)).toBe(3);
  });

  it('drops a change that returns to the server value', () => {
    let e = updateObject(base, NO_EDITS, '1', { x: 10, rotation: 15 });
    e = updateObject(base, e, '1', { x: 8 });
    expect(e.changed['1']).toEqual({ rotation: 15 });
    e = updateObject(base, e, '1', { rotation: 0 });
    expect(e.changed).toEqual({});
    expect(editCount(base, e)).toBe(0);
  });

  it('edits and removes a new object inside the draft only', () => {
    let e = addObject(NO_EDITS, obj('new-1'));
    e = updateObject(base, e, 'new-1', { label: '7' });
    expect(e.added[0]?.label).toBe('7');
    e = removeObject(e, 'new-1');
    expect(e).toEqual(NO_EDITS);
  });

  it('forgets changes of an object it removes', () => {
    let e = updateObject(base, NO_EDITS, '1', { label: '5' });
    e = removeObject(e, '1');
    expect(e.changed).toEqual({});
    expect(e.removed).toEqual(['1']);
    expect(updateObject(base, e, '1', { x: 3 })).toBe(e);
  });

  it('keeps another admin saving another object: the server value shows through', () => {
    const e = updateObject(base, NO_EDITS, '1', { x: 10 });
    const after = base.map((o) => (o.id === '2' ? { ...o, x: 40 } : o));
    expect(applyEdits(after, e).find((o) => o.id === '2')?.x).toBe(40);
  });

  it('does not count edits of objects the server no longer has', () => {
    let e = updateObject(base, NO_EDITS, '1', { x: 10 });
    e = removeObject(e, '2');
    expect(editCount([obj('w', { kind: 'partition' })], e)).toBe(0);
  });
});

// tech.md §12 v5: DELETE, PATCH of label, shape and seats, POST, then one PUT with every moved object.
describe('savePlan', () => {
  const base = [obj('1'), obj('2'), obj('3')];

  it('splits the draft into the requests of the save order', () => {
    let e: Edits = NO_EDITS;
    e = updateObject(base, e, '1', { x: 10, label: '11' });
    e = updateObject(base, e, '2', { rotation: 30 });
    e = removeObject(e, '3');
    e = addObject(e, obj('new-1', { label: '4', x: 50 }));
    const plan = savePlan(base, e);
    expect(plan.remove).toEqual(['3']);
    expect(plan.patch).toEqual([{ id: '1', body: { label: '11' } }]);
    expect(plan.create).toEqual([
      { tempId: 'new-1', body: { kind: 'table', label: '4', shape: 'rect', x: 50, y: 0, w: 8, h: 6, rotation: 0, seats: 4 } },
    ]);
    expect(plan.layout).toEqual([
      { id: '1', x: 10, y: 0, w: 8, h: 6, rotation: 0 },
      { id: '2', x: 0, y: 0, w: 8, h: 6, rotation: 30 },
    ]);
  });

  it('puts every moved object into one batch', () => {
    let e: Edits = NO_EDITS;
    for (const id of ['1', '2', '3']) {
      e = updateObject(base, e, id, { x: 20 });
    }
    expect(savePlan(base, e).layout).toHaveLength(3);
  });

  it('leaves only what is unsent after each step succeeds', () => {
    let e: Edits = NO_EDITS;
    e = updateObject(base, e, '1', { x: 10, label: '11' });
    e = removeObject(e, '3');
    e = addObject(e, obj('new-1'));
    e = dropRemoved(e, '3');
    e = dropPatched(e, '1');
    expect(e.changed['1']).toEqual({ x: 10 });
    e = dropCreated(e, 'new-1');
    e = dropPlaced(e, ['1']);
    expect(e).toEqual(NO_EDITS);
  });

  it('skips objects the server no longer has', () => {
    const e = removeObject(updateObject(base, NO_EDITS, '1', { x: 3 }), '2');
    const plan = savePlan([obj('3')], e);
    expect(plan).toEqual({ remove: [], patch: [], create: [], layout: [] });
  });
});

// tech.md §17 slice 2: two labels in a hall never repeat, a partition needs none.
describe('labelIssues', () => {
  it('finds blank, long and repeated labels of tables and bar seats', () => {
    const issues = labelIssues([
      obj('a', { label: '7' }),
      obj('b', { label: ' 7 ' }),
      obj('c', { kind: 'bar_seat', label: '' }),
      obj('d', { label: '123456789' }),
      obj('e', { label: '8' }),
      obj('w1', { kind: 'partition', label: '' }),
      obj('w2', { kind: 'partition', label: '' }),
    ]);
    expect(issues).toEqual({ a: 'taken', b: 'taken', c: 'required', d: 'length' });
  });
});

// tech.md §17 slice 2: overlaps are highlighted with their labels and do not block saving.
describe('overlaps', () => {
  const labels = (objects: HallObject[]) => overlaps(objects).map(([a, b]) => [a.label, b.label]);

  it('finds two overlapping tables', () => {
    expect(labels([obj('12', { x: 42, y: 58, w: 8, h: 8 }), obj('13', { x: 48, y: 60, w: 10, h: 6 })])).toEqual([['12', '13']]);
  });

  it('does not count touching edges, as of bar seats Б1 and Б2', () => {
    expect(labels([obj('Б1', { kind: 'bar_seat', x: 6, y: 6, w: 16, h: 8 }), obj('Б2', { kind: 'bar_seat', x: 22, y: 6, w: 16, h: 8 })])).toEqual([]);
  });

  it('uses the rotated outline: a turned table reaches a neighbour its box would not', () => {
    const a = obj('a', { x: 0, y: 0, w: 20, h: 2 });
    const b = obj('b', { x: 9, y: 4, w: 2, h: 2 });
    expect(labels([a, b])).toEqual([]);
    expect(labels([{ ...a, rotation: 90 }, b])).toEqual([['a', 'b']]);
  });

  it('uses the rotated outline: a turned table leaves a neighbour its box would hit', () => {
    const a = obj('a', { x: 0, y: 9, w: 20, h: 2, rotation: 90 });
    const b = obj('b', { x: 0, y: 9, w: 2, h: 2 });
    expect(labels([a, b])).toEqual([]);
  });

  it('lets circles in a square box corner pass', () => {
    const round = obj('r', { shape: 'circle', x: 0, y: 0, w: 10, h: 10 });
    expect(labels([round, obj('s', { x: 9, y: 9, w: 4, h: 4 })])).toEqual([]);
    expect(labels([round, obj('s', { x: 7, y: 4, w: 4, h: 2 })])).toEqual([['r', 's']]);
  });

  it('leaves partitions out', () => {
    expect(labels([obj('w', { kind: 'partition', x: 0, y: 0, w: 20, h: 2 }), obj('1', { x: 5, y: 0 })])).toEqual([]);
  });

  it('draws the outline of a rect turned by 90° across its center', () => {
    const pts = outline(obj('a', { x: 0, y: 0, w: 4, h: 2, rotation: 90 }));
    expect(pts.map((p) => [Math.round(p.x * 1e6) / 1e6 + 0, Math.round(p.y * 1e6) / 1e6 + 0])).toEqual([
      [3, -1],
      [3, 3],
      [1, 3],
      [1, -1],
    ]);
  });
});

describe('new objects', () => {
  it('centers a new table on the point, snapped and inside the field', () => {
    expect(placeCentered({ x: 80.4, y: 50.2 }, 8, 6, field)).toEqual({ x: 76, y: 47 });
    expect(placeCentered({ x: 1, y: 99 }, 8, 6, field)).toEqual({ x: 0, y: 94 });
  });

  it('gives each tool its defaults and next label', () => {
    const shown = [obj('a', { label: '18' }), obj('b', { kind: 'bar_seat', label: 'Б3' })];
    expect(newObject('new-1', 'h', 'table', shown, { x: 80, y: 50 }, field)).toEqual({
      id: 'new-1', hall_id: 'h', kind: 'table', label: '19', shape: 'rect', x: 76, y: 47, w: 8, h: 6, rotation: 0, seats: 4,
    });
    expect(newObject('new-2', 'h', 'bar_seat', shown, { x: 80, y: 50 }, field)).toMatchObject({ label: 'Б4', w: 16, h: 8, seats: 1 });
    expect(newObject('new-3', 'h', 'partition', shown, { x: 80, y: 50 }, field)).toMatchObject({ label: '', w: 20, h: 2, seats: 0 });
  });

  it('duplicates two units away with the next label, kept inside the field', () => {
    const source = obj('a', { label: '7', x: 151, y: 40, rotation: 30 });
    expect(duplicateObject('new-1', source, [source], field)).toEqual({ ...source, id: 'new-1', label: '8', x: 152, y: 42 });
  });

  it('moves a grown object back inside the field', () => {
    expect(keepInside({ x: 150, y: 96, w: 12, h: 6 }, field)).toEqual({ x: 148, y: 94 });
    expect(keepInside({ x: 10, y: 10, w: 12, h: 6 }, field)).toBeNull();
  });
});

describe('shape choice', () => {
  it('reads a rect with equal sides as a square', () => {
    expect(shapeChoice({ shape: 'rect', w: 8, h: 8 })).toBe('square');
    expect(shapeChoice({ shape: 'rect', w: 10, h: 6 })).toBe('rect');
    expect(shapeChoice({ shape: 'circle', w: 9, h: 9 })).toBe('circle');
  });

  it('turns a choice into a patch of the contract shapes', () => {
    expect(shapePatch('square', { w: 10, h: 6 })).toEqual({ shape: 'rect', h: 10 });
    expect(shapePatch('circle', { w: 10, h: 6 })).toEqual({ shape: 'circle' });
    expect(shapePatch('rect', { w: 8, h: 8 })).toEqual({ shape: 'rect', w: 10 });
    expect(shapePatch('rect', { w: 10, h: 6 })).toEqual({ shape: 'rect' });
  });
});
