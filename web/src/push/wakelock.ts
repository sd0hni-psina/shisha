// Screen Wake Lock through a checked wrapper (CLAUDE.md §7): absent outside a secure context and in
// several browsers, and the lock itself is invalidated the moment the tab goes to background.

export type WakeLockSentinel = { release: () => Promise<void> };
export type WakeLockDeps = {
  request: (() => Promise<WakeLockSentinel>) | undefined;
  /** Where visibilitychange is heard: the document. */
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | undefined;
  isVisible: () => boolean;
};

/**
 * Keeps the screen on while Station mode is enabled (tech.md §10 v12, P6). The lock itself dies the
 * moment the tab goes to background, so this only needs to let that happen and ask again on return.
 */
export class StationWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private listening = false;

  constructor(private readonly deps: WakeLockDeps) {}

  private readonly onVisibility = () => {
    if (this.deps.isVisible()) {
      if (this.wanted) {
        void this.acquire();
      }
    } else {
      void this.release();
    }
  };

  /** Starts holding the screen on, and keeps reacquiring it on every return from background. */
  enable(): void {
    this.wanted = true;
    if (!this.listening) {
      this.listening = true;
      this.deps.target?.addEventListener('visibilitychange', this.onVisibility);
    }
    void this.acquire();
  }

  /** Releases the lock now and stops reacquiring it until enable() runs again. */
  disable(): void {
    this.wanted = false;
    void this.release();
  }

  private async acquire(): Promise<boolean> {
    if (this.sentinel !== null) {
      return true;
    }
    if (this.deps.request === undefined) {
      return false;
    }
    try {
      this.sentinel = await this.deps.request();
      return true;
    } catch {
      // NotAllowedError outside a visible tab or a secure context; nothing sensible to retry here.
      return false;
    }
  }

  private async release(): Promise<void> {
    const s = this.sentinel;
    this.sentinel = null;
    if (s !== null) {
      await s.release().catch(() => undefined);
    }
  }
}

function browserDeps(): WakeLockDeps {
  const wl = (globalThis.navigator as { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> } } | undefined)?.wakeLock;
  return {
    request: wl === undefined ? undefined : () => wl.request('screen'),
    target: typeof document === 'undefined' ? undefined : document,
    isVisible: () => typeof document !== 'undefined' && document.visibilityState === 'visible',
  };
}

let shared: StationWakeLock | null = null;

/** The one Wake Lock wrapper of this page. */
export function stationWakeLock(): StationWakeLock {
  shared ??= new StationWakeLock(browserDeps());
  return shared;
}
