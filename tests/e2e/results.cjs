const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// Results: after posting, “How did it do?” takes the views and watch time from the app; after
// 4 posts with results, Today says what works (series, hooks, lengths, days) and shows the table.
// Needs the app served (npm run serve).
const S = path.join(__dirname, 'out', 'shots');
fs.mkdirSync(S, { recursive: true });
const URL = process.env.APP_URL || 'http://localhost:8000/';
const errors = [];
const log = (...a) => console.log('•', ...a);
const check = (ok, msg) => { if (!ok) errors.push(msg); log(`${ok ? 'ok' : 'FAIL'} ${msg}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL + '#today');
  await page.waitForSelector('#today-week');
  // Five posts, posted two days ago: fitness tips with number hooks, two motivation, one advice.
  await page.evaluate(async () => {
    const db = await import('./js/db.js');
    const at = new Date(Date.now() - 2 * 86400e3).toISOString();
    const mk = (id, title, seriesId, headline, results) => db.put('posts', { id, title, seriesId, status: 'posted', postedAt: at, createdAt: at, durationSec: 30, edit: { headline, style: 'Talking-head explainer' }, results });
    await mk('p1', 'Leg day mistakes', 'fitness', '3 leg day mistakes', { views: 3000, avgWatchSec: 22, at });
    await mk('p2', 'Back moves', 'fitness', '5 moves for your back', { views: 2600, avgWatchSec: 21, at });
    await mk('p3', 'Keep going', 'motivation', 'Keep going', { views: 500, avgWatchSec: 10, at });
    await mk('p4', 'Morning thoughts', 'motivation', 'Morning thoughts', null);
    await mk('p5', 'What I learned', 'advice', 'What I learned', null);
  });
  await page.reload();
  await page.waitForSelector('#posted');
  check(/Results saved for 3 posts\. Add 1 more/.test(await page.textContent('#works')), `with 3 posts logged, it asks for 1 more (${(await page.textContent('#works')).slice(0, 90)})`);
  const open = await page.locator('#posted li[data-post="p4"] details[open]').count();
  check(open === 1, '“How did it do?” is open for a post without results, a day after posting');
  check(/3k views · 73% watched/.test(await page.textContent('#posted li[data-post="p1"]')), 'a logged post shows its views and how much was watched');
  // Type the results like the apps show them.
  const f = page.locator('#posted li[data-post="p4"] form');
  await f.locator('input[name=views]').fill('450');
  await f.locator('input[name=avgWatchSec]').fill('9.5');
  await f.locator('input[name=likes]').fill('1.1k');
  await f.locator('button[type=submit]').click();
  await page.waitForFunction(() => /views/.test(document.querySelector('#posted li[data-post="p4"] .res-sum')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
  const saved = await page.evaluate(async () => (await (await import('./js/db.js')).get('posts', 'p4')).results);
  check(saved?.views === 450 && saved?.avgWatchSec === 9.5 && saved?.likes === 1100, `saved as numbers (${JSON.stringify(saved)})`);
  // Bad input is refused with a message.
  const g = page.locator('#posted li[data-post="p5"] form');
  await g.locator('input[name=views]').fill('lots');
  await g.locator('button[type=submit]').click();
  await page.waitForSelector('.toast:has-text("Type the views")', { timeout: 4000 }).catch(() => {});
  check(await page.locator('.toast:has-text("Type the views")').count() >= 1, 'views that are not a number are refused with a message');
  await g.locator('input[name=views]').fill('700');
  await g.locator('button[type=submit]').click();
  await page.waitForFunction(() => /\(5 posts\)/.test(document.querySelector('#works')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
  const works = await page.textContent('#works');
  log('works:', works.replace(/\s+/g, ' ').slice(0, 400));
  check(/Your usual post: 700 views/.test(works), 'it says what a usual post gets');
  check(/Your “Fitness tip” posts get 4× your usual views, and people watch 72% of them/.test(works), 'it names the series that works best');
  check(/Hooks with a number get/.test(works), 'and the kind of hook that works');
  await page.click('#works details summary');
  check(await page.locator('#works .works-table').count() >= 3, 'all the numbers are in tables');
  await page.waitForTimeout(900);
  await page.locator('#works').scrollIntoViewIfNeeded();
  await page.locator('#works').screenshot({ path: path.join(S, 'results-works.png') });
  // Phone: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 0, `no sideways scrolling on a phone (${overflow}px)`);
  await browser.close();
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No page errors. All results checks passed.');
  if (errors.length) process.exit(1);
})().catch((e) => { console.error('FAILED:', e); console.log(errors.join('\n')); process.exit(1); });
