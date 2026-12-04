// The studio: an isometric pixel-art room drawn on a canvas, like a little diorama.
//
// - Seven crew bots, each with a desk and a retro monitor labelled with its role. Monitors
//   sleep when there's no work, and wake up with a progress bar while a job runs.
// - Bots with nothing to do hang out: coffee at the café bar, games in the arcade corner,
//   the dance pad, the beanbags, or a wander across the floor. When a job starts, that bot
//   walks back to its desk (around the furniture, on a grid path).
//
// Everything is drawn from code (no image files), at a low base resolution with square
// pixels, then scaled up crisply. The canvas is a picture; the crew list next to it has the
// same information as buttons for keyboard and screen-reader use. Clicking a bot or a monitor
// opens its screen.

import { motionOn, onMotion } from './motion.js';

// ---- 3x5 pixel font -----------------------------------------------------------------
const GLYPHS = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', 0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
  4: '101101111001001', 5: '111100110001110', 6: '011100111101111', 7: '111001010010010', 8: '111101111101111',
  9: '111101111001110', '!': '010010010000010', '?': '110001010000010', '.': '000000000000010', '-': '000000111000000',
  ':': '000010000010000', '%': '101001010100101', ' ': '000000000000000', ',': '000000000010100', "'": '010010000000000',
};
const textWidth = (s, k = 1) => (s.length * 4 - 1) * k;
function text(ctx, s, x, y, color, k = 1) {
  ctx.fillStyle = color;
  let cx = x;
  for (const ch of s.toUpperCase()) {
    const g = GLYPHS[ch] || GLYPHS['?'];
    for (let i = 0; i < 15; i++) if (g[i] === '1') ctx.fillRect(cx + (i % 3) * k, y + Math.floor(i / 3) * k, k, k);
    cx += 4 * k;
  }
}

