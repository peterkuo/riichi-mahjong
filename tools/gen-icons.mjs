import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2c, 0x4e, 0x41];
  const bgDark = [0x1b, 0x33, 0x2a];
  const tileBack = [0xc8, 0x7e, 0x22];
  const tileEdge = [0xd8, 0xd0, 0xbf];
  const tileFace = [0xfc, 0xfa, 0xf3];
  const tileLine = [0xc4, 0xba, 0xa6];
  const red = [0xcc, 0x1f, 0x1a];
  const stickIvory = [0xf7, 0xf4, 0xeb];
  const ss = 2;

  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rA = 0, gA = 0, bA = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const t = Math.min(1, Math.hypot(u - 0.5, v - 0.5) / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.6,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.6,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.6
          ];
          // Soft drop shadow for tile
          if (roundedRect(u - 0.015, v - 0.032, 0.5, 0.46, 0.24, 0.30, 0.05) < 0) {
            col = [col[0] * 0.58, col[1] * 0.58, col[2] * 0.58];
          }
          // Riichi amber-gold tile back
          if (roundedRect(u, v, 0.5, 0.47, 0.245, 0.295, 0.054) < 0) col = tileBack;
          // Ivory edge layer
          if (roundedRect(u, v, 0.5, 0.445, 0.245, 0.295, 0.054) < 0) col = tileEdge;
          // Crisp ivory face featuring Aka 1-pin (Riichi emblem)
          const dFace = roundedRect(u, v, 0.5, 0.425, 0.24, 0.29, 0.05);
          if (dFace < 0) {
            col = dFace > -0.012 ? tileLine : tileFace;
            const dist = Math.hypot(u - 0.5, v - 0.425);
            if (dist < 0.145 && dist > 0.118) col = red;
            else if (dist < 0.098) col = red;
            if (dist < 0.068 && dist > 0.052) col = tileFace;
            if (dist < 0.025) col = tileFace;
          }
          // Iconic 1000-point Riichi stick at bottom
          const dStickShadow = roundedRect(u - 0.008, v - 0.012, 0.5, 0.84, 0.34, 0.044, 0.022);
          if (dStickShadow < 0) col = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55];
          const dStick = roundedRect(u, v, 0.5, 0.835, 0.34, 0.044, 0.022);
          if (dStick < 0) {
            col = dStick > -0.007 ? tileLine : stickIvory;
            if (Math.hypot(u - 0.5, v - 0.835) < 0.026) col = red;
          }
          rA += col[0]; gA += col[1]; bA += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rA / (ss * ss));
      raw[off + 1] = Math.round(gA / (ss * ss));
      raw[off + 2] = Math.round(bA / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated icons: 180, 192, 512');
