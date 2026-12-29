// Editor tools on the Timeline tab, next to the preview and the tracks:
// - Safe zones: TikTok, Reels or Shorts guides over the preview, and a check that nothing
//   (captions, cards, animations, your handle) sits under the app's buttons or description.
// - Mixer: Voice, B-roll sound and Music & effects levels up to 200%, mute and solo, and
//   music fades, each one step you can undo.
// - Revisions: mark a part of the timeline, say what to change, collect them, apply them all
//   in one step. The app does the common ones itself; Claude does the rest with your key.

import { h, toast, select } from '../ui.js';
import { PLATFORMS, zonesFor, checkSafeZones, describeHits, safeFix } from '../safe-zones.js';
import { parseRevision, revisionsInstruction } from '../revisions.js';
import { applyFix, findPauses, actionsToFixes, editSheet, reviewEdit, spokenWords } from '../review.js';
import { headlineOptions } from '../headlines.js';
import { voiceClean } from '../voice.js';
import { sentences } from '../words.js';
import { hasClaudeKey, reviewWithClaude, writeHeadlines } from '../ai-claude.js';
import { getTrack, editDuration } from '../timeline.js';
import { framesToSeconds, secondsToFrames, formatSeconds } from '../time.js';
import { lookFor } from '../look.js';
import { flagsOf, setFlags, setMusicFades, isMusic, FADE_CHOICES } from '../mix.js';
import { uid } from '../db.js';
import { voiceNoteMode, startVoiceNote, VOICE_LANGS } from '../voice-note.js';

const PLATFORM_KEY = 'creatorOs.safePlatform';
const GUIDES_KEY = 'creatorOs.safeGuides';

/**
 * ctx: { project, timeline() → tl, canvas, wrap (the element around the canvas),
 *   saveLook(patch, message) → Promise (one undoable step) }
 * Returns { el, refresh() }.
 */
export function safeZonesBar(ctx) {
  const platformSel = select(PLATFORMS, localStorage.getItem(PLATFORM_KEY) || 'tiktok', { id: 'safe-platform', 'aria-label': 'Platform for safe zones' });
  const show = h('input', { type: 'checkbox', id: 'safe-guides' });
  show.checked = localStorage.getItem(GUIDES_KEY) === '1';
  const status = h('span', { class: 'small safe-status', id: 'safe-status', 'aria-live': 'polite' });
  const fixBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'safe-fix', hidden: true });
  const guides = h('div', { class: 'safe-guides', 'aria-hidden': 'true' });
  ctx.wrap.classList.add('has-guides');
  ctx.wrap.append(guides);

  function place() {
    // Over the canvas exactly, wherever the layout puts it.
    const c = ctx.canvas;
    guides.style.left = `${c.offsetLeft}px`;
    guides.style.top = `${c.offsetTop}px`;
    guides.style.width = `${c.offsetWidth}px`;
    guides.style.height = `${c.offsetHeight}px`;
  }
  function paintGuides() {
    const vertical = (ctx.project.aspect || '9:16') === '9:16';
    guides.hidden = !show.checked || !vertical;
    guides.replaceChildren(...zonesFor(platformSel.value).map((z) => h('div', {
      class: `safe-zone zone-${z.id}`,
      style: { left: `${z.x * 100}%`, top: `${z.y * 100}%`, width: `${z.w * 100}%`, height: `${z.h * 100}%` },
    }, h('span', null, z.label))));
    place();
  }
  let last = null;
  function refresh() {
    const vertical = (ctx.project.aspect || '9:16') === '9:16';
    if (!vertical) {
      status.textContent = 'Safe zones are for 9:16 videos.';
      fixBtn.hidden = true;
      return;
    }
    const label = PLATFORMS.find(([id]) => id === platformSel.value)[1];
    const tl = ctx.timeline();
    const look = lookFor(ctx.project, tl, ctx.project.look);
    last = checkSafeZones({ timeline: tl, project: ctx.project, platform: platformSel.value, look });
    status.textContent = describeHits(last.hits, label);
    status.classList.toggle('bad', last.hits.length > 0);
    const fix = safeFix(last.hits, ctx.project.look);
    fixBtn.hidden = !fix;
    if (fix) {
      fixBtn.textContent = fix.label;
      fixBtn.onclick = async () => {
        await ctx.saveLook(fix.patch, `${fix.label}, clear of ${label}'s buttons. Undo takes it back.`);
        refresh();
      };
    }
  }
  platformSel.addEventListener('change', () => {
    localStorage.setItem(PLATFORM_KEY, platformSel.value);
    paintGuides();
    refresh();
  });
  show.addEventListener('change', () => {
    localStorage.setItem(GUIDES_KEY, show.checked ? '1' : '0');
    paintGuides();
  });
  new ResizeObserver(place).observe(ctx.canvas);
  paintGuides();
  const el = h('div', { class: 'safe-row' },
    h('label', { class: 'small', for: 'safe-platform' }, 'Safe zones'), platformSel,
    h('label', { class: 'check small' }, show, ' Show guides'), fixBtn, status);
  return { el, refresh: () => {
    try {
      refresh();
    } catch (e) {
      status.textContent = '';
      console.warn('safe zones', e);
    }
  }, paintGuides };
}

