import { create } from 'zustand';

import type { Tone } from '../../ui';

/** One toast of the hall screens. It outlives the object sheet that raised it. */
export type Notice = {
  message: string;
  tone: Tone;
  actionTitle?: string;
  onAction?: () => void;
  /** tech.md §10 v12 (P6): a task banner stays until its own action is tapped, no auto-dismiss timer. */
  sticky?: boolean;
};

type NoticeStore = {
  notice: Notice | null;
  show: (notice: Notice) => void;
  clear: () => void;
};

export const useNotice = create<NoticeStore>((set) => ({
  notice: null,
  show: (notice) => set({ notice }),
  clear: () => set({ notice: null }),
}));
