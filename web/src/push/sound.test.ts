import { describe, expect, it, vi } from 'vitest';

import { TaskSound, type AudioLike } from './sound';

function fakeAudio(refuse = false): AudioLike & { plays: boolean[] } {
  const audio = {
    plays: [] as boolean[],
    currentTime: 3,
    muted: false,
    play: vi.fn(() => {
      audio.plays.push(audio.muted);
      return refuse ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve();
    }),
    pause: vi.fn(),
  };
  return audio;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('TaskSound', () => {
  it('stays silent until the first gesture, then plays from the start', async () => {
    const audio = fakeAudio();
    const target = new EventTarget();
    const sound = new TaskSound({ createAudio: () => audio, target });
    sound.arm();
    expect(sound.play()).toBe(false);

    target.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(audio.plays).toEqual([true]);
    expect(audio.muted).toBe(false);

    expect(sound.play()).toBe(true);
    expect(audio.plays).toEqual([true, false]);
    expect(audio.currentTime).toBe(0);
  });

  it('unlocks once, whatever the number of gestures and arm calls', async () => {
    const audio = fakeAudio();
    const target = new EventTarget();
    const sound = new TaskSound({ createAudio: () => audio, target });
    sound.arm();
    sound.arm();
    target.dispatchEvent(new Event('keydown'));
    target.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(audio.plays).toEqual([true]);
  });

  it('keeps quiet where the browser refuses audio or has none', async () => {
    const refused = fakeAudio(true);
    const target = new EventTarget();
    const sound = new TaskSound({ createAudio: () => refused, target });
    sound.arm();
    target.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(sound.play()).toBe(false);

    const none = new TaskSound({ createAudio: () => undefined, target: new EventTarget() });
    expect(none.play()).toBe(false);
  });
});
