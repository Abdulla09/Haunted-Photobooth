// Builds the Devpost architecture diagrams as HTML pages (rendered to PNG with headless Chrome).
// usage: node devpost/diagrams/build.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const INK = '#0A0A10';
const RED = '#BE121D';
const CYAN = '#22B8D8';
const PAPER = '#FFF7D6';
const YELLOW = '#FFD21E';
const ORANGE = '#F6A313';
const GREY = '#5E6E72';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

function page(w, h, title, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:#fff;width:${w}px;height:${h}px;overflow:hidden}
svg{display:block;font-family:"Segoe UI",Arial,sans-serif}
.t{font-size:19px;font-weight:600;fill:${INK}}
.s{font-size:15px;fill:${GREY}}
.g{font-size:17px;font-weight:700;fill:${INK};letter-spacing:.3px}
.l{font-size:14px;fill:${INK}}
.h{font-size:28px;font-weight:800;fill:${INK}}
</style></head><body><svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
<defs>
<marker id="a" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M1 1 L11 6 L1 11" fill="none" stroke="${INK}" stroke-width="1.8"/></marker>
<marker id="ar" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M1 1 L11 6 L1 11" fill="none" stroke="${RED}" stroke-width="1.8"/></marker>
</defs>
<text class="h" x="40" y="52">${esc(title)}</text>
${body}</svg></body></html>`;
}

function group(x, y, w, h, label, dashed = false) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="none" stroke="${INK}" stroke-width="1.6" ${dashed ? 'stroke-dasharray="8 7"' : ''}/>
<text class="g" x="${x + w / 2}" y="${y + 32}" text-anchor="middle">${esc(label)}</text>`;
}

function box(x, y, w, h, title, sub = '', fill = '#fff') {
  const ty = sub ? y + h / 2 - 4 : y + h / 2 + 7;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${fill}" stroke="${INK}" stroke-width="1.8"/>
<text class="t" x="${x + w / 2}" y="${ty}" text-anchor="middle">${esc(title)}</text>
${sub ? `<text class="s" x="${x + w / 2}" y="${y + h / 2 + 20}" text-anchor="middle">${esc(sub)}</text>` : ''}`;
}

function arrow(pts, label = '', lx, ly, color = INK, anchor = 'middle') {
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ');
  const m = color === RED ? 'ar' : 'a';
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" marker-end="url(#${m})"/>
${label ? `<text class="l" x="${lx}" y="${ly}" text-anchor="${anchor}" ${color === RED ? `fill="${RED}"` : ''}>${esc(label)}</text>` : ''}`;
}

