// Isometric studio scene. Pure SVG built from code; colors come from CSS classes so the
// scene follows the theme. Each station is a button that opens its screen.

const NS = 'http://www.w3.org/2000/svg';
const TW = 32; // half tile width
const TH = 16; // half tile height

function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const k of kids.flat()) if (k) el.append(k);
  return el;
}

const iso = (x, y, z = 0) => [(x - y) * TW, (x + y) * TH - z];
const pts = (list) => list.map(([x, y, z]) => iso(x, y, z).map((n) => n.toFixed(1)).join(',')).join(' ');

function box(x, y, w, d, h, z0, cls) {
  return s('g', { class: cls },
    s('polygon', { class: 'face-l', points: pts([[x, y + d, z0], [x + w, y + d, z0], [x + w, y + d, z0 + h], [x, y + d, z0 + h]]) }),
    s('polygon', { class: 'face-r', points: pts([[x + w, y, z0], [x + w, y + d, z0], [x + w, y + d, z0 + h], [x + w, y, z0 + h]]) }),
    s('polygon', { class: 'face-t', points: pts([[x, y, z0 + h], [x + w, y, z0 + h], [x + w, y + d, z0 + h], [x, y + d, z0 + h]]) }),
  );
}

const LAYOUT = [
  { x: 0.6, y: 0.6 },
  { x: 3.1, y: 0.6 },
  { x: 5.6, y: 0.6 },
  { x: 0.6, y: 3.1 },
  { x: 3.1, y: 3.1 },
  { x: 5.6, y: 3.1 },
];

export function studioScene(stations, states, onOpen) {
  const cols = 8;
  const rows = 6;
  const svg = s('svg', { class: 'studio-svg', viewBox: '-205 -78 470 318', role: 'group', 'aria-label': 'Studio floor with six worker stations' });

  // Floor tiles (checker)
  const floor = s('g', { class: 'floor' });
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      floor.append(s('polygon', { class: (x + y) % 2 ? 'tile-a' : 'tile-b', points: pts([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]) }));
    }
  }
  // Floor edge thickness
  floor.append(s('polygon', { class: 'floor-edge-l', points: pts([[0, rows, 0], [cols, rows, 0], [cols, rows, -8], [0, rows, -8]]) }));
  floor.append(s('polygon', { class: 'floor-edge-r', points: pts([[cols, 0, 0], [cols, rows, 0], [cols, rows, -8], [cols, 0, -8]]) }));
  // Back walls
  floor.append(s('polygon', { class: 'wall-l', points: pts([[0, 0, 0], [0, rows, 0], [0, rows, 70], [0, 0, 70]]) }));
  floor.append(s('polygon', { class: 'wall-r', points: pts([[0, 0, 0], [cols, 0, 0], [cols, 0, 70], [0, 0, 70]]) }));
  // Wall details: a window strip and a "ON AIR" sign
  floor.append(s('polygon', { class: 'wall-window', points: pts([[1, 0, 30], [7, 0, 30], [7, 0, 55], [1, 0, 55]]) }));
  for (let i = 1; i < 7; i++) floor.append(s('line', { class: 'wall-mullion', x1: iso(i, 0, 30)[0], y1: iso(i, 0, 30)[1], x2: iso(i, 0, 55)[0], y2: iso(i, 0, 55)[1] }));
  floor.append(s('polygon', { class: 'wall-poster', points: pts([[0, 1.5, 28], [0, 3.5, 28], [0, 3.5, 56], [0, 1.5, 56]]) }));
  svg.append(floor);

  const order = stations.map((st, i) => ({ st, pos: LAYOUT[i], state: states[st.id] })).sort((a, b) => a.pos.x + a.pos.y - (b.pos.x + b.pos.y));
  for (const { st, pos, state } of order) {
    const { x, y } = pos;
    const g = s('g', {
      class: `station st-${st.id} is-${state.state}`,
      tabindex: 0,
      role: 'button',
      'aria-label': `${st.bot}, ${st.role}: ${state.text}`,
    });
    g.addEventListener('click', () => onOpen(st));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpen(st);
      }
    });
    // Rug marks the station footprint (focus/hover ring)
    g.append(s('polygon', { class: 'rug', points: pts([[x - 0.25, y - 0.25], [x + 1.75, y - 0.25], [x + 1.75, y + 1.95], [x - 0.25, y + 1.95]]) }));
    // Desk + monitor
    g.append(box(x, y, 1.5, 0.8, 14, 0, 'desk'));
    g.append(box(x + 0.25, y + 0.1, 1.0, 0.12, 22, 14, 'monitor'));
    const scr = pts([[x + 0.32, y + 0.22, 17], [x + 1.18, y + 0.22, 17], [x + 1.18, y + 0.22, 33], [x + 0.32, y + 0.22, 33]]);
    g.append(s('polygon', { class: 'screen', points: scr }));
    // Screen content: three bars that animate while working
    for (let i = 0; i < 3; i++) {
      const bx = x + 0.42 + i * 0.25;
      g.append(s('polygon', { class: `screen-bar b${i}`, points: pts([[bx, y + 0.22, 20], [bx + 0.16, y + 0.22, 20], [bx + 0.16, y + 0.22, 30 - i * 3], [bx, y + 0.22, 30 - i * 3]]) }));
    }
    // Bot sprite in front of the desk
    const [bx, by] = iso(x + 0.75, y + 1.35, 0);
    const bot = s('g', { class: 'bot', transform: `translate(${bx.toFixed(1)} ${by.toFixed(1)})` },
      s('ellipse', { class: 'bot-shadow', cx: 0, cy: 0, rx: 11, ry: 5 }),
      s('g', { class: 'bot-body' },
        s('rect', { class: 'bot-torso', x: -8, y: -20, width: 16, height: 14, rx: 3 }),
        s('rect', { class: 'bot-head', x: -10, y: -36, width: 20, height: 15, rx: 4 }),
        s('rect', { class: 'bot-visor', x: -7, y: -32, width: 14, height: 7, rx: 2 }),
        s('circle', { class: 'bot-eye', cx: -3, cy: -28.5, r: 1.6 }),
        s('circle', { class: 'bot-eye', cx: 3, cy: -28.5, r: 1.6 }),
        s('line', { class: 'bot-antenna', x1: 0, y1: -36, x2: 0, y2: -42 }),
        s('circle', { class: 'lamp', cx: 0, cy: -44, r: 3.2 }),
      ),
    );
    g.append(bot);
    // Name tag
    const [tx, ty] = iso(x + 0.75, y + 1.35, 0);
    g.append(s('text', { class: 'tag', x: tx.toFixed(1), y: (ty + 14).toFixed(1), 'text-anchor': 'middle' }, st.bot));
    svg.append(g);
  }
  return svg;
}