// ---- Mixer ------------------------------------------------------------------------------

export const MIX_GROUPS = [
  ['voice', 'Voice', 'Your recording on the main track'],
  ['broll', 'B-roll sound', 'Sound of the cutaways'],
  ['music', 'Music & effects', 'The soundtrack or your music'],
];
const groupTrack = { voice: 'main', broll: 'broll', music: 'audio' };

/** Sets a group's level: every clip's volume scales with it (a muted clip stays muted). Pure. */
export function setMix(tl, group, level) {
  const next = structuredClone(tl);
  next.mix = { voice: 1, broll: 1, music: 1, ...(next.mix || {}) };
  const old = next.mix[group] ?? 1;
  const v = Math.max(0, Math.min(2, Math.round(level * 100) / 100));
  for (const c of getTrack(next, groupTrack[group])?.clips || []) {
    if (!c.assetId) continue;
    const vol = c.volume ?? 1;
    c.volume = old > 0 ? Math.max(0, Math.min(2, Math.round((vol * v) / old * 100) / 100)) : v;
  }
  next.mix[group] = v;
  return next;
}

/** ctx: { timeline() → tl, rate, apply(tl, message) → Promise }. Returns { el, repaint() }. */
export function mixerPanel(ctx) {
  const rows = h('div', { class: 'mixer-rows' });
  let repaint = function paintRows() {
    const tl = ctx.timeline();
    const mix = { voice: 1, broll: 1, music: 1, ...(tl.mix || {}) };
    rows.replaceChildren(...MIX_GROUPS.map(([id, label, hint]) => {
      const n = (getTrack(tl, groupTrack[id])?.clips || []).filter((c) => c.assetId).length;
      const out = h('output', { class: 'mono small' }, `${Math.round(mix[id] * 100)}%`);
      const input = h('input', { type: 'range', min: 0, max: 2, step: 0.05, value: mix[id], id: `mix-${id}`, 'aria-label': label, disabled: !n });
      input.addEventListener('input', () => (out.textContent = `${Math.round(Number(input.value) * 100)}%`));
      input.addEventListener('change', () => ctx.apply(setMix(ctx.timeline(), id, Number(input.value)), `${label} at ${Math.round(Number(input.value) * 100)}%. Undo takes it back.`));
      input.addEventListener('dblclick', () => ctx.apply(setMix(ctx.timeline(), id, 1), `${label} back to 100%.`));
      const f = flagsOf(tl, id);
      const flag = (key, text, title) => h('button', {
        type: 'button', class: `btn btn-small mix-flag mix-${key}${f[key] ? ' on' : ''}`, id: `mix-${key}-${id}`, title, disabled: !n,
        'aria-pressed': f[key] ? 'true' : 'false',
        onclick: () => ctx.apply(setFlags(ctx.timeline(), id, { [key]: !f[key] }), f[key] ? `${label}: ${key === 'mute' ? 'sound back on' : 'solo off'}. Undo takes it back.` : `${label}: ${key === 'mute' ? 'muted' : 'solo, everything else is quiet'}. Undo takes it back.`),
      }, text);
      return h('div', { class: `mixer-row${f.mute ? ' muted' : ''}` }, h('label', { for: `mix-${id}`, title: hint }, label), input, out,
        flag('mute', 'M', `Mute ${label.toLowerCase()}`), flag('solo', 'S', `Solo: hear only ${label.toLowerCase()}`),
        h('span', { class: 'small muted' }, n ? `${n} clip${n === 1 ? '' : 's'}` : 'none'));
    }));
    // Music fades: on the soundtrack and any music on the audio track.
    const music = (getTrack(tl, 'audio')?.clips || []).filter((c) => isMusic(c, ctx.rate));
    const cur = (k) => String(music.find((c) => c[k] > 0)?.[k] || 0);
    const fadeSel = (k, label) => {
      const sel = select(FADE_CHOICES.map((v) => [String(v), v ? `${v} s` : 'None']), cur(k), { id: `mix-${k}`, disabled: !music.length, 'aria-label': label });
      sel.addEventListener('change', () => ctx.apply(setMusicFades(ctx.timeline(), ctx.rate, { [k]: Number(sel.value) }), Number(sel.value) ? `Music ${k === 'fadeIn' ? 'fades in' : 'fades out'} over ${sel.value} s. Undo takes it back.` : `No music ${k === 'fadeIn' ? 'fade-in' : 'fade-out'}. Undo takes it back.`));
      return h('label', { class: 'small' }, `${label} `, sel);
    };
    fades.replaceChildren(fadeSel('fadeIn', 'Music fade in'), fadeSel('fadeOut', 'Music fade out'));
  };
  const fades = h('div', { class: 'mixer-fades control-group', id: 'mixer-fades' });
  const clean = h('input', { type: 'checkbox', id: 'voice-clean' });
  clean.addEventListener('change', () => {
    const next = structuredClone(ctx.timeline());
    next.voice = { ...(next.voice || {}), clean: clean.checked };
    ctx.apply(next, clean.checked ? 'Your voice is cleaned up: less rumble and room noise, clearer, even. Undo takes it back.' : 'Your voice as recorded. Undo takes it back.');
  });
  const paintClean = () => (clean.checked = voiceClean(ctx.timeline()));
  const baseRepaint = repaint;
  repaint = () => {
    baseRepaint();
    paintClean();
  };
  repaint();
  const el = h('div', { class: 'mixer', id: 'mixer' }, h('h3', { class: 'small strong' }, 'Mixer'),
    h('label', { class: 'check voice-clean' }, clean, ' Clean up my voice', h('span', { class: 'small muted' }, ' (less rumble and room noise between words, clearer, an even level)')),
    rows,
    fades,
    h('p', { class: 'small muted' }, 'A slider moves every clip of the group together, up to 200%; double-click it for 100%. M mutes a group, S plays only that group. The waveform on the tracks follows, and turns red where the sound is loud enough to distort. Music still dips while you talk.'));
  return { el, repaint };
}

