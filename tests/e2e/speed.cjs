const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
// How fast the app opens and moves, on a so-so phone connection (tests/e2e/slow-server.cjs:
// 150 ms a request, 200 KB/s, files revalidated like GitHub Pages after its cache runs out).
// First visit, a return visit (the service worker in charge), a return visit with no
// connection, and switching screens. Prints the numbers; with --budget, fails over budget.
// Needs: node tests/e2e/slow-server.cjs 8010 (and nothing else on that port).
const URL = process.env.SLOW_URL || 'http://localhost:8010/';
const BUDGET = process.argv.includes('--budget');
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
const log = (...a) => console.log('•', ...a);
const stats = async (reset) => (await fetch(`${URL}__stats${reset ? '?reset' : ''}`)).json();

async function ready(page, title, timeout = 120000) {
  await page.waitForFunction((t) => document.title.startsWith(t) && document.querySelector('#view:not([aria-busy])')?.children.length > 0, title, { timeout, polling: 20 });
}
async function timed(page, title, go) {
  await stats(true);
  const t0 = Date.now();
  await go();
  await ready(page, title);
  const ms = Date.now() - t0;
  return { ms, ...(await stats()) };
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const r = {};
  r.first = await timed(page, 'Make a video', () => page.goto(URL));
  log(`first visit: ${r.first.ms} ms, ${r.first.requests} requests, ${(r.first.bytes / 1024).toFixed(0)} KB`);
  // The service worker finishes saving the app for next time.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((res) => navigator.serviceWorker.addEventListener('controllerchange', res, { once: true }));
  });
  await page.waitForTimeout(500);
  r.second = await timed(page, 'Make a video', () => page.reload());
  log(`return visit: ${r.second.ms} ms, ${r.second.requests} requests (${r.second.notModified} unchanged), ${(r.second.bytes / 1024).toFixed(0)} KB`);
  r.third = await timed(page, 'Make a video', () => page.reload());
  log(`return visit again: ${r.third.ms} ms, ${r.third.requests} requests`);
  for (const [hash, title] of [['#projects', 'Projects'], ['#settings', 'Settings'], ['#footage', 'Footage'], ['#quick', 'Quick Post'], ['#make', 'Make a video'], ['#today', 'Today']]) {
    const s = await timed(page, title, () => page.evaluate((h) => (location.hash = h), hash));
    r[hash] = s;
    log(`to ${title}: ${s.ms} ms, ${s.requests} requests`);
  }
  await ctx.setOffline(true);
  const t0 = Date.now();
  await page.reload();
  await ready(page, 'Today', 30000).catch(() => errors.push('the app did not open with no connection'));
  r.offline = { ms: Date.now() - t0 };
  log(`return visit, no connection: ${r.offline.ms} ms`);
  await ctx.setOffline(false);
  // A new version is deployed: the next open still opens at once (on the saved version),
  // saves the new one in the background and offers the reload, which then runs it.
  const was = await page.evaluate(async () => (await import('./js/version.js')).APP_VERSION);
  const tag = await (await fetch(`${URL}__bump`)).text();
  await page.reload();
  await ready(page, 'Today');
  const offered = await page.waitForSelector('.toast:has-text("has been updated") .toast-action', { timeout: 60000 }).then(() => true).catch(() => false);
  if (!offered) errors.push('after a new version, the app did not offer the reload');
  else {
    await page.click('.toast:has-text("has been updated") .toast-action');
    await page.waitForLoadState('load');
    await ready(page, 'Today');
  }
  const now = await page.evaluate(async () => (await import('./js/version.js')).APP_VERSION);
  log(`update: ${was} → ${now} (${offered ? 'reload offered' : 'no reload offered'})`);
  const want = was.replace(/-b\d+$/, '') + tag;
  if (now !== want) errors.push(`after Reload the app runs ${now}, not the new ${want}`);
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'speed.json'), JSON.stringify(r, null, 2));
  if (BUDGET) {
    const over = (name, v, max) => { if (v > max) errors.push(`${name}: ${v} ms (budget ${max} ms)`); };
    over('first visit', r.first.ms, 6000);
    over('return visit', r.second.ms, 1500);
    over('return visit again', r.third.ms, 1500);
    over('return visit, no connection', r.offline.ms, 1500);
    for (const k of ['#projects', '#settings', '#footage', '#quick', '#make', '#today']) over(`to ${k}`, r[k].ms, 800);
    if (r.second.requests > 3) errors.push(`a return visit asks the network for ${r.second.requests} files (budget 3)`);
  }
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'Speed checks done.');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });
