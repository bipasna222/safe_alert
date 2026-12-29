// Generates assets/sounds/alert-tone.wav: a 2-second, loopable two-tone warning sound for the
// in-app emergency warning screen (16-bit mono PCM, 22.05 kHz). Run: node scripts/generate-alert-tone.mjs
// Deliberately NOT the 853/960 Hz broadcast Emergency Alert System attention signal.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 22050;
const SECONDS = 2;
const TONES = [880, 660]; // alternating every 250 ms
const SEGMENT = 0.25;
const FADE = 0.008; // short fades: no clicks at tone changes or at the loop point

const samples = RATE * SECONDS;
const pcm = Buffer.alloc(samples * 2);
for (let i = 0; i < samples; i++) {
  const t = i / RATE;
  const segment = Math.floor(t / SEGMENT);
  const local = t - segment * SEGMENT;
  const envelope = Math.min(1, local / FADE, (SEGMENT - local) / FADE);
  const freq = TONES[segment % TONES.length];
  // A little third harmonic makes it audible on small phone speakers.
  const value = (Math.sin(2 * Math.PI * freq * t) * 0.8 + Math.sin(2 * Math.PI * freq * 3 * t) * 0.2) * envelope * 0.9;
  pcm.writeInt16LE(Math.round(value * 32767), i * 2);
}
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + pcm.length, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // mono
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(pcm.length, 40);

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sounds', 'alert-tone.wav');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.concat([header, pcm]));
console.log(`wrote ${out} (${header.length + pcm.length} bytes)`);
