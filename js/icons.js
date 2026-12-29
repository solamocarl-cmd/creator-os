// Icon pop-ins: a glossy glass tile with a 3D icon that pops in as a word is said ("idea" → a
// lightbulb, "money" → a coin, "sleep" → a moon), with the word under it. Drawn on the canvas
// (no image files), so the preview, the in-browser render and the FFmpeg worker's caption
// pictures all show the same thing. Words in English and Tagalog.

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const outBack = (x) => {
  const t = clamp01(x) - 1;
  return 1 + 2.4 * t * t * t + 1.4 * t * t;
};

// id → { name, words (plain, lower case), colour (the icon's own, else your accent) }.
export const ICONS = [
  { id: 'bulb', name: 'Lightbulb', words: 'idea ideas inspiration inspired tip tips trick tricks hack hacks insight lesson lessons ideya', colour: '#FFD54A' },
  { id: 'trophy', name: 'Trophy', words: 'win wins winning winner success successful champion achieve achievement victory panalo tagumpay', colour: '#FFC23D' },
  { id: 'stop', name: 'Stop sign', words: 'stop avoid mistake mistakes quit huwag itigil tigil mali', colour: '#E53935' },
  { id: 'brain', name: 'Brain', words: 'mind mindset brain smart smarter psychology mental isip utak', colour: '#F48FB1' },
  { id: 'money', name: 'Coin', words: 'money cash income rich wealth dollar dollars profit earn earning sales salary pera sweldo yaman ipon', colour: '#FFC23D' },
  { id: 'clock', name: 'Clock', words: 'minutes hours seconds daily schedule deadline routine oras minuto araw-araw', colour: null },
  { id: 'fire', name: 'Fire', words: 'fire viral burn burning energy passion motivation motivated apoy', colour: '#FF7A2F' },
  { id: 'check', name: 'Check', words: 'correct proven works easy simple tama', colour: '#3DDC84' },
  { id: 'cross', name: 'Cross', words: 'wrong fake lie lies fail failed failure worst', colour: '#FF5252' },
  { id: 'chart', name: 'Growth', words: 'grow growth growing increase results progress views followers improve improvement lumaki dagdag progreso resulta', colour: '#3DDC84' },
  { id: 'target', name: 'Target', words: 'target goal goals niche audience purpose direction focus layunin', colour: '#FF5252' },
  { id: 'heart', name: 'Heart', words: 'love heart health healthy family relationship mahal puso pamilya kalusugan', colour: '#FF4F7B' },
  { id: 'dumbbell', name: 'Dumbbell', words: 'gym workout workouts train trained training muscle muscles strength strong stronger lift lifting exercise squat squats ehersisyo lakas malakas', colour: null },
  { id: 'water', name: 'Water drop', words: 'water hydrate hydration tubig', colour: '#4FC3F7' },
  { id: 'moon', name: 'Moon', words: 'sleep sleeping rest recover recovery tulog matulog pahinga', colour: '#B39DDB' },
  { id: 'question', name: 'Question', words: 'question questions secret secrets problem problems confused confusing sikreto problema', colour: null },
  { id: 'rocket', name: 'Rocket', words: 'launch boost faster speed simula umpisa', colour: null },
  { id: 'eye', name: 'Eye', words: 'attention notice tingnan', colour: null },
  { id: 'phone', name: 'Phone', words: 'phone instagram tiktok facebook youtube posting cellphone selpon', colour: null },
  { id: 'camera', name: 'Camera', words: 'camera filming recording shooting editing editor', colour: null },
  { id: 'book', name: 'Book', words: 'reading book books study studying knowledge learn learning libro', colour: null },
  { id: 'people', name: 'People', words: 'team friends community customers clients kaibigan', colour: null },
  { id: 'food', name: 'Food', words: 'eat eating food meal meals diet calories protein breakfast lunch dinner sugar kain kumain pagkain', colour: '#FFB74D' },
  { id: 'star', name: 'Star', words: 'amazing perfect quality premium magic incredible galing', colour: '#FFD54A' },
  { id: 'cube', name: 'Cube', words: 'tool tools system systems framework vault template templates method', colour: null },
  { id: 'lock', name: 'Lock', words: 'locked secure security discipline control disiplina', colour: null },
];
const BY_ID = new Map(ICONS.map((i) => [i.id, i]));
const BY_WORD = new Map();
for (const i of ICONS) for (const w of i.words.split(' ')) if (!BY_WORD.has(w)) BY_WORD.set(w, i.id);

