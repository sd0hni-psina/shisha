// The short sound of a new task while the app is open (tech.md §10). Browsers block audio until the first
// gesture of the session, so the first tap or key press plays it muted once; later plays are allowed.

/** The slice of HTMLAudioElement this module uses. */
export type AudioLike = {
  play: () => Promise<void>;
  pause: () => void;
  currentTime: number;
  muted: boolean;
};

export type SoundDeps = {
  createAudio: () => AudioLike | undefined;
  /** Where the first gesture is heard: the document. */
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | undefined;
};

/** The sound file, precached with the shell. */
export const TASK_SOUND_URL = '/sounds/task.wav';

const GESTURES = ['pointerdown', 'keydown'] as const;

export class TaskSound {
  private audio: AudioLike | undefined;
  private unlocked = false;
  private armed = false;

  constructor(private readonly deps: SoundDeps) {}

  /** Waits for the first gesture and unlocks the sound with it. Safe to call more than once. */
  arm(): void {
    const target = this.deps.target;
    if (this.armed || target === undefined) {
      return;
    }
    this.armed = true;
    const unlock = () => {
      for (const type of GESTURES) {
        target.removeEventListener(type, unlock);
      }
      this.unlock();
    };
    for (const type of GESTURES) {
      target.addEventListener(type, unlock);
    }
  }

  private unlock(): void {
    this.audio ??= this.deps.createAudio();
    const audio = this.audio;
    if (audio === undefined) {
      return;
    }
    audio.muted = true;
    audio
      .play()
      .then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = false;
        this.unlocked = true;
      })
      .catch(() => {
        // The browser refused even inside a gesture: the banner still shows, silently.
        audio.muted = false;
      });
  }

  /** Plays the task sound. False before the first gesture or where audio is missing. */
  play(): boolean {
    const audio = this.audio;
    if (!this.unlocked || audio === undefined) {
      return false;
    }
    audio.currentTime = 0;
    audio.play().catch(() => undefined);
    return true;
  }
}

function browserDeps(): SoundDeps {
  return {
    createAudio: () => {
      const Ctor = (globalThis as { Audio?: new (src: string) => AudioLike }).Audio;
      return typeof Ctor === 'function' ? new Ctor(TASK_SOUND_URL) : undefined;
    },
    target: typeof document === 'undefined' ? undefined : document,
  };
}

let shared: TaskSound | null = null;

/** The task sound of this page. */
export function taskSound(): TaskSound {
  shared ??= new TaskSound(browserDeps());
  return shared;
}