// ---------- 1. System architecture ----------
{
  const W = 1820, H = 960;
  let b = '';
  b += group(30, 80, W - 60, H - 160, '', true);
  b += `<text class="s" x="${W / 2}" y="${H - 40}" text-anchor="middle" style="font-size:17px">Everything runs inside one browser tab. No server, no uploads: the camera image never leaves the device.</text>`;

  // 1 Camera
  b += group(60, 110, 250, 300, '1 · Camera');
  b += box(80, 160, 210, 80, 'Webcam', 'getUserMedia', PAPER);
  b += box(80, 300, 210, 80, 'Mirrored video', 'frame by frame');
  b += arrow([[185, 240], [185, 300]]);

  // 2 Inference
  b += group(350, 110, 420, 560, '2 · Inference (MediaPipe)');
  b += box(380, 160, 360, 80, 'Inference scheduler', 'time-slices the three models', PAPER);
  b += box(380, 300, 360, 80, 'HandLandmarker', 'every camera frame · 2 hands');
  b += box(380, 420, 360, 80, 'FaceLandmarker', '≈10 Hz · face pose + jaw');
  b += box(380, 540, 360, 80, 'Selfie segmenter', '≈10 Hz · person mask');
  b += arrow([[290, 340], [330, 340], [330, 200], [380, 200]], 'frame', 335, 190, INK, 'start');
  b += `<path d="M560 240 L560 270 L365 270 L365 580" fill="none" stroke="${INK}" stroke-width="1.8"/>`;
  b += arrow([[365, 340], [380, 340]]);
  b += arrow([[365, 460], [380, 460]]);
  b += arrow([[365, 580], [380, 580]]);

  // 3 Latest results
  b += group(810, 110, 250, 560, '3 · Latest results');
  b += `<text class="s" x="935" y="190" text-anchor="middle">one slot per model,</text><text class="s" x="935" y="212" text-anchor="middle">newest result wins</text>`;
  b += box(830, 300, 210, 80, 'Hands', '21 points × 2');
  b += box(830, 420, 210, 80, 'Face', 'head matrix + jaw');
  b += box(830, 540, 210, 80, 'Person mask', 'you vs the room');
  b += arrow([[740, 340], [830, 340]]);
  b += arrow([[740, 460], [830, 460]]);
  b += arrow([[740, 580], [830, 580]]);

  // 4 Portal + render
  b += group(1100, 110, 360, 560, '4 · Every display frame');
  b += box(1125, 160, 310, 90, 'Portal controller', 'L pose → four corners → state', PAPER);
  b += `<rect x="1125" y="330" width="310" height="290" rx="12" fill="${PAPER}" stroke="${INK}" stroke-width="1.8"/><text class="t" x="1280" y="368" text-anchor="middle">Render pipeline</text>`;
  b += `<text class="s" x="1280" y="400" text-anchor="middle">WebGL2 + GLSL passes</text>
<text class="l" x="1150" y="445">• feed (plain mirror)</text>
<text class="l" x="1150" y="472">• comic background</text>
<text class="l" x="1150" y="499">• comic figure</text>
<text class="l" x="1150" y="526">• 3D mask</text>
<text class="l" x="1150" y="553">• print grade</text>
<text class="l" x="1150" y="580">• portal composite</text>`;
  b += arrow([[1040, 340], [1080, 340], [1080, 205], [1125, 205]]);
  b += arrow([[1280, 250], [1280, 330]], 'state + quad', 1290, 296, INK, 'start');
  b += arrow([[1040, 460], [1125, 460]]);
  b += arrow([[1040, 580], [1125, 580]]);

  // 5 Output
  b += group(1500, 110, 290, 560, '5 · Output');
  b += box(1520, 420, 250, 90, 'Output canvas', 'what you see', YELLOW);
  b += box(1520, 160, 250, 90, 'Recorder', 'MP4 on Apple, WebM elsewhere', PAPER);
  b += box(1520, 300, 250, 80, 'Your clip', 'share sheet or download');
  b += arrow([[1435, 465], [1520, 465]]);
  b += arrow([[1770, 465], [1790, 465], [1790, 205], [1770, 205]], '', 0, 0, RED);
  b += `<text class="l" x="1775" y="404" text-anchor="end" fill="${RED}">captureStream, 30 fps</text>`;
  b += arrow([[1645, 250], [1645, 300]]);

  // video lane
  b += arrow([[185, 380], [185, 700], [1280, 700], [1280, 620]], 'camera image as a texture (feed outside the portal, figure inside)', 700, 690);

  // UI
  b += group(60, 720, 1010, 70, '');
  b += `<text class="g" x="80" y="762">Interface</text><text class="l" x="190" y="761">mask + background pickers (M / B) · record + 5/10/15 s timer (R / T) · help + gesture hint (?)</text>`;
  b += arrow([[1070, 755], [1200, 755], [1200, 620]], 'choices', 1135, 745);

  writeFileSync(join(DIR, 'architecture.html'), page(W, H, 'Haunted Photobooth: how it fits together', b));
}

// ---------- 4. Render pipeline ----------
{
  const W = 1700, H = 760;
  let b = '';
  b += box(60, 300, 230, 100, 'New display frame', 'requestAnimationFrame', PAPER);
  b += `<polygon points="440,290 560,350 440,410 320,350" fill="#fff" stroke="${INK}" stroke-width="1.8"/><text class="t" x="440" y="345" text-anchor="middle" style="font-size:17px">Portal</text><text class="t" x="440" y="367" text-anchor="middle" style="font-size:17px">closed?</text>`;
  b += arrow([[290, 350], [320, 350]]);
  b += box(640, 110, 300, 90, 'Feed pass', 'mirrored camera → screen');
  b += arrow([[440, 290], [440, 155], [640, 155]], 'yes', 455, 230, INK, 'start');
  b += `<polygon points="760,410 880,470 760,530 640,470" fill="#fff" stroke="${INK}" stroke-width="1.8"/><text class="t" x="760" y="465" text-anchor="middle" style="font-size:16px">New 12 fps</text><text class="t" x="760" y="487" text-anchor="middle" style="font-size:16px">tick?</text>`;
  b += arrow([[440, 410], [440, 470], [640, 470]], 'no: opening, open or closing', 455, 455, INK, 'start');
  // comic scene
  b += `<rect x="960" y="250" width="420" height="200" rx="16" fill="${PAPER}" stroke="${INK}" stroke-width="1.8"/><text class="t" x="1170" y="282" text-anchor="middle">Comic scene → offscreen texture</text>`;
  b += box(980, 300, 180, 60, '1  Background', '');
  b += box(1180, 300, 180, 60, '2  Figure', '');
  b += box(980, 375, 180, 60, '3  Mask (3D)', '');
  b += box(1180, 375, 180, 60, '4  Print grade', '');
  b += arrow([[760, 410], [760, 350], [960, 350]], 'yes', 775, 385, INK, 'start');
  b += `<text class="s" x="1170" y="475" text-anchor="middle">also on the frame the portal opens, or after a new mask / background</text>`;
  b += box(960, 560, 420, 90, 'Hold the last comic image', 'drawn on twos, like hand animation');
  b += arrow([[760, 530], [760, 605], [960, 605]], 'no', 775, 585, INK, 'start');
  b += box(1430, 330, 230, 120, 'Portal composite', 'feed outside · comic inside', YELLOW);
  b += `<text class="s" x="1545" y="432" text-anchor="middle">white border + red/cyan</text>`;
  b += arrow([[1380, 390], [1430, 390]]);
  b += arrow([[1380, 605], [1545, 605], [1545, 450]]);
  b += `<text class="s" x="${W / 2}" y="${H - 40}" text-anchor="middle" style="font-size:16px">The screen updates every display frame, so the portal edge tracks your hands smoothly, while the comic world inside it moves at a stepped 12 fps.</text>`;
  writeFileSync(join(DIR, 'render-pipeline.html'), page(W, H, 'What happens on every display frame', b));
}

