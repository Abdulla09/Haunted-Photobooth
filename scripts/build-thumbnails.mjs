// Renders the scene-picker thumbnails (public/thumbs/*.png) with the REAL
// passes: starts a Vite dev server, opens a headless Chromium-family browser
// (Edge or Chrome, over the DevTools protocol, SwiftShader WebGL2), loads
// src/thumbs/renderThumbnails.ts and writes what it returns.
//
// usage: node scripts/build-thumbnails.mjs     (BROWSER=path overrides the browser)
// Re-run after changing a background or mask look, then commit public/thumbs/.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'thumbs');
const DEBUG_PORT = 9341;
const PAGE = '/__thumbs.html';

const CANDIDATES = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const browserPath = CANDIDATES.find((p) => existsSync(p));
if (!browserPath) {
  console.error('build-thumbnails: no Edge / Chrome found; set BROWSER=/path/to/browser');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await createServer({
  root: ROOT,
  logLevel: 'warn',
  server: { port: 5231, strictPort: false, hmr: false, watch: null },
  plugins: [
    {
      name: 'thumbs-page',
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (req.url !== PAGE) return next();
          res.setHeader('Content-Type', 'text/html');
          res.end('<!doctype html><html><body><script type="module" src="/src/thumbs/renderThumbnails.ts"></script></body></html>');
        });
      },
    },
  ],
});
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');

const profile = mkdtempSync(join(tmpdir(), 'thumbs-'));
const browser = spawn(
  browserPath,
  [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`,
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--no-first-run',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let ws;
let seq = 0;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((res, rej) => pending.set(id, { res, rej, method }));
}

let failed = false;
try {
  let ver;
  for (let i = 0; i < 100 && !ver; i++) {
    try {
      ver = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json();
    } catch {
      await sleep(200);
    }
  }
  if (!ver) throw new Error('browser did not start');
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(`${p.method}: ${m.error.message}`));
      else p.res(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      console.error('[page]', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      console.error('[page]', m.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.navigate', { url: base + PAGE }, sessionId);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  let ready = false;
  for (let i = 0; i < 300 && !ready; i++) {
    await sleep(200);
    ready = await evaluate('typeof window.__renderThumbnails === "function"').catch(() => false);
  }
  if (!ready) throw new Error('thumbnail renderer did not load');
  const set = await evaluate('window.__renderThumbnails()');
  mkdirSync(OUT, { recursive: true });
  let n = 0;
  for (const [kind, prefix] of [['backgrounds', 'bg'], ['masks', 'mask']]) {
    for (const [id, url] of Object.entries(set[kind])) {
      const file = join(OUT, `${prefix}-${id}.png`);
      writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      console.log('wrote', file);
      n++;
    }
  }
  if (n === 0) throw new Error('no thumbnails rendered');
} catch (e) {
  failed = true;
  console.error('build-thumbnails failed:', e?.stack ?? e);
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  browser.kill();
  await server.close();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* the browser may still hold files briefly */
  }
  process.exit(failed ? 1 : 0);
}