export const iconById = (id) => BY_ID.get(id) || null;

const plain = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}'-]/gu, '').replace(/^'+|'+$/g, '');

/** The icon for a word as said ("Ideas," → 'bulb'), or null. */
export function iconFor(word) {
  const t = plain(word);
  if (t.length < 2) return null;
  if (BY_WORD.has(t)) return BY_WORD.get(t);
  for (const cut of ['s', 'es', 'ing', 'ed']) {
    if (t.length > cut.length + 2 && t.endsWith(cut) && BY_WORD.has(t.slice(0, -cut.length))) return BY_WORD.get(t.slice(0, -cut.length));
  }
  return null;
}

/** How an icon moves at t of dur: { scale, alpha, dy (fraction of H), tilt }. */
export function iconMotion(t, dur = 1.6) {
  const out = clamp01((dur - t) / 0.2);
  const pop = outBack(t / 0.32);
  return {
    scale: (0.55 + 0.45 * pop) * (0.85 + 0.15 * out),
    alpha: Math.min(clamp01(t / 0.12), out),
    dy: Math.sin(t * 2.2) * 0.005,
    tilt: (1 - clamp01(t / 0.4)) * -0.12 + Math.sin(t * 1.7) * 0.02,
  };
}

function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  roundedPath(ctx, x, y, w, h, r);
}

