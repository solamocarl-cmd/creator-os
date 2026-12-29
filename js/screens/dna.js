import { h, chip, field, select, toast, fmtDate, dialog } from '../ui.js';
import { activeDna, dnaVersions, saveDnaVersion, restoreDna, dnaProposals, getMeta, setMeta, all } from '../store.js';
import { DEFAULT_DNA } from '../blueprint.js';
import { aspectPicker } from './projects.js';

const LABELS = {
  targetLengthSec: 'Target length (s)',
  pacing: 'Pacing',
  hookStrategy: 'Opening',
  hookSeconds: 'Hook length (s)',
  trimSilence: 'Trim pauses',
  removeRetakes: 'Remove retakes',
  minSilenceSec: 'Shortest pause to trim (s)',
  punchIns: 'Punch-ins on jump cuts',
  punchInZoom: 'Punch-in zoom',
  brollEverySec: 'B-roll every (s)',
  brollLengthSec: 'B-roll length (s)',
  titleCard: 'Title card from brief',
  ctaText: 'Call to action',
  musicBed: 'Use my own music (from the library) when it fits',
  soundtrack: 'Soundtrack: music made for each video, in its mood',
  sfx: 'Sound effects on the title, cuts and call to action',
  musicVolume: 'Music volume',
  aspect: 'Default format',
};

function fmtVal(k, v) {
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (k === 'musicVolume') return `${Math.round(v * 100)}%`;
  if (k === 'punchInZoom') return `${Math.round((v - 1) * 100)}%`;
  if (v === '' || v === null || v === undefined) return '–';
  return String(v);
}

export function diffPrefs(a, b) {
  return Object.keys(LABELS).filter((k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])).map((k) => ({ key: k, label: LABELS[k], from: fmtVal(k, a?.[k]), to: fmtVal(k, b?.[k]) }));
}

