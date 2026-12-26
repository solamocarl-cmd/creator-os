// What a video is for, and what that means for the edit. A professional editor cuts toward a
// goal: a tutorial opens on the promise and keeps every step, a story opens on the tension and
// keeps time order, a promo keeps the benefits and ends on what to do. Pure (Node tests).

// cues: lines that carry this kind of video (kept first when the edit must get shorter).
// hookCues: what makes a strong opening line for it. ctaLast: a spoken call to action goes at
// the end. keepAll: nothing is dropped for length or relevance.
export const GOALS = [
  {
    id: 'teach',
    label: 'Teach something',
    hint: 'A tip, a how-to or a list. Opens on the problem or the promise, keeps every step in order, cuts asides and warm-up.',
    // (And in Tagalog: una/pangalawa/pangatlo = first/second/third, dapat/kailangan = should/
    // need, huwag/wag = don't, siguraduhin = make sure, kasi/dahil = because, sikreto = secret.)
    cues: /\b(first(ly)?|second|third|next|then|finally|step|tips?|how to|you can|you need|you should|make sure|don'?t|do not|instead|because|the (trick|key|secret|reason)|mistakes?|here'?s|remember|always|never|una(ng)?|pangalawa|pangatlo|pang-?apat|panghuli|susunod|dapat|kailangan|huwag|wag|siguraduhin|kasi|dahil|sikreto|mali|paano|imbes)\b/gi,
    hookCues: /\b(how|why|mistakes?|stop|never|secret|trick|easy|fast|best|worst|\d+|you'?re|wish i knew|most people|ruin\w*|wrong|problem|the reason|paano|bakit|huwag|wag|sikreto|mali|pinaka\w*|kalaban|hindi mo alam|alam mo ba|biggest|number one|the real reason|why you'?re not|not losing|not getting)\b/gi,
    ctaLast: true,
  },
  {
    id: 'story',
    label: 'Tell a story',
    hint: 'Something that happened. Opens on the moment of tension, keeps it in time order, leaves room to breathe.',
    cues: /\b(then|when|suddenly|after|before|i was|we were|that'?s when|realized|felt|happened|turned out|so i|and i|until|finally)\b/gi,
    hookCues: /\b(never|worst|best|realized|happened|almost|suddenly|couldn'?t|crazy|first time|last (week|year|night)|nobody)\b/gi,
    ctaLast: true,
  },
  {
    id: 'sell',
    label: 'Sell or promote',
    hint: 'A product, a service or an event. Opens on the problem or the result, keeps the benefits and the offer, ends on what to do.',
    cues: /\b(you get|it helps|helps you|saves?|results?|price|offer|discount|deal|free|today|limited|available|because|works|feature|benefits?|made (for|with)|only)\b/gi,
    hookCues: /\b(tired of|struggl\w*|wish|finally|stop|without|\d+%?|results?|save|free|never again)\b/gi,
    ctaLast: true,
    wantsAction: true,
  },
  {
    id: 'opinion',
    label: 'Share an opinion',
    hint: 'A take. Opens on the boldest line, keeps the reasons, cuts hedging and repeats.',
    cues: /\b(i think|i believe|honestly|the truth|should(n'?t)?|wrong|right|because|unpopular|overrated|underrated|actually|the problem|the reason)\b/gi,
    hookCues: /\b(unpopular|overrated|underrated|wrong|stop|never|truth|honestly|nobody|everyone|hot take)\b/gi,
    ctaLast: true,
  },
  {
    id: 'inspire',
    label: 'Motivate or advise',
    hint: 'Motivation or life advice. Opens on the line that hits hardest, keeps the punchlines and the advice, cuts the build-up, repeats and recaps.',
    cues: /\b(you|your(self)?|can|deserve|worth|believe|stop|start|keep|choose|never|always|every (single )?day|discipline|consistency|consistent|habits?|progress|mindset|focus|boundaries|peace|growth|enough|proud|fail\w*|win\w*|truth|remember|kaya mo|kaya natin|laban|panalo|tuloy|huwag|wag|hindi|walang|dapat|kailangan|pangarap|sipag|tiyaga|disiplina|sarili)\b/gi,
    hookCues: /\b(stop|nobody|no one|never|you'?re not|if you|the truth|most people|one thing|no one tells you|hard truth|reminder|you deserve|you are|huwag|wag|walang|hindi ka|kaya mo|tandaan|alam mo ba|panalo|every (single )?day)\b/gi,
    ctaLast: true,
  },
  {
    id: 'update',
    label: 'News or an update',
    hint: 'Something new. Opens on the news itself, keeps the facts and dates, cuts the build-up.',
    cues: /\b(new|now|today|this (week|month|year)|launch\w*|announc\w*|update\w*|chang\w*|coming|available|starting|date|\d+)\b/gi,
    hookCues: /\b(new|finally|today|announc\w*|big|chang\w*|coming|it'?s (here|out|official))\b/gi,
    ctaLast: true,
  },
  {
    id: 'entertain',
    label: 'Entertain',
    hint: 'Funny or relatable. Opens on the setup that grabs attention and keeps the punchline last.',
    cues: /\b(when you|me when|that moment|literally|why do|imagine|pov|nobody|every time|the way)\b/gi,
    hookCues: /\b(pov|when you|nobody|why do|imagine|every time|me when)\b/gi,
    ctaLast: false,
  },
  {
    id: 'tidy',
    label: 'Just tidy it',
    hint: 'Keeps everything, in order. Only pauses, stumbles and retakes go.',
    cues: /$^/g,
    hookCues: /$^/g,
    keepAll: true,
    noHook: true,
    ctaLast: false,
  },
];

export function goalById(id) {
  return GOALS.find((g) => g.id === id) || null;
}

// How many times a goal's pattern appears in a line.
export function countCues(re, text) {
  return (String(text || '').match(re) || []).length;
}

const STOP = new Set(('the and for with that this from your you are was were have has into over under about video clip shot make more less very just like what when then than them they our out its not but can will'
  // Tagalog (and Taglish) function words: articles, pronouns, linkers, "but", "so", "just".
  + ' ang mga yung ung nung nang ito iyan yan yun iyon dito diyan doon siya niya nila sila kami namin natin tayo kayo niyo nyo ninyo ako ikaw kaw mong kong nating ating aming inyong lang din rin naman pero kasi para kung pag kapag may ganun ganon talaga nga lamang pala sana daw raw kay kina sina ngayon dun ano tapos parang').split(' '));

export function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9À-ɏ]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

// Lines that are about the video rather than its subject: greetings, housekeeping, sign-offs,
// thinking out loud. Viewers scroll past them.
// (Each also in Tagalog and Taglish: "welcome back sa channel ko", "yun lang muna", "teka,
// ulitin ko", "by the way", "i-follow niyo ako", "pag-uusapan natin…".)
const INTRO = /^(hi|hey|hello|yo|what'?s up|kumusta|kamusta|magandang (umaga|hapon|gabi|araw))\b|\bwelcome (back|to)\b|\bin (this|today'?s) video\b|\bbefore we (start|begin|get (started|into))\b|\blet'?s (get (started|into it)|dive (in|into)|jump (in|into)|begin)\b|\bwithout further ado\b|\btoday i'?m going to (show|talk|tell)\b|\b(sa|ng) (channel|vlog) (ko|natin)\b|\bsa video na (ito|to)\b|\b(simulan|umpisahan) na (natin|na)\b/i;
const OUTRO = /\b(that'?s (it|all)( for (today|now|this (one|video)))?|thanks for watching|thank you (so much )?for watching|see you (next|in the next|soon|tomorrow)|bye( bye)?|catch you (later|next)|peace out|until next time|yun lang( muna)?( for (today|now|ngayon))?|hanggang (dito|sa susunod)|salamat sa (panonood|pagnood)|kita kits|sa susunod (ulit|na video))\b|^\W*((so|and|okay),?\s+)?(yeah,?\s+)?(those|these) (are|were) (the|my|some|all)( \w+)?( \w+)? (tips|mistakes|things|ways|steps|reasons|habits|rules|lessons|exercises|hacks|secrets)\W*$|^\W*(ayan|yan|yun),? (ang|yung) (mga )?(\w+ )?(tips|paraan|bagay|mali|sikreto|steps)( ko)?\W*$/i;
const STALL = /\b(where (was|am) i|hold on|wait,? (no|let me|sorry)|let me (start|try|say that) (again|over)|sorry,? (let me|i mean)|cut that|start over|one more time|scratch that|i lost my train|teka( lang)?|sandali( lang)?|wait,? (lang|ulitin|ulit)|ay,? mali|mali,? (ulit|ulitin)|ulit tayo|nakalimutan ko na|saan na (ba )?ako)\b/i;
// A whole line that only says the take starts again ("Ulitin ko.", "Isa pa.", "Wait, ulit").
const RESTART_LINE = /^\W*((wait|teka|okay|ok|sorry),?\s*)?(ulitin ko( ulit)?|ulit( ulit)?|isa pa( ulit)?|ulit tayo|one more time|again)\W*$/i;
const ASIDE = /\b(by the way|anyway|side note|randomly|off topic|not (really )?important|doesn'?t matter|whatever|i digress|whole other story|di bale|hindi (naman )?importante|wala lang)\b/i;
const CTA = /\b(subscribe|follow (me|for|along)|hit (the )?(like|follow|subscribe)|like (and|this video)|comment (below|down)|let me know (in|below|what)|link (is )?in (the |my )?(bio|description)|check (it )?out|sign up|download|dm me|message me|book (a|your)|shop|buy (it|now|one)|use (my )?code|grab (yours|it|one)|join (us|me|the)|save this|share this|tag (a|someone)|i-?follow (niyo|nyo|mo) (ako|na)|mag-?follow|pa-?follow|i-?like|mag-?comment|comment ka|i-?comment|i-?share|i-?save|i-?tag|i-?click|nasa bio)\b/i;

// Announcing the topic instead of getting into it ("Today I want to talk about…").
const ANNOUNCE = /^((so|um+|uh+|okay|well|alright|ngayon|ngayong araw|ano),?\s+)*(today|in this video|this video)?,?\s*(i|we)('m| am| are|'re)? ?(want(ed)?|going|gonna|'ll|will|thought i'?d|wanna) (to )?(talk|show|tell|share|go over|walk you through|explain|cover)( you| with you)?( about| how)?\b|^((so|um+|uh+|okay),?\s+)*(in )?(this|today'?s) video,? (i|we)\b|\b(pag-?uusapan|tatalakayin|ituturo|ipapakita|ishe-?share|ikukuwento|ikwekwento) (natin|ko|namin)\b/i;

// A greeting before an announcement ("Hey guys, today I'm going to…").
const INTRO_LEAD = /^((hi|hey|hello|yo|okay|so)( guys| everyone| everybody| po)?,?\s+)+/i;

// A line that says outright it repeats something ("Like I said…", "Again,…", "Ulitin ko,…").
export const RECAP = /^\W*(like i said|as i said|like i mentioned|as i mentioned|again|so again|once again|remember|ulitin ko|uulitin ko|ulit|gaya ng sabi ko|tulad ng sinabi ko|sabi ko nga|balikan natin)\b[,:]?/i;

export function lineKind(text) {
  const t = String(text || '');
  if (CTA.test(t)) return 'cta';
  if (STALL.test(t) || RESTART_LINE.test(t)) return 'stall';
  if (ANNOUNCE.test(t.trim().replace(INTRO_LEAD, '')) && t.split(/\s+/).length <= 18) return 'announce';
  if (INTRO.test(t) && t.split(/\s+/).length <= 14) return 'intro';
  if (OUTRO.test(t)) return 'outro';
  if (ASIDE.test(t)) return 'aside';
  return 'body';
}

// A line that leans on the one before it ("And then…", "That's why…") and makes no sense
// alone, so it is never moved to the front and it goes when the line before it goes.
// Lines opening on "This"/"It" usually stand alone well enough, so they don't count.
// Lines that continue a sequence ("Second, …", "Next, …"): fine in place, never an opening.
export function continuesSequence(text) {
  return /^(second(ly)?|third(ly)?|fourth|fifth|next|another|finally|lastly|last but not least|the (second|third|next|last) (one|thing|step|tip)|pangalawa|pangatlo|pang-?apat|pang-?lima|panghuli|susunod|isa pa)\b/i.test(String(text || '').trim().replace(/^(um+|uh+|so|okay|and|at|tapos|ano),?\s+/i, ''));
}

export function leansOnPrevious(text) {
  // (Tagalog: at = and, pero/kaso = but, kasi/dahil = because, tapos = then, kaya = so,
  // "kaya" before mo/ko/natin… means "can" and stands alone.)
  // A stumble the edit cuts anyway ("So, um,", "Tapos, ano, parang,", "Kasi,") doesn't count:
  // once it's cut, the line starts on what follows.
  const t = String(text || '').trim().replace(/^((um+|uh+|so|okay|well|ano|tapos|parang|kasi|eh|ayun),?\s+)+/i, '');
  return /^(and|but|so that|because|which|that'?s (why|how|when|because)|then|also|plus|or|same (thing|here|with)|even then|after that|which is|at|pero|kaso|dahil|saka|kaya(?!\s+(mo|ko|natin|niya|nila|niyo|nyo|ba|mong|kong)\b)|kaya nga|yun ang dahilan)\b/i.test(t);
}
