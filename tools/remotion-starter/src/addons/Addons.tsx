// Add-on animations for Creator OS: transparent stickers drawn in Remotion (SVG, 30 fps).
// tools/build-addons.mjs renders each one to PNG frames and packs them into WebP sheets that
// the app draws frame by frame (preview, phone render and FFmpeg worker alike).
//
// They follow the app's accent colour. Each is rendered three times (prop `layer`):
//   under   everything below the accent-coloured parts (outlines, shadows, dark pills…)
//   accent  only the accent-coloured parts, in white: the app paints them in the accent
//   over    what sits on top of them (text, highlights, outlines over the colour)
// and the app stacks under, accent (tinted), over. `layer: 'all'` draws everything in the
// default yellow, for the Studio.
//
// Rules for every animation: nothing touches the edge of its canvas (the sheet is a sprite),
// it is the same on every render (no Math.random, only Remotion's random(seed)), and when it
// loops (addons.json: loopFrom) the frame after the last one is the loopFrom frame again.
import React, {createContext, useContext} from 'react';
import {AbsoluteFill, Easing, interpolate, random, spring, useCurrentFrame, useVideoConfig} from 'remotion';

const FONT = "'Inter Display', 'Inter', 'DejaVu Sans', sans-serif";
const INK = '#111114';
const GREEN = '#22C55E';
const RED = '#EF4444';
const ACCENT = '#FFD21F'; // the app's default accent, used when everything is drawn together
const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const TAU = Math.PI * 2;

export type Layer = 'all' | 'under' | 'accent' | 'over';
const LayerContext = createContext<Layer>('all');

// Parts in the accent colour. children(colour) draws them; `shadow` gives them a drop shadow
// (drawn in the under layer, so it stays dark whatever the accent), `glow` a soft halo of
// their own colour.
const Acc: React.FC<{shadow?: boolean; glow?: boolean; children: (c: string) => React.ReactNode}> = ({shadow, glow, children}) => {
  const layer = useContext(LayerContext);
  if (layer === 'over') return null;
  if (layer === 'under') return shadow ? <g filter="url(#shadowOnly)">{children('#000')}</g> : null;
  const c = layer === 'accent' ? '#FFFFFF' : ACCENT;
  const f = glow ? 'url(#glow)' : layer === 'all' && shadow ? 'url(#shadow)' : undefined;
  return <g filter={f}>{children(c)}</g>;
};
// Parts that don't change colour, below the accent ones or over them.
const Under: React.FC<{children: React.ReactNode}> = ({children}) => {
  const layer = useContext(LayerContext);
  return layer === 'all' || layer === 'under' ? <>{children}</> : null;
};
const Over: React.FC<{children: React.ReactNode}> = ({children}) => {
  const layer = useContext(LayerContext);
  return layer === 'all' || layer === 'over' ? <>{children}</> : null;
};

const useT = () => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  return {frame, fps, w: width, h: height};
};
// A springy pop from 0 to 1 that has settled after `dur` frames.
const pop = (frame: number, fps: number, dur = 12, delay = 0) =>
  spring({frame: frame - delay, fps, durationInFrames: dur, config: {damping: 10, stiffness: 170, mass: 0.7}});
const ease = (frame: number, a: number, b: number) => interpolate(frame, [a, b], [0, 1], {...CLAMP, easing: Easing.out(Easing.cubic)});

const Canvas: React.FC<{children: React.ReactNode}> = ({children}) => {
  const {w, h} = useT();
  return (
    <AbsoluteFill>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="5" stdDeviation="7" floodColor="#000" floodOpacity="0.38" />
          </filter>
          {/* The same shadow without the shape that casts it. */}
          <filter id="shadowOnly" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur in="SourceAlpha" stdDeviation="7" />
            <feOffset dy="5" result="o" />
            <feFlood floodColor="#000" floodOpacity="0.38" />
            <feComposite in2="o" operator="in" />
          </filter>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.35" stopColor="#000" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity="0.22" />
          </linearGradient>
        </defs>
        {children}
      </svg>
    </AbsoluteFill>
  );
};

const scaleAt = (x: number, y: number, s: number, rot = 0) => `translate(${x} ${y}) rotate(${rot}) scale(${s}) translate(${-x} ${-y})`;
// White text with a dark outline: readable on any accent.
const outlined = {fill: '#fff', stroke: INK, paintOrder: 'stroke', strokeLinejoin: 'round'} as const;