// ---- Revisions --------------------------------------------------------------------------

/**
 * ctx: { project, rate, timeline(), assets(), transcripts() → Promise<Map>, playhead() → frame,
 *   selected() → clip|null, seek(frame), apply(tl, message, lookPatch) → Promise,
 *   frames(times) → Promise, mark(range|null) (draws the marked range on the tracks) }
 */
export function revisionsPanel(ctx) {
  const project = ctx.project;
  project.revisions ||= [];
  let mark = { from: null, to: null };
  const markText = h('span', { class: 'mono small', id: 'rev-mark' });
  const note = h('textarea', { id: 'rev-note', rows: 2, placeholder: 'What should change here? “cut this”, “zoom in”, “captions bigger”, “warmer”, “title: …”, or anything (Claude)', 'aria-label': 'Revision' });
  const list = h('ol', { class: 'rev-list', id: 'rev-list' });
  const applyBtn = h('button', { class: 'btn btn-primary btn-small', type: 'button', id: 'rev-apply' }, 'Apply all revisions');
  const status = h('p', { class: 'small muted', id: 'rev-status', 'aria-live': 'polite' });
  const sec = (f) => framesToSeconds(f, ctx.rate);

  function paintMark() {
    const a = mark.from;
    const b = mark.to;
    markText.textContent = a === null ? 'Nothing marked: the revision is for the playhead.' : b === null || b <= a ? `At ${formatSeconds(sec(a))}` : `${formatSeconds(sec(a))}–${formatSeconds(sec(b))} (${(sec(b) - sec(a)).toFixed(1)} s)`;
    ctx.mark(a === null ? null : { from: a, to: b !== null && b > a ? b : a });
  }
  const markIn = () => {
    mark.from = ctx.playhead();
    if (mark.to !== null && mark.to <= mark.from) mark.to = null;
    paintMark();
  };
  const markOut = () => {
    const f = ctx.playhead();
    if (mark.from === null || f <= mark.from) {
      mark = { from: mark.from === null ? 0 : mark.from, to: f };
      if (mark.to <= mark.from) mark = { from: f, to: null };
    } else mark.to = f;
    paintMark();
  };
  const markClip = () => {
    const c = ctx.selected();
    if (!c) return toast('Select a clip on the tracks first.', 'error', 3000);
    mark = { from: c.start, to: c.start + c.duration };
    paintMark();
  };
  const clearMark = () => {
    mark = { from: null, to: null };
    paintMark();
  };

  async function context() {
    const tl = ctx.timeline();
    const look = project.look || {};
    const pauses = findPauses({ timeline: tl, project, assets: ctx.assets(), transcripts: await ctx.transcripts(), minSec: 0.45 });
    const musicClipIds = (getTrack(tl, 'audio')?.clips || []).filter((c) => c.assetId).map((c) => c.id);
    return { look, totalSec: sec(editDuration(tl)), pauses, musicClipIds };
  }

  async function paintList() {
    const c = await context();
    list.replaceChildren(...project.revisions.map((r, i) => {
      const p = parseRevision(r, c);
      const how = p.needsRange ? p.label : p.needsClaude ? 'Claude will do this' : p.label;
      return h('li', { class: `rev-item${p.needsClaude ? ' rev-claude' : ''}${p.needsRange ? ' rev-bad' : ''}`, dataset: { id: r.id } },
        h('button', { type: 'button', class: 'linkish mono small', onclick: () => ctx.seek(secondsToFrames(r.fromSec, ctx.rate)), title: 'Show this moment' },
          r.toSec - r.fromSec >= 0.2 ? `${formatSeconds(r.fromSec)}–${formatSeconds(r.toSec)}` : formatSeconds(r.fromSec)),
        h('span', { class: 'rev-note' }, r.note),
        h('span', { class: 'small muted rev-how' }, `→ ${how}`),
        h('button', { type: 'button', class: 'btn btn-small btn-ghost', 'aria-label': `Remove revision ${i + 1}`, onclick: () => remove(r.id) }, '×'));
    }));
    if (!project.revisions.length) list.append(h('li', { class: 'muted small' }, 'No revisions yet. Mark a part, say what to change, Add. Collect as many as you like, then apply them all at once.'));
    applyBtn.hidden = !project.revisions.length;
    applyBtn.textContent = `Apply all revisions (${project.revisions.length})`;
  }
  async function save() {
    await ctx.saveProject();
    await paintList();
  }
  async function add() {
    const text = note.value.trim();
    if (!text) {
      note.focus();
      return toast('Say what should change first.', 'error', 2500);
    }
    const from = mark.from ?? ctx.playhead();
    const to = mark.to !== null && mark.to > from ? mark.to : from;
    project.revisions.push({ id: uid('rev'), note: text, fromSec: Math.round(sec(from) * 100) / 100, toSec: Math.round(sec(to) * 100) / 100, at: Date.now() });
    note.value = '';
    clearMark();
    await save();
  }
  // Voice note: say the revision instead of typing it. It is written into the note at the
  // playhead (or the marked part); stop, check it, Add. Like typing, nothing changes until Add.
  const mode = voiceNoteMode();
  const langSel = select(VOICE_LANGS, localStorage.getItem('creatorOS.voiceLang') || (navigator.language?.startsWith('fil') || navigator.language?.startsWith('tl') ? 'fil-PH' : 'en-US'), { id: 'rev-voice-lang', 'aria-label': 'Language of the voice note' });
  langSel.addEventListener('change', () => localStorage.setItem('creatorOS.voiceLang', langSel.value));
  const micBtn = h('button', { type: 'button', class: 'btn btn-small rev-mic', id: 'rev-voice', disabled: !mode, title: mode ? 'Say the revision (V)' : 'This browser can\'t record a voice note. Type it instead.', 'aria-pressed': 'false' }, '🎙 Voice note');
  const voiceState = h('span', { class: 'small muted', id: 'rev-voice-state', 'aria-live': 'polite' });
  let listening = null;
  let before = '';
  function toggleVoice() {
    if (!mode) return toast('This browser can\'t record a voice note. Type it instead.', 'error', 4000);
    if (listening) {
      listening.stop();
      return;
    }
    if (mark.from === null) markText.textContent = `At ${formatSeconds(sec(ctx.playhead()))}`;
    before = note.value.trim();
    micBtn.setAttribute('aria-pressed', 'true');
    micBtn.classList.add('on');
    micBtn.textContent = '■ Stop';
    listening = startVoiceNote({
      lang: langSel.value,
      onText: (text) => (note.value = [before, text].filter(Boolean).join(' ')),
      onState: (st, message) => {
        voiceState.textContent = st === 'listening' ? 'Listening… say what should change, then Stop.' : st === 'writing' ? message : st === 'error' ? message : note.value.trim() ? 'Check it, then Add.' : 'Nothing heard. Try again, or type it.';
        voiceState.className = `small ${st === 'error' ? 'error-text' : 'muted'}`;
        if (st === 'done' || st === 'error') {
          listening = null;
          micBtn.setAttribute('aria-pressed', 'false');
          micBtn.classList.remove('on');
          micBtn.textContent = '🎙 Voice note';
          if (st === 'done' && note.value.trim()) note.focus();
        }
      },
    });
  }
  micBtn.addEventListener('click', toggleVoice);

  async function remove(id) {
    project.revisions = project.revisions.filter((r) => r.id !== id);
    await save();
  }

  async function applyAll() {
    if (!project.revisions.length) return;
    applyBtn.disabled = true;
    try {
      const c = await context();
      const parsed = project.revisions.map((r) => ({ r, p: parseRevision(r, c) }));
      const local = parsed.filter((x) => x.p.fixes.length);
      const claude = parsed.filter((x) => x.p.needsClaude);
      const blocked = parsed.filter((x) => !x.p.fixes.length && !x.p.needsClaude);
      let fixes = local.flatMap((x) => x.p.fixes);
      let claudeNote = '';
      if (claude.length) {
        if (!(await hasClaudeKey())) {
          claudeNote = ` ${claude.length} need${claude.length === 1 ? 's' : ''} Claude (add your Anthropic key in Settings), so ${claude.length === 1 ? 'it stays' : 'they stay'} in the list.`;
        } else {
          status.textContent = `Claude is reading ${claude.length} revision${claude.length === 1 ? '' : 's'}…`;
          const tl = ctx.timeline();
          const transcripts = await ctx.transcripts();
          const report = reviewEdit({ timeline: tl, project, assets: ctx.assets(), transcripts, look: lookFor(project, tl, project.look) });
          const sheet = editSheet({ timeline: tl, project, assets: ctx.assets(), transcripts, look: lookFor(project, tl, project.look), report });
          const times = [...new Set(claude.flatMap(({ r }) => [r.fromSec, (r.fromSec + r.toSec) / 2]))].slice(0, 6);
          const frames = await ctx.frames(times).catch(() => []);
          // If Claude can't be reached or refuses the key, the revisions the app makes itself
          // still go in; Claude's stay in the list for another try.
          const res = await reviewWithClaude({ sheet, goal: project.goal, brief: project.notes || '', title: project.title, frames, instruction: `Make these revisions, each at its time on the timeline, and nothing else:\n${revisionsInstruction(claude.map((x) => x.r))}` }).catch((e) => ({ failed: e }));
          if (res.failed) {
            claudeNote = ` ${claude.length} need${claude.length === 1 ? 's' : ''} Claude, which didn't answer (${res.failed.message}), so ${claude.length === 1 ? 'it stays' : 'they stay'} in the list.`;
            toast(`Claude didn't answer: ${res.failed.message}`, 'error', 7000);
          } else {
            const extra = actionsToFixes(res.actions || [], { report, totalSec: c.totalSec }).map((x) => x.fix);
            fixes = fixes.concat(extra);
            claudeNote = extra.length ? ` Claude: ${res.reply || `${extra.length} change${extra.length === 1 ? '' : 's'}`}.` : ` Claude found nothing it could change for ${claude.length === 1 ? 'that one' : 'those'}${res.reply ? `: ${res.reply}` : ''}.`;
            claude.forEach((x) => (x.done = true));
          }
        }
      }
      if (!fixes.length) {
        status.textContent = `Nothing to apply.${claudeNote}${blocked.length ? ` ${blocked.map((x) => x.p.label).join('; ')}.` : ''}`;
        return;
      }
      const res = applyFix(fixes, { timeline: ctx.timeline(), project, assets: ctx.assets(), transcripts: await ctx.transcripts() });
      if (res.changed) {
        const doneIds = new Set([...local, ...claude.filter((x) => x.done)].map((x) => x.r.id));
        project.revisions = project.revisions.filter((r) => !doneIds.has(r.id));
        await ctx.apply(res.timeline, `${res.message}. Undo takes it all back.`, res.lookPatch);
        status.textContent = `Applied: ${res.message}.${claudeNote}`;
      } else status.textContent = `${res.message || 'Nothing changed'}.${claudeNote}`;
      await paintList();
    } catch (e) {
      status.textContent = `Couldn't apply the revisions: ${e.message}`;
      toast(`Couldn't apply the revisions: ${e.message}`, 'error', 7000);
    } finally {
      applyBtn.disabled = false;
    }
  }
  applyBtn.addEventListener('click', applyAll);
  note.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      add();
    }
  });
  paintMark();
  paintList();
  const el = h('details', { class: 'panel revisions', id: 'revisions', open: true },
    h('summary', { class: 'panel-title' }, 'Revisions'),
    h('p', { class: 'small muted' }, 'Mark a part of the timeline (I and O keys, or the buttons), say what to change (type it, or tap Voice note and say it: V), Add. Collect all your notes, then apply them all at once: one step, one Undo.'),
    h('div', { class: 'rev-mark-row' },
      h('button', { type: 'button', class: 'btn btn-small', id: 'rev-in', onclick: markIn, title: 'Mark in (I)' }, 'Mark in'),
      h('button', { type: 'button', class: 'btn btn-small', id: 'rev-out', onclick: markOut, title: 'Mark out (O)' }, 'Mark out'),
      h('button', { type: 'button', class: 'btn btn-small', id: 'rev-clip', onclick: markClip }, 'Mark the selected clip'),
      h('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: clearMark }, 'Clear'),
      markText),
    h('div', { class: 'rev-add-row' }, note, h('button', { type: 'button', class: 'btn btn-small', id: 'rev-add', onclick: add }, 'Add')),
    h('div', { class: 'rev-voice-row control-group' }, micBtn, langSel, voiceState),
    list, h('div', { class: 'row-actions' }, applyBtn), status);
  return { el, markIn, markOut, toggleVoice, refresh: paintList };
}

