import { create } from 'zustand';

type UpdateState = {
  /** A new build controls the page and waits to be applied. */
  ready: boolean;
  /** The "Доступна новая версия" Sheet is open right now, by a tap on the badge (tech.md §12 v12, T20). */
  expanded: boolean;
  announce: () => void;
  /** Opens the Sheet; only ever called by a tap on the badge. */
  open: () => void;
  /** "Позже": closes the Sheet. The badge stays until the build is actually applied. */
  dismiss: () => void;
};

export const useUpdateStore = create<UpdateState>((set) => ({
  ready: false,
  expanded: false,
  announce: () => set({ ready: true }),
  open: () => set({ expanded: true }),
  dismiss: () => set({ expanded: false }),
}));
