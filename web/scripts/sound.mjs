// Writes the task sound into public/sounds/task.wav: two short soft tones, no audio tooling to install.
// Run after changing the tones: node scripts/sound.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 22050;
// A rising pair reads as "attention" without the alarm of a siren; the hall is loud, so it stays short.
const TONES = [
  { hz: 880, ms: 130 },
  { hz: 1320, ms: 190 },
];
const GAP_MS = 30;
const VOLUME = 0.55;
// Fade in and out so the speaker does not click.
const FADE_MS = 12;

function samples() {
  const out = [];
  for (const [i, tone] of TONES.entries()) {
    const n = Math.round((tone.ms / 1000) * RATE);
    const fade = Math.round((FADE_MS / 1000) * RATE);
    for (let k = 0; k < n; k += 1) {
      const envelope = Math.min(1, k / fade, (n - k) / fade);
      out.push(Math.sin((2 * Math.PI * tone.hz * k) / RATE) * envelope * VOLUME);
    }
    if (i < TONES.length - 1) {
      out.push(...new Array(Math.round((GAP_MS / 1000) * RATE)).fill(0));
    }
  }
  return out;
}

function wav(data) {
  const bytes = data.length * 2;
  const buf = Buffer.alloc(44 + bytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + bytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(bytes, 40);
  data.forEach((v, i) => buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return buf;
}

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sounds');
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, 'task.wav'), wav(samples()));
console.log('wrote public/sounds/task.wav');