// ---- The headline (the hook at the top) ---------------------------------------------------

/**
 * Three headlines to choose from (what you said; Claude's when your key is set), or your own.
 * Tapping one puts it on the title card, keeping how long it shows; one Undo takes it back.
 * ctx: { project, timeline(), assets(), transcripts(), apply(tl, msg), saveProject() }.
 * Returns { el, refresh }.
 */
export function headlinePanel(ctx) {
  const project = ctx.project;
  const now = h('p', { class: 'headline-now', id: 'headline-now' });
  const chips = h('div', { class: 'headline-chips', id: 'headline-chips', role: 'list' });
  const own = h('input', { type: 'text', id: 'headline-own', maxlength: 60, placeholder: 'Or write your own (3–7 words)', 'aria-label': 'Your own headline' });
  const status = h('p', { class: 'small muted', id: 'headline-status', 'aria-live': 'polite' });
  const claudeBtn = h('button', { type: 'button', class: 'btn btn-small', id: 'headline-claude', hidden: true }, 'Ask Claude for 3 more');
  const titleClip = () => (getTrack(ctx.timeline(), 'captions')?.clips || []).find((c) => c.role === 'title' || c.title === 'Title card') || null;

  async function heardText() {
    return spokenWords(ctx.timeline(), project.rate, ctx.assets(), await ctx.transcripts());
  }
  async function options() {
    if (project.headlines?.length) return project.headlines;
    project.headlines = headlineOptions(sentences(await heardText()), { title: project.title });
    return project.headlines;
  }
  async function use(text) {
    text = String(text || '').trim().replace(/[.…]+$/, '');
    if (!text) return;
    const cur = titleClip();
    const sec = cur ? framesToSeconds(cur.duration, project.rate) : 3;
    const res = applyFix([{ kind: 'add-title', text, sec }], { timeline: ctx.timeline(), project, assets: ctx.assets(), transcripts: await ctx.transcripts() });
    if (!res.changed) return;
    await ctx.apply(res.timeline, `Headline: “${text}”. Undo takes it back.`);
    paint();
  }
  async function paint() {
    const cur = titleClip();
    now.replaceChildren(cur ? h('span', null, 'On the video: ', h('strong', null, `“${cur.text}”`)) : h('span', { class: 'muted' }, 'No headline yet: pick one to open the video on it.'));
    const list = await options();
    chips.replaceChildren(...list.map((o, i) => h('button', {
      type: 'button', role: 'listitem', class: `headline-chip${cur && cur.text === o.text ? ' is-on' : ''}`, dataset: { i: String(i) },
      title: o.why || '', onclick: () => use(o.text),
    }, h('strong', null, o.text), o.why ? h('span', { class: 'small muted' }, ` ${o.by === 'claude' ? 'Claude · ' : ''}${o.why}`) : '')));
    if (!list.length) chips.replaceChildren(h('p', { class: 'small muted' }, 'Nothing said yet to make a headline from: write your own.'));
    claudeBtn.hidden = !(await hasClaudeKey());
  }
  own.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      use(own.value);
      own.value = '';
    }
  });
  claudeBtn.addEventListener('click', async () => {
    claudeBtn.disabled = true;
    status.textContent = 'Claude is writing headlines…';
    try {
      const words = await heardText();
      const mine = await writeHeadlines({ text: words.map((w) => w.w).join(' '), title: project.title });
      project.headlines = [...mine, ...(project.headlines || [])].filter((o, i, a) => a.findIndex((x) => x.text.toLowerCase() === o.text.toLowerCase()) === i).slice(0, 6);
      await ctx.saveProject?.();
      status.textContent = mine.length ? `${mine.length} more from Claude.` : 'Claude had nothing better.';
      paint();
    } catch (e) {
      status.textContent = `Claude couldn't write them: ${e.message}`;
    } finally {
      claudeBtn.disabled = false;
    }
  });
  const el = h('details', { class: 'panel headline-panel', id: 'headline', open: true },
    h('summary', { class: 'panel-title' }, 'Headline'),
    h('p', { class: 'small muted' }, 'The hook at the top for the first seconds. Short, whole and true to what you say.'),
    now, chips,
    h('div', { class: 'row' }, own, h('button', { type: 'button', class: 'btn btn-small', id: 'headline-use', onclick: () => { use(own.value); own.value = ''; } }, 'Use'), claudeBtn),
    status);
  paint();
  return { el, refresh: paint };
}
