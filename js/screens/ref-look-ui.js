// "What the app sees in it": the free, on-device reading of a reference video (ref-reader.js),
// shown as a checklist with proof, so you can tell what was copied and what wasn't. The
// reading is kept on the reference's analysis, so it is done once.
import { h } from '../ui.js';
import { get, put } from '../db.js';
import { grabFramesAt } from '../media.js';

export const LOOK_V = 2; // bump when the reader changes what it writes (2: the design)

const FEEL = { calm: 'Calm', warm: 'Warm', intense: 'Intense', hype: 'High-energy' };
const FACE = { word: 'One word at a time, on a box', motivation: 'A word or two, big', bold: 'Bold, word by word', boxed: 'On a box', clean: 'Clean, plain', stack: 'Stacked: small words over one big word' };
const PLACE = { top: 'at the top', upper: 'high up', middle: 'in the middle', lower: 'low (where the app puts them)', bottom: 'at the bottom' };

// In the rows a colour is a marker ({ swatch }); the panel draws it as a little square.
const swatch = (hex) => ({ swatch: hex });
const drawSwatch = (hex) => h('span', { class: 'look-swatch', style: `background:${hex}`, title: hex, 'aria-hidden': 'true' });

/** The checklist rows for a reading: [{ id, found, label, detail (text and { swatch }) }]. Pure. */
export function lookRows(spec) {
  const c = spec.captions || {};
  const g = spec.graphics || {};
  const cam = spec.camera || {};
  const tr = spec.transitions || {};
  const snd = spec.sound || {};
  const rows = [];
  rows.push({ id: 'captions', found: !!c.onScreen, label: 'Captions',
    detail: c.onScreen
      ? [`${FACE[c.style] || c.style}, ${PLACE[c.position] || c.position}, about ${c.words <= 2.4 ? 'a word or two' : `${Math.round(c.words)} words`} at a time. Letters `, swatch(c.ink), ` ${c.ink}`,
        c.highlight ? [', key words ', swatch(c.highlight), ` ${c.highlight}`] : ', no highlighted words',
        c.box ? [', on a box ', swatch(c.box)] : c.outline === 'thick' ? ', thick outline' : '',
        `. Size ${c.size > 1.05 ? `${Math.round((c.size - 1) * 100)}% bigger than` : c.size < 0.95 ? `${Math.round((1 - c.size) * 100)}% smaller than` : 'about the same as'} the app’s.`]
      : ['None found: no text stays in the same place through the video.'] });
  rows.push({ id: 'headline', found: !!spec.headline?.onScreen, label: 'Headline at the start', detail: [spec.headline?.onScreen ? 'Text near the top over the first seconds.' : 'None at the top at the start.'] });
  const counts = g.counts || {};
  rows.push({ id: 'graphics', found: g.amount && g.amount !== 'none', label: 'Graphics',
    detail: [g.amount && g.amount !== 'none' ? `${g.amount === 'heavy' ? 'Lots' : 'Some'}: ${counts.bigWords || 0} big-word moments, ${counts.popups || 0} pop-ups, ${counts.cards || 0} chapter cards${g.progressBar ? ', a progress bar' : ''}.` : 'None found besides the captions.'] });
  rows.push({ id: 'zooms', found: cam.zoomIns && cam.zoomIns !== 'none', label: 'Zoom-ins',
    detail: [cam.zoomIns && cam.zoomIns !== 'none' ? `${cam.zoomIns === 'often' ? 'Often' : 'Some'}${cam.zoom > 1 ? `, about ${Math.round((cam.zoom - 1) * 100)}% closer` : ''}${cam.slowPush ? ', with slow push-ins' : ''}.` : 'None: the cuts stay the same size.'] });
  rows.push({ id: 'transitions', found: !!tr.kind, label: 'Transitions',
    detail: [tr.kind ? `${tr.kind === 'flash' ? 'White flash' : 'Dip to black'} on ${Math.round((tr.share || 0) * 100)}% of the cuts.` : 'Straight cuts (no flash or dip to black).'] });
  const cut = spec.cutaways;
  if (cut) rows.push({ id: 'cutaways', found: cut.share >= 0.2, label: 'Cutaways (B-roll)',
    detail: [cut.share >= 0.2 ? `${cut.count} of ${cut.shots} shots are away from the speaker (film clips, B-roll). The app puts your own B-roll there, from the Footage library.` : `None: it stays on the main shot${cut.shots ? ` (${cut.shots} shots looked at)` : ''}.`] });
  const des = spec.design;
  if (des) {
    const bits = [
      des.accent ? `Its words and shapes are ${des.accent}` : '',
      des.pages >= 0.12 ? `full-screen pages cover ${Math.round(des.pages * 100)}% of it (${(des.pageColors || []).join(', ')})` : '',
      des.card >= 0.25 ? 'the video sits in a rounded card on black' : '',
    ].filter(Boolean);
    rows.push({ id: 'design', found: bits.length > 0, label: 'Design (colour, pages, frame)',
      detail: [bits.length ? `${bits.join('; ')}.` : 'Plain: no coloured words, no full-screen pages.', ...(des.accentHex ? [{ swatch: des.accentHex }] : [])] });
  }
  rows.push({ id: 'colour', found: true, label: 'Colour', detail: [`The closest of the app’s looks: ${spec.picture?.preset || 'natural'}.`] });
  rows.push({ id: 'music', found: snd.music && snd.music !== 'none', label: 'Music',
    detail: [snd.music && snd.music !== 'none' ? `A music bed under the voice: ${snd.music}${snd.bpm ? `, ${snd.bpm} bpm` : ''}. The app composes its own in that mood and tempo (not the same song).` : 'None heard (the sound drops away between words).'] });
  rows.push({ id: 'sfx', found: !!snd.soundEffects, label: 'Sound effects', detail: [snd.soundEffects ? 'Hits or whooshes on the cuts.' : 'None on the cuts.'] });
  rows.push({ id: 'feel', found: !!spec.emotion, label: 'Feel', detail: [`${FEEL[spec.emotion] || 'Calm'}, from its pace and its sound.`] });
  return rows;
}

