// Which language Whisper is told to write, from what it hears (used by the AI worker).

/**
 * The language token to transcribe with. Whisper is told one language per window, and for a
 * Filipino creator the choice matters most: told "English", it translates the Tagalog parts into
 * English; told "Tagalog", it keeps the English words as they are said (Taglish comes out as
 * spoken). So whenever Tagalog is heard at all (2% or more against English, in any of up to three
 * windows across the video) it is Tagalog; only clearly all-English speech is English. Chosen
 * "Tagalog / Taglish" works the same way, so a clip that turns out to be all English isn't
 * written in Tagalog spelling ("wala you win" for "so whether you win"). Pure.
 */
export function pickLanguage(odds, chosen = null) {
  const pick = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const mean = {};
  for (const o of odds) for (const [c, p] of Object.entries(o)) mean[c] = (mean[c] || 0) + p / odds.length;
  const tlShare = (o) => (o.tl || 0) / Math.max(1e-9, (o.tl || 0) + (o.en || 0));
  const taglish = chosen === 'tagalog' || chosen === 'taglish';
  if (!odds.length) return { code: taglish ? 'tl' : chosen || null, p: null, why: null };
  const top = pick(mean);
  if (taglish || top === 'en' || top === 'tl') {
    const share = Math.max(...odds.map(tlShare));
    if (share >= 0.02) return { code: 'tl', p: Math.round((mean.tl || 0) * 100) / 100, why: top === 'en' ? 'English with Tagalog: written as said' : 'Tagalog' };
    return { code: 'en', p: Math.round((mean.en || 0) * 100) / 100, why: 'English' };
  }
  return { code: top, p: Math.round(mean[top] * 100) / 100, why: null };
}
