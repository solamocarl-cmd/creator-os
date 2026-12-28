// Headlines for the top of a video (the hook): short, whole phrases taken from what you said,
// never a sentence cut off with "…". Three choices, best first. Works in English, Tagalog and
// Taglish. Claude can write better ones when your key is set (ai-claude.js writeHeadlines).

// Words a headline shouldn't end on (it would read as cut off).
const WEAK_END = new Set('a an the to of and or but so for with in on at by from is are was were be my your our their this that these those if when ang ng sa na at ay ko mo si ni kay nang mga para pag kung kasi pero tapos yung iyong ito iyan dahil o pa po ba din rin naman daw raw nga lamang kay kina ung because since than then who which where while about into very really just also every each single bawat'.split(' '));
// Openers that are filler, dropped from the front.
const FILLER_START = /^(so|um+|uh+|okay|ok|well|and|but|like|yeah|guys|hey|hi|ano|eh|ah|oo|so ayun|ayun|kasi|tapos|parang)\b[,\s]*/i;
// What makes a hook: a number, talking to the viewer, a question, a warning, a promise.
const HOOKY = [
  [/\b\d+\b|\b(one|two|three|five|ten|isa|dalawa|tatlo|lima|sampu)\b/i, 3, 'a number'],
  [/\b(you|your|you're|ikaw|mo|niyo|nyo|kayo|ka)\b/i, 2, 'talks to the viewer'],
  [/\?|^(how|why|what|paano|bakit|ano)\b/i, 2, 'a question'],
  [/\b(stop|don't|never|mistake|wrong|avoid|huwag|wag|mali|tigil)\b/i, 3, 'a warning'],
  [/\b(secret|easy|fast|best|only|simple|madali\w*|mabilis\w*|sikreto|pinaka\w*)\b/i, 2, 'a promise'],
  [/\b(I|ako|ko)\b.*\b(learned|wish|natutunan|sana)\b/i, 2, 'a lesson'],
];

const clean = (t) => String(t || '').replace(/\s+/g, ' ').replace(FILLER_START, '').trim();

/**
 * The phrase at most maxWords long from the start of a sentence: up to a comma or a
 * sentence end when there is one, else the words up to a strong last word. null if it
 * can't be made whole.
 */
export function headlinePhrase(sentence, maxWords = 8) {
  let t = clean(sentence);
  if (!t) return null;
  t = t.charAt(0).toUpperCase() + t.slice(1);
  let words = t.split(' ');
  // One sentence only: stop at the first full stop, question or exclamation.
  const end = words.findIndex((w) => /[.!?]$/.test(w) && !/…$/.test(w));
  if (end >= 0) words = words.slice(0, end + 1);
  const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  const strong = (i) => !/…$/.test(words[i]) && bare(words[i]) && !WEAK_END.has(bare(words[i]));
  // The whole sentence when it fits and ends well.
  if (words.length <= maxWords && strong(words.length - 1)) return tidy(words);
  // Else the longest clause inside the limit that ends well.
  for (let i = Math.min(words.length, maxWords) - 1; i >= 2; i--) {
    if (/[,.;:!?]$/.test(words[i]) && strong(i)) return tidy(words.slice(0, i + 1));
  }
  // Else cut back to a word that can end a headline.
  for (let i = Math.min(words.length, maxWords) - 1; i >= 2; i--) {
    if (strong(i)) return tidy(words.slice(0, i + 1));
  }
  return null;
}

function tidy(words) {
  const t = words.join(' ').replace(/[,;:…]+$/, '').replace(/\.$/, '');
  return t.length >= 6 ? t : null;
}

/**
 * Three headlines from what is said (sentences in order), best first:
 * [{ text, why, score }]. The opening and the lines that hook score higher.
 */
const GREETING = /^(hi|hello|hey|yo|welcome|good (morning|afternoon|evening)|what'?s up|kumusta|kamusta|magandang (umaga|hapon|gabi))\b|\bwelcome back\b|\bmy channel\b/i;

export function headlineOptions(sentences, { title = '', max = 3 } = {}) {
  // Sentences as words.js gives them ({ text, words }), word lists, or plain strings.
  const list = sentences.map((s) => (Array.isArray(s) ? s.map((w) => w.w).join(' ') : s && typeof s === 'object' ? String(s.text || '') : String(s || ''))).filter(Boolean);
  const out = [];
  const seen = new Set();
  const add = (text, score, why) => {
    if (!text) return;
    const k = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (seen.has(k) || k.length < 5) return;
    seen.add(k);
    out.push({ text, score, why });
  };
  list.forEach((s, i) => {
    const text = headlinePhrase(s);
    if (!text) return;
    let score = 1 + Math.max(0, 2 - i * 0.5); // the opening lines first
    const why = [];
    for (const [re, pts, label] of HOOKY) if (re.test(text)) {
      score += pts;
      why.push(label);
    }
    const n = text.split(' ').length;
    if (n >= 3 && n <= 6) score += 1; // fits two lines at a good size
    // A greeting is not a hook (“welcome back”, “hi guys”, “kumusta”).
    if (GREETING.test(text)) score -= 5;
    add(text, Math.round(score * 10) / 10, why.length ? why.join(', ') : i === 0 ? 'your opening line' : 'from what you said');
  });
  const t = headlinePhrase(title);
  if (t) add(t, 1.5, 'the video’s title');
  return out.sort((a, b) => b.score - a.score).slice(0, max);
}

/** What kind of hook a headline is (its strongest pull), for the results: 'a number', … or 'plain'. */
export function hookKind(text) {
  const t = String(text || '');
  if (!t.trim()) return null;
  let best = null;
  for (const [re, pts, label] of HOOKY) if (re.test(t) && (!best || pts > best[0])) best = [pts, label];
  return best ? best[1] : 'plain';
}