// ---- Small drawing helpers ------------------------------------------------------------
const rect = (ctx, x, y, w, h, c) => {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
};
function disc(ctx, cx, cy, r, c) {
  ctx.fillStyle = c;
  for (let dy = -r; dy <= r; dy++) {
    const w = Math.floor(Math.sqrt(r * r - dy * dy) + 0.35);
    ctx.fillRect(cx - w, cy + dy, 2 * w + 1, 1);
  }
}
function bits(ctx, rows, x, y, c) {
  ctx.fillStyle = c;
  rows.forEach((row, r) => {
    for (let i = 0; i < row.length; i++) if (row[i] === '1') ctx.fillRect(x + i, y + r, 1, 1);
  });
}
// A small multi-colour bitmap: each character picks a colour from pal ('.' is clear).
function sprite(ctx, rows, x, y, pal) {
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const c = pal[row[i]];
      if (c) rect(ctx, x + i, y + j, 1, 1, c);
    }
  });
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(amt > 0 ? v + (255 - v) * amt : v * (1 + amt))));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, '0')).join('')}`;
}
function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
// Fills a polygon one pixel row at a time, so edges stay crisp pixel stairs when scaled.
function fillPoly(ctx, pts, c) {
  ctx.fillStyle = c;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  }
  const xs = [];
  for (let py = Math.floor(minY); py < Math.ceil(maxY); py++) {
    const yc = py + 0.5;
    xs.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) xs.push(ax + ((yc - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xa = Math.ceil(xs[i] - 0.5);
      const xb = Math.floor(xs[i + 1] - 0.5);
      if (xb >= xa) ctx.fillRect(xa, py, xb - xa + 1, 1);
    }
  }
}

// ---- Room geometry ---------------------------------------------------------------------------
// World units: x runs along the right back wall (down-right on screen), y along the left back
// wall (down-left), z is height. Screen = classic 2:1 isometric.
const W = 480;
const H = 336;
const RX = 330;
const RY = 130;
const WH = 80;
const SLAB = 8;
const OX = 140;
const OY = 90;
const iso = (x, y, z = 0) => [OX + x - y, OY + (x + y) / 2 - z];

// A rectangle painted on a vertical plane, one pixel column at a time.
// axis 'y': the plane y = c (right back wall side), u runs along x, left to right on screen.
// axis 'x': the plane x = c (left back wall side), u runs along y, right to left on screen.
function planeRect(ctx, axis, c, u0, z0, w, h, color) {
  ctx.fillStyle = color;
  for (let u = u0; u < u0 + w; u++) {
    const sx = axis === 'y' ? OX + u - c : OX + c - u - 1;
    const sy = OY + Math.floor((c + u) / 2);
    ctx.fillRect(sx, sy - z0 - h, 1, h);
  }
}
// Text on a vertical plane. uLeft is the u of the leftmost column on screen.
function planeText(ctx, axis, c, s, uLeft, zTop, color, k = 1) {
  let col = 0;
  for (const ch of s.toUpperCase()) {
    const g = GLYPHS[ch] || GLYPHS['?'];
    for (let i = 0; i < 15; i++) {
      if (g[i] !== '1') continue;
      const gx = col + (i % 3) * k;
      const gy = Math.floor(i / 3) * k;
      for (let j = 0; j < k; j++) {
        const u = axis === 'y' ? uLeft + gx + j : uLeft - gx - j;
        planeRect(ctx, axis, c, u, zTop - gy - k, 1, k, color);
      }
    }
    col += 4 * k;
  }
}
// A box: top, the face toward +y (lower left on screen) and the face toward +x (lower right).
function box(ctx, x0, y0, z0, w, d, h, c) {
  const x1 = x0 + w;
  const y1 = y0 + d;
  const z1 = z0 + h;
  fillPoly(ctx, [iso(x0, y1, z0), iso(x1, y1, z0), iso(x1, y1, z1), iso(x0, y1, z1)], c.left);
  fillPoly(ctx, [iso(x1, y0, z0), iso(x1, y1, z0), iso(x1, y1, z1), iso(x1, y0, z1)], c.right);
  fillPoly(ctx, [iso(x0, y0, z1), iso(x1, y0, z1), iso(x1, y1, z1), iso(x0, y1, z1)], c.top);
}
const floorRect = (ctx, x0, y0, w, d, c, z = 0) => fillPoly(ctx, [iso(x0, y0, z), iso(x0 + w, y0, z), iso(x0 + w, y0 + d, z), iso(x0, y0 + d, z)], c);
function isoLineX(ctx, y, x0, x1, c) {
  ctx.fillStyle = c;
  for (let x = x0; x < x1; x++) ctx.fillRect(OX + x - y, OY + Math.floor((x + y) / 2), 1, 1);
}
function isoLineY(ctx, x, y0, y1, c) {
  ctx.fillStyle = c;
  for (let y = y0; y < y1; y++) ctx.fillRect(OX + x - y - 1, OY + Math.floor((x + y) / 2), 1, 1);
}

// ---- Palettes ----------------------------------------------------------------------------
const NIGHT = {
  outside: '#0c0e2a', outsideDot: '#171a44',
  wallL: '#2a2458', wallLLow: '#211c49', wallR: '#22265a', wallRLow: '#1b1e4a', wallTop: '#3d377e', wallCap: '#15173c', base: '#120f2e',
  floor: '#272a61', floorLine: '#2f3370', slabL: '#16183f', slabR: '#0f1131',
  checkA: '#3d3170', checkB: '#1c1840', carpet: '#1d1440', carpetDot: '#3a2370', rug: '#3a2a70', rugEdge: '#ff6fae',
  deskTop: '#c58767', deskLeft: '#7a4a3a', deskRight: '#5c3a33', drawer: '#9a604a',
  counterTop: '#2b2540', counterLeft: '#3b2a5c', counterRight: '#2f2150', counterLine: '#4e3a78',
  cab: '#2f2a6e', cabSide: '#221d55', cabTop: '#4a43a0',
  sky: '#1e2a66', skyHi: '#2b3c88', moon: '#f6edc4', cloud: '#34448f', frame: '#0e1030', star: '#ffffff',
  neon: '#ff4fd8', neonGlow: 'rgba(255,79,216,0.25)', neonOff: '#4a2457', neon2: '#4cc9f0', neon2Glow: 'rgba(76,201,240,0.22)',
  stripL: '#ff6fd8', stripR: '#8f7bff', stripGlowL: 'rgba(255,111,216,', stripGlowR: 'rgba(143,123,255,',
  lampGlow: 'rgba(255,214,150,0.12)', screenGlow: 'rgba(143,132,224,0.18)', shadow: 'rgba(0,0,0,0.35)',
  pc: '#151a3d', pcHi: '#2b3270', shelf: '#7a4f3e', shelfDark: '#4e3129',
};
const DAY = {
  outside: '#ece3d3', outsideDot: '#e2d6c2',
  wallL: '#e6dcf7', wallLLow: '#d9cdf1', wallR: '#d8cdf2', wallRLow: '#cbbeeb', wallTop: '#f7f1ff', wallCap: '#b6a6e0', base: '#a796d8',
  floor: '#efdcc0', floorLine: '#e2caa8', slabL: '#bba8e2', slabR: '#a592d4',
  checkA: '#fff6ee', checkB: '#e8b6d6', carpet: '#cfc1f0', carpetDot: '#b6a3ea', rug: '#bfe3d6', rugEdge: '#ff6fae',
  deskTop: '#dca67b', deskLeft: '#b07a55', deskRight: '#96613f', drawer: '#c98f66',
  counterTop: '#6a4f8a', counterLeft: '#8f73b8', counterRight: '#7c62a6', counterLine: '#a58bcc',
  cab: '#5f4fd6', cabSide: '#4b3cba', cabTop: '#8a7cf0',
  sky: '#8fd0ff', skyHi: '#b6e3ff', moon: '#ffd166', cloud: '#ffffff', frame: '#6a5ec6', star: null,
  neon: '#ff3fc9', neonGlow: 'rgba(255,63,201,0.16)', neonOff: '#c9a3d8', neon2: '#1f9fd6', neon2Glow: 'rgba(31,159,214,0.14)',
  stripL: '#ff7ad9', stripR: '#9d8cff', stripGlowL: 'rgba(255,122,217,', stripGlowR: 'rgba(157,140,255,',
  lampGlow: 'rgba(255,240,200,0.18)', screenGlow: 'rgba(143,132,224,0.14)', shadow: 'rgba(70,50,110,0.22)',
  pc: '#5b4fb8', pcHi: '#7b6fd8', shelf: '#9a6a4f', shelfDark: '#6e4a36',
};
// The retro monitor (lavender case, cream bezel, deep violet screen).
const MON = {
  ink: '#2b2540', case: '#a59bf0', caseDark: '#7f74d6', bezel: '#f2dcb8', bezelDark: '#d8bd95',
  screen: '#3a3170', screenSleep: '#2a2357', screenHi: '#8f84e0', face: '#ffffff', faceDim: '#b9b1f2', zzz: '#e8e3ff',
  btnA: '#f5b041', btnB: '#f29ac0', paper: '#fff4d8', paperHover: '#ffe08a', tape: '#f5b041',
  bar: '#5146a8', barFill: '#7dffb2', alert: '#ff6b8b', alertScreen: '#4d2a72', errScreen: '#5a2346',
};
const INK = '#2b2540';

// ---- Crew ------------------------------------------------------------------------------
const CREW = {
  reference: { color: '#4cc9f0', hat: 'camera' },
  script: { color: '#ffe066', hat: 'pencil' },
  director: { color: '#ff6fae', hat: 'beret' },
  scout: { color: '#7bd389', hat: 'sprout' },
  editor: { color: '#ffb547', hat: 'headphones' },
  render: { color: '#a78bfa', hat: 'reels' },
  qa: { color: '#ff7a6b', hat: 'check' },
};
const AT_DESK = new Set(['working', 'waiting', 'error']);

// 14 x 12 body; '#' body, 'h' highlight, 'd' shade. Feet are drawn separately.
const BODY = [
  '....######....',
  '..#hh#######..',
  '.#hh#########.',
  '.#h##########.',
  '##############',
  '##############',
  '##############',
  '##############',
  '##############',
  '##############',
  'd############d',
  '.dddddddddddd.',
];
const FEET = { stand: '..ddd....ddd..', a: '.ddd......ddd.', b: '...ddd..ddd...' };

// ---- Furniture and hangouts -------------------------------------------------------------------
const COUNTER = { x0: 0, y0: 26, w: 16, d: 46, h: 16 };
const STOOLS = [{ x: 27, y: 36 }, { x: 27, y: 50 }, { x: 27, y: 64 }];
const CABINETS = [{ y0: 82 }, { y0: 102 }];
const PAD = { x0: 30, y0: 84, w: 24, d: 32 };
const RUG = { x0: 206, y0: 78, w: 80, d: 40 };
const TV = { x0: 230, y0: 64, w: 24, d: 8, h: 8 };
const BEANBAGS = [{ x: 230, y: 98, c: '#ff6fae' }, { x: 264, y: 100, c: '#4cc9f0' }];
const PONG = { x0: 92, y0: 58, w: 44, d: 22, h: 9 };
const PLANTS = [{ x: 12, y: 12, big: true }, { x: 320, y: 120, big: true }, { x: 10, y: 124, big: false }, { x: 170, y: 124, big: false }, { x: 300, y: 40, big: false }];
const WINDOW = { u0: 150, z0: 54, w: 168, h: 22 };
// Accessories: a trophy shelf in the back corner, a floor lamp by the lounge, a wall clock
// between the ON AIR sign and the window, and the studio cat napping on the rug.
const SHELF = { x0: 20, y0: 1, w: 22, d: 8, h: 12 };
const LAMP = { x: 304, y: 74 };
const CLOCK = { u: 131, z: 66, r: 7 };
const CAT = { x: 250, y: 113 };

const SPOTS = [
  ...STOOLS.map((s, i) => ({ id: `stool${i}`, x: s.x, y: s.y, pose: 'sit', lift: 8, look: [-1, -1], dur: [5, 10] })),
  { id: 'arcade0', x: 22, y: 90, pose: 'play', look: [-1, -1], dur: [5, 9], cab: 0 },
  { id: 'arcade1', x: 22, y: 110, pose: 'play', look: [-1, -1], dur: [5, 9], cab: 1 },
  { id: 'dance', x: 42, y: 100, pose: 'dance', look: [0, 0], dur: [4, 7] },
  { id: 'pong0', x: PONG.x0 - 8, y: PONG.y0 + PONG.d / 2, pose: 'pong', look: [1, 1], dur: [5, 9] },
  { id: 'pong1', x: PONG.x0 + PONG.w + 8, y: PONG.y0 + PONG.d / 2, pose: 'pong', look: [-1, -1], dur: [5, 9] },
  ...BEANBAGS.map((b, i) => ({ id: `bean${i}`, x: b.x, y: b.y, pose: 'lounge', lift: 3, look: [0, -1], dur: [6, 11] })),
];

// Click these to send a bot over.
const ZONES = [
  { id: 'cafe', name: 'CAFE', spots: ['stool0', 'stool1', 'stool2'], box: [0, 26, 0, 34, 72, 22] },
  { id: 'arcade', name: 'ARCADE', spots: ['arcade0', 'arcade1'], box: [0, 82, 0, 24, 118, 34] },
  { id: 'dance', name: 'DANCE PAD', spots: ['dance'], floor: [PAD.x0, PAD.y0, PAD.x0 + PAD.w, PAD.y0 + PAD.d] },
  { id: 'pong', name: 'PING-PONG', spots: ['pong0', 'pong1'], floor: [PONG.x0 - 4, PONG.y0 - 4, PONG.x0 + PONG.w + 4, PONG.y0 + PONG.d + 4], box: [PONG.x0, PONG.y0, 0, PONG.x0 + PONG.w, PONG.y0 + PONG.d, 10] },
  { id: 'tv', name: 'TV LOUNGE', spots: ['bean0', 'bean1'], floor: [RUG.x0, RUG.y0, RUG.x0 + RUG.w, RUG.y0 + RUG.d], box: [TV.x0, TV.y0, 0, TV.x0 + TV.w, TV.y0 + TV.d, 28] },
];
for (const z of ZONES) {
  if (!z.box) continue;
  const [x0, y0, z0, x1, y1, z1] = z.box;
  const pts = [];
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const zz of [z0, z1]) pts.push(iso(x, y, zz));
  z.rect = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
const toWorld = (sx, sy) => {
  const a = sx - OX;
  const b = 2 * (sy - OY);
  return [(a + b) / 2, (b - a) / 2];
};
// A 1-pixel rectangle outline (drop targets).
function outline(ctx, x, y, w, h, c) {
  x = Math.round(x);
  y = Math.round(y);
  rect(ctx, x, y, w, 1, c);
  rect(ctx, x, y + h - 1, w, 1, c);
  rect(ctx, x, y + 1, 1, h - 2, c);
  rect(ctx, x + w - 1, y + 1, 1, h - 2, c);
}
function line(ctx, x0, y0, x1, y1, c) {
  ctx.fillStyle = c;
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    ctx.fillRect(x0, y0, 1, 1);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}
// A diamond outline on the floor around a world point.
function floorRing(ctx, wx, wy, r, c) {
  const a = iso(wx - r, wy - r);
  const b = iso(wx + r, wy - r);
  const d = iso(wx + r, wy + r);
  const e = iso(wx - r, wy + r);
  line(ctx, a[0], a[1], b[0], b[1], c);
  line(ctx, b[0], b[1], d[0], d[1], c);
  line(ctx, d[0], d[1], e[0], e[1], c);
  line(ctx, e[0], e[1], a[0], a[1], c);
}
// A speech bubble whose tail points at (x, y).
function bubble(ctx, x, y, lines, colors) {
  const w = Math.max(...lines.map((l) => textWidth(l))) + 8;
  const h = lines.length * 7 + 5;
  const bx = Math.max(2, Math.min(W - w - 2, Math.round(x - w / 2)));
  const by = Math.max(2, Math.round(y - h - 3));
  rect(ctx, bx, by, w, h, INK);
  rect(ctx, bx + 1, by + 1, w - 2, h - 2, '#ffffff');
  rect(ctx, bx + 1, by + h - 2, w - 2, 1, '#e3defa');
  const tx = Math.max(bx + 3, Math.min(bx + w - 5, Math.round(x) - 1));
  rect(ctx, tx, by + h - 1, 3, 1, '#ffffff');
  rect(ctx, tx - 1, by + h - 1, 1, 2, INK);
  rect(ctx, tx + 3, by + h - 1, 1, 2, INK);
  rect(ctx, tx, by + h, 3, 1, INK);
  rect(ctx, tx + 1, by + h, 1, 1, '#ffffff');
  rect(ctx, tx + 1, by + h + 1, 1, 1, INK);
  lines.forEach((l, k) => text(ctx, l, Math.round(bx + (w - textWidth(l)) / 2), by + 3 + k * 7, colors[k] || INK));
}

function deskBox(i, n) {
  const step = Math.min(40, Math.floor((RX - 56) / Math.max(1, n)));
  return { x0: 46 + i * step, y0: 2, w: 34, d: 18, h: 11 };
}
const deskSpot = (i, n) => ({ x: deskBox(i, n).x0 + 20, y: 28 });

// ---- Walk grid: furniture blocks cells, bots path around it -------------------------------------
const CS = 4;
const GC = Math.ceil(RX / CS);
const GR = Math.ceil(RY / CS);
function buildGrid(n) {
  const g = new Uint8Array(GC * GR);
  const block = (x0, y0, x1, y1) => {
    for (let r = 0; r < GR; r++) {
      for (let c = 0; c < GC; c++) {
        const cx = c * CS + CS / 2;
        const cy = r * CS + CS / 2;
        if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) g[r * GC + c] = 1;
      }
    }
  };
  block(-99, -99, RX + 99, 4);
  block(-99, -99, 4, RY + 99);
  block(RX - 4, -99, RX + 99, RY + 99);
  block(-99, RY - 4, RX + 99, RY + 99);
  for (let i = 0; i < n; i++) {
    const d = deskBox(i, n);
    block(d.x0 - 3, d.y0 - 3, d.x0 + d.w + 3, d.y0 + d.d + 3);
  }
  block(COUNTER.x0 - 3, COUNTER.y0 - 3, COUNTER.x0 + COUNTER.w + 3, COUNTER.y0 + COUNTER.d + 3);
  for (const c of CABINETS) block(-3, c.y0 - 3, 17, c.y0 + 19);
  for (const p of PLANTS) block(p.x - 6, p.y - 6, p.x + 6, p.y + 6);
  block(PONG.x0 - 3, PONG.y0 - 3, PONG.x0 + PONG.w + 3, PONG.y0 + PONG.d + 3);
  block(TV.x0 - 6, TV.y0 - 6, TV.x0 + TV.w + 6, TV.y0 + TV.d + 6);
  block(SHELF.x0 - 3, SHELF.y0 - 3, SHELF.x0 + SHELF.w + 3, SHELF.y0 + SHELF.d + 3);
  block(LAMP.x - 5, LAMP.y - 5, LAMP.x + 5, LAMP.y + 5);
  block(CAT.x - 9, CAT.y - 5, CAT.x + 9, CAT.y + 5);
  return g;
}
function findPath(grid, sx, sy, tx, ty) {
  const cell = (x, y) => Math.max(0, Math.min(GR - 1, Math.floor(y / CS))) * GC + Math.max(0, Math.min(GC - 1, Math.floor(x / CS)));
  const start = cell(sx, sy);
  const goal = cell(tx, ty);
  const prev = new Int32Array(GC * GR).fill(-1);
  prev[start] = start;
  const queue = [start];
  const free = (i) => i === goal || !grid[i];
  for (let qi = 0; qi < queue.length && prev[goal] < 0; qi++) {
    const cur = queue[qi];
    const c = cur % GC;
    const r = (cur - c) / GC;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= GC || nr >= GR) continue;
      const ni = nr * GC + nc;
      if (prev[ni] >= 0 || !free(ni)) continue;
      // No cutting corners past furniture.
      if (dc && dr && (!free(r * GC + nc) || !free(nr * GC + c))) continue;
      prev[ni] = cur;
      queue.push(ni);
    }
  }
  if (prev[goal] < 0) return [[tx, ty]];
  const cells = [];
  for (let i = goal; i !== start; i = prev[i]) cells.push(i);
  cells.reverse();
  const pts = cells.map((i) => [(i % GC) * CS + CS / 2, Math.floor(i / GC) * CS + CS / 2]);
  pts[pts.length - 1] = [tx, ty];
  // Pull the path tight: skip waypoints while the straight line stays clear.
  const clear = (a, b) => {
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
    for (let s = 1; s < steps; s++) {
      const i = cell(a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps);
      if (grid[i] && i !== goal && i !== start) return false;
    }
    return true;
  };
  const out = [];
  let from = [sx, sy];
  let k = 0;
  while (k < pts.length) {
    let j = pts.length - 1;
    while (j > k && !clear(from, pts[j])) j--;
    out.push(pts[j]);
    from = pts[j];
    k = j + 1;
  }
  return out;
}

// ---- The static room: drawn once per theme ------------------------------------------------------
// Desk accessories, one per crew member (original pixel art).
const DESK_PAL = { k: INK, w: '#ffffff', c: '#4cc9f0', b: '#1b1e4a', l: '#b9b1f2', y: '#ffe066', p: '#ff6fae', g: '#7bd389', d: '#4a4466', o: '#ffb547', v: '#a78bfa', r: '#ff7a6b', n: '#c58767' };
const DESK_ITEMS = {
  reference: ['..kk...', 'kkkkkkk', 'kkwckkk', 'kkcbckk', 'kkkkkkk'], // camera
  script: ['wwwww.y', 'wllll.y', 'wwwww.y', 'wllll.y', 'wwwww.k'], // notepad and pencil
  director: ['kwkwkwk', 'wkwkwkw', 'kkkkkkk', 'kdddddk', 'kdwwddk', 'kkkkkkk'], // clapperboard
  scout: ['gg...gg', 'kkk.kkk', 'kck.kck', 'kkk.kkk'], // binoculars
  editor: ['.kkkkk.', 'k.....k', 'k.....k', 'oo...oo', 'oo...oo'], // headphones
  render: ['..kkk..', '.kwkwk.', 'kkvvvkk', 'kwvkvwk', 'kkvvvkk', '.kwkwk.', '..kkk..'], // film reel
  qa: ['..kk..', 'nwwwwn', 'nwwwgn', 'nwwgwn', 'ngwgwn', 'nwgwwn', 'nnnnnn'], // clipboard with a tick
};
const TROPHY = ['yyyyy', 'ywyyy', '.yyy.', '..y..', '.nnn.'];
const TROPHY_PAL = { y: '#ffd24a', w: '#fff6c2', n: '#7a4a3a' };
// The studio cat, curled up asleep (eyes shut) or awake.
const CAT_SLEEP = ['..........o...o.', '..........oo.oo.', '.....ooooooooooo', '...oooooooddoddo', '..ooodooooooPooo', '.oooooodoooooooo', 'oooooooooooooooo', 'tt.ww........ww.'];
const CAT_AWAKE = ['..........o...o.', '..........oo.oo.', '.....ooooooooooo', '...oooooooeoooeo', '..ooodooooooPooo', '.oooooodoooooooo', 'oooooooooooooooo', 'tt.ww........ww.'];
const CAT_PAL = { o: '#c9c4e8', d: '#8f88c4', e: INK, P: '#ff6fae', w: '#ffffff', t: '#8f88c4' };

function drawRoom(P, stations) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  rect(ctx, 0, 0, W, H, P.outside);
  for (let y = 6; y < H; y += 12) for (let x = (y / 12) % 2 ? 6 : 12; x < W; x += 12) rect(ctx, x, y, 1, 1, P.outsideDot);

  // Floor slab with its front edges showing, like a diorama.
  fillPoly(ctx, [iso(-4, RY, 0), iso(RX, RY, 0), iso(RX, RY, -SLAB), iso(-4, RY, -SLAB)], P.slabL);
  fillPoly(ctx, [iso(RX, -4, 0), iso(RX, RY, 0), iso(RX, RY, -SLAB), iso(RX, -4, -SLAB)], P.slabR);
  floorRect(ctx, 0, 0, RX, RY, P.floor);
  for (let x = 10; x < RX; x += 10) isoLineY(ctx, x, 0, RY, P.floorLine);
  for (let y = 10; y < RY; y += 10) isoLineX(ctx, y, 0, RX, P.floorLine);

  // Café: checkerboard tiles. Arcade: dotted carpet. Lounge: a rug.
  for (let x = 0; x < 48; x += 8) for (let y = 16; y < 80; y += 8) floorRect(ctx, x, y, 8, 8, ((x + y) / 8) % 2 ? P.checkA : P.checkB);
  floorRect(ctx, 0, 80, 62, RY - 80, P.carpet);
  const rnd = seeded(11);
  for (let i = 0; i < 70; i++) {
    const [sx, sy] = iso(2 + rnd() * 58, 82 + rnd() * (RY - 84));
    rect(ctx, Math.round(sx), Math.round(sy), 1, 1, P.carpetDot);
  }
  floorRect(ctx, RUG.x0, RUG.y0, RUG.w, RUG.d, P.rugEdge);
  floorRect(ctx, RUG.x0 + 3, RUG.y0 + 3, RUG.w - 6, RUG.d - 6, P.rug);

  // Walls: inner faces with a darker lower band, a baseboard and a neon strip along the top.
  planeRect(ctx, 'x', 0, 0, -1, RY, WH + 1, P.wallL);
  planeRect(ctx, 'x', 0, 0, -1, RY, 21, P.wallLLow);
  planeRect(ctx, 'y', 0, 0, -1, RX, WH + 1, P.wallR);
  planeRect(ctx, 'y', 0, 0, -1, RX, 21, P.wallRLow);
  planeRect(ctx, 'x', 0, 0, -1, RY, 3, P.base);
  planeRect(ctx, 'y', 0, 0, -1, RX, 3, P.base);
  for (let i = 0; i < 8; i++) {
    const a = (0.3 * (8 - i)) / 8;
    planeRect(ctx, 'x', 0, 0, WH - 4 - i, RY, 1, `${P.stripGlowL}${a.toFixed(3)})`);
    planeRect(ctx, 'y', 0, 0, WH - 4 - i, RX, 1, `${P.stripGlowR}${a.toFixed(3)})`);
  }
  planeRect(ctx, 'x', 0, 0, WH - 3, RY, 1, P.stripL);
  planeRect(ctx, 'y', 0, 0, WH - 3, RX, 1, P.stripR);
  // Wall thickness: the top and the cut ends.
  fillPoly(ctx, [iso(-4, -4, WH), iso(RX, -4, WH), iso(RX, 0, WH), iso(0, 0, WH), iso(0, RY, WH), iso(-4, RY, WH)], P.wallTop);
  fillPoly(ctx, [iso(-4, RY, -SLAB), iso(0, RY, -SLAB), iso(0, RY, WH), iso(-4, RY, WH)], P.wallCap);
  fillPoly(ctx, [iso(RX, -4, -SLAB), iso(RX, 0, -SLAB), iso(RX, 0, WH), iso(RX, -4, WH)], P.wallCap);

  // Right wall: a storyboard, the window frame, the ON AIR sign's backing.
  planeRect(ctx, 'y', 0, 4, 22, 26, 28, INK);
  planeRect(ctx, 'y', 0, 5, 23, 24, 26, '#fff4d8');
  planeText(ctx, 'y', 0, 'PLAN', 9, 47, INK);
  ['#bfe9ff', '#ffd6ea'].forEach((col, i) => {
    planeRect(ctx, 'y', 0, 7 + i * 11, 26, 9, 13, INK);
    planeRect(ctx, 'y', 0, 8 + i * 11, 27, 7, 11, col);
  });
  planeRect(ctx, 'y', 0, 15, 50, 4, 2, MON.tape);
  const { u0, z0, w, h } = WINDOW;
  planeRect(ctx, 'y', 0, u0 - 2, z0 - 3, w + 4, h + 6, P.frame);
  planeRect(ctx, 'y', 0, u0 - 3, z0 - 4, w + 6, 1, shade(P.frame, 0.35));

  // Left wall: café shelves with cups, then the arcade's score screens.
  for (const z of [32, 44]) {
    planeRect(ctx, 'x', 0, COUNTER.y0 + 2, z, COUNTER.d - 4, 2, P.shelf);
    planeRect(ctx, 'x', 0, COUNTER.y0 + 2, z - 1, COUNTER.d - 4, 1, P.shelfDark);
    for (let y = COUNTER.y0 + 5; y < COUNTER.y0 + COUNTER.d - 6; y += 6) {
      planeRect(ctx, 'x', 0, y, z + 2, 3, 3, '#f4f1ff');
      planeRect(ctx, 'x', 0, y, z + 4, 3, 1, (y / 6) % 2 > 1 ? '#ff6fae' : '#4cc9f0');
    }
  }
  for (const [y, col] of [[86, '#3f7bff'], [106, '#ff3f6c']]) {
    planeRect(ctx, 'x', 0, y, 40, 12, 9, INK);
    planeRect(ctx, 'x', 0, y + 1, 41, 10, 7, col);
    planeText(ctx, 'x', 0, '99', y + 9, 46, '#ffffff');
  }

  // Desks along the right wall, with drawers, a keyboard and a tower.
  stations.forEach((st, i) => {
    const d = deskBox(i, stations.length);
    box(ctx, d.x0, d.y0, 0, d.w, d.d, d.h, { top: P.deskTop, left: P.deskLeft, right: P.deskRight });
    fillPoly(ctx, [iso(d.x0, d.y0 + d.d, d.h), iso(d.x0 + d.w, d.y0 + d.d, d.h), iso(d.x0 + d.w, d.y0 + d.d, d.h - 1), iso(d.x0, d.y0 + d.d, d.h - 1)], shade(P.deskTop, 0.2));
    for (const dz of [3, 7]) {
      const [ax, ay] = iso(d.x0 + d.w - 12, d.y0 + d.d, dz);
      rect(ctx, Math.round(ax), Math.round(ay) - 1, 8, 1, P.drawer);
    }
    floorRect(ctx, d.x0 + 9, d.y0 + 12, 16, 4, '#e8e3ff', d.h);
    floorRect(ctx, d.x0 + 9, d.y0 + 15, 16, 1, '#a59bf0', d.h);
    box(ctx, d.x0 + 2, d.y0 + d.d - 6, 0, 6, 6, 9, { top: P.pcHi, left: P.pc, right: shade(P.pc, -0.2) });
    // Each crew member's desk accessory, to the right of the keyboard.
    const item = DESK_ITEMS[st.id];
    if (item) {
      const [ax, ay] = iso(d.x0 + 29, d.y0 + 9, d.h);
      sprite(ctx, item, Math.round(ax) - Math.floor(item[0].length / 2), Math.round(ay) - item.length + 1, DESK_PAL);
    }
  });

  // Trophy shelf in the back corner: books on the front, trophies on top (drawn live).
  {
    const S = SHELF;
    box(ctx, S.x0, S.y0, 0, S.w, S.d, S.h, { top: P.deskTop, left: P.deskLeft, right: P.deskRight });
    const books = ['#ff6fae', '#4cc9f0', '#ffe066', '#7bd389', '#a78bfa', '#ff7a6b', '#4cc9f0'];
    let u = S.x0 + 2;
    books.forEach((col, i) => {
      const bh = 5 + ((i * 3) % 3);
      planeRect(ctx, 'y', S.y0 + S.d, u, 2, 2, bh, col);
      planeRect(ctx, 'y', S.y0 + S.d, u, 2 + bh - 1, 2, 1, shade(col, 0.3));
      u += 3;
    });
    planeRect(ctx, 'y', S.y0 + S.d, S.x0 + 1, 1, S.w - 2, 1, shade(P.deskLeft, -0.25));
  }
  // A little framed picture on the left wall, by the corner.
  planeRect(ctx, 'x', 0, 4, 30, 16, 14, INK);
  planeRect(ctx, 'x', 0, 5, 31, 14, 12, '#bfe9ff');
  planeRect(ctx, 'x', 0, 5, 31, 14, 4, '#7bd389');
  planeRect(ctx, 'x', 0, 8, 35, 5, 3, '#4f9a5e');
  planeRect(ctx, 'x', 0, 14, 39, 3, 3, '#ffe066');

  // Café bar against the left wall, with a coffee machine.
  const C = COUNTER;
  box(ctx, C.x0, C.y0, 0, C.w, C.d, C.h, { top: P.counterTop, left: P.counterLeft, right: P.counterRight });
  for (let z = 3; z < C.h - 2; z += 4) planeRect(ctx, 'x', C.x0 + C.w, C.y0, z, C.d, 1, P.counterLine);
  {
    const [mx, my] = iso(8, 30, C.h);
    const x = Math.round(mx) - 4;
    const y = Math.round(my);
    rect(ctx, x, y - 12, 9, 12, '#cfd3e6');
    rect(ctx, x, y - 12, 9, 2, '#9aa0c4');
    rect(ctx, x + 2, y - 7, 5, 4, INK);
    rect(ctx, x + 3, y - 3, 3, 2, '#f4f1ff');
    rect(ctx, x + 7, y - 10, 1, 1, '#ff3f6c');
  }
  for (const y of [46, 60]) {
    const [cx, cy] = iso(9, y, C.h);
    rect(ctx, Math.round(cx) - 3, Math.round(cy) - 1, 7, 2, '#f4f1ff');
    rect(ctx, Math.round(cx) - 1, Math.round(cy) - 3, 3, 2, '#f4f1ff');
  }

  // Arcade cabinets against the left wall (screens are drawn live).
  for (const cab of CABINETS) {
    box(ctx, 0, cab.y0, 0, 14, 16, 32, { top: P.cabTop, left: P.cabSide, right: P.cab });
    planeRect(ctx, 'x', 14, cab.y0 + 1, 12, 14, 2, '#2b2540');
    planeRect(ctx, 'x', 14, cab.y0 + 4, 13, 2, 2, '#ff3f6c');
    planeRect(ctx, 'x', 14, cab.y0 + 9, 13, 2, 2, '#ffe066');
  }
  return c;
}

// ---- Things bots walk around and in front of (depth-sorted with the bots) ------------------------
function drawStool(ctx, s, P) {
  const [sx, sy] = iso(s.x, s.y);
  const x = Math.round(sx);
  const y = Math.round(sy);
  rect(ctx, x - 3, y - 1, 7, 1, '#9aa0c4');
  rect(ctx, x, y - 8, 1, 8, '#cfd3e6');
  rect(ctx, x - 4, y - 10, 9, 3, '#b0306f');
  rect(ctx, x - 3, y - 11, 7, 1, '#ff6fae');
  void P;
}
function drawBeanbag(ctx, b, P) {
  const [sx, sy] = iso(b.x, b.y);
  const x = Math.round(sx);
  const y = Math.round(sy);
  rect(ctx, x - 8, y - 1, 17, 2, P.shadow);
  bits(ctx, ['0001111111000', '0111111111110', '1111111111111', '1111111111111', '0111111111110'], x - 6, y - 6, b.c);
  bits(ctx, ['0001111000000', '0110000000000'], x - 6, y - 6, shade(b.c, 0.35));
  bits(ctx, ['0111111111110'], x - 6, y - 2, shade(b.c, -0.3));
}
function drawPlant(ctx, p, P) {
  const [sx, sy] = iso(p.x, p.y);
  const x = Math.round(sx);
  const y = Math.round(sy);
  rect(ctx, x - 6, y - 1, 13, 2, P.shadow);
  rect(ctx, x - 4, y - 8, 9, 8, '#c0563f');
  rect(ctx, x - 4, y - 8, 9, 1, '#e07a5f');
  if (p.big) {
    bits(ctx, ['00011000110000', '00111101111000', '01111111111100', '11101111101110', '11001111100110', '01000111000100', '00000111000000', '00000010000000'], x - 7, y - 26, '#3f9f63');
    bits(ctx, ['00010000100000', '00100001000000', '01000000010000'], x - 7, y - 25, '#7bd389');
    rect(ctx, x, y - 18, 1, 10, '#2f7d4f');
  } else {
    bits(ctx, ['0010100', '1011101', '0111110', '0011100'], x - 3, y - 12, '#5fbf7f');
  }
}

function drawPongTable(ctx, P) {
  const T = PONG;
  for (const [lx, ly] of [[T.x0 + 3, T.y0 + T.d - 2], [T.x0 + T.w - 3, T.y0 + T.d - 2], [T.x0 + T.w - 3, T.y0 + 2]]) {
    const [sx, sy] = iso(lx, ly);
    rect(ctx, Math.round(sx), Math.round(sy) - 7, 1, 7, P.pc);
  }
  box(ctx, T.x0, T.y0, 6, T.w, T.d, 3, { top: '#2f8f6f', left: '#1f6b52', right: '#185a45' });
  // White edge lines and the centre line.
  floorRect(ctx, T.x0, T.y0 + T.d / 2 - 0.5, T.w, 1, '#e8fff4', 9);
  // The net across the middle.
  const mid = T.x0 + T.w / 2;
  fillPoly(ctx, [iso(mid, T.y0 - 1, 9), iso(mid + 1, T.y0 - 1, 9), iso(mid + 1, T.y0 + T.d + 1, 9), iso(mid, T.y0 + T.d + 1, 9)], '#f4f1ff');
  for (let y = T.y0; y <= T.y0 + T.d; y += 2) {
    const [sx, sy] = iso(mid, y, 9);
    rect(ctx, Math.round(sx), Math.round(sy) - 3, 1, 3, y % 4 ? '#cfd3e6' : '#f4f1ff');
  }
}
function drawBall(ctx, t) {
  const T = PONG;
  const p = (t * 0.8) % 2;
  const f = p < 1 ? p : 2 - p;
  const x = T.x0 + 2 + f * (T.w - 4);
  const y = T.y0 + T.d / 2 + Math.sin(t * 1.7) * 5;
  const hop = Math.abs(Math.sin(f * Math.PI * 2)) * 7;
  const [sx, sy] = iso(x, y, 10 + hop);
  const [, gy] = iso(x, y, 9);
  rect(ctx, Math.round(sx), Math.round(gy), 2, 1, 'rgba(0,0,0,0.3)');
  rect(ctx, Math.round(sx), Math.round(sy) - 2, 2, 2, '#ffffff');
}
function drawTv(ctx, P, t, watching) {
  box(ctx, TV.x0, TV.y0, 0, TV.w, TV.d, TV.h, { top: P.deskTop, left: P.deskLeft, right: P.deskRight });
  const [sx, sy] = iso(TV.x0 + TV.w / 2, TV.y0 + TV.d / 2, TV.h);
  const x = Math.round(sx) - 12;
  const y = Math.round(sy) - 18;
  rect(ctx, x, y, 24, 17, INK);
  rect(ctx, x + 1, y + 1, 22, 15, '#3a3170');
  rect(ctx, x + 2, y + 2, 16, 12, '#0b0d26');
  rect(ctx, x + 19, y + 3, 3, 3, '#f5b041');
  rect(ctx, x + 19, y + 8, 3, 1, '#a59bf0');
  rect(ctx, x + 19, y + 10, 3, 1, '#a59bf0');
  rect(ctx, x + 6, y - 4, 1, 4, INK);
  rect(ctx, x + 13, y - 5, 1, 5, INK);
  if (watching) {
    // A little show: a bouncing star over coloured hills.
    rect(ctx, x + 2, y + 2, 16, 12, '#2b3c88');
    rect(ctx, x + 2, y + 10, 16, 4, '#3f9f63');
    rect(ctx, x + 5, y + 9, 5, 1, '#3f9f63');
    const bx = x + 3 + Math.round(((Math.sin(t * 1.3) + 1) / 2) * 11);
    const by = y + 4 + Math.round(Math.abs(Math.sin(t * 3)) * 4);
    bits(ctx, ['010', '111', '010'], bx, by, '#ffe066');
    floorRect(ctx, RUG.x0 + 6, RUG.y0 + 2, RUG.w - 12, 14, 'rgba(143,200,255,0.10)');
  } else {
    rect(ctx, x + 4, y + 4, 3, 1, '#2b3c88');
  }
}

// ---- Monitors --------------------------------------------------------------------------------
function monitorBox(i, n) {
  const d = deskBox(i, n);
  const [sx, sy] = iso(d.x0 + 17, d.y0 + 7, d.h);
  const cx = Math.round(sx);
  const by = Math.round(sy);
  return { cx, mx: cx - 17, my: by - 30, base: by };
}
// Where a computer's screen is, as a fraction of the canvas (used by tests to drop files).
export function monitorAnchor(i, n) {
  const m = monitorBox(i, n);
  return { x: m.cx / W, y: (m.my + 8) / H };
}
function labelLines(role) {
  const s = role.toUpperCase();
  return s.length > 9 && s.includes(' ') ? s.split(' ') : [s];
}

function drawMonitor(ctx, i, n, st, s, t, hovered, P, fx = {}) {
  const box0 = monitorBox(i, n);
  const { cx, mx, base } = box0;
  // Waking up: a little hop.
  const my = box0.my - (fx.wake != null && fx.wake < 1 ? Math.round(Math.sin(fx.wake * Math.PI) * 4) : 0);
  const state = s?.state || 'idle';
  const awake = state !== 'idle';
  // Light from an awake screen on the desk.
  if (awake) {
    const d = deskBox(i, n);
    floorRect(ctx, d.x0 + 4, d.y0 + 4, d.w - 8, d.d - 4, state === 'error' ? 'rgba(255,107,139,0.16)' : P.screenGlow, d.h);
  }
  // Case depth, bezel, screen.
  rect(ctx, mx - 4, my + 2, 6, 22, MON.ink);
  rect(ctx, mx - 3, my + 3, 5, 20, MON.case);
  rect(ctx, mx - 3, my + 3, 1, 20, shade(MON.case, 0.25));
  rect(ctx, mx, my, 34, 26, MON.ink);
  rect(ctx, mx + 1, my + 1, 32, 24, MON.bezel);
  rect(ctx, mx + 1, my + 24, 32, 1, MON.bezelDark);
  const sx = mx + 4;
  const sy = my + 3;
  const screen = state === 'idle' ? MON.screenSleep : state === 'error' ? MON.errScreen : state === 'waiting' ? MON.alertScreen : MON.screen;
  rect(ctx, sx - 1, sy - 1, 28, 19, MON.caseDark);
  rect(ctx, sx, sy, 26, 17, screen);
  rect(ctx, sx, sy, 26, 1, awake ? MON.screenHi : shade(MON.screenSleep, 0.1));
  rect(ctx, sx, sy, 1, 17, awake ? MON.screenHi : shade(MON.screenSleep, 0.1));
  // Buttons and power.
  rect(ctx, mx + 15, my + 21, 3, 1, MON.btnA);
  rect(ctx, mx + 19, my + 21, 3, 1, MON.btnB);
  rect(ctx, mx + 23, my + 21, 3, 1, MON.btnA);
  rect(ctx, mx + 28, my + 20, 3, 3, MON.ink);
  rect(ctx, mx + 29, my + 21, 1, 1, awake ? MON.barFill : '#ffffff');
  // Stand.
  rect(ctx, cx - 5, my + 26, 10, 2, MON.caseDark);
  rect(ctx, cx - 9, base - 2, 18, 2, MON.case);
  rect(ctx, cx - 9, base - 1, 18, 1, MON.caseDark);

  // The face on the screen.
  const blink = (t + i * 0.7) % 3.4 < 0.12;
  const look = Math.round(Math.sin(t * 0.8 + i)) || 0;
  if (state === 'idle' && fx.peek) {
    // Hovered while asleep: one sleepy peek at the pointer.
    const lx = Math.max(-1, Math.min(1, fx.lookX || 0));
    rect(ctx, sx + 5 + lx, sy + 6, 3, 2, MON.face);
    rect(ctx, sx + 18 + lx, sy + 6, 3, 2, MON.face);
    rect(ctx, sx + 4, sy + 5, 5, 1, MON.faceDim);
    rect(ctx, sx + 17, sy + 5, 5, 1, MON.faceDim);
    bits(ctx, ['010', '101', '010'], sx + 11, sy + 10, MON.faceDim);
  } else if (state === 'idle') {
    // Asleep: closed eyes, flat mouth, Zs drifting up.
    bits(ctx, ['10001', '01110'], sx + 4, sy + 6, MON.faceDim);
    bits(ctx, ['10001', '01110'], sx + 17, sy + 6, MON.faceDim);
    bits(ctx, ['00111100', '11111111'], sx + 9, sy + 11, MON.faceDim);
    const Z_SMALL = ['111', '001', '010', '100', '111'];
    const Z_BIG = ['11111', '00010', '00100', '01000', '11111'];
    for (let k = 0; k < 2; k++) {
      const p = ((t * 0.3 + k * 0.5 + i * 0.13) % 1);
      ctx.globalAlpha = p < 0.7 ? 1 : Math.max(0, (1 - p) / 0.3);
      bits(ctx, p < 0.45 ? Z_SMALL : Z_BIG, mx + 30 + Math.round(p * 6), my + 8 - Math.round(p * 14), MON.zzz);
      ctx.globalAlpha = 1;
    }
  } else if (state === 'error') {
    bits(ctx, ['101', '010', '101'], sx + 5, sy + 5, MON.face);
    bits(ctx, ['101', '010', '101'], sx + 18, sy + 5, MON.face);
    bits(ctx, ['0100010', '1010101'], sx + 10, sy + 11, MON.face);
  } else if (state === 'done') {
    bits(ctx, ['010', '101'], sx + 5, sy + 5, MON.face);
    bits(ctx, ['010', '101'], sx + 18, sy + 5, MON.face);
    bits(ctx, ['1000001', '0111110'], sx + 10, sy + 10, MON.face);
  } else {
    const ey = sy + 4;
    if (blink) {
      rect(ctx, sx + 5 + look, ey + 2, 3, 1, MON.face);
      rect(ctx, sx + 18 + look, ey + 2, 3, 1, MON.face);
    } else {
      rect(ctx, sx + 5 + look, ey, 3, 4, MON.face);
      rect(ctx, sx + 18 + look, ey, 3, 4, MON.face);
    }
    if (state === 'waiting') {
      if (Math.floor(t * 2) % 2 === 0) text(ctx, '!', sx + 11, sy + 9, MON.alert);
    } else {
      rect(ctx, sx + 11, sy + 9, 4, 1, MON.face);
      const pct = Math.max(0, Math.min(100, s?.job?.progress || 0));
      rect(ctx, sx + 3, sy + 13, 20, 2, MON.bar);
      rect(ctx, sx + 3, sy + 13, Math.max(1, Math.round((20 * pct) / 100)), 2, MON.barFill);
    }
  }

  if (fx.wake != null && fx.wake < 1) {
    ctx.globalAlpha = Math.max(0, 1 - fx.wake * 1.6);
    rect(ctx, sx, sy, 26, 17, '#ffffff');
    ctx.globalAlpha = 1;
  }
  // Role label on top of the monitor, like a taped sticky note.
  const lines = labelLines(st.role);
  const w = Math.max(...lines.map((l) => textWidth(l))) + 6;
  const hgt = lines.length * 6 + 4;
  const lx = Math.round(cx - w / 2);
  const ly = my - hgt + 1;
  rect(ctx, lx, ly, w, hgt, MON.ink);
  rect(ctx, lx + 1, ly + 1, w - 2, hgt - 2, hovered ? MON.paperHover : MON.paper);
  lines.forEach((l, k) => text(ctx, l, Math.round(cx - textWidth(l) / 2), ly + 3 + k * 6, MON.ink));
  rect(ctx, cx - 2, ly - 2, 4, 3, MON.tape);
}
function monitorTop(i, n, st) {
  return monitorBox(i, n).my - (labelLines(st.role).length * 6 + 4) - 1;
}

// ---- Bots ------------------------------------------------------------------------------------
function drawBot(ctx, bot, t, P) {
  const crew = CREW[bot.st.id] || CREW.reference;
  const col = crew.color;
  const pal = { '#': col, h: shade(col, 0.35), d: shade(col, -0.3) };
  const [fx, fy] = iso(bot.x, bot.y);
  const x = Math.round(fx) - 7;
  const lift = bot.lift || 0;
  // Standing still, bots breathe: the body dips a pixel now and then.
  const breathe = !bot.walking && !lift && bot.pose !== 'sit' ? Math.floor(t * 1.7 + bot.i * 0.61) % 2 : 0;
  const y = Math.round(fy) - 13 - lift + breathe;
  const feetY = Math.round(fy) - 1 - lift;
  if (bot.pose !== 'sit') {
    ctx.fillStyle = P.shadow;
    ctx.fillRect(x + 2 + (lift > 3 ? 1 : 0), Math.round(fy), lift > 3 ? 8 : 10, 2);
  }
  const feet = bot.walking ? (bot.frame ? FEET.a : FEET.b) : FEET.stand;
  for (let c = 0; c < 14; c++) if (feet[c] === 'd') rect(ctx, x + c, feetY, 1, 1, shade(col, -0.45));
  BODY.forEach((row, r) => {
    for (let c = 0; c < 14; c++) {
      const k = row[c];
      if (k === '.') continue;
      ctx.fillStyle = pal[k];
      ctx.fillRect(x + c, y + r, 1, 1);
    }
  });

  // Eyes: white with blue pupils that look where the bot is heading.
  const mood = bot.mood;
  const sleepy = bot.pose === 'lounge' && (t + bot.i * 1.3) % 7 > 4;
  for (const ex of [2, 8]) {
    if (bot.blink || sleepy) {
      rect(ctx, x + ex, y + 6, 4, 1, shade(col, -0.45));
    } else if (mood === 'happy') {
      bits(ctx, ['0110', '1001'], x + ex, y + 4, '#ffffff');
    } else {
      bits(ctx, ['0110', '1111', '1111', '1111', '0110'], x + ex, y + 3, '#ffffff');
      rect(ctx, x + ex + 1 + bot.lookX, y + 5 + bot.lookY, 2, 2, '#1d3cff');
    }
  }
  if (mood === 'sad') rect(ctx, x + 13, y + 2 + (Math.floor(t * 3) % 3), 1, 2, '#9fe8ff');

  // Each bot has its own accessory.
  switch (crew.hat) {
    case 'camera':
      rect(ctx, x + 4, y - 3, 6, 4, INK);
      rect(ctx, x + 6, y - 2, 2, 2, '#9fe8ff');
      rect(ctx, x + 5, y - 4, 2, 1, INK);
      break;
    case 'pencil':
      for (const [dx, dy, c] of [[12, -4, '#ff7aa8'], [11, -3, '#f5b041'], [10, -2, '#f5b041'], [9, -1, '#f2dcb8'], [8, 0, INK]]) {
        rect(ctx, x + dx, y + dy, 2, 1, c);
      }
      break;
    case 'beret':
      rect(ctx, x + 2, y - 1, 10, 2, INK);
      rect(ctx, x + 4, y - 2, 6, 1, INK);
      rect(ctx, x + 7, y - 3, 1, 1, INK);
      break;
    case 'sprout':
      rect(ctx, x + 7, y - 3, 1, 3, '#2f7d4f');
      rect(ctx, x + 8, y - 4, 2, 2, '#9be7a5');
      rect(ctx, x + 5, y - 3, 2, 1, '#9be7a5');
      break;
    case 'headphones':
      rect(ctx, x + 2, y - 1, 10, 1, INK);
      rect(ctx, x + 1, y, 1, 2, INK);
      rect(ctx, x + 12, y, 1, 2, INK);
      rect(ctx, x - 1, y + 3, 2, 4, INK);
      rect(ctx, x + 13, y + 3, 2, 4, INK);
      break;
    case 'reels':
      for (const ox of [1, 9]) {
        rect(ctx, x + ox, y - 3, 4, 4, INK);
        rect(ctx, x + ox + 1, y - 2, 2, 2, '#cfd3e6');
      }
      break;
    case 'check':
      bits(ctx, ['00001', '00010', '10100', '01000'], x + 5, y + 8, '#ffffff');
      break;
    default:
  }

  // What it's doing: a coffee, music notes, a nap.
  if (bot.pose === 'sit') {
    rect(ctx, x + 12, y + 7, 4, 4, '#f4f1ff');
    rect(ctx, x + 13, y + 8, 2, 1, '#7a4f3e');
    const p = (t * 0.8 + bot.i * 0.37) % 1;
    ctx.globalAlpha = 1 - p;
    rect(ctx, x + 13 + (Math.floor(t * 3) % 2), y + 5 - Math.round(p * 6), 1, 2, '#ffffff');
    ctx.globalAlpha = 1;
  } else if (bot.pose === 'wave') {
    const up = Math.floor(t * 6) % 2;
    rect(ctx, x + 14, y + 2 + up * 2, 2, 3, col);
    rect(ctx, x + 14, y + 2 + up * 2, 2, 1, shade(col, 0.35));
  } else if (bot.pose === 'pong') {
    const right = bot.lookX > 0;
    rect(ctx, right ? x + 13 : x - 2, y + 6 - (Math.floor(t * 4) % 2), 3, 3, '#ff3f6c');
    rect(ctx, right ? x + 14 : x - 1, y + 9 - (Math.floor(t * 4) % 2), 1, 2, '#7a4f3e');
  } else if (bot.pose === 'dance') {
    const p = (t * 0.7 + bot.i * 0.2) % 1;
    ctx.globalAlpha = p < 0.75 ? 1 : (1 - p) * 4;
    bits(ctx, ['011', '010', '010', '110', '110'], x + 14 + Math.round(p * 3), y - 2 - Math.round(p * 8), '#4cc9f0');
    ctx.globalAlpha = 1;
  } else if (sleepy) {
    text(ctx, 'z', x + 13, y - 5 - (Math.floor(t * 1.5) % 2), '#e8e3ff');
  }

  // Bubbles: "!" when it needs you, sparkles when it just finished.
  if (bot.state === 'waiting') {
    const by = y - 13 + (Math.floor(t * 3) % 2);
    rect(ctx, x + 3, by, 9, 10, INK);
    rect(ctx, x + 4, by + 1, 7, 8, '#ffffff');
    rect(ctx, x + 6, by + 10, 2, 1, INK);
    text(ctx, '!', x + 6, by + 3, MON.alert);
  } else if (bot.state === 'done' && Math.floor(t * 2) % 2 === 0) {
    rect(ctx, x - 2, y - 4, 1, 3, '#ffd166');
    rect(ctx, x - 3, y - 3, 3, 1, '#ffd166');
    rect(ctx, x + 15, y - 1, 1, 1, '#ffd166');
  }
}

// ---- Particles: confetti, hearts, sparkles, puffs and floor rings ---------------------------------
const CONFETTI = ['#ff4fd8', '#4cc9f0', '#7dffb2', '#ffe066', '#a78bfa', '#ff7a6b'];
const HEART = ['01010', '11111', '11111', '01110', '00100'];
function stepParticles(list, dt) {
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    p.life -= dt;
    if (p.life <= 0) {
      list.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += (p.g || 0) * dt;
    p.vx *= 1 - Math.min(1, dt * (p.drag || 0));
  }
}
function drawParticles(ctx, list) {
  for (const p of list) {
    const a = Math.min(1, p.life / (p.max * 0.4));
    ctx.globalAlpha = a;
    if (p.kind === 'confetti') rect(ctx, Math.round(p.x), Math.round(p.y), 1, p.spin ? 2 : 1, p.c);
    else if (p.kind === 'heart') bits(ctx, HEART, Math.round(p.x) - 2, Math.round(p.y) - 2, p.c);
    else if (p.kind === 'spark') {
      const big = p.life > p.max / 2;
      rect(ctx, Math.round(p.x) - (big ? 1 : 0), Math.round(p.y), big ? 3 : 1, 1, p.c);
      rect(ctx, Math.round(p.x), Math.round(p.y) - (big ? 1 : 0), 1, big ? 3 : 1, p.c);
    } else if (p.kind === 'puff') disc(ctx, Math.round(p.x), Math.round(p.y), Math.round(1 + (1 - p.life / p.max) * 3), p.c);
    else if (p.kind === 'ring') floorRing(ctx, p.wx, p.wy, 2 + (1 - p.life / p.max) * 12, p.c);
    ctx.globalAlpha = 1;
  }
}

// ---- The scene -----------------------------------------------------------------------------
// opts.dropHint(st) → short words shown over a computer while a file is dragged onto it.
// opts.onDrop(st, { files, text }) → a file (or a link) was dropped on that computer.
// opts.onGive(st) → the "Give a file" button on a bot's card (for touch screens).
export function createStudio(host, stations, onOpen, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'studio-canvas';
  canvas.setAttribute('role', 'img');
  canvas.style.aspectRatio = `${W} / ${H}`;
  host.append(canvas);
  const ctx = canvas.getContext('2d');
  const still = () => !motionOn();
  const darkMq = matchMedia('(prefers-color-scheme: dark)');
  const theme = () => document.documentElement.dataset.theme || (darkMq.matches ? 'dark' : 'light');
  const n = stations.length;
  const grid = buildGrid(n);

  let P = null;
  let bg = null;
  let states = {};
  let prevStates = null;
  let hover = null;
  let hoverBot = null;
  let hoverZone = null;
  let pointer = null;
  let highlighted = null;
  let pop = null;
  let drag = null; // { st } while a file is dragged over the room
  let hoverProp = null;
  let trophies = 0;
  let catAwakeUntil = -1;
  let lampOn = (() => {
    try {
      return localStorage.getItem('creator-os:lamp') !== 'off';
    } catch {
      return true;
    }
  })();
  let t = 0;
  let last = performance.now();
  let raf = 0;
  let visible = true;
  let k = 1;
  let placed = false;
  let centered = false;
  const taken = new Map();
  const particles = [];
  const wakeAt = new Map();
  const rand = (a, b) => a + Math.random() * (b - a);
  const JUMP = 0.45;

  const bots = stations.map((st, i) => ({ st, i, x: 0, y: 0, path: [], target: null, mode: 'activity', pose: 'idle', timer: 0, lookX: 0, lookY: 0, walking: false, frame: 0, step: 0, blink: false, nextBlink: 1 + Math.random() * 3, lift: 0, state: 'idle', mood: 'calm', jump: 0, say: null, sayUntil: 0, paused: false }));

  function release(b) {
    for (const [id, who] of taken) if (who === b) taken.delete(id);
  }
  function goTo(b, target) {
    release(b);
    if (target !== 'desk' && target.id) taken.set(target.id, b);
    const dest = target === 'desk' ? deskSpot(b.i, n) : target;
    b.target = target;
    b.path = findPath(grid, b.x, b.y, dest.x, dest.y);
    b.mode = 'walk';
    b.pose = 'walk';
  }
  function roamPoint() {
    for (let tries = 0; tries < 40; tries++) {
      const x = rand(60, RX - 24);
      const y = rand(36, RY - 10);
      const i = Math.floor(y / CS) * GC + Math.floor(x / CS);
      if (!grid[i]) return { x, y, pose: 'idle', dur: [0.8, 2.4], look: [0, 0] };
    }
    return { x: 120, y: 100, pose: 'idle', dur: [0.8, 2.4], look: [0, 0] };
  }
  function chooseNext(b) {
    const free = SPOTS.filter((s) => !taken.has(s.id) || taken.get(s.id) === b);
    if (free.length && Math.random() < 0.6) goTo(b, free[Math.floor(Math.random() * free.length)]);
    else goTo(b, roamPoint());
  }
  function say(b, words, secs = 2.2) {
    b.say = words;
    b.sayUntil = t + secs;
  }
  function settle(b, target) {
    const dest = target === 'desk' ? deskSpot(b.i, n) : target;
    b.x = dest.x;
    b.y = dest.y;
    b.path = [];
    b.walking = false;
    b.target = target;
    if (target === 'desk') {
      b.mode = 'desk';
      b.pose = 'desk';
    } else {
      b.mode = 'activity';
      b.pose = target.pose;
      b.timer = rand(...target.dur);
      [b.lookX, b.lookY] = target.look;
      if (target.pose === 'wave') {
        say(b, 'HI THERE!', 2.4);
        b.jump = JUMP;
      }
    }
  }
  // Without motion, idle bots each keep one hangout spot.
  const restFor = (b) => SPOTS[b.i % SPOTS.length];

  function place() {
    const order = [...SPOTS].sort(() => Math.random() - 0.5);
    for (const b of bots) {
      const s = states[b.st.id]?.state || 'idle';
      if (AT_DESK.has(s)) settle(b, 'desk');
      else {
        const spot = still() ? restFor(b) : order.shift();
        if (spot && !taken.has(spot.id)) {
          taken.set(spot.id, b);
          settle(b, spot);
          b.timer = rand(1, spot.dur[1]);
        } else settle(b, roamPoint());
      }
    }
    placed = true;
  }

  function layout() {
    const P2 = theme() === 'light' ? DAY : NIGHT;
    if (P2 !== P || !bg) {
      P = P2;
      bg = drawRoom(P, stations);
    }
    // Draw at an integer multiple of the base size so pixels stay square when scaled.
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.getBoundingClientRect().width || host.clientWidth;
    k = Math.max(1, Math.ceil((cssW * dpr) / W));
    if (canvas.width !== W * k) {
      canvas.width = W * k;
      canvas.height = H * k;
    }
    // On a narrow screen the room is wider than the panel: start looking at the middle.
    if (!centered && host.scrollWidth > host.clientWidth) {
      host.scrollLeft = (host.scrollWidth - host.clientWidth) * 0.55;
      centered = true;
    }
    draw();
  }

  function stepBots(dt) {
    if (!placed) return;
    for (const b of bots) {
      const s = states[b.st.id];
      b.state = s?.state || 'idle';
      b.mood = b.state === 'done' ? 'happy' : b.state === 'error' ? 'sad' : 'calm';
      const atDesk = AT_DESK.has(b.state);
      if (still()) {
        if (atDesk && b.target !== 'desk') {
          release(b);
          settle(b, 'desk');
        } else if (!atDesk && (b.target === 'desk' || b.mode === 'walk')) {
          const spot = restFor(b);
          release(b);
          taken.set(spot.id, b);
          settle(b, spot);
        }
        b.lift = (b.pose === 'sit' || b.pose === 'lounge') && b.target?.lift ? b.target.lift : 0;
        b.blink = false;
        b.jump = 0;
        if (b.mode === 'desk') [b.lookX, b.lookY] = [0, -1];
        continue;
      }
      // Blinking.
      b.nextBlink -= dt;
      if (b.nextBlink <= 0) {
        b.blink = true;
        if (b.nextBlink < -0.12) {
          b.blink = false;
          b.nextBlink = 2 + Math.random() * 3.5;
        }
      }
      if (b.paused) {
        // Someone is looking at this bot's card: it stays put and looks back.
        b.walking = false;
        b.lift = (b.pose === 'sit' || b.pose === 'lounge') && b.target?.lift ? b.target.lift : 0;
      } else {
        if (atDesk && b.target !== 'desk') {
          goTo(b, 'desk');
          say(b, 'TO MY DESK!', 1.6);
        } else if (!atDesk && b.target === 'desk') {
          // The job finished: stretch for a moment, then go and do something else.
          if (b.mode === 'desk') {
            b.mode = 'activity';
            b.pose = 'idle';
            b.target = { x: b.x, y: b.y, pose: 'idle', dur: [0.6, 1.4], look: [0, 1] };
            b.timer = rand(0.6, 1.4);
          } else chooseNext(b);
        }

        if (b.mode === 'walk') {
          const speed = atDesk ? 46 : 27;
          let budget = speed * dt;
          while (budget > 0 && b.path.length) {
            const [tx, ty] = b.path[0];
            const dx = tx - b.x;
            const dy = ty - b.y;
            const dist = Math.hypot(dx, dy);
            if (dist <= budget) {
              b.x = tx;
              b.y = ty;
              budget -= dist;
              b.path.shift();
            } else {
              b.x += (dx / dist) * budget;
              b.y += (dy / dist) * budget;
              b.step += budget;
              budget = 0;
              // Look the way it's walking, on screen.
              const sdx = dx - dy;
              const sdy = (dx + dy) / 2;
              const len = Math.hypot(sdx, sdy) || 1;
              b.lookX = Math.abs(sdx) / len > 0.35 ? Math.sign(sdx) : 0;
              b.lookY = Math.abs(sdy) / len > 0.35 ? Math.sign(sdy) : 0;
            }
          }
          b.walking = b.path.length > 0;
          b.frame = Math.floor(b.step / 3) % 2;
          b.lift = b.walking && b.frame ? 1 : 0;
          if (!b.path.length) settle(b, b.target);
        } else if (b.mode === 'desk') {
          b.walking = false;
          b.lookX = 0;
          b.lookY = -1;
          // Typing bob while working; hopping while it needs you.
          b.lift = b.state === 'working' ? (Math.floor((t + b.i * 0.2) * 4) % 2) : b.state === 'waiting' ? Math.max(0, Math.round(Math.sin((t + b.i) * 6) * 3)) : 0;
        } else {
          b.walking = false;
          b.timer -= dt;
          const base = b.target?.lift || 0;
          if (b.pose === 'sit' || b.pose === 'lounge') b.lift = base;
          else if (b.pose === 'play') {
            b.lift = Math.floor((t + b.i) * 5) % 2;
            b.lookX = -1;
            b.lookY = Math.floor((t + b.i) * 1.3) % 2 ? -1 : 0;
          } else if (b.pose === 'pong') {
            [b.lookX, b.lookY] = b.target.look;
            b.lift = Math.floor((t + b.i * 0.3) * 3) % 2;
          } else if (b.pose === 'dance') {
            b.lift = Math.max(0, Math.round(Math.abs(Math.sin((t + b.i) * 5)) * 4));
            b.lookX = Math.floor(t * 2) % 2 ? 1 : -1;
          } else if (b.pose === 'wave') {
            b.lift = Math.max(0, Math.round(Math.sin(t * 8) * 2));
            b.lookY = 1;
          } else {
            b.lift = b.mood === 'happy' && (t + b.i) % 2.2 < 0.25 ? 2 : 0;
            if (Math.random() < dt * 0.8) {
              b.lookX = [-1, 0, 1][Math.floor(Math.random() * 3)];
              b.lookY = [-1, 0, 0, 1][Math.floor(Math.random() * 4)];
            }
          }
          if (b.timer <= 0) chooseNext(b);
        }
      }
      // Eyes follow the pointer when it's close and the bot isn't busy with something.
      const free = b.paused || b === hoverBot || (b.mode === 'activity' && ['idle', 'wave', 'lounge', 'sit'].includes(b.pose));
      if (pointer && free) {
        const [fx, fy] = iso(b.x, b.y);
        const dx = pointer.x - fx;
        const dy = pointer.y - (fy - 8 - b.lift);
        if (Math.hypot(dx, dy) < 150) {
          b.lookX = Math.abs(dx) > 5 ? Math.sign(dx) : 0;
          b.lookY = Math.abs(dy) > 5 ? Math.sign(dy) : 0;
        }
      }
      if (b.jump > 0) {
        b.jump = Math.max(0, b.jump - dt);
        b.lift += Math.round(Math.sin(Math.PI * (1 - b.jump / JUMP)) * 7);
      }
    }
  }

  // ---- Effects ----
  function burst(kind, x, y, count, opts = {}) {
    if (still()) return;
    for (let i = 0; i < count && particles.length < 320; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(opts.speed?.[0] ?? 20, opts.speed?.[1] ?? 60);
      const max = rand(opts.life?.[0] ?? 0.8, opts.life?.[1] ?? 1.5);
      particles.push({
        kind, x, y, max, life: max,
        vx: Math.cos(a) * sp * (opts.spreadX ?? 1),
        vy: opts.up ? -Math.abs(Math.sin(a) * sp) - (opts.up || 0) : Math.sin(a) * sp,
        g: opts.g ?? 0, drag: opts.drag ?? 0,
        c: opts.color || CONFETTI[Math.floor(Math.random() * CONFETTI.length)], spin: Math.random() < 0.5,
      });
    }
  }
  function ring(wx, wy, c = '#ffe066') {
    if (still()) return;
    particles.push({ kind: 'ring', wx, wy, x: 0, y: 0, vx: 0, vy: 0, max: 0.7, life: 0.7, c });
  }
  const headOf = (b) => {
    const [fx, fy] = iso(b.x, b.y);
    return [fx, fy - 14 - b.lift];
  };

  function lineFor(b) {
    const s = states[b.st.id];
    if (b.state === 'working') return `WORKING ${s?.job?.progress || 0}%`;
    if (b.state === 'waiting') return 'NEEDS YOU!';
    if (b.state === 'error') return 'OOPS, IT FAILED';
    if (b.mode === 'walk') return b.target === 'desk' ? 'TO MY DESK!' : 'ON MY WAY';
    const byPose = { sit: 'COFFEE BREAK', play: 'HIGH SCORE!', dance: 'DANCE BREAK', pong: 'PING... PONG!', lounge: 'WATCHING TV', wave: 'HI THERE!' };
    return byPose[b.pose] || (b.state === 'done' ? 'ALL DONE!' : 'NOTHING TO DO');
  }

  // ---- Live parts of the room ----
  function drawWindow(tt) {
    const { u0, z0, w, h } = WINDOW;
    planeRect(ctx, 'y', 0, u0, z0, w, h, P.sky);
    planeRect(ctx, 'y', 0, u0, z0, w, 7, P.skyHi);
    if (P.star) {
      const rnd = seeded(5);
      for (let i = 0; i < 26; i++) {
        const u = u0 + 2 + Math.floor(rnd() * (w - 4));
        const z = z0 + 8 + Math.floor(rnd() * (h - 10));
        if (Math.floor(tt * 1.4 + i * 1.9) % 6 !== 0) planeRect(ctx, 'y', 0, u, z, 1, 1, P.star);
      }
      // Now and then a shooting star.
      const sp = (tt * 0.13) % 1;
      if (sp < 0.12) {
        const u = u0 + 20 + Math.round((sp / 0.12) * (w - 40));
        const z = z0 + h - 4 - Math.round((sp / 0.12) * 6);
        for (let j = 0; j < 6; j++) {
          ctx.globalAlpha = 1 - j / 6;
          planeRect(ctx, 'y', 0, u - j * 2, z + Math.round(j * 0.5), 2, 1, P.star);
        }
        ctx.globalAlpha = 1;
      }
    }
    const [mx, my] = iso(u0 + 34, 0, z0 + 15);
    disc(ctx, Math.round(mx), Math.round(my), 3, P.moon);
    for (let i = 0; i < 4; i++) {
      const cw = 12 + i * 3;
      const span = w + cw;
      const u = u0 - cw + ((tt * (1.5 + i * 0.6) + i * 47) % span);
      const z = z0 + 4 + ((i * 5) % 12);
      for (const [du, dz, ww] of [[0, 0, cw], [3, 1, cw - 6]]) {
        const a = Math.max(u0, Math.round(u + du));
        const b2 = Math.min(u0 + w, Math.round(u + du + ww));
        if (b2 > a) planeRect(ctx, 'y', 0, a, z + dz, b2 - a, 1, P.cloud);
      }
    }
    for (let u = u0 + 41; u < u0 + w; u += 42) planeRect(ctx, 'y', 0, u, z0, 2, h, P.frame);
    planeRect(ctx, 'y', 0, u0, z0 + 10, w, 1, P.frame);
  }
  function neonSign(axis, label, uLeft, zTop, k2, lit, color, glow) {
    const tw = textWidth(label, k2);
    const c = lit ? color : P.neonOff;
    const h = 5 * k2 + 8;
    const ux = axis === 'y' ? uLeft - 5 : uLeft - tw - 4;
    if (lit) planeRect(ctx, axis, 0, ux - 2, zTop - h - 1, tw + 14, h + 4, glow);
    planeRect(ctx, axis, 0, ux, zTop - h + 1, tw + 10, 1, c);
    planeRect(ctx, axis, 0, ux, zTop, tw + 10, 1, c);
    planeRect(ctx, axis, 0, ux, zTop - h + 1, 1, h, c);
    planeRect(ctx, axis, 0, ux + tw + 9, zTop - h + 1, 1, h, c);
    planeText(ctx, axis, 0, label, uLeft, zTop - 4, c, k2);
  }
  function drawSigns(tt, anyWorking) {
    const flick = (seed) => Math.floor(tt * 10 + seed) % 41 === 0;
    const hz = (id) => hoverZone?.id === id;
    neonSign('y', 'ON AIR', 62, 76, 2, anyWorking && !flick(0), P.neon, P.neonGlow);
    neonSign('x', 'CAFE', 64, 72, 2, !flick(13) || hz('cafe'), P.neon, hz('cafe') ? 'rgba(255,79,216,0.45)' : P.neonGlow);
    neonSign('x', 'ARCADE', 127, 74, 2, !flick(27) || hz('arcade'), P.neon2, hz('arcade') ? 'rgba(76,201,240,0.45)' : P.neon2Glow);
    // Coin lights under the arcade sign.
    ['#ff3f6c', '#ffe066', '#7dffb2', '#4cc9f0'].forEach((c, i) => {
      const on = Math.floor(tt * (hz('arcade') ? 9 : 3)) % 4 === i;
      planeRect(ctx, 'x', 0, 116 - i * 8, 56, 3, 3, on ? c : shade(c, -0.55));
    });
  }
  // ---- Accessories --------------------------------------------------------------------------
  function drawClock() {
    const { u, z, r } = CLOCK;
    const hov = hoverProp === 'clock';
    for (let du = -r; du <= r; du++) {
      const half = Math.round(Math.sqrt(r * r - du * du));
      planeRect(ctx, 'y', 0, u + du, z - half, 1, half * 2 + 1, hov ? '#ffe066' : INK);
      if (Math.abs(du) < r) {
        const inner = Math.max(0, Math.round(Math.sqrt((r - 1) * (r - 1) - du * du)));
        planeRect(ctx, 'y', 0, u + du, z - inner, 1, inner * 2 + 1, '#fff4d8');
      }
    }
    for (const [du, dz] of [[0, r - 2], [r - 2, 0], [0, -(r - 2)], [-(r - 2), 0]]) planeRect(ctx, 'y', 0, u + du, z + dz, 1, 1, '#b0a6d8');
    const now = new Date();
    const mins = now.getMinutes() + now.getSeconds() / 60;
    const hand = (angle, len, col) => {
      for (let s2 = 0; s2 <= len; s2 += 0.5) planeRect(ctx, 'y', 0, Math.round(u + Math.sin(angle) * s2), Math.round(z + Math.cos(angle) * s2), 1, 1, col);
    };
    hand(((now.getHours() % 12) + mins / 60) / 12 * Math.PI * 2, r - 3.5, INK);
    hand((mins / 60) * Math.PI * 2, r - 1.6, '#ff4fd8');
    planeRect(ctx, 'y', 0, u, z, 1, 1, '#ff4fd8');
  }
  function drawStringLights(tt) {
    const { u0, w } = WINDOW;
    const cols = ['#ff6fae', '#ffe066', '#7dffb2', '#4cc9f0', '#a78bfa'];
    const sag = (u) => 77 - Math.round(Math.sin(((u - u0) / 56) * Math.PI) ** 2 * 4);
    for (let u = u0; u < u0 + w; u++) planeRect(ctx, 'y', 0, u, sag(u), 1, 1, P.frame);
    let k2 = 0;
    for (let u = u0 + 4; u < u0 + w - 2; u += 8, k2++) {
      const c = cols[k2 % cols.length];
      const on = still() || Math.floor(tt * 2.2 + k2 * 0.7) % 5 !== 0;
      planeRect(ctx, 'y', 0, u, sag(u) - 2, 2, 2, on ? c : shade(c, -0.5));
      if (on && P === NIGHT) {
        ctx.globalAlpha = 0.25;
        planeRect(ctx, 'y', 0, u - 1, sag(u) - 3, 4, 4, c);
        ctx.globalAlpha = 1;
      }
    }
  }
  function drawTrophies() {
    const S = SHELF;
    const shown = Math.min(4, trophies);
    for (let i = 0; i < shown; i++) {
      const [tx, ty] = iso(S.x0 + 3 + i * 5, S.y0 + 4, S.h);
      sprite(ctx, TROPHY, Math.round(tx) - 2, Math.round(ty) - 4, TROPHY_PAL);
    }
    if (!shown) {
      const [tx, ty] = iso(S.x0 + 11, S.y0 + 4, S.h);
      rect(ctx, Math.round(tx) - 2, Math.round(ty) - 1, 5, 1, shade(P.deskTop, -0.2));
    }
    if (hoverProp === 'trophies') {
      const [a1, b1] = iso(S.x0, S.y0 + S.d, 0);
      const [a2] = iso(S.x0 + S.w, S.y0, 0);
      outline(ctx, a1 - 2, iso(S.x0, S.y0, S.h)[1] - 8, a2 - a1 + 4, b1 - iso(S.x0, S.y0, S.h)[1] + 10, '#ffe066');
    }
  }
  function drawLamp() {
    const [bx, by] = iso(LAMP.x, LAMP.y, 0);
    const x = Math.round(bx);
    const y = Math.round(by);
    if (lampOn) {
      ctx.globalAlpha = P === NIGHT ? 1 : 0.6;
      fillPoly(ctx, [[x - 3, y - 30], [x + 4, y - 30], [x + 16, y], [x - 15, y]], P.lampGlow);
      fillPoly(ctx, [[x - 2, y - 30], [x + 3, y - 30], [x + 9, y - 2], [x - 8, y - 2]], P.lampGlow);
      ctx.globalAlpha = 1;
    }
    rect(ctx, x - 4, y - 1, 9, 2, INK);
    rect(ctx, x, y - 32, 1, 31, INK);
    const hov = hoverProp === 'lamp';
    fillPoly(ctx, [[x - 3, y - 39], [x + 4, y - 39], [x + 7, y - 31], [x - 6, y - 31]], hov ? '#ffe066' : '#ff6fae');
    rect(ctx, x - 6, y - 31, 14, 1, shade('#ff6fae', -0.3));
    if (lampOn) rect(ctx, x - 1, y - 30, 3, 1, '#fff2b8');
  }
  function drawCat(tt) {
    const [cx, cy] = iso(CAT.x, CAT.y, 0);
    const awake = t < catAwakeUntil;
    const rows = awake ? CAT_AWAKE : CAT_SLEEP;
    const breathe = !awake && !still() && Math.floor(tt / 1.4) % 2 ? 1 : 0;
    const hop = awake && !still() ? Math.round(Math.abs(Math.sin((catAwakeUntil - t) * 9)) * 2) : 0;
    const x = Math.round(cx) - 8;
    const y = Math.round(cy) - 7 - hop;
    ctx.fillStyle = P.shadow;
    ctx.fillRect(x + 1, Math.round(cy) + 1, 15, 1);
    sprite(ctx, rows.slice(2), x, y + 2, CAT_PAL);
    sprite(ctx, rows.slice(0, 2), x, y + breathe, CAT_PAL);
    if (!awake && !still() && Math.floor(tt * 1.5) % 6 === 0) rect(ctx, x - 1, y + 4, 1, 1, CAT_PAL.t); // tail flick
    if (!awake) {
      const zt = still() ? 0.3 : (tt * 0.5) % 1;
      ctx.globalAlpha = 1 - zt;
      text(ctx, 'Z', x + 15 + Math.round(zt * 3), y - 4 - Math.round(zt * 8), MON.zzz);
      ctx.globalAlpha = 1;
    }
    if (hoverProp === 'cat') floorRing(ctx, CAT.x, CAT.y, 10, '#ffe066');
  }
  const PROP_INFO = {
    clock: () => {
      const d = new Date();
      return ['WALL CLOCK', `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`];
    },
    trophies: () => ['TROPHY SHELF', trophies ? `${trophies} RENDER${trophies === 1 ? '' : 'S'} DONE` : 'RENDER A VIDEO TO WIN ONE'],
    lamp: () => ['FLOOR LAMP', lampOn ? 'CLICK TO TURN OFF' : 'CLICK TO TURN ON'],
    cat: () => ['BYTE THE CAT', t < catAwakeUntil ? 'MEOW!' : 'NAPPING. CLICK TO PET'],
  };
  function propAt(x, y) {
    {
      const [cx, cy] = iso(CAT.x, CAT.y, 0);
      if (x >= cx - 10 && x <= cx + 10 && y >= cy - 10 && y <= cy + 2) return 'cat';
    }
    {
      const [lx, ly] = iso(LAMP.x, LAMP.y, 0);
      if (x >= lx - 7 && x <= lx + 8 && y >= ly - 40 && y <= ly + 1) return 'lamp';
    }
    {
      const [a1] = iso(SHELF.x0, SHELF.y0 + SHELF.d, 0);
      const [a2] = iso(SHELF.x0 + SHELF.w, SHELF.y0, 0);
      const top = iso(SHELF.x0, SHELF.y0, SHELF.h)[1] - 8;
      const bottom = iso(SHELF.x0 + SHELF.w, SHELF.y0 + SHELF.d, 0)[1];
      if (x >= a1 && x <= a2 && y >= top && y <= bottom) return 'trophies';
    }
    {
      const [kx, ky] = iso(CLOCK.u, 0, CLOCK.z);
      if (Math.abs(x - kx) <= CLOCK.r + 1 && Math.abs(y - ky) <= CLOCK.r + 2) return 'clock';
    }
    return null;
  }
  function propBubble() {
    if (!hoverProp) return;
    const lines = PROP_INFO[hoverProp]();
    let x;
    let y;
    if (hoverProp === 'cat') [x, y] = iso(CAT.x, CAT.y, 12);
    else if (hoverProp === 'lamp') [x, y] = iso(LAMP.x, LAMP.y, 41);
    else if (hoverProp === 'trophies') [x, y] = iso(SHELF.x0 + SHELF.w / 2, SHELF.y0, SHELF.h + 9);
    else [x, y] = iso(CLOCK.u, 0, CLOCK.z + CLOCK.r + 1);
    bubble(ctx, x, y, lines, ['#b0306f', INK]);
  }
  function drawLamps() {
    for (const y of [40, 58]) {
      const [lx, ly] = iso(10, y, 46);
      const x = Math.round(lx);
      const top = Math.round(ly);
      rect(ctx, x, 0, 1, top - 3, '#0e1030');
      fillPoly(ctx, [[x - 1, top + 2], [x + 2, top + 2], [x + 9, top + 22], [x - 8, top + 22]], P.lampGlow);
      rect(ctx, x - 3, top - 3, 7, 4, '#b0306f');
      rect(ctx, x - 2, top - 4, 5, 1, '#ff6fae');
      rect(ctx, x - 2, top + 1, 5, 1, '#ffd98a');
    }
  }
  const atSpot = (id) => bots.some((b) => b.target?.id === id && b.mode === 'activity');
  function drawArcade(tt) {
    CABINETS.forEach((cab, ci) => {
      const playing = atSpot(`arcade${ci}`);
      const bgc = ci ? '#1b0f3a' : '#0f1a3a';
      planeRect(ctx, 'x', 14, cab.y0 + 2, 16, 12, 12, '#05060f');
      planeRect(ctx, 'x', 14, cab.y0 + 3, 17, 10, 10, bgc);
      if (playing || still()) {
        // A tiny game: a ship that moves and a falling block.
        const u = cab.y0 + 4 + (Math.floor(tt * 4 + ci * 3) % 8);
        planeRect(ctx, 'x', 14, u, 18, 2, 1, ci ? '#ffe066' : '#7dffb2');
        const fall = Math.floor(tt * 6 + ci * 5) % 8;
        planeRect(ctx, 'x', 14, cab.y0 + 6 + ((ci * 3) % 5), 25 - fall, 1, 1, ci ? '#4cc9f0' : '#ff6fae');
      } else if (Math.floor(tt * 1.5 + ci) % 2) {
        planeText(ctx, 'x', 14, ci ? 'GO' : 'UP', cab.y0 + 11, 25, '#ffffff');
      }
      planeRect(ctx, 'x', 14, cab.y0 + 2, 29, 12, 2, Math.floor(tt * 2 + ci) % 2 ? '#ff4fd8' : '#4cc9f0');
    });
  }
  function drawPad(tt) {
    const dancing = atSpot('dance') || hoverZone?.id === 'dance';
    const cols = ['#ff4fd8', '#4cc9f0', '#7dffb2', '#ffe066', '#a78bfa', '#ffffff'];
    const tw = PAD.w / 4;
    const td = PAD.d / 4;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const c = cols[(i * 3 + j * 2 + Math.floor(tt * (dancing ? 3 : 0.6))) % cols.length];
        const lit = dancing ? (i + j + Math.floor(tt * 4)) % 3 !== 0 : (i + j) % 2 === 0;
        floorRect(ctx, PAD.x0 + i * tw + 0.5, PAD.y0 + j * td + 0.5, tw - 1, td - 1, lit ? c : shade(c, -0.6));
      }
    }
  }

  function draw() {
    if (!bg) return;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bg, 0, 0);
    const tt = still() ? 0 : t;
    const anyWorking = Object.values(states).some((s) => s.state === 'working');
    drawWindow(tt);
    drawSigns(tt, anyWorking || still());
    drawPad(tt);
    drawArcade(tt);
    drawLamps();
    drawClock();
    drawStringLights(tt);
    drawTrophies();
    for (let i = 0; i < n; i++) {
      const st = stations[i];
      const w0 = wakeAt.get(i);
      const m = monitorBox(i, n);
      drawMonitor(ctx, i, n, st, states[st.id], tt, hover === st.id || highlighted === st.id, P, {
        wake: w0 != null && !still() ? (t - w0) / 0.5 : null,
        peek: hover === st.id && !hoverBot,
        lookX: pointer ? Math.sign(Math.round((pointer.x - m.cx) / 12)) : 0,
      });
    }

    // A file is being dragged over the room: every computer shows it can take it, and the
    // one under the file glows.
    if (drag) {
      const pulse = still() ? 1 : 0.5 + 0.5 * Math.sin(t * 8);
      for (let i = 0; i < n; i++) {
        const st = stations[i];
        const m = monitorBox(i, n);
        const top = monitorTop(i, n, st) - 2;
        const on = drag.st === st;
        ctx.globalAlpha = on ? 0.55 + pulse * 0.45 : 0.35;
        outline(ctx, m.mx - 3, top, 40, m.base - top + 3, on ? '#ffe066' : '#4cc9f0');
        if (on) outline(ctx, m.mx - 5, top - 2, 44, m.base - top + 7, 'rgba(255,224,102,0.5)');
      }
      ctx.globalAlpha = 1;
    }

    // Zone under the pointer: a glowing outline on the floor.
    if (hoverZone && placed) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 6);
      ctx.globalAlpha = still() ? 0.8 : 0.45 + pulse * 0.45;
      for (const id of hoverZone.spots) {
        const s = SPOTS.find((q) => q.id === id);
        floorRing(ctx, s.x, s.y, 6, taken.has(id) ? '#ff6b8b' : '#ffe066');
      }
      ctx.globalAlpha = 1;
    }
    // The bot picked in the crew list gets a spotlight ring.
    const hb = highlighted && bots.find((b) => b.st.id === highlighted);
    if (hb && placed) {
      const r = 7 + (still() ? 0 : Math.round(Math.sin(t * 5) * 1.5));
      floorRing(ctx, hb.x, hb.y, r, '#ffe066');
      floorRing(ctx, hb.x, hb.y, r + 2, 'rgba(255,224,102,0.45)');
    }

    // Furniture and bots, back to front.
    const items = [
      ...STOOLS.map((s) => ({ key: s.x + s.y, draw: () => drawStool(ctx, s, P) })),
      ...BEANBAGS.map((b) => ({ key: b.x + b.y, draw: () => drawBeanbag(ctx, b, P) })),
      ...PLANTS.map((p) => ({ key: p.x + p.y, draw: () => drawPlant(ctx, p, P) })),
      { key: PONG.x0 + PONG.w / 2 + PONG.y0 + PONG.d / 2, draw: () => drawPongTable(ctx, P) },
      ...(atSpot('pong0') || atSpot('pong1') || still() ? [{ key: PONG.x0 + PONG.w / 2 + PONG.y0 + PONG.d / 2 + 0.5, draw: () => drawBall(ctx, tt) }] : []),
      { key: TV.x0 + TV.w / 2 + TV.y0 + TV.d / 2, draw: () => drawTv(ctx, P, tt, atSpot('bean0') || atSpot('bean1') || hoverZone?.id === 'tv') },
      { key: LAMP.x + LAMP.y, draw: () => drawLamp() },
      { key: CAT.x + CAT.y, draw: () => drawCat(tt) },
      ...(placed ? bots : []).map((b) => ({ key: b.x + b.y + 0.01, draw: () => drawBot(ctx, b, tt, P) })),
    ].sort((a, b) => a.key - b.key);
    for (const it of items) it.draw();
    drawParticles(ctx, particles);

    if (hb && placed) {
      const [hx, hy] = headOf(hb);
      const bob = still() ? 0 : Math.round(Math.abs(Math.sin(t * 4)) * 3);
      bits(ctx, ['1111111', '0111110', '0011100', '0001000'], Math.round(hx) - 3, Math.round(hy) - 12 - bob, '#ffe066');
    }
    // Speech: the hovered bot says its name and what it's up to; others say short things.
    if (placed) {
      for (const b of bots) {
        if (b === hoverBot || (pop && pop.bot === b)) continue;
        if (b.say && t < b.sayUntil) {
          const [hx, hy] = headOf(b);
          bubble(ctx, hx, hy - (b.state === 'waiting' ? 12 : 1), [b.say], [INK]);
        }
      }
      const tb = hoverBot && hoverBot !== pop?.bot ? hoverBot : null;
      if (tb) {
        const [hx, hy] = headOf(tb);
        bubble(ctx, hx, hy - (tb.state === 'waiting' ? 12 : 1), [tb.st.bot.toUpperCase(), lineFor(tb)], [CREW[tb.st.id]?.color ? shade(CREW[tb.st.id].color, -0.45) : INK, INK]);
      }
    }
    if (hoverProp && !hoverBot && !drag) propBubble();
    if (drag) {
      if (drag.st) {
        const i = stations.indexOf(drag.st);
        const m = monitorBox(i, n);
        const hint = opts.dropHint?.(drag.st);
        bubble(ctx, m.cx, monitorTop(i, n, drag.st) - 3, hint ? [`DROP FOR ${drag.st.bot.toUpperCase()}`, hint] : [`DROP FOR ${drag.st.bot.toUpperCase()}`], ['#b0306f', INK]);
      } else bubble(ctx, W / 2, 26, ['DROP IT ON A COMPUTER'], ['#b0306f']);
      return;
    }
    if (hoverZone && !hoverBot) {
      const r = hoverZone.rect || (() => {
        const [x0, y0, x1, y1] = hoverZone.floor;
        const pts = [iso(x0, y0), iso(x1, y0), iso(x1, y1), iso(x0, y1)];
        return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
      })();
      const free = hoverZone.spots.some((id) => !taken.has(id));
      const lines = still() ? [hoverZone.name] : [hoverZone.name, free ? 'CLICK TO SEND A BOT' : 'ALL TAKEN'];
      bubble(ctx, (r[0] + r[2]) / 2, r[1] - 2, lines, ['#b0306f', INK]);
    }
  }

  function frame(now) {
    raf = 0;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!still()) t += dt;
    stepBots(dt);
    stepParticles(particles, dt);
    if (pop) placePop();
    draw();
    if (visible && !still() && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function start() {
    if (raf || !bg) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }
  const redraw = () => {
    if (!raf) draw();
  };

  // ---- Pointer: what's under it -------------------------------------------------------------
  function hit(e) {
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const y = ((e.clientY - r.top) / r.height) * H;
    const out = { x, y };
    if (!placed) return out;
    const b = [...bots].sort((a, c) => c.x + c.y - (a.x + a.y)).find((q) => {
      const [fx, fy] = iso(q.x, q.y);
      return x >= fx - 9 && x <= fx + 9 && y >= fy - 18 - q.lift && y <= fy + 2;
    });
    if (b) return { ...out, kind: 'bot', bot: b };
    for (let i = n - 1; i >= 0; i--) {
      const m = monitorBox(i, n);
      if (x >= m.cx - 22 && x <= m.cx + 22 && y >= monitorTop(i, n, stations[i]) && y <= m.base + 2) return { ...out, kind: 'monitor', st: stations[i] };
    }
    const prop = propAt(x, y);
    if (prop) return { ...out, kind: 'prop', prop };
    const [wx, wy] = toWorld(x, y);
    for (const z of ZONES) {
      const inRect = z.rect && x >= z.rect[0] && x <= z.rect[2] && y >= z.rect[1] && y <= z.rect[3];
      const onFloor = z.floor && wx >= z.floor[0] && wx <= z.floor[2] && wy >= z.floor[1] && wy <= z.floor[3];
      if (inRect || onFloor) return { ...out, kind: 'zone', zone: z };
    }
    if (wx > 6 && wx < RX - 6 && wy > 30 && wy < RY - 6 && !grid[Math.floor(wy / CS) * GC + Math.floor(wx / CS)]) return { ...out, kind: 'floor', wx, wy };
    return out;
  }
  const available = () => bots.filter((b) => !AT_DESK.has(b.state) && !b.paused);
  const nearest = (list, wx, wy) => list.sort((a, b) => Math.hypot(a.x - wx, a.y - wy) - Math.hypot(b.x - wx, b.y - wy))[0];

  const onMove = (e) => {
    const h = hit(e);
    pointer = { x: h.x, y: h.y };
    const nextBot = h.kind === 'bot' ? h.bot : null;
    if (nextBot && nextBot !== hoverBot && !still()) nextBot.jump = nextBot.jump || JUMP;
    hoverBot = nextBot;
    hoverZone = h.kind === 'zone' ? h.zone : null;
    hoverProp = h.kind === 'prop' ? h.prop : null;
    hover = h.kind === 'bot' ? h.bot.st.id : h.kind === 'monitor' ? h.st.id : null;
    const tag = h.kind === 'prop' ? h.prop : hover;
    canvas.dataset.under = h.kind ? `${h.kind}${tag ? `:${tag}` : ''}` : '';
    canvas.style.cursor = h.kind === 'bot' || h.kind === 'monitor' || h.kind === 'zone' || h.kind === 'prop' ? 'pointer' : h.kind === 'floor' && !still() ? 'crosshair' : '';
    redraw();
  };
  const onLeave = () => {
    pointer = null;
    hover = null;
    hoverBot = null;
    hoverZone = null;
    hoverProp = null;
    canvas.style.cursor = '';
    redraw();
  };
  const onClick = (e) => {
    const h = hit(e);
    if (h.kind === 'bot') {
      const b = h.bot;
      if (pop?.bot === b) closePop();
      else openPop(b);
      b.jump = JUMP;
      burst('heart', ...headOf(b), 4, { speed: [8, 18], up: 14, life: [0.8, 1.3], color: '#ff6fae' });
    } else if (h.kind === 'monitor') {
      closePop();
      const m = monitorBox(stations.indexOf(h.st), n);
      burst('spark', m.cx, m.my + 10, 8, { speed: [20, 45], life: [0.3, 0.6], color: '#ffe066' });
      onOpen(h.st);
    } else if (h.kind === 'prop') {
      closePop();
      if (h.prop === 'cat') {
        catAwakeUntil = t + (still() ? 0.01 : 3);
        const [cx, cy] = iso(CAT.x, CAT.y, 8);
        burst('heart', cx + 4, cy, 5, { speed: [8, 18], up: 14, life: [0.8, 1.3], color: '#ff6fae' });
        if (still()) catAwakeUntil = Infinity;
        setTimeout(() => {
          if (catAwakeUntil === Infinity) catAwakeUntil = -1;
          redraw();
        }, 2500);
      } else if (h.prop === 'lamp') {
        lampOn = !lampOn;
        try {
          localStorage.setItem('creator-os:lamp', lampOn ? 'on' : 'off');
        } catch {}
      } else if (h.prop === 'trophies' || h.prop === 'clock') {
        opts.onProp?.(h.prop);
      }
      start();
    } else if (h.kind === 'zone') {
      closePop();
      if (still()) return;
      const z = h.zone;
      const spot = z.spots.map((id) => SPOTS.find((s) => s.id === id)).find((s) => !taken.has(s.id));
      if (!spot) {
        const who = taken.get(z.spots[0]);
        if (who) {
          who.jump = JUMP;
          say(who, 'BUSY HERE!', 1.6);
        }
        return;
      }
      const b = nearest(available().filter((q) => !z.spots.includes(q.target?.id)), spot.x, spot.y);
      if (!b) return;
      goTo(b, spot);
      say(b, 'ON MY WAY!', 1.6);
      b.jump = JUMP;
      ring(spot.x, spot.y);
    } else if (h.kind === 'floor') {
      closePop();
      if (still()) return;
      const b = nearest(available(), h.wx, h.wy);
      if (!b) return;
      goTo(b, { x: h.wx, y: h.wy, pose: 'wave', dur: [2.5, 3.5], look: [0, 1] });
      say(b, 'COMING!', 1.4);
      ring(h.wx, h.wy);
    } else closePop();
    redraw();
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('click', onClick);

  // ---- Drag and drop a file onto a computer ------------------------------------------------
  // Generous targets: the nearest computer within reach of the file, not just its exact pixels.
  function monitorNear(e) {
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const y = ((e.clientY - r.top) / r.height) * H;
    let best = null;
    let bestD = 40;
    for (let i = 0; i < n; i++) {
      const m = monitorBox(i, n);
      const d = Math.hypot(x - m.cx, (y - (m.my + 8)) * 1.3);
      if (d < bestD) {
        bestD = d;
        best = stations[i];
      }
    }
    return best;
  }
  const carriesFile = (e) => [...(e.dataTransfer?.types || [])].some((ty) => ty === 'Files' || ty === 'text/uri-list' || ty === 'text/plain');
  const onDragOver = (e) => {
    if (!opts.onDrop || !carriesFile(e)) return;
    e.preventDefault();
    const st = monitorNear(e);
    e.dataTransfer.dropEffect = st ? 'copy' : 'none';
    if (st && drag?.st !== st) {
      const b = bots[stations.indexOf(st)];
      if (!still()) b.jump = b.jump || JUMP;
      say(b, 'FOR ME?', 1.2);
    }
    if (!drag || drag.st !== st) {
      drag = { st };
      closePop();
      start();
      redraw();
    }
  };
  const onDragLeave = (e) => {
    if (e.relatedTarget && canvas.contains(e.relatedTarget)) return;
    drag = null;
    redraw();
  };
  const onDrop = (e) => {
    if (!opts.onDrop || !carriesFile(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const st = monitorNear(e);
    drag = null;
    // Read everything now: the browser empties the drop data once this handler returns.
    const files = [...(e.dataTransfer.files || [])];
    const text = files.length ? '' : e.dataTransfer.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#')) || e.dataTransfer.getData('text/plain') || '';
    if (!st) {
      const b = nearest(available(), RX / 2, RY / 2) || bots[0];
      say(b, 'ON A COMPUTER!', 1.8);
      b.jump = JUMP;
      redraw();
      return;
    }
    const m = monitorBox(stations.indexOf(st), n);
    burst('spark', m.cx, m.my + 8, 12, { speed: [25, 60], life: [0.4, 0.8], color: '#ffe066' });
    redraw();
    opts.onDrop(st, { files, text: text.trim() });
  };
  canvas.addEventListener('dragenter', onDragOver);
  canvas.addEventListener('dragover', onDragOver);
  canvas.addEventListener('dragleave', onDragLeave);
  canvas.addEventListener('drop', onDrop);

  // ---- A bot's card ------------------------------------------------------------------------------
  function openPop(b) {
    closePop();
    const s = states[b.st.id];
    const el = document.createElement('div');
    el.className = 'studio-pop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', `${b.st.bot}, ${b.st.role}`);
    const head = document.createElement('div');
    head.className = 'studio-pop-head';
    const dot = document.createElement('span');
    dot.className = 'studio-pop-dot';
    dot.style.background = CREW[b.st.id]?.color || '#fff';
    const name = document.createElement('strong');
    name.textContent = b.st.bot;
    const role = document.createElement('span');
    role.className = 'muted small';
    role.textContent = b.st.role;
    const x = document.createElement('button');
    x.className = 'studio-pop-x';
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.textContent = '×';
    x.onclick = () => closePop();
    head.append(dot, name, role, x);
    const p = document.createElement('p');
    p.className = 'small studio-pop-text';
    p.textContent = s && s.state !== 'idle' ? s.text : b.st.does;
    const actions = document.createElement('div');
    actions.className = 'studio-pop-actions';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'btn btn-small btn-primary';
    open.textContent = `Open ${b.st.role}`;
    open.onclick = () => {
      closePop();
      onOpen(b.st);
    };
    const hi = document.createElement('button');
    hi.type = 'button';
    hi.className = 'btn btn-small';
    hi.textContent = 'Say hi';
    hi.onclick = () => {
      b.jump = JUMP;
      say(b, ['HELLO!', 'HEY!', 'HI HI!', 'YO!'][Math.floor(Math.random() * 4)], 1.6);
      burst('heart', ...headOf(b), 5, { speed: [8, 18], up: 14, life: [0.8, 1.3], color: '#ff6fae' });
      redraw();
    };
    actions.append(open);
    if (opts.onGive) {
      const give = document.createElement('button');
      give.type = 'button';
      give.className = 'btn btn-small';
      give.textContent = 'Give a file';
      give.onclick = () => {
        closePop();
        opts.onGive(b.st);
      };
      actions.append(give);
    }
    actions.append(hi);
    el.append(head, p, actions);
    host.append(el);
    b.paused = true;
    pop = { el, bot: b };
    placePop();
    requestAnimationFrame(() => el.classList.add('in'));
    open.focus({ preventScroll: true });
  }
  function placePop() {
    if (!pop) return;
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    const [hx, hy] = headOf(pop.bot);
    const px = (hx / W) * cw;
    const py = (hy / H) * ch;
    const w = pop.el.offsetWidth || 220;
    const left = Math.max(w / 2 + 6, Math.min(cw - w / 2 - 6, px));
    const below = py - (pop.el.offsetHeight || 120) - 34 < 0;
    pop.el.style.left = `${left}px`;
    pop.el.style.top = below ? `${((iso(pop.bot.x, pop.bot.y)[1] + 4) / H) * ch}px` : `${py - 30}px`;
    pop.el.classList.toggle('below', below);
  }
  function closePop() {
    if (!pop) return;
    pop.bot.paused = false;
    pop.el.remove();
    pop = null;
    redraw();
  }
  const onKey = (e) => {
    if (e.key === 'Escape' && pop) closePop();
  };
  const onDocDown = (e) => {
    if (pop && !pop.el.contains(e.target) && e.target !== canvas) closePop();
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onDocDown);

  const ro = new ResizeObserver(() => layout());
  ro.observe(host);
  const io = new IntersectionObserver((entries) => {
    visible = entries.some((en) => en.isIntersecting);
    if (visible) start();
    else stop();
  });
  io.observe(canvas);
  const onVis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', onVis);
  const onScheme = () => layout();
  darkMq.addEventListener('change', onScheme);
  const offMotion = onMotion(() => {
    stepBots(0);
    layout();
    start();
  });

  // The wall clock shows real time even when animation is paused.
  const clockTimer = setInterval(redraw, 20000);

  layout();
  start();

  return {
    update(next) {
      states = next;
      if (!placed) place();
      // React to changes: a monitor wakes up, confetti when a job is done, a puff on failure.
      if (prevStates) {
        stations.forEach((st, i) => {
          const a = prevStates[st.id] || 'idle';
          const b = next[st.id]?.state || 'idle';
          if (a === b) return;
          const m = monitorBox(i, n);
          const bot = bots[i];
          if ((b === 'working' || b === 'waiting') && a !== 'working' && a !== 'waiting') {
            wakeAt.set(i, t);
            burst('spark', m.cx, m.my + 4, 10, { speed: [25, 55], life: [0.4, 0.8], color: '#ffe066' });
          }
          if (b === 'done') {
            burst('confetti', m.cx, m.my - 6, 36, { speed: [30, 80], up: 30, g: 120, drag: 1.5, life: [1.2, 2] });
            bot.jump = JUMP;
            say(bot, 'ALL DONE!', 2.6);
          }
          if (b === 'error') {
            burst('puff', m.cx + 10, m.my - 2, 6, { speed: [5, 14], up: 10, life: [0.8, 1.4], color: 'rgba(190,190,220,0.8)' });
            say(bot, 'OOPS!', 2.4);
          }
        });
      }
      prevStates = Object.fromEntries(stations.map((st) => [st.id, next[st.id]?.state || 'idle']));
      const words = { idle: 'asleep', working: 'working', waiting: 'waiting for you', done: 'done', error: 'stuck on an error' };
      canvas.setAttribute('aria-label', `Studio. ${stations.map((st) => `${st.bot}, ${st.role}: ${words[next[st.id]?.state || 'idle']}`).join('. ')}.`);
      stepBots(0);
      draw();
      start();
    },
    highlight(id) {
      highlighted = id;
      redraw();
    },
    // Finished renders: one trophy each on the shelf (up to four shown).
    setTrophies(count) {
      trophies = count;
      redraw();
    },
    // A bot reacts to something you gave it: 'yes' (hearts) or 'no' (a puff).
    react(id, words, mood = 'yes') {
      const i = stations.findIndex((st) => st.id === id);
      if (i < 0) return;
      const b = bots[i];
      b.jump = JUMP;
      say(b, words, 2.4);
      if (placed) {
        if (mood === 'no') burst('puff', ...headOf(b), 5, { speed: [5, 14], up: 10, life: [0.8, 1.3], color: 'rgba(190,190,220,0.8)' });
        else burst('heart', ...headOf(b), 5, { speed: [8, 18], up: 14, life: [0.8, 1.3], color: '#ff6fae' });
      }
      start();
      redraw();
    },
    // Is a file being dragged over the room right now? (for tests and the page)
    get dragging() {
      return drag ? drag.st?.id || '' : null;
    },
    destroy() {
      stop();
      clearInterval(clockTimer);
      closePop();
      ro.disconnect();
      io.disconnect();
      offMotion();
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDocDown);
      canvas.removeEventListener('dragenter', onDragOver);
      canvas.removeEventListener('dragover', onDragOver);
      canvas.removeEventListener('dragleave', onDragLeave);
      canvas.removeEventListener('drop', onDrop);
      darkMq.removeEventListener('change', onScheme);
      canvas.remove();
    },
  };
}