// The same outline added to the current path (for icons made of several parts).
function roundedPath(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function rgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0x7c8cff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (hex, a) => `rgba(${rgb(hex).join(',')},${a})`;
const shade = (hex, k) => `rgb(${rgb(hex).map((v) => Math.round(Math.max(0, Math.min(255, k < 0 ? v * (1 + k) : v + (255 - v) * k)))).join(',')})`;

// ---- The icons, in a box from -1 to 1 -----------------------------------------------------
// Each draws its shape as a path (fill: true) or strokes; the tile gives it depth and light.

const GLYPHS = {
  bulb(ctx) {
    ctx.beginPath();
    ctx.arc(0, -0.22, 0.52, Math.PI * 0.8, Math.PI * 2.2);
    ctx.lineTo(0.22, 0.38);
    ctx.lineTo(-0.22, 0.38);
    ctx.closePath();
    ctx.rect(-0.22, 0.46, 0.44, 0.1);
    ctx.rect(-0.16, 0.62, 0.32, 0.1);
    return 'fill';
  },
  trophy(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.5, -0.62);
    ctx.lineTo(0.5, -0.62);
    ctx.bezierCurveTo(0.5, 0.05, 0.25, 0.22, 0, 0.22);
    ctx.bezierCurveTo(-0.25, 0.22, -0.5, 0.05, -0.5, -0.62);
    ctx.closePath();
    ctx.rect(-0.09, 0.2, 0.18, 0.3);
    ctx.rect(-0.38, 0.5, 0.76, 0.16);
    ctx.moveTo(-0.5, -0.5);
    ctx.arc(-0.5, -0.3, 0.2, -Math.PI / 2, Math.PI / 2, true);
    ctx.lineTo(-0.5, -0.18);
    ctx.arc(-0.5, -0.3, 0.12, Math.PI / 2, -Math.PI / 2, false);
    ctx.closePath();
    ctx.moveTo(0.5, -0.5);
    ctx.arc(0.5, -0.3, 0.2, -Math.PI / 2, Math.PI / 2, false);
    ctx.lineTo(0.5, -0.18);
    ctx.arc(0.5, -0.3, 0.12, Math.PI / 2, -Math.PI / 2, true);
    ctx.closePath();
    return 'fill';
  },
  stop(ctx) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 0.78, Math.sin(a) * 0.78);
    }
    ctx.closePath();
    return 'fill';
  },
  brain(ctx) {
    ctx.beginPath();
    for (const [x, y, r] of [[-0.3, -0.25, 0.32], [0.05, -0.38, 0.3], [0.36, -0.15, 0.3], [-0.38, 0.12, 0.3], [0.0, 0.08, 0.34], [0.34, 0.2, 0.28]]) {
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    return 'fill';
  },
  money(ctx) {
    ctx.beginPath();
    ctx.arc(0, 0, 0.72, 0, Math.PI * 2);
    return 'fill';
  },
  clock(ctx) {
    ctx.beginPath();
    ctx.arc(0, 0, 0.72, 0, Math.PI * 2);
    return 'fill';
  },
  fire(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -0.8);
    ctx.bezierCurveTo(0.35, -0.35, 0.62, -0.1, 0.55, 0.28);
    ctx.bezierCurveTo(0.5, 0.62, 0.2, 0.78, 0, 0.78);
    ctx.bezierCurveTo(-0.2, 0.78, -0.55, 0.62, -0.56, 0.25);
    ctx.bezierCurveTo(-0.57, -0.05, -0.35, -0.2, -0.28, -0.42);
    ctx.bezierCurveTo(-0.15, -0.22, -0.05, -0.2, 0.0, -0.3);
    ctx.bezierCurveTo(0.08, -0.45, 0.02, -0.62, 0, -0.8);
    ctx.closePath();
    return 'fill';
  },
  check(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.55, 0.02);
    ctx.lineTo(-0.15, 0.42);
    ctx.lineTo(0.6, -0.4);
    return 'stroke';
  },
  cross(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.48, -0.48);
    ctx.lineTo(0.48, 0.48);
    ctx.moveTo(0.48, -0.48);
    ctx.lineTo(-0.48, 0.48);
    return 'stroke';
  },
  chart(ctx) {
    ctx.beginPath();
    ctx.rect(-0.62, 0.15, 0.3, 0.5);
    ctx.rect(-0.15, -0.1, 0.3, 0.75);
    ctx.rect(0.32, -0.4, 0.3, 1.05);
    ctx.moveTo(-0.7, -0.15);
    ctx.lineTo(0.1, -0.62);
    ctx.lineTo(0.02, -0.75);
    ctx.lineTo(0.4, -0.78);
    ctx.lineTo(0.24, -0.45);
    ctx.lineTo(0.17, -0.55);
    ctx.lineTo(-0.62, -0.02);
    ctx.closePath();
    return 'fill';
  },
  target(ctx) {
    ctx.beginPath();
    ctx.arc(0, 0, 0.75, 0, Math.PI * 2);
    return 'fill';
  },
  heart(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, 0.7);
    ctx.bezierCurveTo(-0.9, 0.05, -0.75, -0.75, 0, -0.38);
    ctx.bezierCurveTo(0.75, -0.75, 0.9, 0.05, 0, 0.7);
    ctx.closePath();
    return 'fill';
  },
  dumbbell(ctx) {
    ctx.beginPath();
    ctx.rect(-0.5, -0.07, 1, 0.14);
    roundedPath(ctx, -0.78, -0.42, 0.22, 0.84, 0.06);
    roundedPath(ctx, -0.6, -0.3, 0.14, 0.6, 0.05);
    roundedPath(ctx, 0.56, -0.42, 0.22, 0.84, 0.06);
    roundedPath(ctx, 0.46, -0.3, 0.14, 0.6, 0.05);
    return 'fill-multi';
  },
  water(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -0.8);
    ctx.bezierCurveTo(0.25, -0.4, 0.6, -0.05, 0.6, 0.25);
    ctx.arc(0, 0.25, 0.6, 0, Math.PI, false);
    ctx.bezierCurveTo(-0.6, -0.05, -0.25, -0.4, 0, -0.8);
    ctx.closePath();
    return 'fill';
  },
  moon(ctx) {
    ctx.beginPath();
    ctx.arc(0, 0, 0.7, Math.PI * 0.35, Math.PI * 1.65, false);
    ctx.arc(0.32, -0.12, 0.55, Math.PI * 1.45, Math.PI * 0.62, true);
    ctx.closePath();
    return 'fill';
  },
  question: 'text:?',
  rocket(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -0.85);
    ctx.bezierCurveTo(0.35, -0.55, 0.32, 0.1, 0.22, 0.42);
    ctx.lineTo(-0.22, 0.42);
    ctx.bezierCurveTo(-0.32, 0.1, -0.35, -0.55, 0, -0.85);
    ctx.closePath();
    ctx.moveTo(-0.24, 0.05);
    ctx.lineTo(-0.52, 0.48);
    ctx.lineTo(-0.2, 0.38);
    ctx.closePath();
    ctx.moveTo(0.24, 0.05);
    ctx.lineTo(0.52, 0.48);
    ctx.lineTo(0.2, 0.38);
    ctx.closePath();
    ctx.moveTo(-0.12, 0.48);
    ctx.lineTo(0.12, 0.48);
    ctx.lineTo(0, 0.8);
    ctx.closePath();
    return 'fill';
  },
  eye(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.85, 0);
    ctx.quadraticCurveTo(0, -0.75, 0.85, 0);
    ctx.quadraticCurveTo(0, 0.75, -0.85, 0);
    ctx.closePath();
    return 'fill';
  },
  phone(ctx) {
    ctx.beginPath();
    roundedPath(ctx, -0.42, -0.8, 0.84, 1.6, 0.16);
    return 'fill';
  },
  camera(ctx) {
    ctx.beginPath();
    roundedPath(ctx, -0.78, -0.42, 1.56, 1.02, 0.16);
    ctx.moveTo(-0.3, -0.42);
    ctx.lineTo(-0.2, -0.62);
    ctx.lineTo(0.2, -0.62);
    ctx.lineTo(0.3, -0.42);
    ctx.closePath();
    return 'fill';
  },
  book(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -0.45);
    ctx.quadraticCurveTo(-0.4, -0.7, -0.82, -0.55);
    ctx.lineTo(-0.82, 0.55);
    ctx.quadraticCurveTo(-0.4, 0.42, 0, 0.65);
    ctx.quadraticCurveTo(0.4, 0.42, 0.82, 0.55);
    ctx.lineTo(0.82, -0.55);
    ctx.quadraticCurveTo(0.4, -0.7, 0, -0.45);
    ctx.closePath();
    return 'fill';
  },
  people(ctx) {
    ctx.beginPath();
    ctx.arc(-0.32, -0.35, 0.22, 0, Math.PI * 2);
    ctx.moveTo(0.54, -0.35);
    ctx.arc(0.32, -0.35, 0.22, 0, Math.PI * 2);
    ctx.moveTo(-0.72, 0.6);
    ctx.quadraticCurveTo(-0.72, -0.05, -0.32, -0.05);
    ctx.quadraticCurveTo(0.08, -0.05, 0.08, 0.6);
    ctx.closePath();
    ctx.moveTo(-0.08, 0.6);
    ctx.quadraticCurveTo(-0.08, -0.05, 0.32, -0.05);
    ctx.quadraticCurveTo(0.72, -0.05, 0.72, 0.6);
    ctx.closePath();
    return 'fill-multi';
  },
  food(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.8, -0.05);
    ctx.lineTo(0.8, -0.05);
    ctx.arc(0, -0.05, 0.8, 0, Math.PI, false);
    ctx.closePath();
    ctx.rect(-0.35, 0.72, 0.7, 0.1);
    return 'fill';
  },
  star(ctx) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 0.34 : 0.82;
      ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r + 0.06);
    }
    ctx.closePath();
    return 'fill';
  },
  cube: 'cube',
  lock(ctx) {
    ctx.beginPath();
    roundedPath(ctx, -0.55, -0.1, 1.1, 0.88, 0.14);
    ctx.moveTo(-0.36, -0.1);
    ctx.lineTo(-0.36, -0.38);
    ctx.arc(0, -0.38, 0.36, Math.PI, 0, false);
    ctx.lineTo(0.36, -0.1);
    ctx.lineTo(0.22, -0.1);
    ctx.lineTo(0.22, -0.38);
    ctx.arc(0, -0.38, 0.22, 0, Math.PI, true);
    ctx.lineTo(-0.22, -0.1);
    ctx.closePath();
    return 'fill-multi';
  },
};

