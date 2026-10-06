import { describe, expect, it } from 'vitest';

import type { HallObject } from '../../api/types';
import { addObject, NO_EDITS, updateObject, type Edits } from '../../domain/layout';
import { EMPTY_HISTORY, historyReducer, type History, type HistoryAction } from './history';

const obj = (id: string): HallObject => ({ id, hall_id: 'h', kind: 'table', label: id, shape: 'rect', x: 0, y: 0, w: 8, h: 6, rotation: 0, seats: 4 });
const base = [obj('1')];
const moved = (x: number): Edits => updateObject(base, NO_EDITS, '1', { x });
const run = (actions: HistoryAction[], from: History = EMPTY_HISTORY) => actions.reduce(historyReducer, from);

describe('editor history', () => {
  it('undoes and redoes edits in order', () => {
    const h = run([{ type: 'edit', next: moved(1) }, { type: 'edit', next: moved(2) }, { type: 'undo' }]);
    expect(h.present).toEqual(moved(1));
    expect(run([{ type: 'redo' }], h).present).toEqual(moved(2));
    expect(run([{ type: 'undo' }, { type: 'undo' }, { type: 'undo' }], h).present).toEqual(NO_EDITS);
  });

  it('drops the redo steps on a new edit', () => {
    const h = run([{ type: 'edit', next: moved(1) }, { type: 'undo' }, { type: 'edit', next: moved(5) }]);
    expect(h.future).toEqual([]);
    expect(run([{ type: 'redo' }], h)).toBe(h);
  });

  it('merges a run of edits with one key into one step', () => {
    const h = run([
      { type: 'edit', next: moved(1), key: 'w:1' },
      { type: 'edit', next: moved(2), key: 'w:1' },
      { type: 'edit', next: moved(3), key: 'w:1' },
      { type: 'edit', next: moved(4), key: 'h:1' },
    ]);
    expect(h.past).toEqual([NO_EDITS, moved(3)]);
    expect(run([{ type: 'undo' }, { type: 'undo' }], h).present).toEqual(NO_EDITS);
  });

  it('starts over from what a save left', () => {
    const rest = addObject(NO_EDITS, obj('new-1'));
    const h = run([{ type: 'edit', next: moved(1) }, { type: 'edit', next: moved(2) }, { type: 'saved', rest }]);
    expect(h).toEqual({ past: [], present: rest, future: [], lastKey: null });
    expect(run([{ type: 'reset' }], h)).toEqual(EMPTY_HISTORY);
  });

  it('ignores an edit that changes nothing and an undo with no past', () => {
    const h = run([{ type: 'edit', next: moved(1) }]);
    expect(run([{ type: 'edit', next: h.present }], h)).toBe(h);
    expect(run([{ type: 'undo' }], EMPTY_HISTORY)).toBe(EMPTY_HISTORY);
  });
});