// ---------- 2. Portal state machine ----------
{
  const W = 1600, H = 820;
  let b = '';
  const st = (x, y, name, sub, fill) => box(x, y, 260, 100, name, sub, fill);
  b += st(120, 360, 'Closed', 'plain mirror', '#fff');
  b += st(670, 130, 'Opening', 'portal grows, 150 ms', PAPER);
  b += st(1220, 360, 'Open', 'comic world inside', YELLOW);
  b += st(670, 590, 'Closing', 'portal shrinks, 150 ms', PAPER);

  b += arrow([[250, 360], [250, 180], [670, 180]]);
  b += `<text class="l" x="270" y="232">both hands in an L for 160 ms</text><text class="l" x="270" y="254">fingertip quad big enough</text><text class="l" x="270" y="276">300 ms since the last close</text>`;
  b += arrow([[930, 180], [1350, 180], [1350, 360]], 'ease-out finished', 1140, 168);
  b += arrow([[1350, 460], [1350, 640], [930, 640]]);
  b += `<text class="l" x="1365" y="560">no valid L for more than</text><text class="l" x="1365" y="582">250 ms (grace)</text>`;
  b += arrow([[800, 230], [800, 590]], '', 0, 0, RED);
  b += `<text class="l" x="815" y="400" fill="${RED}">hands drop while opening</text><text class="l" x="815" y="422" fill="${RED}">(after the same 250 ms grace)</text>`;
  b += arrow([[670, 640], [250, 640], [250, 460]]);
  b += `<text class="l" x="270" y="560">close finished,</text><text class="l" x="270" y="582">cooldown starts</text>`;
  // self loop on open
  b += `<path d="M1480 390 C1570 360 1570 460 1480 430" fill="none" stroke="${INK}" stroke-width="1.8" marker-end="url(#a)"/>`;
  b += `<text class="l" x="1590" y="490" text-anchor="end">stays open: every frame the corners</text><text class="l" x="1590" y="512" text-anchor="end">follow your fingertips (One Euro filter)</text>`;
  b += `<text class="s" x="800" y="740" text-anchor="middle" style="font-size:16px">While closing, input is ignored until the portal is shut. 1 to 3 lost tracker frames (up to 110 ms) never break the L.</text>`;
  writeFileSync(join(DIR, 'portal-states.html'), page(W, H, 'The portal gesture as a state machine', b));
}

