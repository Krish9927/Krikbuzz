// Draws the app icons (a red cricket ball with a white seam on the dark pitch green) as PNGs
// into client/public, with no image dependencies: raw RGBA pixels, deflated with node:zlib.
// Run it again only if the design changes: node client/scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const BG = [0x0f, 0x1a, 0x14];
const BALL = [0xc8, 0x22, 0x2e];
const SEAM = [0xf4, 0xf1, 0xe8];

/** Colour of the pixel centred at (x, y) in a unit square; `scale` shrinks the ball. */
function pixel(x, y, scale) {
  const r = 0.36 * scale;
  const dx = x - 0.5;
  const dy = y - 0.5;
  if (Math.hypot(dx, dy) > r) return BG;
  // The seam: two curved stitched lines, arcs of circles centred left and right of the ball.
  const band = 0.022 * scale;
  for (const side of [-1, 1]) {
    const d = Math.hypot(dx - side * 1.15 * r, dy);
    if (Math.abs(d - 0.95 * r) < band) return SEAM;
  }
  return BALL;
}

/** RGBA pixels of a size×size icon, 4×4 supersampled for smooth edges. */
function draw(size, scale) {
  const px = Buffer.alloc(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const c = pixel((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size, scale);
          for (let i = 0; i < 3; i++) sum[i] += c[i];
        }
      }
      const o = (y * size + x) * 4;
      for (let i = 0; i < 3; i++) px[o + i] = Math.round(sum[i] / (S * S));
      px[o + 3] = 255;
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  // Each row starts with filter byte 0 (none).
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const ICONS = [
  { file: 'icons/icon-192.png', size: 192, scale: 1 },
  { file: 'icons/icon-512.png', size: 512, scale: 1 },
  // Maskable: launchers crop to a circle or squircle, so keep the ball in the safe 80% zone.
  { file: 'icons/maskable-512.png', size: 512, scale: 0.8 },
  { file: 'apple-touch-icon.png', size: 180, scale: 1 },
  { file: 'favicon.png', size: 64, scale: 1.25 },
];

for (const { file, size, scale } of ICONS) {
  const path = join(OUT, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, png(size, draw(size, scale)));
  console.log(`wrote ${file}`);
}
