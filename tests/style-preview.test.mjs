import test from 'node:test';
import assert from 'node:assert/strict';
import { EDIT_STYLES } from '../js/edit-styles.js';
import { stylePreviewSpec } from '../js/style-preview.js';

test('every style has a preview in its own look and pace', () => {
  for (const s of EDIT_STYLES) {
    const p = stylePreviewSpec(s);
    const caps = p.timeline.tracks.find((t) => t.id === 'captions').clips;
    assert.ok(caps.length > 0, s.id);
    assert.ok(p.total > 4 && p.total < 15, `${s.id} length ${p.total}`);
    assert.ok(p.poster >= 0 && p.poster < p.total, `${s.id} poster`);
    assert.equal(p.look.editStyle, s.id);
    // The cuts come as often as the style cuts.
    const gap = Math.max(...p.shots.slice(1).map((t, i) => t - p.shots[i]));
    assert.ok(gap <= Math.min(s.recipe.maxShotSec || 4, 4) + 0.01, `${s.id} cuts every ${gap}`);
    for (const c of caps) assert.ok(c.start >= 0 && c.duration > 0, s.id);
  }
});

test('pages, punch words and minimal text follow the style', () => {
  const by = (id) => stylePreviewSpec(EDIT_STYLES.find((s) => s.id === id)).timeline.tracks[1].clips;
  assert.ok(by('studio-glow').some((c) => c.role === 'scene'), 'designer styles show a page');
  assert.ok(!by('fast-retention').some((c) => c.role === 'scene'), 'others keep captions');
  assert.ok(by('fast-retention').some((c) => c.emph), 'big punch words where the style has them');
  const amv = by('amv');
  assert.ok(amv.length && amv.every((c) => /Discipline|motivation|time/.test(c.text)), 'text kept to a minimum: only the line that matters');
  assert.ok(by('creator-explainer').some((c) => c.role === 'title'), 'a headline where the style opens on one');
});