// ---------- 3. One frame, step by step ----------
{
  const cols = [
    ['Camera', 130],
    ['Inference scheduler', 360],
    ['MediaPipe models', 600],
    ['Latest results', 830],
    ['Render loop', 1060],
    ['Portal controller', 1290],
    ['GPU passes', 1520],
    ['Recorder', 1780],
  ];
  const W = 1900, H = 1260;
  const X = Object.fromEntries(cols.map(([n, x]) => [n, x]));
  let b = '';
  for (const [n, x] of cols) {
    b += `<line x1="${x}" y1="140" x2="${x}" y2="${H - 90}" stroke="${ORANGE}" stroke-width="2"/>`;
    b += `<rect x="${x - 100}" y="90" width="200" height="54" rx="10" fill="${PAPER}" stroke="${ORANGE}" stroke-width="1.6"/><text class="t" x="${x}" y="124" text-anchor="middle" style="font-size:17px">${esc(n)}</text>`;
    b += `<rect x="${x - 100}" y="${H - 90}" width="200" height="54" rx="10" fill="${PAPER}" stroke="${ORANGE}" stroke-width="1.6"/><text class="t" x="${x}" y="${H - 56}" text-anchor="middle" style="font-size:17px">${esc(n)}</text>`;
  }
  let y = 200;
  const msg = (from, to, text, dashed = false, color = INK) => {
    const x1 = X[from], x2 = X[to];
    const dir = x2 > x1 ? 1 : -1;
    const s = `<path d="M${x1} ${y} L${x2 - dir * 4} ${y}" stroke="${color}" stroke-width="1.8" fill="none" ${dashed ? 'stroke-dasharray="7 6"' : ''} marker-end="url(#${color === RED ? 'ar' : 'a'})"/>
<text class="l" x="${(x1 + x2) / 2}" y="${y - 9}" text-anchor="middle" ${color === RED ? `fill="${RED}"` : ''} style="font-size:15px">${esc(text)}</text>`;
    y += 58;
    return s;
  };
  const self = (who, text) => {
    const x = X[who];
    const s = `<path d="M${x} ${y - 12} C${x + 60} ${y - 22} ${x + 60} ${y + 22} ${x + 4} ${y + 12}" stroke="${INK}" stroke-width="1.8" fill="none" marker-end="url(#a)"/>
<text class="l" x="${x + 70}" y="${y + 5}" style="font-size:15px">${esc(text)}</text>`;
    y += 58;
    return s;
  };
  const frame = (x1, x2, y1, y2, tag, label) =>
    `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" fill="none" stroke="${ORANGE}" stroke-dasharray="4 4" stroke-width="1.6"/>
<rect x="${x1}" y="${y1}" width="60" height="28" fill="${PAPER}" stroke="${ORANGE}" stroke-width="1.4"/><text class="l" x="${x1 + 30}" y="${y1 + 19}" text-anchor="middle" style="font-weight:600">${tag}</text>
<text class="l" x="${(x1 + x2) / 2}" y="${y1 + 20}" text-anchor="middle" style="font-weight:600">${esc(label)}</text>`;

  b += `<text class="s" x="${W / 2}" y="78" text-anchor="middle" style="font-size:16px">Two loops run side by side: inference on each new camera frame, and rendering on each display frame. They only meet in "Latest results".</text>`;
  b += msg('Camera', 'Inference scheduler', 'new video frame');
  b += msg('Inference scheduler', 'MediaPipe models', 'detect hands (every frame)');
  b += msg('Inference scheduler', 'MediaPipe models', 'face OR person mask, whichever is due');
  b += msg('MediaPipe models', 'Latest results', 'write newest results');
  y += 20;
  b += msg('Render loop', 'Latest results', 'read hands, face, mask', true);
  b += msg('Render loop', 'Portal controller', 'update(hands, time)');
  b += self('Portal controller', 'L pose? smooth corners, step state');
  b += msg('Portal controller', 'Render loop', 'state + quad + scale', true);
  const altTop = y - 25;
  y += 45;
  b += msg('Render loop', 'GPU passes', 'closed: feed pass → plain mirror');
  y += 22;
  const optTop = y - 30;
  y += 40;
  b += msg('Render loop', 'GPU passes', 'background → figure → mask → grade');
  b += self('GPU passes', 'held until next tick');
  const optBottom = y - 18;
  y += 10;
  b += msg('Render loop', 'GPU passes', 'composite: feed outside, comic inside, border');
  const altBottom = y - 10;
  b += frame(980, 1700, altTop, altBottom, 'alt', '[portal closed]  /  [portal opening, open or closing]');
  b += `<line x1="980" y1="${optTop - 14}" x2="1700" y2="${optTop - 14}" stroke="${ORANGE}" stroke-dasharray="4 4" stroke-width="1.6"/>`;
  b += frame(1000, 1680, optTop, optBottom, 'opt', '[new 12 fps tick, or the portal just opened, or a new mask / background]');
  y += 20;
  b += msg('GPU passes', 'Recorder', 'canvas frames, 30 fps (while recording)', false, RED);
  b += msg('Recorder', 'Render loop', 'clip ready: preview, share or download', true);
  writeFileSync(join(DIR, 'frame-sequence.html'), page(W, H, 'One frame, step by step', b));
}
console.log('ok');
