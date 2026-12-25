// A static server that behaves like a phone on a so-so connection, for tests/e2e/speed.cjs:
// every request waits LATENCY ms, bodies come at RATE bytes/s, and files are revalidated the way
// GitHub Pages does once its 10-minute cache runs out (ETag, 304). Counts requests and bytes.
// node tests/e2e/slow-server.cjs [port] [latencyMs] [bytesPerSec]
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number(process.argv[2] || 8010);
const LATENCY = Number(process.argv[3] || 150);
const RATE = Number(process.argv[4] || 200000);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.tflite': 'application/octet-stream', '.onnx': 'application/octet-stream', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
let stats = { requests: 0, bytes: 0, notModified: 0 };
// /__bump pretends a new version was deployed: sw.js and js/version.js gain a suffix.
let bump = '';
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__stats') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(stats));
    if (u.searchParams.has('reset')) stats = { requests: 0, bytes: 0, notModified: 0 };
    return;
  }
  if (u.pathname === '/__bump') {
    bump = `-b${Date.now() % 100000}`;
    res.writeHead(200, { 'cache-control': 'no-store' });
    return res.end(bump);
  }
  stats.requests++;
  setTimeout(() => {
    let file = path.join(ROOT, decodeURIComponent(u.pathname));
    if (!file.startsWith(ROOT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    const st = fs.statSync(file);
    const bumped = bump && /\/(sw\.js|js\/version\.js)$/.test(file);
    const etag = `"${st.size}-${Math.round(st.mtimeMs)}${bumped ? bump : ''}"`;
    const head = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', etag, 'cache-control': 'no-cache' };
    if (req.headers['if-none-match'] === etag) {
      stats.notModified++;
      return res.writeHead(304, head).end();
    }
    let body = fs.readFileSync(file);
    if (bumped) body = Buffer.from(body.toString().replace(/(creator-os-v[\d.]+|APP_VERSION = '[\d.]+)/, `$1${bump}`));
    stats.bytes += body.length;
    res.writeHead(200, { ...head, 'content-length': body.length });
    let i = 0;
    const chunk = Math.max(1024, Math.round(RATE / 20));
    const pump = () => {
      if (i >= body.length) return res.end();
      res.write(body.subarray(i, i + chunk));
      i += chunk;
      setTimeout(pump, 50);
    };
    pump();
  }, LATENCY);
}).listen(PORT, () => console.log(`slow server on ${PORT}: ${LATENCY} ms, ${RATE} B/s`));