/** A frame of the reference with the boxes where text was found drawn on it. */
async function proofFrame(ref, items) {
  const [j] = await grabFramesAt(ref, [items[0].sec], 360);
  if (!j?.blob) return null;
  const bmp = await createImageBitmap(j.blob);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext('2d');
  g.drawImage(bmp, 0, 0);
  // Sizes follow the frame, so the labels read the same on any video.
  const u = c.width / 360;
  for (const it of items) {
    const pad = 4 * u;
    const x = it.x0 * c.width - pad;
    const y = it.y0 * c.height - pad;
    const w = (it.x1 - it.x0) * c.width + pad * 2;
    const hh = (it.y1 - it.y0) * c.height + pad * 2;
    g.lineWidth = 3 * u;
    g.strokeStyle = it.kind === 'headline' ? '#3DDCFF' : '#FF3EC8';
    g.strokeRect(x, y, w, hh);
    const fs = Math.round(26 * u);
    g.font = `bold ${fs}px system-ui, sans-serif`;
    const label = it.kind === 'headline' ? 'Headline' : 'Captions';
    const tw = g.measureText(label).width + 12 * u;
    const lh = fs * 1.35;
    const lx = Math.max(0, Math.min(x, c.width - tw));
    const ly = y > lh + 2 ? y - lh - 2 * u : y + hh + 2 * u;
    g.fillStyle = g.strokeStyle;
    g.fillRect(lx, ly, tw, lh);
    g.fillStyle = '#0B0B1A';
    g.fillText(label, lx + 6 * u, ly + fs * 1.02);
  }
  c.className = 'look-proof-frame';
  c.setAttribute('role', 'img');
  c.setAttribute('aria-label', `Frame at ${items[0].sec.toFixed(1)} s with the text the app found boxed`);
  return h('figure', { class: 'look-proof' }, c, h('figcaption', { class: 'small muted' }, `At ${items[0].sec.toFixed(1)} s`));
}

/**
 * The panel. onLook(spec) is called when a reading is ready (saved or new), so the style match
 * and Copy this edit can use it.
 */
export function lookBlock(ref, refA, { onLook = () => {} } = {}) {
  const status = h('p', { class: 'small muted', id: 'ref-look-status', 'aria-live': 'polite' });
  const body = h('div', { id: 'ref-look-body' });
  const again = h('button', { type: 'button', class: 'btn btn-small', id: 'ref-look-again', hidden: true }, 'Read it again');
  const wrap = h('section', { class: 'ref-look', id: 'ref-look' },
    h('div', { class: 'panel-head' }, h('h3', { class: 'chart-title' }, 'What the app sees in it'), again),
    h('p', { class: 'small muted' }, 'Read on this device, free, with no AI: where its text is and its colours, its zooms, transitions, colour, music and sound. This is what Copy this edit and Copy a video you like copy. Pink boxes on the frames show where it found the captions; blue, the headline.'),
    status, body);

  async function paint(spec) {
    const rows = lookRows(spec);
    const found = rows.filter((r) => r.found && r.id !== 'colour' && r.id !== 'feel').length;
    body.replaceChildren(
      h('p', { class: 'small' }, h('strong', null, spec.summary || '')),
      h('ul', { class: 'look-rows' }, ...rows.map((r) => h('li', { class: `look-row ${r.found ? 'is-found' : 'is-missing'}`, dataset: { row: r.id } },
        h('span', { class: 'look-mark', 'aria-hidden': 'true' }, r.found ? '✓' : '–'),
        h('strong', null, r.label), ' ', h('span', { class: 'small muted' }, ...r.detail.flat(2).filter((x) => x !== '').map((x) => (x && typeof x === 'object' ? drawSwatch(x.swatch) : x)))))),
      ...(spec.cannotCopy?.length ? [h('p', { class: 'small muted', id: 'ref-look-cannot' }, `Seen but not in the app yet (film or add it yourself): ${spec.cannotCopy.join('; ')}.`)] : []));
    status.textContent = `Found ${found} of ${rows.length - 2} things to copy${spec.readAt ? `, read ${new Date(spec.readAt).toLocaleDateString()}` : ''}.`;
    again.hidden = false;
    onLook(spec);
    // Proof: frames with the text boxed (the reader's own boxes).
    const caps = (spec.captions?.proof || []).map((p) => ({ ...p, kind: 'captions' }));
    const head = (spec.headline?.proof || []).map((p) => ({ ...p, kind: 'headline' }));
    const frames = [];
    if (head.length) {
      const withCap = caps.find((p) => Math.abs(p.sec - head[0].sec) < 0.01);
      frames.push(withCap ? [head[0], withCap] : [head[0]]);
    }
    for (const p of caps) if (!frames.some((f) => f.some((x) => Math.abs(x.sec - p.sec) < 0.01))) frames.push([p]);
    if (!frames.length) return;
    const strip = h('div', { class: 'look-proofs', id: 'ref-look-proofs' });
    body.append(strip);
    for (const f of frames.slice(0, 4)) {
      const el = await proofFrame(ref, f).catch(() => null);
      if (el) strip.append(el);
    }
  }

  async function read() {
    again.disabled = true;
    body.replaceChildren();
    try {
      status.textContent = 'Reading how it looks and sounds…';
      const { readReferenceOnDevice } = await import('../ref-reader.js');
      const spec = await readReferenceOnDevice(ref, refA, { onStep: (m) => (status.textContent = m) });
      const saved = { ...spec, readAt: Date.now() };
      const cur = (await get('analyses', ref.id)) || refA;
      await put('analyses', { ...cur, look: saved, lookV: LOOK_V });
      refA.look = saved;
      refA.lookV = LOOK_V;
      await paint(saved);
    } catch (e) {
      status.textContent = `The app couldn’t read its look: ${e.message}. Only its pace is copied.`;
    } finally {
      again.disabled = false;
    }
  }
  again.addEventListener('click', read);

  if (refA.look && refA.lookV === LOOK_V) paint(refA.look);
  else read();
  return wrap;
}
