'use strict';

/**
 * Генератор иконки Pulse без внешних зависимостей.
 * Рисует скруглённый квадрат с градиентным кольцом и сохраняет PNG + ICO.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'assets');

/* --------------------------------------------------------------- PNG */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ----------------------------------------------------------- отрисовка */

const ACCENT_A = [0x7a, 0xa2, 0xf7];
const ACCENT_B = [0xa7, 0x8b, 0xfa];

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function insideRounded(x, y, size, radius) {
  const m = Math.min(x, y, size - 1 - x, size - 1 - y);
  if (m >= radius) return true;
  const px = x < radius ? radius : size - 1 - radius;
  const py = y < radius ? radius : size - 1 - radius;
  return Math.hypot(x - px, y - py) <= radius;
}

/** Рисует иконку в RGBA-буфер размера size (с суперсэмплингом). */
function renderIcon(size) {
  const SS = 4;
  const S = size * SS;
  const pixels = Buffer.alloc(S * S * 4);

  const radius = S * 0.235;
  const cx = S / 2;
  const cy = S / 2;
  const outer = S * 0.335;
  const inner = S * 0.215;
  const stroke = (outer + inner) / 2;
  const half = (outer - inner) / 2;

  // Разрыв кольца сверху-справа, как у индикатора прогресса.
  const gapAngle = -Math.PI / 4;
  const gapHalf = 0.34;

  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      const i = (y * S + x) * 4;
      const px = x + 0.5;
      const py = y + 0.5;
      let r = 0; let g = 0; let b = 0; let a = 0;

      if (insideRounded(px, py, S, radius)) {
        const t = Math.min(1, Math.max(0, py / S));
        const top = [0x2c, 0x2f, 0x36];
        const bottom = [0x15, 0x17, 0x1b];
        [r, g, b] = mix(top, bottom, t);
        a = 255;
      }

      const dx = px - cx;
      const dy = py - cy;
      const d = Math.hypot(dx, dy);

      let angle = Math.atan2(dy, dx) - gapAngle;
      while (angle > Math.PI) angle -= Math.PI * 2;
      while (angle < -Math.PI) angle += Math.PI * 2;
      const inGap = Math.abs(angle) < gapHalf;

      if (!inGap && Math.abs(d - stroke) <= half) {
        const t = (Math.sin(Math.atan2(dy, dx)) + 1) / 2;
        const glow = Math.max(0, 1 - Math.abs(d - stroke) / half);
        const base = mix(ACCENT_A, ACCENT_B, t);
        [r, g, b] = base.map((v) => Math.min(255, Math.round(v * (0.75 + 0.25 * glow))));
        a = 255;
      } else if (!inGap && d > inner && d < outer) {
        // мягкое свечение вокруг кольца
        const dist = Math.min(Math.abs(d - inner), Math.abs(d - outer));
        const k = Math.max(0, 1 - dist / (S * 0.05)) * 0.35;
        if (k > 0) {
          const base = mix(ACCENT_A, ACCENT_B, 0.5);
          const srcA = k;
          const dstA = a / 255;
          const outA = srcA + dstA * (1 - srcA);
          if (outA > 0) {
            r = Math.round((base[0] * srcA + r * dstA * (1 - srcA)) / outA);
            g = Math.round((base[1] * srcA + g * dstA * (1 - srcA)) / outA);
            b = Math.round((base[2] * srcA + b * dstA * (1 - srcA)) / outA);
          }
          a = Math.round(outA * 255);
        }
      }

      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
      pixels[i + 3] = a;
    }
  }

  // Даунсэмплинг с учётом альфы.
  const out = Buffer.alloc(size * size * 4);
  const n = SS * SS;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sr = 0; let sg = 0; let sb = 0; let sa = 0;
      for (let oy = 0; oy < SS; oy += 1) {
        for (let ox = 0; ox < SS; ox += 1) {
          const i = (((y * SS + oy) * S) + (x * SS + ox)) * 4;
          const alpha = pixels[i + 3] / 255;
          sr += pixels[i] * alpha;
          sg += pixels[i + 1] * alpha;
          sb += pixels[i + 2] * alpha;
          sa += alpha;
        }
      }
      const j = (y * size + x) * 4;
      if (sa > 0) {
        out[j] = Math.round(sr / sa);
        out[j + 1] = Math.round(sg / sa);
        out[j + 2] = Math.round(sb / sa);
        out[j + 3] = Math.round((sa / n) * 255);
      }
    }
  }
  return out;
}

/* --------------------------------------------------------------- ICO */

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(entries.length * 16);
  let offset = 6 + entries.length * 16;
  entries.forEach((entry, index) => {
    const base = index * 16;
    dir[base] = entry.size >= 256 ? 0 : entry.size;
    dir[base + 1] = entry.size >= 256 ? 0 : entry.size;
    dir[base + 2] = 0;
    dir[base + 3] = 0;
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(entry.png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += entry.png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

/* ---------------------------------------------------------------- main */

fs.mkdirSync(OUT_DIR, { recursive: true });

const png256 = encodePng(256, 256, renderIcon(256));
fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), png256);
fs.writeFileSync(path.join(OUT_DIR, 'icon-256.png'), png256);

const sizes = [16, 24, 32, 48, 64, 128, 256];
const entries = sizes.map((size) => ({
  size,
  png: size === 256 ? png256 : encodePng(size, size, renderIcon(size)),
}));
fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), encodeIco(entries));

console.log(`icon.ico: ${sizes.join(', ')}`);
console.log(`icon.png: 256x256`);
