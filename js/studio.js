// The studio: a pixel-art room drawn on a canvas. Each crew bot has a desk with a retro
// monitor labelled with its role. Monitors sleep when there's no work and wake up with a
// progress bar while a job runs. Bots with nothing to do wander the floor; when a job
// starts they walk back to their desk. Everything is drawn from code (no image files),
// one rectangle per pixel at a low base resolution, then scaled up crisply.
//
// The canvas is a picture; the crew list next to it has the same information as buttons
// for keyboard and screen-reader use. Clicking a bot or a monitor opens its screen.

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
  ':': '000010000010000', '%': '101001010100101', ' ': '000000000000000',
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
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(amt > 0 ? v + (255 - v) * amt : v * (1 + amt))));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, '0')).join('')}`;
}
function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

// ---- Palettes ----------------------------------------------------------------------------
const NIGHT = {
  wall: '#191c45', panel: '#1d2150', base: '#2a2f6b', floor: '#231e44', floorLine: '#1b1737', floorHi: '#2b2552',
  deskTop: '#a3684f', deskTopHi: '#c58767', deskFront: '#5c3a33', deskFrontDark: '#442b26',
  sky: '#1e2a66', skyHi: '#283a85', moon: '#f6edc4', cloud: '#34448f', frame: '#0e1030', frameHi: '#2a2f6b', star: '#ffffff',
  neon: '#ff4fd8', neonGlow: 'rgba(255,79,216,0.22)', neonOff: '#4a2457', neon2: '#4cc9f0', neon2Glow: 'rgba(76,201,240,0.2)',
  shelf: '#7a4f3e', shelfDark: '#4e3129', light: 'rgba(255,214,150,0.07)', shadow: 'rgba(0,0,0,0.35)', pc: '#151a3d', pcHi: '#222a5c',
};
const DAY = {
  wall: '#d8cff4', panel: '#d1c7f0', base: '#b5a8e2', floor: '#ecd6b4', floorLine: '#dcc29c', floorHi: '#f3e3c8',
  deskTop: '#c48c62', deskTopHi: '#dca67b', deskFront: '#8f5d42', deskFrontDark: '#764a31',
  sky: '#8fd0ff', skyHi: '#b6e3ff', moon: '#ffd166', cloud: '#ffffff', frame: '#6a5ec6', frameHi: '#8d82e0', star: null,
  neon: '#ff3fc9', neonGlow: 'rgba(255,63,201,0.16)', neonOff: '#c9a3d8', neon2: '#2b9fd6', neon2Glow: 'rgba(43,159,214,0.14)',
  shelf: '#9a6a4f', shelfDark: '#6e4a36', light: 'rgba(255,255,255,0)', shadow: 'rgba(70,50,110,0.22)', pc: '#5b4fb8', pcHi: '#7b6fd8',
};
// The retro monitor (lavender case, cream bezel, deep violet screen).
const MON = {
  ink: '#2b2540', case: '#a59bf0', caseDark: '#7f74d6', bezel: '#f2dcb8', bezelDark: '#d8bd95',
  screen: '#3a3170', screenSleep: '#2a2357', screenHi: '#8f84e0', face: '#ffffff', faceDim: '#b9b1f2', zzz: '#e8e3ff',
  btnA: '#f5b041', btnB: '#f29ac0', paper: '#fff4d8', paperHover: '#ffe08a', tape: '#f5b041',
  bar: '#5146a8', barFill: '#7dffb2', alert: '#ff6b8b', alertScreen: '#4d2a72', errScreen: '#5a2346',
};

// ---- Crew ------------------------------------------------------------------------------
const CREW = {
  reference: { color: '#4cc9f0', hat: 'camera' },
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

// ---- Layout ------------------------------------------------------------------------------
function makeLayout(narrow) {
  if (narrow) {
    return {
      narrow, W: 192, H: 288, cols: 3, colW: 64, floorTop: 124,
      rows: [{ deskY: 112, band: [134, 166] }, { deskY: 214, band: [236, 284] }],
      neon: { x: 8, y: 10, k: 2 }, window: { cx: 158, cy: 34, r: 24 },
      shelves: [{ x: 10, y: 60, w: 76, items: ['plant', 'reel', 'camera', 'mug'] }],
      lamps: [], board: null,
    };
  }
  return {
    narrow, W: 384, H: 216, cols: 6, colW: 64, floorTop: 162,
    rows: [{ deskY: 150, band: [174, 212] }],
    neon: { x: 18, y: 14, k: 2 }, window: { cx: 336, cy: 52, r: 34 },
    shelves: [
      { x: 140, y: 42, w: 104, items: ['books', 'plant', 'reel', 'clapper'] },
      { x: 158, y: 84, w: 96, items: ['camera', 'mug', 'cactus', 'books'] },
    ],
    lamps: [100, 284], board: { x: 18, y: 54, w: 70, h: 40 },
  };
}

// ---- Static background (wall, decor, floor, desks) -----------------------------------------
function drawBackground(L, P) {
  const c = document.createElement('canvas');
  c.width = L.W;
  c.height = L.H;
  const ctx = c.getContext('2d');
  // Wall with panels and a baseboard.
  rect(ctx, 0, 0, L.W, L.floorTop, P.wall);
  for (let x = 6; x < L.W; x += 24) rect(ctx, x, 0, 1, L.floorTop, P.panel);
  for (let y = 18; y < L.floorTop; y += 30) rect(ctx, 0, y, L.W, 1, P.panel);
  rect(ctx, 0, L.floorTop - 3, L.W, 3, P.base);
  // Floor planks.
  rect(ctx, 0, L.floorTop, L.W, L.H - L.floorTop, P.floor);
  const rnd = seeded(7);
  for (let y = L.floorTop + 5; y < L.H; y += 6) {
    rect(ctx, 0, y, L.W, 1, P.floorLine);
    for (let x = Math.floor(rnd() * 40); x < L.W; x += 40 + Math.floor(rnd() * 30)) rect(ctx, x, y - 5, 1, 5, P.floorLine);
  }
  rect(ctx, 0, L.floorTop, L.W, 1, P.floorHi);
  // Window frame (sky and moon are drawn every frame so clouds can drift).
  const { cx, cy, r } = L.window;
  disc(ctx, cx, cy, r + 3, P.frame);
  disc(ctx, cx, cy, r + 2, P.frameHi);
  disc(ctx, cx, cy, r + 1, P.frame);
  // Storyboard pinned to the wall.
  if (L.board) {
    const b = L.board;
    rect(ctx, b.x, b.y, b.w, b.h, '#2b2540');
    rect(ctx, b.x + 1, b.y + 1, b.w - 2, b.h - 2, '#fff4d8');
    text(ctx, 'STORYBOARD', b.x + 4, b.y + 4, '#2b2540');
    const fw = Math.floor((b.w - 14) / 3);
    for (let i = 0; i < 3; i++) {
      const fx = b.x + 4 + i * (fw + 3);
      rect(ctx, fx, b.y + 12, fw, b.h - 17, '#2b2540');
      rect(ctx, fx + 1, b.y + 13, fw - 2, b.h - 19, ['#bfe9ff', '#ffd6ea', '#d6ffe6'][i]);
      // A tiny scene in each frame: sun, person, mountain.
      if (i === 0) disc(ctx, fx + 6, b.y + 18, 2, '#ffb547');
      if (i === 1) {
        rect(ctx, fx + fw / 2 - 1, b.y + 17, 3, 3, '#2b2540');
        rect(ctx, fx + fw / 2 - 2, b.y + 20, 5, 5, '#ff6fae');
      }
      if (i === 2) for (let k = 0; k < 6; k++) rect(ctx, fx + 4 + k, b.y + b.h - 7 - k, fw - 8 - 2 * k > 0 ? fw - 8 - 2 * k : 1, 1, '#3f8f5f');
    }
    rect(ctx, b.x + b.w / 2 - 2, b.y - 2, 4, 3, MON.tape);
  }
  // Shelves with props.
  for (const s of L.shelves) {
    rect(ctx, s.x, s.y, s.w, 2, P.shelf);
    rect(ctx, s.x, s.y + 2, s.w, 1, P.shelfDark);
    rect(ctx, s.x + 4, s.y + 3, 2, 4, P.shelfDark);
    rect(ctx, s.x + s.w - 6, s.y + 3, 2, 4, P.shelfDark);
    let x = s.x + 5;
    for (const item of s.items) x = prop(ctx, item, x, s.y) + 8;
  }
  // Desks: a long counter per row, with a little computer tower under each station.
  for (const row of L.rows) {
    rect(ctx, 2, row.deskY + 2, L.W - 4, 12, P.shadow);
    rect(ctx, 3, row.deskY, L.W - 6, 3, P.deskTopHi);
    rect(ctx, 3, row.deskY + 3, L.W - 6, 1, P.deskTop);
    rect(ctx, 5, row.deskY + 4, L.W - 10, 8, P.deskFront);
    rect(ctx, 5, row.deskY + 11, L.W - 10, 1, P.deskFrontDark);
    for (let i = 0; i < L.cols; i++) {
      const x = i * L.colW + L.colW - 18;
      rect(ctx, x, row.deskY + 5, 9, 6, P.pc);
      rect(ctx, x + 1, row.deskY + 6, 7, 1, P.pcHi);
    }
  }
  return c;
}

function prop(ctx, kind, x, y) {
  switch (kind) {
    case 'plant':
      rect(ctx, x + 1, y - 5, 7, 5, '#c0563f');
      rect(ctx, x + 1, y - 5, 7, 1, '#e07a5f');
      bits(ctx, ['0010100', '1011101', '0111110', '0011100'], x + 1, y - 9, '#5fbf7f');
      return x + 9;
    case 'cactus':
      rect(ctx, x + 1, y - 4, 6, 4, '#e07a5f');
      bits(ctx, ['0010', '1010', '1111', '0110', '0110'], x + 2, y - 9, '#4fa36d');
      return x + 8;
    case 'reel':
      disc(ctx, x + 5, y - 6, 5, '#cfd3e6');
      for (const [dx, dy] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) rect(ctx, x + 5 + dx, y - 6 + dy, 1, 1, '#2b2540');
      rect(ctx, x + 5, y - 6, 1, 1, '#7b7fa6');
      return x + 11;
    case 'clapper':
      rect(ctx, x, y - 6, 11, 6, '#2b2540');
      for (let i = 0; i < 11; i += 3) rect(ctx, x + i, y - 8, 2, 2, '#ffffff');
      rect(ctx, x + 2, y - 4, 7, 1, '#cfd3e6');
      return x + 11;
    case 'camera':
      rect(ctx, x, y - 6, 10, 6, '#2b2540');
      rect(ctx, x + 2, y - 8, 3, 2, '#2b2540');
      disc(ctx, x + 6, y - 3, 2, '#9fe8ff');
      rect(ctx, x + 6, y - 3, 1, 1, '#2b2540');
      rect(ctx, x + 1, y - 5, 1, 1, '#ff6b8b');
      return x + 10;
    case 'mug':
      rect(ctx, x, y - 5, 5, 5, '#f4f1ff');
      rect(ctx, x + 5, y - 4, 1, 3, '#f4f1ff');
      rect(ctx, x + 1, y - 4, 3, 1, '#ff6fae');
      return x + 6;
    case 'books':
      rect(ctx, x, y - 9, 3, 9, '#4cc9f0');
      rect(ctx, x + 3, y - 8, 3, 8, '#ffb547');
      rect(ctx, x + 6, y - 10, 3, 10, '#ff6fae');
      rect(ctx, x + 9, y - 7, 3, 7, '#7bd389');
      return x + 12;
    default:
      return x;
  }
}

// ---- Monitors ------------------------------------------------------------------------------
function monitorBox(L, i) {
  const row = L.rows[Math.floor(i / L.cols)];
  const cx = (i % L.cols) * L.colW + L.colW / 2;
  return { cx, mx: cx - 17, my: row.deskY - 30, deskY: row.deskY };
}

function drawMonitor(ctx, L, i, st, s, t, hovered) {
  const { cx, mx, my, deskY } = monitorBox(L, i);
  const state = s?.state || 'idle';
  const awake = state !== 'idle';
  // Light from an awake screen on the desk.
  if (awake) {
    ctx.fillStyle = state === 'error' ? 'rgba(255,107,139,0.14)' : 'rgba(143,132,224,0.18)';
    ctx.fillRect(mx - 2, deskY, 38, 3);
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
  rect(ctx, cx - 9, my + 28, 18, 2, MON.case);
  rect(ctx, cx - 9, my + 29, 18, 1, MON.caseDark);

  // The face on the screen.
  const blink = (t + i * 0.7) % 3.4 < 0.12;
  const look = Math.round(Math.sin(t * 0.8 + i)) || 0;
  if (state === 'idle') {
    // Asleep: closed eyes, flat mouth, Zs drifting up.
    bits(ctx, ['10001', '01110'], sx + 4, sy + 6, MON.faceDim);
    bits(ctx, ['10001', '01110'], sx + 17, sy + 6, MON.faceDim);
    bits(ctx, ['00111100', '11111111'], sx + 9, sy + 11, MON.faceDim);
    // Two Zs drift up from the screen's right edge, growing as they rise, then fade.
    const Z_SMALL = ['111', '001', '010', '100', '111'];
    const Z_BIG = ['11111', '00010', '00100', '01000', '11111'];
    for (let k = 0; k < 2; k++) {
      const p = ((t * 0.3 + k * 0.5 + i * 0.13) % 1);
      ctx.globalAlpha = p < 0.7 ? 1 : Math.max(0, (1 - p) / 0.3);
      bits(ctx, p < 0.45 ? Z_SMALL : Z_BIG, mx + 29 + Math.round(p * 6), my + 6 - Math.round(p * 16), MON.zzz);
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
    // Working or waiting: eyes open (with blinks), and a progress bar while working.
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

  // Role label on top of the monitor, like a taped sticky note.
  const label = st.role.toUpperCase();
  const w = textWidth(label) + 6;
  const lx = Math.round(cx - w / 2);
  const ly = my - 9;
  rect(ctx, lx, ly, w, 10, MON.ink);
  rect(ctx, lx + 1, ly + 1, w - 2, 8, hovered ? MON.paperHover : MON.paper);
  text(ctx, label, lx + 3, ly + 3, MON.ink);
  rect(ctx, Math.round(cx) - 2, ly - 2, 4, 3, MON.tape);
}

// ---- Bots ------------------------------------------------------------------------------------
function drawBot(ctx, bot, t, P) {
  const crew = CREW[bot.st.id] || CREW.reference;
  const col = crew.color;
  const pal = { '#': col, h: shade(col, 0.35), d: shade(col, -0.3) };
  const x = Math.round(bot.x) - 7;
  const lift = bot.lift || 0;
  const y = Math.round(bot.y) - 13 - lift;
  // Shadow stays on the floor.
  ctx.fillStyle = P.shadow;
  ctx.fillRect(x + 2, Math.round(bot.y), 10, 2);
  BODY.forEach((row, r) => {
    for (let c = 0; c < 14; c++) {
      const k = row[c];
      if (k === '.') continue;
      ctx.fillStyle = pal[k];
      ctx.fillRect(x + c, y + r, 1, 1);
    }
  });
  const feet = bot.walking ? (bot.frame ? FEET.a : FEET.b) : FEET.stand;
  for (let c = 0; c < 14; c++) if (feet[c] === 'd') rect(ctx, x + c, y + 12, 1, 1, shade(col, -0.45));

  // Eyes: white with blue pupils that look where the bot is heading.
  const mood = bot.mood;
  for (const ex of [2, 8]) {
    if (bot.blink) {
      rect(ctx, x + ex, y + 6, 4, 1, shade(col, -0.45));
    } else if (mood === 'happy') {
      bits(ctx, ['0110', '1001'], x + ex, y + 4, '#ffffff');
    } else {
      bits(ctx, ['0110', '1111', '1111', '1111', '0110'], x + ex, y + 3, '#ffffff');
      const px = x + ex + 1 + bot.lookX;
      const py = y + 3 + 2 + bot.lookY;
      rect(ctx, px, py, 2, 2, '#1d3cff');
    }
  }
  if (mood === 'sad') rect(ctx, x + 13, y + 2 + (Math.floor(t * 3) % 3), 1, 2, '#9fe8ff');

  // Each bot has its own accessory.
  const ink = '#2b2540';
  switch (crew.hat) {
    case 'camera':
      rect(ctx, x + 4, y - 3, 6, 4, ink);
      rect(ctx, x + 6, y - 2, 2, 2, '#9fe8ff');
      rect(ctx, x + 5, y - 4, 2, 1, ink);
      break;
    case 'beret':
      rect(ctx, x + 2, y - 1, 10, 2, ink);
      rect(ctx, x + 4, y - 2, 6, 1, ink);
      rect(ctx, x + 7, y - 3, 1, 1, ink);
      break;
    case 'sprout':
      rect(ctx, x + 7, y - 3, 1, 3, '#2f7d4f');
      rect(ctx, x + 8, y - 4, 2, 2, '#9be7a5');
      rect(ctx, x + 5, y - 3, 2, 1, '#9be7a5');
      break;
    case 'headphones':
      rect(ctx, x + 2, y - 1, 10, 1, ink);
      rect(ctx, x + 1, y, 1, 2, ink);
      rect(ctx, x + 12, y, 1, 2, ink);
      rect(ctx, x - 1, y + 3, 2, 4, ink);
      rect(ctx, x + 13, y + 3, 2, 4, ink);
      break;
    case 'reels':
      for (const ox of [1, 9]) {
        rect(ctx, x + ox, y - 3, 4, 4, ink);
        rect(ctx, x + ox + 1, y - 2, 2, 2, '#cfd3e6');
      }
      break;
    case 'check':
      bits(ctx, ['00001', '00010', '10100', '01000'], x + 5, y + 8, '#ffffff');
      break;
    default:
  }

  // Bubbles: "!" when it needs you, sparkles when it just finished.
  if (bot.state === 'waiting') {
    const by = y - 13 + (Math.floor(t * 3) % 2);
    rect(ctx, x + 3, by, 9, 10, ink);
    rect(ctx, x + 4, by + 1, 7, 8, '#ffffff');
    rect(ctx, x + 6, by + 10, 2, 1, ink);
    text(ctx, '!', x + 6, by + 3, MON.alert);
  } else if (bot.state === 'done' && Math.floor(t * 2) % 2 === 0) {
    rect(ctx, x - 2, y - 4, 1, 3, '#ffd166');
    rect(ctx, x - 3, y - 3, 3, 1, '#ffd166');
    rect(ctx, x + 15, y - 1, 1, 1, '#ffd166');
  }
}

// ---- The scene -----------------------------------------------------------------------------
export function createStudio(host, stations, onOpen) {
  const canvas = document.createElement('canvas');
  canvas.className = 'studio-canvas';
  canvas.setAttribute('role', 'img');
  host.append(canvas);
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const darkMq = matchMedia('(prefers-color-scheme: dark)');
  const theme = () => document.documentElement.dataset.theme || (darkMq.matches ? 'dark' : 'light');

  let L = null;
  let P = NIGHT;
  let bg = null;
  let states = {};
  let hover = null;
  let t = 0;
  let last = performance.now();
  let raf = 0;
  let visible = true;
  let k = 1;

  const bots = stations.map((st, i) => ({ st, i, x: 0, y: 0, tx: 0, ty: 0, mode: 'pause', wait: Math.random() * 2, lookX: 0, lookY: 0, walking: false, frame: 0, step: 0, blink: false, nextBlink: 1 + Math.random() * 3, lift: 0, state: 'idle', mood: 'calm' }));
  const rowOf = (i) => L.rows[Math.floor(i / L.cols)];
  const deskSpot = (i) => ({ x: monitorBox(L, i).cx, y: rowOf(i).deskY + 20 });
  const randomSpot = (i) => {
    const [a, b] = rowOf(i).band;
    return { x: 10 + Math.random() * (L.W - 20), y: a + Math.random() * (b - a) };
  };
  // Without motion, idle bots stand next to their desk instead of wandering.
  const restSpot = (i) => ({ x: monitorBox(L, i).cx + 14, y: rowOf(i).band[0] + 4 });

  function layout() {
    const narrow = host.clientWidth < 640;
    const P2 = theme() === 'light' ? DAY : NIGHT;
    const changed = !L || L.narrow !== narrow;
    if (changed) L = makeLayout(narrow);
    if (changed || P2 !== P || !bg) {
      P = P2;
      bg = drawBackground(L, P);
    }
    if (changed) {
      for (const b of bots) {
        const s = AT_DESK.has(states[b.st.id]?.state) ? deskSpot(b.i) : reduceMotion.matches ? restSpot(b.i) : randomSpot(b.i);
        Object.assign(b, s, { tx: s.x, ty: s.y, mode: 'pause' });
      }
    }
    // Draw at an integer multiple of the base size so pixels stay square when scaled.
    const dpr = window.devicePixelRatio || 1;
    k = Math.max(1, Math.ceil((host.clientWidth * dpr) / L.W));
    if (canvas.width !== L.W * k) {
      canvas.width = L.W * k;
      canvas.height = L.H * k;
    }
    canvas.style.aspectRatio = `${L.W} / ${L.H}`;
    draw();
  }

  function stepBots(dt) {
    for (const b of bots) {
      const s = states[b.st.id];
      b.state = s?.state || 'idle';
      b.mood = b.state === 'done' ? 'happy' : b.state === 'error' ? 'sad' : 'calm';
      if (reduceMotion.matches) {
        const p = AT_DESK.has(b.state) ? deskSpot(b.i) : restSpot(b.i);
        Object.assign(b, p, { walking: false, lift: 0, lookX: 0, lookY: AT_DESK.has(b.state) ? -1 : 0, blink: false });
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
      const atDesk = AT_DESK.has(b.state);
      if (atDesk) {
        const d = deskSpot(b.i);
        if (b.tx !== d.x || b.ty !== d.y || b.mode === 'pause') Object.assign(b, { tx: d.x, ty: d.y, mode: 'walk' });
      } else if (b.mode === 'desk') {
        b.mode = 'pause';
        b.wait = 0.6 + Math.random();
      }
      if (b.mode === 'walk') {
        const dx = b.tx - b.x;
        const dy = b.ty - b.y;
        const dist = Math.hypot(dx, dy);
        const speed = atDesk ? 34 : 16;
        if (dist < 0.6) {
          b.x = b.tx;
          b.y = b.ty;
          b.walking = false;
          if (atDesk) b.mode = 'desk';
          else {
            b.mode = 'pause';
            b.wait = 1.2 + Math.random() * 3.5;
          }
        } else {
          const m = Math.min(dist, speed * dt);
          b.x += (dx / dist) * m;
          b.y += (dy / dist) * m;
          b.walking = true;
          b.step += m;
          b.frame = Math.floor(b.step / 3) % 2;
          b.lookX = Math.abs(dx) > 1 ? Math.sign(dx) : 0;
          b.lookY = Math.abs(dy) > Math.abs(dx) * 0.6 ? Math.sign(dy) : 0;
        }
        b.lift = b.walking && b.frame ? 1 : 0;
      } else if (b.mode === 'desk') {
        b.walking = false;
        b.lookX = 0;
        b.lookY = -1;
        // Typing bob while working; hopping while it needs you.
        b.lift = b.state === 'working' ? (Math.floor((t + b.i * 0.2) * 4) % 2) : b.state === 'waiting' ? Math.max(0, Math.round(Math.sin((t + b.i) * 6) * 3)) : 0;
      } else {
        // Pausing: look around, the odd hop when happy, then wander somewhere new.
        b.walking = false;
        b.wait -= dt;
        b.lift = b.mood === 'happy' && (t + b.i) % 2.2 < 0.25 ? 2 : 0;
        if (Math.random() < dt * 0.8) {
          b.lookX = [-1, 0, 1][Math.floor(Math.random() * 3)];
          b.lookY = [-1, 0, 0, 1][Math.floor(Math.random() * 4)];
        }
        if (b.wait <= 0) {
          const s2 = randomSpot(b.i);
          Object.assign(b, { tx: s2.x, ty: s2.y, mode: 'walk' });
        }
      }
    }
  }

  function drawSky(tt) {
    const { cx, cy, r } = L.window;
    disc(ctx, cx, cy, r, P.sky);
    // Brighter band near the bottom of the sky.
    ctx.save();
    ctx.beginPath();
    for (let dy = -r; dy <= r; dy++) {
      const w = Math.floor(Math.sqrt(r * r - dy * dy) + 0.35);
      ctx.rect(cx - w, cy + dy, 2 * w + 1, 1);
    }
    ctx.clip();
    rect(ctx, cx - r, cy + Math.floor(r * 0.35), 2 * r + 1, r, P.skyHi);
    if (P.star) {
      const rnd = seeded(3);
      for (let i = 0; i < 14; i++) {
        const sx = cx - r + Math.floor(rnd() * 2 * r);
        const sy = cy - r + Math.floor(rnd() * r * 1.2);
        if ((Math.floor(tt * 1.5 + i * 1.7) % 5) !== 0) rect(ctx, sx, sy, 1, 1, P.star);
      }
    }
    disc(ctx, cx - Math.floor(r * 0.4), cy - Math.floor(r * 0.35), Math.max(3, Math.floor(r / 6)), P.moon);
    for (let i = 0; i < 3; i++) {
      const w = 10 + i * 4;
      const span = 2 * r + w + 10;
      const x = cx - r - w + ((tt * (2 + i) + i * 23) % span);
      const y = cy - Math.floor(r / 4) + i * Math.floor(r / 3);
      rect(ctx, Math.round(x), y, w, 2, P.cloud);
      rect(ctx, Math.round(x) + 3, y - 1, w - 6, 1, P.cloud);
    }
    ctx.restore();
    // Window cross.
    rect(ctx, cx - r, cy, 2 * r + 1, 1, P.frame);
    rect(ctx, cx, cy - r, 1, 2 * r + 1, P.frame);
  }

  function drawNeon(tt, on) {
    const { x, y, k: s } = L.neon;
    const w = textWidth('ON AIR', s) + 14;
    const h = 5 * s + 10;
    const flicker = on && (Math.floor(tt * 10) % 37 === 0);
    const lit = on && !flicker;
    const c = lit ? P.neon : P.neonOff;
    if (lit) {
      rect(ctx, x - 3, y - 3, w + 6, h + 6, P.neonGlow);
      rect(ctx, x - 1, y - 1, w + 2, h + 2, P.neonGlow);
    }
    rect(ctx, x, y, w, 1, c);
    rect(ctx, x, y + h - 1, w, 1, c);
    rect(ctx, x, y, 1, h, c);
    rect(ctx, x + w - 1, y, 1, h, c);
    text(ctx, 'ON AIR', x + 7, y + 5, c, s);
    // A small play symbol in the second neon colour.
    const px = x + w + 6;
    const pc = lit ? P.neon2 : P.neonOff;
    if (lit) rect(ctx, px - 2, y + 1, 11, h - 2, P.neon2Glow);
    for (let i = 0; i < 5; i++) rect(ctx, px + i, y + 3 + i, 1, h - 6 - 2 * i, pc);
  }

  function draw() {
    if (!L) return;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bg, 0, 0);
    const tt = reduceMotion.matches ? 0 : t;
    drawSky(tt);
    const anyWorking = Object.values(states).some((s) => s.state === 'working');
    drawNeon(tt, anyWorking || reduceMotion.matches);
    // Ceiling lamps and their light.
    for (const lx of L.lamps) {
      rect(ctx, lx, 0, 1, 8, '#0e1030');
      rect(ctx, lx - 4, 8, 9, 3, '#2b2540');
      rect(ctx, lx - 3, 11, 7, 1, '#ffd98a');
      ctx.fillStyle = P.light;
      for (let i = 0; i < 6; i++) ctx.fillRect(lx - 6 - i * 4, 12 + i * 22, 13 + i * 8, 22);
    }
    // Row by row: desks' monitors, then the bots standing in that row's floor space.
    L.rows.forEach((row, r) => {
      for (let i = r * L.cols; i < Math.min(stations.length, (r + 1) * L.cols); i++) {
        drawMonitor(ctx, L, i, stations[i], states[stations[i].id], tt, hover === stations[i].id);
      }
      bots.filter((b) => rowOf(b.i) === row).sort((a, b) => a.y - b.y).forEach((b) => drawBot(ctx, b, tt, P));
    });
    // Name tag over the hovered bot.
    if (hover) {
      const b = bots.find((x) => x.st.id === hover);
      if (b) {
        const name = b.st.bot.toUpperCase();
        const w = textWidth(name) + 6;
        const nx = Math.max(1, Math.min(L.W - w - 1, Math.round(b.x - w / 2)));
        const ny = Math.round(b.y) - 13 - b.lift - (b.state === 'waiting' ? 25 : 12);
        rect(ctx, nx, ny, w, 9, '#2b2540');
        text(ctx, name, nx + 3, ny + 2, '#ffffff');
      }
    }
  }

  function frame(now) {
    raf = 0;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!reduceMotion.matches) t += dt;
    stepBots(dt);
    draw();
    if (visible && !reduceMotion.matches && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function start() {
    if (raf || !L) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  // What's under the pointer: a bot first (they stand in front), then a monitor.
  function hit(e) {
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * L.W;
    const y = ((e.clientY - r.top) / r.height) * L.H;
    const b = [...bots].sort((a, c) => c.y - a.y).find((q) => x >= q.x - 8 && x <= q.x + 8 && y >= q.y - 17 - q.lift && y <= q.y + 2);
    if (b) return b.st;
    for (let i = 0; i < stations.length; i++) {
      const m = monitorBox(L, i);
      if (x >= m.mx - 5 && x <= m.mx + 36 && y >= m.my - 11 && y <= m.deskY + 2) return stations[i];
    }
    return null;
  }
  const onMove = (e) => {
    const st = hit(e);
    const id = st?.id || null;
    canvas.style.cursor = st ? 'pointer' : '';
    if (id !== hover) {
      hover = id;
      if (!raf) draw();
    }
  };
  const onLeave = () => {
    hover = null;
    canvas.style.cursor = '';
    if (!raf) draw();
  };
  const onClick = (e) => {
    const st = hit(e);
    if (st) onOpen(st);
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('click', onClick);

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
  const onMotion = () => {
    layout();
    start();
  };
  reduceMotion.addEventListener('change', onMotion);

  layout();
  start();

  return {
    update(next) {
      states = next;
      const words = { idle: 'asleep', working: 'working', waiting: 'waiting for you', done: 'done', error: 'stuck on an error' };
      canvas.setAttribute('aria-label', `Studio. ${stations.map((st) => `${st.bot}, ${st.role}: ${words[next[st.id]?.state || 'idle']}`).join('. ')}.`);
      stepBots(0);
      draw();
      start();
    },
    destroy() {
      stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      darkMq.removeEventListener('change', onScheme);
      reduceMotion.removeEventListener('change', onMotion);
      canvas.remove();
    },
  };
}