export async function renderDna(view, { rerender }) {
  const dna = await activeDna();
  const p = { ...DEFAULT_DNA, ...dna.prefs }; // settings added later show their default
  const num = (k, attrs = {}) => h('input', { type: 'number', value: p[k], id: `dna-${k}`, step: 'any', ...attrs });
  const check = (k) => h('input', { type: 'checkbox', checked: !!p[k], id: `dna-${k}` });
  const c = {
    targetLengthSec: num('targetLengthSec', { min: 5, max: 600, step: 1 }),
    pacing: select([['fast', 'Fast (about 2.5 s shots)'], ['balanced', 'Balanced (about 4 s)'], ['slow', 'Slow (about 7 s)']], p.pacing, { id: 'dna-pacing' }),
    hookStrategy: select([['loudest', 'Start on the loudest moment'], ['start', 'Start from the beginning']], p.hookStrategy, { id: 'dna-hookStrategy' }),
    hookSeconds: num('hookSeconds', { min: 1, max: 10 }),
    trimSilence: check('trimSilence'),
    removeRetakes: check('removeRetakes'),
    minSilenceSec: num('minSilenceSec', { min: 0.3, max: 5 }),
    punchIns: check('punchIns'),
    brollEverySec: num('brollEverySec', { min: 0, max: 120, step: 1 }),
    brollLengthSec: num('brollLengthSec', { min: 0.5, max: 10 }),
    titleCard: check('titleCard'),
    icons: check('icons'),
    bigWords: check('bigWords'),
    ctaText: h('input', { type: 'text', value: p.ctaText, id: 'dna-ctaText', placeholder: 'e.g. Follow for part 2' }),
    musicBed: check('musicBed'),
    soundtrack: check('soundtrack'),
    sfx: check('sfx'),
    musicVolume: h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: p.musicVolume, id: 'dna-musicVolume' }),
    aspect: aspectPicker(p.aspect, { id: 'dna-aspect' }),
  };
  const reason = h('input', { type: 'text', id: 'dna-reason', placeholder: 'Why are you changing it? e.g. Faster cuts for Shorts' });
  const proposalsEl = h('div');
  const historyEl = h('div');

  const read = () => ({
    ...p,
    targetLengthSec: clamp(Number(c.targetLengthSec.value), 5, 600, p.targetLengthSec),
    pacing: c.pacing.value,
    hookStrategy: c.hookStrategy.value,
    hookSeconds: clamp(Number(c.hookSeconds.value), 1, 10, p.hookSeconds),
    trimSilence: c.trimSilence.checked,
    removeRetakes: c.removeRetakes.checked,
    minSilenceSec: clamp(Number(c.minSilenceSec.value), 0.3, 5, p.minSilenceSec),
    punchIns: c.punchIns.checked,
    brollEverySec: clamp(Number(c.brollEverySec.value), 0, 120, p.brollEverySec),
    brollLengthSec: clamp(Number(c.brollLengthSec.value), 0.5, 10, p.brollLengthSec),
    titleCard: c.titleCard.checked,
    icons: c.icons.checked,
    bigWords: c.bigWords.checked,
    ctaText: c.ctaText.value.trim(),
    musicBed: c.musicBed.checked,
    soundtrack: c.soundtrack.checked,
    sfx: c.sfx.checked,
    musicVolume: Number(c.musicVolume.value),
    aspect: c.aspect.value || p.aspect,
  });

  view.append(
    h('header', { class: 'page-head' },
      h('div', null, h('p', { class: 'eyebrow' }, 'Your style'), h('h1', null, 'Editing DNA')),
      h('p', { class: 'muted page-sub' }, `Version ${dna.version}, saved ${fmtDate(dna.createdAt)}. These are explicit settings: they always beat anything measured from a reference unless you choose to follow the reference for a project.`)),
    proposalsEl,
    h('section', { class: 'panel' },
      h('h2', { class: 'panel-title' }, 'Pacing and structure'),
      h('div', { class: 'form' },
        h('div', { class: 'row-2' }, field(LABELS.targetLengthSec, c.targetLengthSec), field(LABELS.pacing, c.pacing)),
        h('div', { class: 'row-2' }, field(LABELS.hookStrategy, c.hookStrategy, 'The loudest moment is measured from the audio.'), field(LABELS.hookSeconds, c.hookSeconds)),
        h('div', { class: 'row-2' }, h('label', { class: 'check' }, c.trimSilence, ` ${LABELS.trimSilence}`), field(LABELS.minSilenceSec, c.minSilenceSec)),
        h('label', { class: 'check' }, c.removeRetakes, ' Remove retakes: when you restart or repeat a line, keep only the last take (needs a transcript)'),
        h('label', { class: 'check' }, c.punchIns, ' Punch in on alternate shots to hide jump cuts'))),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel-title' }, 'B-roll, text and sound'),
      h('div', { class: 'form' },
        h('div', { class: 'row-2' }, field(LABELS.brollEverySec, c.brollEverySec, '0 turns B-roll suggestions off.'), field(LABELS.brollLengthSec, c.brollLengthSec)),
        h('label', { class: 'check' }, c.titleCard, ' Put the first line of the brief on screen as a title card'),
        h('label', { class: 'check' }, c.icons, ' Icons: a glass icon tile pops in on a word with a picture (idea, protein, sleep, money…)'),
        h('label', { class: 'check' }, c.bigWords, ' Big words: the strongest phrases in two big lines, the strong word in your colour'),
        field(LABELS.ctaText, c.ctaText, 'Shown over the last 2 seconds. Leave empty for none.'),
        h('div', { class: 'row-2' }, h('label', { class: 'check' }, c.soundtrack, ` ${LABELS.soundtrack}`), h('label', { class: 'check' }, c.sfx, ` ${LABELS.sfx}`)),
        h('div', { class: 'row-2' }, h('label', { class: 'check' }, c.musicBed, ` ${LABELS.musicBed}`), field(LABELS.musicVolume, c.musicVolume)),
        field(LABELS.aspect, c.aspect, 'Used for new projects.'))),
    h('section', { class: 'panel' },
      h('div', { class: 'form' }, field('Reason for this version', reason)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-primary', id: 'dna-save', onclick: async () => {
          const next = read();
          const changes = diffPrefs(p, next);
          if (!changes.length) {
            toast('Nothing changed.');
            return;
          }
          const v = await saveDnaVersion(next, reason.value.trim() || changes.map((x) => x.label).join(', '));
          toast(`Saved version ${v.version}`);
          rerender();
        } }, 'Save as new version'),
        h('button', { class: 'btn', onclick: async () => {
          const changes = diffPrefs(p, DEFAULT_DNA);
          if (!changes.length) return toast('Already using the defaults.');
          const v = await saveDnaVersion({ ...DEFAULT_DNA }, 'Reset to defaults');
          toast(`Saved version ${v.version} with default settings`);
          rerender();
        } }, 'Reset to defaults'))),
    historyEl,
  );

  // Proposals from feedback
  const dismissed = await getMeta('dismissedProposals', []);
  const feedback = (await all('feedback')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 80);
  const proposals = dnaProposals(feedback, p, dismissed);
  if (proposals.length) {
    proposalsEl.append(h('section', { class: 'panel callout' },
      h('h2', { class: 'panel-title' }, 'Suggested from your review decisions'),
      h('p', { class: 'muted small' }, 'Nothing changes until you accept.'),
      h('ul', { class: 'proposals' }, proposals.map((pr) => h('li', null,
        h('div', null, h('strong', null, pr.title), h('p', { class: 'muted small' }, pr.why)),
        h('div', { class: 'actions' },
          h('button', { class: 'btn btn-small btn-primary', onclick: async () => {
            const v = await saveDnaVersion({ ...p, ...pr.change }, `Accepted suggestion: ${pr.title}`);
            toast(`Saved version ${v.version}`);
            rerender();
          } }, 'Accept as new version'),
          h('button', { class: 'btn btn-small', onclick: async () => {
            await setMeta('dismissedProposals', [...dismissed, pr.id]);
            rerender();
          } }, 'Dismiss')))))));
  }

  // History
  const versions = await dnaVersions();
  historyEl.append(h('section', { class: 'panel' },
    h('h2', { class: 'panel-title' }, 'History'),
    h('ol', { class: 'history' }, versions.map((v, i) => {
      const prev = versions[i + 1];
      const changes = prev ? diffPrefs(prev.prefs, v.prefs) : [];
      return h('li', null,
        h('div', { class: 'panel-head' },
          h('span', null, h('strong', { class: 'mono' }, `v${v.version}`), ` ${v.reason}`, h('span', { class: 'muted small' }, ` · ${fmtDate(v.createdAt)}`)),
          v.active ? chip('Active', 'done') : h('button', { class: 'btn btn-small', onclick: async () => {
            const diff = diffPrefs(p, v.prefs);
            const ok = await dialog({
              title: `Restore version ${v.version}?`,
              body: h('div', null, h('p', null, 'This saves a new version with these settings. History is kept.'), diff.length ? h('ul', { class: 'diff' }, diff.map((d) => h('li', null, `${d.label}: ${d.from} → ${d.to}`))) : h('p', { class: 'muted' }, 'Same settings as now.')),
              buttons: [{ label: 'Cancel', value: false }, { label: 'Restore', kind: 'primary', value: true }],
            });
            if (!ok) return;
            const nv = await restoreDna(v.id);
            toast(`Saved version ${nv.version}`);
            rerender();
          } }, 'Restore')),
        changes.length ? h('ul', { class: 'diff' }, changes.map((d) => h('li', { class: 'small' }, `${d.label}: ${d.from} → ${d.to}`))) : null);
    }))));
}

function clamp(n, lo, hi, fallback) {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}
