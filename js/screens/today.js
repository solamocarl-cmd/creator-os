// Today: the companion screen. How this week is going, videos ready to post, what to post
// when there's no time, ideas to record, and your posting rhythm with calendar reminders.

import { h, toast, download, select, emptyState } from '../ui.js';
import { all, put, del, uid, now } from '../db.js';
import { getMeta, setMeta, listProjects } from '../store.js';
import { state } from '../state.js';
import { weekProgress, weekStreak, hardDayPlan, reminderIcs, promptOfTheDay } from '../posts.js';
import { postCard, sharePost } from './post-ui.js';
import { quickRunning } from './quick.js';
import { safetyCard } from './safe.js';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export async function renderToday(view, { rerender }) {
  const [posts, assets, projects, ideas] = await Promise.all([all('posts'), all('assets'), listProjects({ includeArchived: false }), all('ideas')]);
  const goal = Number(await getMeta('weeklyGoal', 3));
  const days = await getMeta('postDays', [1, 3, 5]);
  const time = await getMeta('postTime', '18:00');
  const tags = await getMeta('usualTags', '');
  const wp = weekProgress(posts, goal);
  const streak = weekStreak(posts, goal);
  const ready = posts.filter((p) => p.status === 'ready').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const posted = posts.filter((p) => p.status === 'posted').sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt)));
  const plan = hardDayPlan({ posts, assets, projects, ideas });
  const today = new Date().getDay();
  const isPostDay = days.includes(today);

  // ---- This week
  const dots = h('div', { class: 'week-dots', 'aria-hidden': 'true' }, Array.from({ length: Math.max(goal, wp.done) }, (_, i) => h('span', { class: i < wp.done ? 'is-done' : '' })));
  const weekLine = wp.met
    ? `Goal met: ${wp.done} of ${goal} this week. Anything more is a bonus.`
    : `${wp.done} of ${goal} posts this week · ${wp.left} to go, ${wp.daysLeft} day${wp.daysLeft === 1 ? '' : 's'} left.`;
  const status = h('section', { class: 'panel today-week', id: 'today-week' },
    h('div', { class: 'today-week-head' },
      h('div', null, h('h2', { class: 'panel-title' }, 'This week'), h('p', { class: 'small', id: 'week-line' }, weekLine)),
      h('div', { class: 'today-streak', title: 'Weeks in a row you met your goal' }, h('strong', { id: 'streak' }, String(streak)), h('span', { class: 'small muted' }, streak === 1 ? 'week in a row' : 'weeks in a row'))),
    dots,
    isPostDay && !wp.met ? h('p', { class: 'small' }, `Today is one of your posting days${ready.length ? ', and you have a video ready.' : '.'}`) : null);

  // ---- One tap
  const quick = h('section', { class: 'panel callout today-quick' },
    h('div', null,
      h('h2', { class: 'panel-title' }, quickRunning() ? 'A video is being made' : 'Short on time? One tap makes the post'),
      h('p', { class: 'small' }, 'Record or pick a video. The app cuts pauses and retakes, picks the hook, adds captions, makes the MP4 and writes the caption.')),
    h('div', { class: 'actions' },
      h('a', { class: 'btn btn-primary btn-big', href: '#quick', id: 'today-quick' }, quickRunning() ? 'See progress' : 'Make a post now')));

  // ---- Ready shelf
  const shelf = h('section', { class: 'today-shelf', id: 'shelf' },
    h('h2', { class: 'section-title' }, `Ready to post${ready.length ? ` (${ready.length})` : ''}`));
  if (!ready.length) shelf.append(h('p', { class: 'muted small' }, 'Nothing waiting. On a good day, make a few posts from one recording and they wait here for busy days.'));
  const grid = h('div', { class: 'post-grid' });
  for (const p of ready) grid.append(await postCard(p, { onChange: rerender }));
  shelf.append(grid);

  // ---- Hard day plan
  const planList = h('ol', { class: 'hard-plan' });
  for (const item of plan) {
    const act = {
      share: () => sharePost(ready.find((p) => p.id === item.id)).then(rerender),
      quick: () => (location.hash = `quick?asset=${item.id}`),
      shorts: () => (location.hash = `quick?shorts=${item.id}`),
      idea: () => (location.hash = `quick?idea=${item.id}`),
      prompt: async () => {
        const idea = { id: uid('idea'), text: item.title, script: item.title, createdAt: now(), fromPrompt: true };
        await put('ideas', idea);
        location.hash = `quick?idea=${idea.id}`;
      },
    }[item.kind];
    const label = { share: 'Share it', quick: 'Make it', shorts: 'Make them', idea: 'Record it', prompt: 'Record it' }[item.kind];
    planList.append(h('li', { class: 'hard-item', dataset: { kind: item.kind } },
      h('span', { class: 'hard-min mono' }, `${item.minutes} min`),
      h('div', { class: 'hard-body' }, h('strong', null, item.title), h('p', { class: 'muted small' }, item.detail)),
      h('button', { class: 'btn btn-small', onclick: act }, label)));
  }
  const hard = h('section', { class: 'panel', id: 'hard-day' },
    h('h2', { class: 'panel-title' }, 'No time today? Quickest first'),
    planList);

  // ---- Ideas
  const ideaText = h('input', { type: 'text', id: 'idea-text', placeholder: 'An idea for a video…', 'aria-label': 'New idea' });
  const ideaScript = h('textarea', { id: 'idea-script', rows: 2, placeholder: 'Optional: what you want to say (it scrolls on the teleprompter)', 'aria-label': 'Script' });
  const ideaList = h('ul', { class: 'idea-list' });
  const open = ideas.filter((i) => !i.usedAt).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  for (const i of open) {
    ideaList.append(h('li', { class: 'idea' },
      h('span', null, i.text, i.script && i.script !== i.text ? h('span', { class: 'muted small' }, ' · has a script') : null),
      h('span', { class: 'idea-actions' },
        h('a', { class: 'btn btn-small', href: `#quick?idea=${i.id}` }, 'Record'),
        h('button', { class: 'btn btn-small btn-danger-ghost', 'aria-label': `Delete idea ${i.text}`, onclick: async () => {
          await del('ideas', i.id);
          rerender();
        } }, '×'))));
  }
  if (!open.length) ideaList.append(h('li', { class: 'muted small' }, `No ideas saved. Today's prompt: “${promptOfTheDay()}”`));
  const ideasPanel = h('section', { class: 'panel', id: 'ideas' },
    h('h2', { class: 'panel-title' }, 'Ideas'),
    h('form', { class: 'idea-form', onsubmit: async (e) => {
      e.preventDefault();
      const text = ideaText.value.trim();
      if (!text) return;
      await put('ideas', { id: uid('idea'), text, script: ideaScript.value.trim() || '', createdAt: now() });
      toast('Idea saved');
      rerender();
    } }, ideaText, ideaScript, h('button', { class: 'btn btn-small', type: 'submit' }, 'Save idea')),
    ideaList);

  // ---- Rhythm and reminders
  const goalSel = select([1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), `${n} post${n === 1 ? '' : 's'} a week`]), String(goal), { id: 'goal', 'aria-label': 'Weekly goal' });
  const dayBoxes = DAY_NAMES.map((d, i) => h('label', { class: 'day-box' }, h('input', { type: 'checkbox', value: i, checked: days.includes(i) }), d));
  const timeIn = h('input', { type: 'time', id: 'post-time', value: time });
  const tagsIn = h('input', { type: 'text', id: 'usual-tags', value: tags, placeholder: 'Hashtags you always use, e.g. #fitness #mealprep' });
  const save = async () => {
    await setMeta('weeklyGoal', Number(goalSel.value));
    await setMeta('postDays', dayBoxes.map((l) => l.firstChild).filter((c) => c.checked).map((c) => Number(c.value)));
    await setMeta('postTime', timeIn.value || '18:00');
    await setMeta('usualTags', tagsIn.value.trim());
  };
  for (const el of [goalSel, timeIn, tagsIn, ...dayBoxes.map((l) => l.firstChild)]) el.addEventListener('change', async () => {
    await save();
    if (el === goalSel) rerender();
    else toast('Saved', 'ok', 1200);
  });
  const rhythm = h('section', { class: 'panel', id: 'rhythm' },
    h('h2', { class: 'panel-title' }, 'Your rhythm'),
    h('div', { class: 'form' },
      h('div', { class: 'row-2' }, h('label', { class: 'small' }, 'Goal ', goalSel), h('label', { class: 'small' }, 'Time ', timeIn)),
      h('div', { class: 'day-row', role: 'group', 'aria-label': 'Posting days' }, dayBoxes),
      h('label', { class: 'small', for: 'usual-tags' }, 'Usual hashtags (added to every caption)'), tagsIn,
      h('div', { class: 'actions' }, h('button', { class: 'btn btn-small', id: 'reminders', onclick: async () => {
        await save();
        const d = await getMeta('postDays', [1, 3, 5]);
        try {
          const ics = reminderIcs({ days: d, time: timeIn.value || '18:00', title: 'Post a video (Creator OS)', note: 'Open Creator OS: Today has a video ready, or one tap makes one.', url: location.href.split('#')[0] + '#today' });
          download(new Blob([ics], { type: 'text/calendar' }), 'creator-os-posting-reminders.ics');
          toast('Open the file to add the reminders to your calendar. They work even when the app is closed.', 'ok', 7000);
        } catch (e) {
          toast(e.message, 'error');
        }
      } }, 'Add reminders to my calendar')),
      h('p', { class: 'muted small' }, 'A calendar file with a repeating reminder on your posting days. Your phone\'s calendar reminds you; nothing is sent anywhere.')));

  // ---- Posted
  const history = h('section', { class: 'today-history', id: 'posted' },
    h('h2', { class: 'section-title' }, `Posted${posted.length ? ` (${posted.length})` : ''}`),
    posted.length ? h('ul', { class: 'posted-list' }, posted.slice(0, 12).map((p) => h('li', null,
      h('span', null, p.title), h('span', { class: 'muted small mono' }, ` ${new Date(p.postedAt).toLocaleDateString()}`),
      h('button', { class: 'link small', onclick: async () => {
        await put('posts', { ...p, status: 'ready', postedAt: null, updatedAt: now() });
        rerender();
      } }, ' undo')))) : h('p', { class: 'muted small' }, 'Posts you mark as posted show here and count toward your week.'));

  view.append(...[
    h('header', { class: 'page-head' }, h('div', null, h('p', { class: 'eyebrow' }, new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })), h('h1', null, greeting()))),
    h('div', { class: 'today-top' }, status, quick),
    ready.length ? shelf : null,
    hard,
    await safetyCard(),
    ready.length ? null : shelf,
    h('div', { class: 'today-cols' }, ideasPanel, rhythm),
    history,
    !assets.length ? emptyState('New here?', 'Press “Make a post now”: record yourself for 20 seconds and the app does the rest. Or open the Studio for the full editor.') : null,
  ].filter(Boolean));
}
