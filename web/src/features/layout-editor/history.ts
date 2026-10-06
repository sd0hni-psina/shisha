import { NO_EDITS, type Edits } from '../../domain/layout';

/** Undo and redo over the draft of the layout editor. */
export type History = {
  past: Edits[];
  present: Edits;
  future: Edits[];
  /** Key of the last edit: a run of edits with one key (a stepper, the angle slider) undoes as one step. */
  lastKey: string | null;
};

export const EMPTY_HISTORY: History = { past: [], present: NO_EDITS, future: [], lastKey: null };

export type HistoryAction =
  | { type: 'edit'; next: Edits; key?: string }
  | { type: 'undo' }
  | { type: 'redo' }
  /** A save ran: what is left is the new draft, and steps before it no longer apply (tech.md §12 v5). */
  | { type: 'saved'; rest: Edits }
  | { type: 'reset' };

export function historyReducer(h: History, a: HistoryAction): History {
  switch (a.type) {
    case 'edit': {
      if (a.next === h.present) {
        return h;
      }
      const merge = a.key !== undefined && a.key === h.lastKey;
      return { past: merge ? h.past : [...h.past, h.present], present: a.next, future: [], lastKey: a.key ?? null };
    }
    case 'undo': {
      const prev = h.past[h.past.length - 1];
      if (prev === undefined) {
        return h;
      }
      return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], lastKey: null };
    }
    case 'redo': {
      const [next, ...future] = h.future;
      if (next === undefined) {
        return h;
      }
      return { past: [...h.past, h.present], present: next, future, lastKey: null };
    }
    case 'saved':
      return { ...EMPTY_HISTORY, present: a.rest };
    case 'reset':
      return EMPTY_HISTORY;
  }
}
