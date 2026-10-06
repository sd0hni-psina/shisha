import { create } from 'zustand';

type UpdateState = {
  /** A new build controls the page and waits for a reload. */
  ready: boolean;
  /** The master tapped "Позже"; the next update check offers it again. */
  dismissed: boolean;
  announce: () => void;
  dismiss: () => void;
};

export const useUpdateStore = create<UpdateState>((set) => ({
  ready: false,
  dismissed: false,
  announce: () => set({ ready: true, dismissed: false }),
  dismiss: () => set({ dismissed: true }),
}));
