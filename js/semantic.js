// Similarity math for CLIP vectors (unit length, so cosine = dot product). Pure.

export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// emb: Map(assetId -> [{ vector, sec, frameId }]). Returns [{ assetId, score, sec, frameId }]
// with each asset's best-matching frame, best first.
export function rankByVector(query, emb, allowed = null) {
  const out = [];
  for (const [assetId, rows] of emb) {
    if (allowed && !allowed.has(assetId)) continue;
    let best = null;
    for (const r of rows) {
      const score = dot(query, r.vector);
      if (!best || score > best.score) best = { assetId, score, sec: r.sec, frameId: r.frameId };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score);
}

// CLIP text-image scores sit in a narrow band (about 0.15 to 0.35). A clip counts as a
// match when it clearly beats the field for that text, not by a fixed cutoff.
export function confidentMatches(ranked, { margin = 0.015, floor = 0.2 } = {}) {
  if (!ranked.length) return [];
  const scores = ranked.map((r) => r.score);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return ranked.filter((r) => r.score >= floor && (ranked.length < 3 || r.score >= mean + margin));
}

/**
 * Plan B-roll from what is being said. sentences: [{ start, end, text, vector }] in
 * source seconds; emb as above. Picks the best clip per sentence, keeps confident
 * matches, spaces them at least `minGapSec` apart and avoids using a clip twice in a row.
 */
export function brollPlan(sentences, emb, { minGapSec = 4, maxCount = 12 } = {}) {
  const cands = [];
  for (const s of sentences) {
    const ranked = rankByVector(s.vector, emb);
    const ok = confidentMatches(ranked);
    if (ok.length) cands.push({ ...s, pick: ok[0], runnerUp: ok[1] || null, ranked: ranked.slice(0, 5), vector: undefined });
  }
  cands.sort((a, b) => b.pick.score - a.pick.score);
  const chosen = [];
  for (const c of cands) {
    if (chosen.length >= maxCount) break;
    if (chosen.some((x) => Math.abs(x.start - c.start) < minGapSec)) continue;
    chosen.push(c);
  }
  chosen.sort((a, b) => a.start - b.start);
  // The same clip twice in a row looks like a mistake, so the second one takes the next best
  // clip, but only when that one fits nearly as well (within 8%). Otherwise the best stays.
  for (let i = 1; i < chosen.length; i++) {
    const c = chosen[i];
    if (c.pick.assetId === chosen[i - 1].pick.assetId && c.runnerUp && c.runnerUp.score >= c.pick.score * 0.92) chosen[i] = { ...c, pick: c.runnerUp, runnerUp: null, varied: c.pick.assetId };
  }
  // alts: the clips that fit this sentence, best first, for choosing another. varied: the best
  // clip, when this one was used instead so the same clip doesn't show twice in a row.
  return chosen.map((c) => {
    const alts = c.ranked.slice(0, 5).map((r) => ({ assetId: r.assetId, score: +r.score.toFixed(4), sec: r.sec }));
    if (!alts.some((x) => x.assetId === c.pick.assetId)) alts.push({ assetId: c.pick.assetId, score: +c.pick.score.toFixed(4), sec: c.pick.sec });
    return { start: c.start, end: c.end, text: c.text, assetId: c.pick.assetId, score: c.pick.score, sec: c.pick.sec, alts, ...(c.varied ? { varied: c.varied } : {}) };
  });
}