// Details drawn on top of the lit shape (a $ on the coin, hands on the clock...).
function details(ctx, id, ink) {
  ctx.save();
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (id === 'money') {
    ctx.font = `900 1px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('$', 0, 0.05);
  } else if (id === 'stop') {
    ctx.font = `900 0.42px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', 0, 0.03);
  } else if (id === 'clock') {
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -0.45);
    ctx.moveTo(0, 0);
    ctx.lineTo(0.32, 0.14);
    ctx.stroke();
  } else if (id === 'target') {
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    ctx.arc(0, 0, 0.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 0.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'eye') {
    ctx.beginPath();
    ctx.arc(0, 0, 0.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'phone') {
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    roundedPath(ctx, -0.32, -0.62, 0.64, 1.14, 0.06);
    ctx.fill();
  } else if (id === 'camera') {
    ctx.beginPath();
    ctx.arc(0, 0.08, 0.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'food') {
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    for (const x of [-0.3, 0, 0.3]) {
      ctx.moveTo(x, -0.25);
      ctx.quadraticCurveTo(x + 0.12, -0.45, x, -0.62);
    }
    ctx.stroke();
  } else if (id === 'book') {
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.moveTo(0, -0.42);
    ctx.lineTo(0, 0.6);
    ctx.stroke();
  } else if (id === 'rocket') {
    ctx.beginPath();
    ctx.arc(0, -0.3, 0.13, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'lock') {
    ctx.beginPath();
    ctx.arc(0, 0.28, 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// One icon drawn lit, with depth: a darker copy below for thickness, then the face with light
// from the top. ink: its colour.
function drawGlyph(ctx, id, ink) {
  const g = GLYPHS[id];
  const face = (dark) => {
    ctx.save();
    if (dark) ctx.translate(0.05, 0.08);
    const grad = ctx.createLinearGradient(0, -0.9, 0, 0.9);
    if (dark) {
      grad.addColorStop(0, shade(ink, -0.55));
      grad.addColorStop(1, shade(ink, -0.7));
    } else {
      grad.addColorStop(0, shade(ink, 0.55));
      grad.addColorStop(0.55, ink);
      grad.addColorStop(1, shade(ink, -0.25));
    }
    ctx.fillStyle = grad;
    ctx.strokeStyle = grad;
    if (g === 'cube') {
      const top = [[0, -0.75], [0.68, -0.38], [0, 0], [-0.68, -0.38]];
      const left = [[-0.68, -0.38], [0, 0], [0, 0.8], [-0.68, 0.42]];
      const right = [[0, 0], [0.68, -0.38], [0.68, 0.42], [0, 0.8]];
      const poly = (pts, fill) => {
        ctx.beginPath();
        pts.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      };
      if (dark) poly([[0, -0.75], [0.68, -0.38], [0.68, 0.42], [0, 0.8], [-0.68, 0.42], [-0.68, -0.38]], shade(ink, -0.7));
      else {
        poly(top, shade(ink, 0.6));
        poly(left, shade(ink, 0.1));
        poly(right, shade(ink, -0.25));
      }
    } else if (typeof g === 'string' && g.startsWith('text:')) {
      ctx.font = `900 1.7px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g.slice(5), 0, 0.08);
    } else {
      const how = g(ctx);
      if (how === 'stroke') {
        ctx.lineWidth = 0.3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      } else ctx.fill();
    }
    ctx.restore();
  };
  face(true);
  face(false);
  if (!(typeof g === 'string')) details(ctx, id, id === 'stop' || id === 'money' ? '#ffffff' : 'rgba(8,10,24,0.85)');
}

/**
 * Draws one icon pop-in: it = { icon, label, t, dur, y (fraction of H, optional) }.
 * The tile sits at chest height by default, clear of the face and the app buttons.
 */
export function drawIconTile(ctx, W, H, it, accent = '#7C8CFF', { y = 0.66 } = {}) {
  const icon = iconById(it.icon);
  if (!icon) return;
  const m = iconMotion(it.t ?? 10, it.dur ?? 1.6);
  if (m.alpha <= 0.001) return;
  const base = Math.min(W, H);
  const S = base * 0.28;
  const ink = icon.colour || accent;
  const cy = H * (it.y ?? y) + m.dy * H;
  ctx.save();
  ctx.globalAlpha *= m.alpha;
  ctx.translate(W / 2, cy);
  ctx.rotate(m.tilt);
  ctx.scale(m.scale, m.scale);
  // The glass tile: dark, see-through, lit from the top, a glow of your colour around it.
  ctx.shadowColor = rgba(accent, 0.75);
  ctx.shadowBlur = S * 0.35;
  rounded(ctx, -S / 2, -S / 2, S, S, S * 0.24);
  ctx.fillStyle = 'rgba(12,14,34,0.62)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  const glass = ctx.createLinearGradient(0, -S / 2, 0, S / 2);
  glass.addColorStop(0, 'rgba(255,255,255,0.22)');
  glass.addColorStop(0.5, 'rgba(255,255,255,0.05)');
  glass.addColorStop(1, 'rgba(255,255,255,0.02)');
  ctx.fillStyle = glass;
  ctx.fill();
  const rim = ctx.createLinearGradient(-S / 2, -S / 2, S / 2, S / 2);
  rim.addColorStop(0, rgba(accent, 0.95));
  rim.addColorStop(1, rgba(accent, 0.25));
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(1.5, S * 0.025);
  ctx.stroke();
  // The icon.
  ctx.save();
  ctx.scale(S * 0.34, S * 0.34);
  drawGlyph(ctx, icon.id, ink);
  ctx.restore();
  // The word under it.
  const label = String(it.label || '').trim();
  if (label) {
    const fs = Math.round(base * 0.042);
    ctx.font = `500 ${fs}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = fs * 0.4;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, 0, S / 2 + fs * 0.35);
  }
  ctx.restore();
}