// ---- Follow tap ---------------------------------------------------------------------------
export const Follow: React.FC = () => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 12);
  const tapped = frame >= 30;
  const squish = interpolate(frame, [26, 29, 33, 38], [1, 0.9, 1.05, 1], CLAMP);
  const move = interpolate(frame, [8, 26], [0, 1], {...CLAMP, easing: Easing.inOut(Easing.cubic)});
  const cx = 560 - 150 * move;
  const cy = 206 - 86 * move;
  const press = interpolate(frame, [26, 29, 33], [1, 0.8, 1], CLAMP);
  const cursorAlpha = interpolate(frame, [8, 12, 44, 52], [0, 1, 1, 0], CLAMP);
  const ripple = interpolate(frame, [29, 45], [0, 1], CLAMP);
  return (
    <Canvas>
      <g transform={scaleAt(300, 110, s * squish)}>
        {tapped ? (
          <Under>
            <rect x={90} y={58} width={420} height={104} rx={52} fill="#26262C" stroke="#fff" strokeOpacity={0.35} strokeWidth={4} filter="url(#shadow)" />
            <path d="M136 111 l16 16 l30 -32" stroke="#fff" strokeWidth={11} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <text x={202} y={127} fill="#fff" fontFamily={FONT} fontWeight={900} fontSize={46}>Following</text>
          </Under>
        ) : (
          <>
            <Acc shadow>{(c) => <rect x={90} y={58} width={420} height={104} rx={52} fill={c} />}</Acc>
            <Over>
              <path d="M178 110 h40 M198 90 v40" stroke={INK} strokeWidth={19} strokeLinecap="round" />
              <path d="M178 110 h40 M198 90 v40" stroke="#fff" strokeWidth={11} strokeLinecap="round" />
              <text x={238} y={128} {...outlined} strokeWidth={8} fontFamily={FONT} fontWeight={900} fontSize={50}>Follow</text>
            </Over>
          </>
        )}
      </g>
      <Over>
        {ripple > 0 && ripple < 1 ? <circle cx={410} cy={120} r={18 + 74 * ripple} fill="none" stroke="#fff" strokeWidth={9 * (1 - ripple)} opacity={1 - ripple} /> : null}
        <g opacity={cursorAlpha} transform={`translate(${cx} ${cy}) scale(${1.8 * press})`} filter="url(#shadow)">
          <path d="M0 0 L0 34 L8 26 L14 40 L21 37 L15 23 L26 23 Z" fill="#fff" stroke={INK} strokeWidth={2.5} strokeLinejoin="round" />
        </g>
      </Over>
    </Canvas>
  );
};

// ---- Like heart ---------------------------------------------------------------------------
const HEART = 'M0 41 C-30 19 -46 3 -46 -17 C-46 -31 -35 -41 -22 -41 C-12 -41 -4 -35 0 -27 C4 -35 12 -41 22 -41 C35 -41 46 -31 46 -17 C46 3 30 19 0 41 Z';
const beat = (p: number) => 1 + 0.08 * (Math.exp(-(((p - 0.14) / 0.06) ** 2)) + 0.6 * Math.exp(-(((p - 0.36) / 0.06) ** 2)));

export const Like: React.FC = () => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 14) * (frame >= 30 ? beat((frame - 30) / 30) : 1);
  const ring = interpolate(frame, [3, 16], [0, 1], CLAMP);
  const parts = interpolate(frame, [5, 19], [0, 1], {...CLAMP, easing: Easing.out(Easing.quad)});
  return (
    <Canvas>
      {ring > 0 && ring < 1 ? <Acc>{(c) => <circle cx={200} cy={205} r={80 + 95 * ring} fill="none" stroke={c} strokeWidth={26 * (1 - ring)} opacity={1 - ring * 0.6} />}</Acc> : null}
      {parts > 0 && parts < 1
        ? Array.from({length: 8}, (_, i) => {
            const a = (i / 8) * TAU + Math.PI / 8;
            const d = 115 + 65 * parts;
            const dot = (c: string) => <circle key={i} cx={200 + Math.cos(a) * d} cy={205 + Math.sin(a) * d} r={12 * (1 - parts)} fill={c} />;
            return i % 2 ? <Under key={i}>{dot('#fff')}</Under> : <Acc key={i}>{dot}</Acc>;
          })
        : null}
      {[[-80, 0.5, 8], [62, 0.44, 11], [-22, 0.38, 14], [96, 0.34, 10]].map(([dx, sc, d], i) => {
        const p = interpolate(frame, [d, d + 18], [0, 1], CLAMP);
        if (p <= 0 || p >= 1) return null;
        const x = 200 + dx + Math.sin(p * 5 + i) * 14;
        const y = 175 - 140 * p;
        return <Acc key={i}>{(c) => <path d={HEART} transform={`translate(${x} ${y}) scale(${sc * (0.6 + p)})`} fill={c} opacity={1 - p} />}</Acc>;
      })}
      <g transform={`translate(200 205) scale(${2.45 * s})`}>
        <Acc shadow>{(c) => <path d={HEART} fill={c} />}</Acc>
        <Over>
          <path d={HEART} fill="url(#shade)" />
          <path d={HEART} fill="none" stroke="#fff" strokeWidth={3.5} strokeLinejoin="round" />
          <ellipse cx={-22} cy={-22} rx={10} ry={6} transform="rotate(-35 -22 -22)" fill="#fff" opacity={0.6} />
        </Over>
      </g>
    </Canvas>
  );
};

