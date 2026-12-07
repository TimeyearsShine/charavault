// 生成应用图标 build/icon.png（512×512），无需任何图像依赖
// 渐变圆角方块 + 白色 “A” 字形，与网页里的 Logo 一致
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const N = 512;
const PAD = 32; // macOS 风格留白
const S = (N - PAD * 2) / 32; // 设计稿 32×32
const R = 9 * S;
const STROKE = 2.5 * S;
const segs = [
  [10, 21.5, 16, 9],
  [16, 9, 22, 21.5],
  [12.6, 16.5, 19.4, 16.5],
].map(([a, b, c, d]) => [PAD + a * S, PAD + b * S, PAD + c * S, PAD + d * S]);

const stops = [
  [0, [0x8b, 0x6c, 0xff]],
  [0.5, [0xc0, 0x6c, 0xff]],
  [1, [0xff, 0x7a, 0xb6]],
];
function grad(t) {
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    const [t0, c0] = stops[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return c0.map((v, j) => v + (c1[j] - v) * k);
    }
  }
  return stops[stops.length - 1][1];
}
function segDist(px, py, [x1, y1, x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function roundRectDist(px, py) {
  const x0 = PAD, y0 = PAD, x1 = N - PAD, y1 = N - PAD;
  const cx = Math.max(x0 + R, Math.min(px, x1 - R));
  const cy = Math.max(y0 + R, Math.min(py, y1 - R));
  return Math.hypot(px - cx, py - cy) - R; // <0 在内部
}

const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0;
  for (let x = 0; x < N; x++) {
    const px = x + 0.5, py = y + 0.5;
    const a = Math.min(1, Math.max(0, 0.5 - roundRectDist(px, py)));
    const [r, g, b] = grad((px + py - PAD * 2) / ((N - PAD * 2) * 2));
    const d = Math.min(...segs.map((s) => segDist(px, py, s))) - STROKE / 2;
    const w = Math.min(1, Math.max(0, 0.5 - d));
    const o = y * (N * 4 + 1) + 1 + x * 4;
    raw[o] = Math.round(r + (255 - r) * w);
    raw[o + 1] = Math.round(g + (255 - g) * w);
    raw[o + 2] = Math.round(b + (255 - b) * w);
    raw[o + 3] = Math.round(a * 255);
  }
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0);
ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = path.join(__dirname, '..', 'build', 'icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('已生成', out, png.length, 'bytes');
