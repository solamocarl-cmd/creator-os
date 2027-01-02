const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// The reader tells serif caption letters from sans ones, in a real (compressed) video: the same
// captions in Liberation Serif Bold and in DejaVu Sans Bold over a moving picture. The serif
// one copies the serif caption font; the sans one keeps the style's own.
const URL = process.env.APP_URL || 'http://localhost:8000/';
const FX = path.join(__dirname, 'fixtures');
const FONTS = { serif: '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf', sans: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' };
const WORDS = ['TRAIN HARD', 'EVERY DAY', 'STAY CONSISTENT', 'NO EXCUSES', 'KEEP GOING', 'BE STRONG'];
const fails = [];
const check = (ok, msg) => { console.log(`• ${ok ? 'ok' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };

for (const [k, font] of Object.entries(FONTS)) {
  const out = path.join(FX, `font-${k}.mp4`);
  if (fs.existsSync(out)) continue;
  const vf = WORDS.map((w, i) => `drawtext=fontfile=${font}:text='${w}':fontcolor=white:borderw=4:bordercolor=black:fontsize=84:x=(w-text_w)/2:y=h*0.66-text_h/2:enable='between(t,${i * 1.5},${i * 1.5 + 1.5})'`).join(',');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=30:d=9', '-f', 'lavfi', '-i', 'sine=f=220:d=9', '-vf', `hue=s=0.25,${vf}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out]);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://api.anthropic.com/**', (r) => r.abort());
  await page.goto(URL);
  const read = await page.evaluate(async (files) => {
    const { importFiles } = await import('./js/screens/footage.js');
    const { analyzeAsset } = await import('./js/media.js');
    const { readReferenceOnDevice } = await import('./js/ref-reader.js');
    const out = {};
    for (const f of files) {
      const blob = await (await fetch(`./tests/e2e/fixtures/${f}`)).blob();
      const [a] = await importFiles([new File([blob], f, { type: 'video/mp4' })], 'reference');
      const an = await analyzeAsset(a);
      const notes = await readReferenceOnDevice(a, an);
      out[f] = { font: notes.captions.font, letters: notes.captions.letters, style: notes.captions.style, ink: notes.captions.ink, proof: notes.captions.proof, evidence: notes.captions.evidence };
    }
    return out;
  }, ['font-serif.mp4', 'font-sans.mp4']);
  for (const [f, r] of Object.entries(read)) console.log(`  ${f}: ${JSON.stringify(r)}`);
  check(read['font-serif.mp4'].font === 'serif', `serif captions are read as serif (${JSON.stringify(read['font-serif.mp4'].letters)})`);
  check(read['font-sans.mp4'].font !== 'serif' && read['font-sans.mp4'].letters && !read['font-sans.mp4'].letters.serif, `sans captions are read as sans (${JSON.stringify(read['font-sans.mp4'].letters)})`);
  check(errors.length === 0, `no errors in the page${errors.length ? ` (${errors.slice(0, 3).join(' | ')})` : ''}`);
  await browser.close();
  console.log(fails.length ? `\nFAILED (${fails.length}):\n- ${fails.join('\n- ')}` : '\nPASS: serif and sans caption letters are told apart');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
