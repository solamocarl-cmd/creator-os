// Claude in the Reference Lab: an explanation of how a reference is edited, with every
// claim tied to evidence, and Editing DNA suggestions you accept or ignore.

import { h, toast } from '../ui.js';
import { get, saveDnaVersion, activeDna, alignedTranscript } from '../store.js';
import { frameUrl } from '../db.js';
import { formatSeconds } from '../time.js';
import { hasClaudeKey, interpretReference, parseDnaSuggestion } from '../ai-claude.js';
import { runJob } from '../jobs.js';

const SETTING_LABELS = {
  targetLengthSec: 'Target length (s)', pacing: 'Pacing', hookStrategy: 'Opening', hookSeconds: 'Hook length (s)',
  trimSilence: 'Trim pauses', punchIns: 'Punch-ins', brollEverySec: 'B-roll every (s)', brollLengthSec: 'B-roll length (s)',
  titleCard: 'Title card', musicBed: 'Music bed',
};
const show = (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : String(v));

export function settingsLink(text = 'Add your Anthropic API key in Settings') {
  return h('a', { href: '#settings' }, text);
}

// The "Explain with Claude" panel for a measured reference.
export async function referenceClaudePanel(ref, refA) {
  const panel = h('section', { class: 'panel', id: 'claude-ref' });
  const body = h('div');
  const has = await hasClaudeKey();
  const existing = await get('ai', `ref_${ref.id}`);
  const button = h('button', { class: `btn ${existing ? '' : 'btn-primary'}`, id: 'claude-interpret', disabled: !has }, existing ? 'Ask again' : 'Explain with Claude');
  button.onclick = async () => {
    button.disabled = true;
    body.replaceChildren(h('p', { class: 'muted small' }, 'Claude is reading the measurements and frames…'));
    try {
      const rec = await runJob({ station: 'scout', type: 'interpret', label: `Claude: ${ref.title}` }, async (u) => {
        u(10, 'Collecting evidence');
        const frames = [];
        for (const e of refA.evidence || []) {
          const f = await get('frames', e.frameId);
          if (f?.blob) frames.push({ id: f.id, sec: e.sec, label: e.label, blob: f.blob });
        }
        const words = await alignedTranscript(ref.id);
        u(30, 'Waiting for Claude');
        const r = await interpretReference(ref, refA, frames, words);
        return { summary: 'Explanation ready', result: r };
      });
      body.replaceChildren(await interpretationView(rec?.result || (await get('ai', `ref_${ref.id}`)), refA));
      button.textContent = 'Ask again';
    } catch (e) {
      body.replaceChildren(h('p', { class: 'error-text small' }, e.message));
    } finally {
      button.disabled = false;
    }
  };
  panel.append(
    h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, 'How this reference is edited'), button),
    ...(has ? [] : [h('p', { class: 'muted small' }, 'Claude can explain the editing choices behind these measurements, citing the frames and numbers above. ', settingsLink(), ' to turn this on.')]),
    body);
  if (existing) body.append(await interpretationView(existing, refA));
  return panel;
}

async function interpretationView(rec, refA) {
  const d = rec.data;
  const frameById = new Map((rec.frames || []).map((f) => [f.n, f]));
  // "frame 3" in a claim links to the thumbnail Claude saw.
  const evidenceChip = async (text) => {
    const m = /frame\s+(\d+)/i.exec(text);
    const f = m ? frameById.get(Number(m[1])) : null;
    const url = f ? await frameUrl(f.frameId) : null;
    return h('li', { class: 'evidence-chip' }, url ? h('img', { src: url, alt: '', width: 36, height: 64, loading: 'lazy' }) : null, h('span', null, text));
  };
  const claims = [];
  for (const c of d.claims || []) claims.push(h('li', null, h('p', null, c.statement), h('ul', { class: 'evidence-list' }, await Promise.all((c.evidence || []).map(evidenceChip)))));

  const dna = await activeDna();
  const suggestions = (d.dnaSuggestions || [])
    .map((s) => ({ ...s, parsed: parseDnaSuggestion(s) }))
    .filter((s) => s.parsed !== null && JSON.stringify(dna.prefs[s.setting]) !== JSON.stringify(s.parsed));
  const boxes = suggestions.map((s) => h('input', { type: 'checkbox', checked: true }));
  const dnaBlock = suggestions.length ? h('div', { class: 'callout-soft panel-inner' },
    h('h3', { class: 'chart-title' }, 'Suggested Editing DNA changes'),
    h('p', { class: 'muted small' }, 'Nothing changes until you save. Saving creates a new DNA version you can roll back.'),
    h('ul', { class: 'proposals' }, suggestions.map((s, i) => h('li', null,
      h('label', { class: 'check' }, boxes[i], ' ', h('strong', null, `${SETTING_LABELS[s.setting] || s.setting}: ${show(dna.prefs[s.setting])} → ${show(s.parsed)}`)),
      h('p', { class: 'muted small' }, s.why)))),
    h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', id: 'claude-dna-save', onclick: async () => {
      const change = {};
      suggestions.forEach((s, i) => {
        if (boxes[i].checked) change[s.setting] = s.parsed;
      });
      if (!Object.keys(change).length) return toast('Nothing selected.');
      const v = await saveDnaVersion({ ...dna.prefs, ...change }, `From Claude's reading of a reference (${Object.keys(change).map((k) => SETTING_LABELS[k] || k).join(', ')})`);
      toast(`Saved Editing DNA version ${v.version}`);
    } }, 'Save selected as new DNA version'))) : h('p', { class: 'muted small' }, 'Claude suggested no changes to your Editing DNA.');

  return h('div', { class: 'claude-read' },
    h('p', null, d.summary),
    h('dl', { class: 'facts' },
      h('dt', null, 'Hook'), h('dd', null, `${d.hook?.description || ''}${d.hook?.technique ? ` (${d.hook.technique})` : ''}`),
      h('dt', null, 'Pacing'), h('dd', null, d.pacing),
      h('dt', null, 'Look'), h('dd', null, d.visualStyle),
      h('dt', null, 'Text on screen'), h('dd', null, d.textOnScreen)),
    d.structure?.length ? h('ol', { class: 'structure' }, d.structure.map((s) => h('li', null, h('span', { class: 'mono small' }, `${formatSeconds(s.startSec)}–${formatSeconds(s.endSec)}`), ' ', h('strong', null, s.label), ` ${s.description}`))) : null,
    claims.length ? h('details', { class: 'evidence-wrap', open: true }, h('summary', null, `Claims and their evidence (${claims.length})`), h('ul', { class: 'claims' }, claims)) : null,
    dnaBlock,
    h('p', { class: 'muted small' }, `Written by ${rec.model} from ${refA.evidence?.length || 0} sampled frames and the measurements above. Frames are samples, so check claims against the video.`));
}
