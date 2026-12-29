// Generates the app icon, Android adaptive-icon foreground and splash image as PNGs, with no
// image tooling: a white shield with a brand-blue check mark (matches BrandMark.tsx).
// Run: node scripts/generate-assets.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const BRAND = [0x0b, 0x3b, 0x66];
const WHITE = [0xff, 0xff, 0xff];
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');

// --- shape (normalised coordinates, shield spans roughly -1..1) ------------------------------
const W = 0.78;
function inShield(x, y) {
  // Top edge dips slightly towards the middle; sides run straight, then taper to a point.
  const top = -0.88 + 0.1 * (1 - (x / W) ** 2);
  if (y < top) return false;
  if (y <= -0.1) return Math.abs(x) <= W;
  const t = (y + 0.1) / (1.0 + 0.1);
  return t <= 1 && Math.abs(x) <= W * Math.cos((t * Math.PI) / 2) ** 0.75;
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function inCheck(x, y) {
  const half = 0.085;
  return segDist(x, y, -0.34, -0.04, -0.08, 0.22) <= half || segDist(x, y, -0.08, 0.22, 0.38, -0.3) <= half;
}

/** RGBA image: `background` null = transparent; the mark occupies `scale` of the width. */
function render(size, { background, scale, silhouette = false }) {
  const px = new Uint8Array(size * size * 4);
  const SS = 4; // 4×4 supersampling for smooth edges
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let shield = 0, check = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (((i + (sx + 0.5) / SS) / size) * 2 - 1) / scale;
          const y = (((j + (sy + 0.5) / SS) / size) * 2 - 1) / scale;
          if (inShield(x, y)) {
            if (inCheck(x, y)) check++;
            else shield++;
          }
        }
      }
      const n = SS * SS;
      const aShield = shield / n, aCheck = check / n, aMark = aShield + aCheck;
      const o = (j * size + i) * 4;
      if (background) {
        for (let c = 0; c < 3; c++) px[o + c] = Math.round(background[c] * (1 - aShield) + WHITE[c] * aShield);
        px[o + 3] = 255;
      } else if (silhouette) {
        // Android notification icon: white shield, check mark cut out (alpha only).
        px[o] = px[o + 1] = px[o + 2] = 255;
        px[o + 3] = Math.round(aShield * 255);
      } else {
        // Transparent canvas: white shield, check mark drawn in brand blue.
        const r = aMark === 0 ? 0 : 1 / aMark;
        for (let c = 0; c < 3; c++) px[o + c] = Math.round((WHITE[c] * aShield + BRAND[c] * aCheck) * r);
        px[o + 3] = Math.round(aMark * 255);
      }
    }
  }
  return encodePng(size, size, px);
}

// --- minimal PNG encoder ---------------------------------------------------------------------
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(out, { recursive: true });
// iOS / store icon: opaque, mark at 56% so it reads at small sizes.
writeFileSync(join(out, 'icon.png'), render(1024, { background: BRAND, scale: 0.56 }));
// Android adaptive foreground: transparent, mark inside the 66% safe zone (background colour in app.config.ts).
writeFileSync(join(out, 'adaptive-icon.png'), render(1024, { background: null, scale: 0.4 }));
// Splash: transparent mark on the splash background colour.
writeFileSync(join(out, 'splash-icon.png'), render(512, { background: null, scale: 0.9 }));
// Android notification icon: monochrome silhouette.
writeFileSync(join(out, 'notification-icon.png'), render(96, { background: null, scale: 0.9, silhouette: true }));
console.log('assets written to', out);