// ---- Arrow --------------------------------------------------------------------------------
export const Arrow: React.FC = () => {
  const {frame} = useT();
  const draw = ease(frame, 0, 11);
  const head = ease(frame, 9, 14);
  const d = frame >= 15 ? 10 * Math.sin((TAU * (frame - 15)) / 30) : 0;
  const line = 'M290 50 C 300 150, 170 200, 92 278';
  const tip = 'M138 266 L92 278 L104 232';
  const stroke = (c: string, w: number) => (
    <>
      <path d={line} stroke={c} strokeWidth={w} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - draw} />
      {head > 0 ? <path d={tip} stroke={c} strokeWidth={w} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - head} /> : null}
    </>
  );
  return (
    <Canvas>
      <g transform={`translate(${-d * 0.707} ${d * 0.707})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <Under><g filter="url(#shadow)">{stroke(INK, 28)}</g></Under>
        <Acc>{(c) => stroke(c, 16)}</Acc>
      </g>
    </Canvas>
  );
};

// ---- Circle it ----------------------------------------------------------------------------
const circlePath = (() => {
  const pts: string[] = [];
  const n = 90;
  for (let i = 0; i <= n; i++) {
    const p = i / n;
    const a = -1.1 - p * (TAU + 0.75);
    const wob = 1 + 0.035 * Math.sin(a * 3 + 0.6);
    const rx = 215 * wob * (1 - 0.05 * p);
    const ry = 136 * wob * (1 - 0.07 * p);
    pts.push(`${i ? 'L' : 'M'}${(260 + Math.cos(a) * rx).toFixed(1)} ${(180 + Math.sin(a) * ry).toFixed(1)}`);
  }
  return pts.join(' ');
})();

export const Circle: React.FC = () => {
  const {frame} = useT();
  const draw = interpolate(frame, [0, 16], [0, 1], {...CLAMP, easing: Easing.inOut(Easing.quad)});
  return (
    <Canvas>
      <Acc shadow>{(c) => <path d={circlePath} fill="none" stroke={c} strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - draw} />}</Acc>
    </Canvas>
  );
};

// ---- Confetti -----------------------------------------------------------------------------
const CONFETTI = ['#FF3B5C', '#4DA3FF', '#2EE6A6', '#FFFFFF', '#FF7A1A', '#B57BFF'];
export const Confetti: React.FC = () => {
  const {frame, fps, w, h} = useT();
  const t = frame / fps;
  const k = w / 480;
  const fade = interpolate(frame, [34, 47], [1, 0], CLAMP);
  return (
    <Canvas>
      <g opacity={fade}>
        {Array.from({length: 96}, (_, i) => {
          const ang = -Math.PI / 2 + (random(`a${i}`) - 0.5) * 2.3;
          const v = (110 + random(`v${i}`) ** 0.7 * 520) * k;
          const drag = 2.6;
          const travel = (v * (1 - Math.exp(-drag * t))) / drag;
          const x = w / 2 + Math.cos(ang) * travel + Math.sin(t * 4 + i) * 6 * k;
          const y = h * 0.62 + Math.sin(ang) * travel + 0.5 * 180 * k * t * t;
          const rot = random(`r${i}`) * 360 + t * (200 + random(`s${i}`) * 500) * (i % 2 ? 1 : -1);
          const flip = Math.cos(t * (6 + random(`f${i}`) * 8) + i);
          const grow = Math.min(1, frame / 3);
          const piece = (c: string) => (i % 4 === 0 ? (
            <circle key={i} cx={x} cy={y} r={5.5 * k * grow} fill={c} />
          ) : (
            <rect key={i} x={-8 * k} y={-4.5 * k} width={16 * k} height={9 * k} rx={1.5} fill={c} transform={`translate(${x} ${y}) rotate(${rot}) scale(${grow} ${flip * grow})`} />
          ));
          // A third of the pieces in the accent colour.
          return i % 3 === 0 ? <Acc key={i}>{piece}</Acc> : <Under key={i}>{piece(CONFETTI[i % CONFETTI.length])}</Under>;
        })}
      </g>
    </Canvas>
  );
};

// ---- Sparkles -----------------------------------------------------------------------------
const STAR = 'M0 -60 C6 -12 12 -6 60 0 C12 6 6 12 0 60 C-6 12 -12 6 -60 0 C-12 -6 -6 -12 0 -60 Z';
export const Sparkle: React.FC = () => {
  const {frame} = useT();
  const p = frame / 30;
  const stars: [number, number, number, number, boolean][] = [
    [180, 172, 1.25, 0, false],
    [78, 92, 0.6, 0.3, true],
    [292, 84, 0.7, 0.55, false],
    [276, 272, 0.55, 0.15, true],
    [88, 268, 0.5, 0.72, false],
  ];
  return (
    <Canvas>
      {stars.map(([x, y, size, ph, accent], i) => {
        const wave = Math.sin(TAU * (p + ph));
        const s = i === 0 ? 0.75 + 0.25 * wave : Math.max(0, wave) ** 1.3;
        if (s <= 0.01) return null;
        const at = `translate(${x} ${y}) rotate(${(i === 0 ? 8 : 20) * wave}) scale(${size * s})`;
        if (accent) return <Acc key={i} glow>{(c) => <path d={STAR} transform={at} fill={c} />}</Acc>;
        // White stars; the big one has an accent rim.
        return (
          <g key={i}>
            <Under><g filter="url(#glow)"><path d={STAR} transform={at} fill="#fff" /></g></Under>
            {i === 0 ? <Acc>{(c) => <path d={STAR} transform={at} fill="none" stroke={c} strokeWidth={3 / (size * s)} />}</Acc> : null}
          </g>
        );
      })}
    </Canvas>
  );
};

// ---- Tick and cross (green and red, whatever the accent: they mean right and wrong) -------
const Badge: React.FC<{color: string; children: (frame: number) => React.ReactNode; tilt?: (frame: number) => number}> = ({color, children, tilt}) => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 11);
  const ring = interpolate(frame, [8, 21], [0, 1], CLAMP);
  return (
    <Canvas>
      {ring > 0 && ring < 1 ? <Acc>{(c) => <circle cx={160} cy={160} r={110 + 40 * ring} fill="none" stroke={c} strokeWidth={14 * (1 - ring)} opacity={1 - ring} />}</Acc> : null}
      <Under>
        <g transform={scaleAt(160, 160, s, tilt ? tilt(frame) : 0)} filter="url(#shadow)">
          <circle cx={160} cy={160} r={104} fill={color} stroke="#fff" strokeWidth={8} />
          {children(frame)}
        </g>
      </Under>
    </Canvas>
  );
};

export const Check: React.FC = () => (
  <Badge color={GREEN}>
    {(frame) => <path d="M106 164 L144 200 L214 124" fill="none" stroke="#fff" strokeWidth={24} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - ease(frame, 6, 15)} />}
  </Badge>
);

export const Cross: React.FC = () => (
  <Badge color={RED} tilt={(f) => (f >= 15 ? 9 * Math.sin((f - 15) * 1.6) * Math.max(0, 1 - (f - 15) / 8) : 0)}>
    {(frame) => (
      <g fill="none" stroke="#fff" strokeWidth={24} strokeLinecap="round">
        <path d="M118 118 L202 202" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - ease(frame, 6, 11)} />
        <path d="M202 118 L118 202" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - ease(frame, 10, 15)} />
      </g>
    )}
  </Badge>
);

// ---- Link in bio --------------------------------------------------------------------------
export const LinkBio: React.FC = () => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 11);
  const arrowIn = ease(frame, 5, 11);
  const dy = frame >= 12 ? 13 * Math.sin((Math.PI * (frame - 12)) / 30) ** 2 : 0;
  const chevron = 'M264 160 L300 194 L336 160';
  return (
    <Canvas>
      <g transform={scaleAt(300, 76, s)}>
        <Under>
          <rect x={72} y={24} width={456} height={104} rx={52} fill={INK} fillOpacity={0.92} stroke="#fff" strokeOpacity={0.3} strokeWidth={4} filter="url(#shadow)" />
          <text x={190} y={93} fill="#fff" fontFamily={FONT} fontWeight={900} fontSize={48}>Link in bio</text>
        </Under>
        <Acc>{(c) => (
          <g transform="translate(140 76) rotate(-45)" fill="none" stroke={c} strokeWidth={9}>
            <rect x={-30} y={-13} width={34} height={26} rx={13} />
            <rect x={-4} y={-13} width={34} height={26} rx={13} />
          </g>
        )}</Acc>
      </g>
      <g transform={`translate(0 ${dy})`} opacity={arrowIn} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <Under><path d={chevron} stroke={INK} strokeWidth={26} filter="url(#shadow)" /></Under>
        <Acc>{(c) => <path d={chevron} stroke={c} strokeWidth={14} />}</Acc>
      </g>
    </Canvas>
  );
};

// ---- 3-2-1 --------------------------------------------------------------------------------
export const Countdown: React.FC = () => {
  const {frame, fps} = useT();
  const n = 3 - Math.floor(frame / 30);
  const k = frame % 30;
  const numScale = interpolate(k, [0, 7], [1.6, 1], {...CLAMP, easing: Easing.out(Easing.back(2))});
  const numAlpha = interpolate(k, [0, 3, 24, 29], [0, 1, 1, 0.15], CLAMP);
  const inS = pop(frame, fps, 10);
  const out = interpolate(frame, [84, 89], [1, 0], CLAMP);
  const left = 1 - frame / 89;
  return (
    <Canvas>
      <g transform={scaleAt(160, 160, inS)} opacity={out}>
        <Under>
          <circle cx={160} cy={160} r={118} fill={INK} fillOpacity={0.78} filter="url(#shadow)" />
          <text x={160} y={160} dy="0.35em" textAnchor="middle" fill="#fff" fontFamily={FONT} fontWeight={900} fontSize={170} opacity={numAlpha} transform={scaleAt(160, 160, numScale)}>{n}</text>
        </Under>
        <Acc>{(c) => <circle cx={160} cy={160} r={118} fill="none" stroke={c} strokeWidth={14} strokeLinecap="round" transform="rotate(-90 160 160)" pathLength={1} strokeDasharray={`${left} 1`} />}</Acc>
      </g>
    </Canvas>
  );
};

// ---- WOW! ---------------------------------------------------------------------------------
const burst = (() => {
  const pts: string[] = [];
  const n = 28;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const r = i % 2 ? 128 + random(`w${i}`) * 14 : 178 + random(`w${i}`) * 26;
    pts.push(`${(260 + Math.cos(a) * r * 1.12).toFixed(1)},${(200 + Math.sin(a) * r * 0.84).toFixed(1)}`);
  }
  return pts.join(' ');
})();

export const Wow: React.FC = () => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 12);
  const p = frame >= 12 ? (frame - 12) / 24 : 0;
  const rot = interpolate(s, [0, 1], [-30, -8], {extrapolateLeft: 'clamp'}) + 3 * Math.sin(TAU * p);
  const wob = 1 + 0.03 * Math.sin(TAU * 2 * p);
  return (
    <Canvas>
      <g transform={scaleAt(260, 200, s * wob, rot)}>
        <Acc shadow>{(c) => <polygon points={burst} fill={c} />}</Acc>
        <Over>
          <polygon points={burst} fill="none" stroke={INK} strokeWidth={10} strokeLinejoin="round" />
          <text x={260} y={200} dy="0.36em" textAnchor="middle" {...outlined} strokeWidth={12} fontFamily={FONT} fontWeight={900} fontSize={112}>WOW!</text>
        </Over>
      </g>
    </Canvas>
  );
};

// ---- NEW badge ----------------------------------------------------------------------------
const star16 = Array.from({length: 32}, (_, i) => {
  const a = (i / 32) * TAU;
  const r = i % 2 ? 104 : 124;
  return `${(150 + Math.cos(a) * r).toFixed(1)},${(150 + Math.sin(a) * r).toFixed(1)}`;
}).join(' ');

export const New: React.FC = () => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 9);
  const spin = frame >= 9 ? ((frame - 9) / 30) * 22.5 : 0;
  return (
    <Canvas>
      <g transform={scaleAt(150, 150, s)}>
        <Acc shadow>{(c) => <polygon points={star16} fill={c} transform={`rotate(${spin} 150 150)`} />}</Acc>
        <Over>
          <polygon points={star16} fill="none" stroke="#fff" strokeWidth={6} strokeLinejoin="round" transform={`rotate(${spin} 150 150)`} />
          <text x={150} y={150} dy="0.36em" textAnchor="middle" {...outlined} strokeWidth={9} fontFamily={FONT} fontWeight={900} fontSize={68} transform="rotate(-10 150 150)">NEW</text>
        </Over>
      </g>
    </Canvas>
  );
};

// ---- Comment bubble -----------------------------------------------------------------------
export const Comment: React.FC = () => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 10);
  return (
    <Canvas>
      <g transform={scaleAt(90, 230, s)}>
        <Under>
          <path d="M100 30 H300 A64 64 0 0 1 364 94 V136 A64 64 0 0 1 300 200 H150 L84 246 L98 196 A64 64 0 0 1 36 136 V94 A64 64 0 0 1 100 30 Z" fill="#fff" filter="url(#shadow)" />
        </Under>
        {[0, 1, 2].map((i) => {
          let dy = 0;
          if (frame >= 10) {
            const p = ((((frame - 10) / 30 - i * 0.15) % 1) + 1) % 1;
            dy = p < 0.4 ? -16 * Math.sin((Math.PI * p) / 0.4) : 0;
          }
          return <Acc key={i}>{(c) => <circle cx={140 + i * 60} cy={118 + dy} r={18} fill={c} opacity={dy < -3 ? 1 : 0.55} />}</Acc>;
        })}
      </g>
    </Canvas>
  );
};

// ---- Notification bell --------------------------------------------------------------------
const BELL = 'M160 62 C112 62 98 102 98 142 L98 186 L80 210 L240 210 L222 186 L222 142 C222 102 208 62 160 62 Z';
export const Bell: React.FC = () => {
  const {frame, fps} = useT();
  const s = pop(frame, fps, 9);
  const p = frame >= 9 ? (frame - 9) / 30 : 0;
  const rot = 18 * Math.sin(2 * TAU * p) * (1 - p);
  const waves = Math.abs(Math.sin(2 * TAU * p)) * (1 - p);
  return (
    <Canvas>
      <g transform={scaleAt(160, 160, s)}>
        <Acc>{(c) => (
          <g fill="none" stroke={c} strokeWidth={10} strokeLinecap="round" opacity={waves}>
            <path d="M62 112 Q48 140 62 168" />
            <path d="M40 96 Q18 140 40 184" />
            <path d="M258 112 Q272 140 258 168" />
            <path d="M280 96 Q302 140 280 184" />
          </g>
        )}</Acc>
        <g transform={`rotate(${rot} 160 58)`}>
          <Acc shadow>{(c) => (
            <g fill={c}>
              <circle cx={160 - rot * 0.5} cy={226} r={19} />
              <path d={BELL} />
              <circle cx={160} cy={54} r={13} />
            </g>
          )}</Acc>
          <Over>
            <g fill="none" stroke={INK} strokeWidth={8} strokeLinejoin="round">
              <circle cx={160 - rot * 0.5} cy={226} r={19} />
              <path d={BELL} strokeWidth={9} />
              <circle cx={160} cy={54} r={13} />
            </g>
            <path d={BELL} fill="url(#shade)" />
            <path d="M122 120 C124 100 134 90 146 86" stroke="#fff" strokeWidth={8} strokeLinecap="round" fill="none" opacity={0.7} />
          </Over>
        </g>
      </g>
    </Canvas>
  );
};

const COMPONENTS: Record<string, React.FC> = {
  follow: Follow, like: Like, arrow: Arrow, circle: Circle, confetti: Confetti, sparkle: Sparkle, check: Check,
  cross: Cross, linkbio: LinkBio, countdown: Countdown, wow: Wow, new: New, comment: Comment, bell: Bell,
};

// The compositions take { layer }: which layer to draw ('all' for everything).
export const ADDON_COMPONENTS: Record<string, React.FC<{layer?: Layer}>> = Object.fromEntries(
  Object.entries(COMPONENTS).map(([id, C]) => [id, ({layer = 'all'}: {layer?: Layer}) => (
    <LayerContext.Provider value={layer}><C /></LayerContext.Provider>
  )]),
);
