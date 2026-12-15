// Draws every profile card as an animated SVG (light and dark) into profile/cards/ and writes README.md.
// Edit profile/config.json, not this file, to change what the cards say.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const PROFILE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(PROFILE);
const CARDS = path.join(PROFILE, 'cards');
const config = JSON.parse(await fs.readFile(path.join(PROFILE, 'config.json'), 'utf8'));
const THEMES = config.colors;
const MODES = ['light', 'dark'];

/* ---------------------------------------------------------------- helpers */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n) => Math.round(n * 10) / 10;
const fmt = (n) => Number(n).toLocaleString('en-US');
const CH = 0.6; // JetBrains Mono: every character is 0.6em wide

function hashSeed(str) {
  let h = 2166136261;
  for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgb2hex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
const mix = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => v + (B[i] - v) * t)); };
function ramp(stops, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(Math.floor(t), stops.length - 2);
    out.push(mix(stops[k], stops[k + 1], t - k));
  }
  return out;
}
const clip = (s, n) => (s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s);
function wrap(text, max, maxLines) {
  const lines = [];
  let line = '';
  for (const w of text.split(/\s+/)) {
    if (!line) line = w;
    else if ((line + ' ' + w).length <= max) line += ' ' + w;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = clip(lines[maxLines - 1] + ' …', max); }
  return lines;
}
const day = (s) => new Date(s + 'T00:00:00Z');
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; };
const fmtDate = (s) => day(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const accent = (t, mode) => (mode === 'light' ? t.shades[3] : t.shades[4]);

function text(x, y, s, { size = 16, fill, weight, anchor, cls, opacity } = {}) {
  return `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}"${weight ? ` font-weight="${weight}"` : ''}${anchor ? ` text-anchor="${anchor}"` : ''}${opacity ? ` opacity="${opacity}"` : ''} fill="${fill}"${cls ? ` class="${cls}"` : ''}>${esc(s)}</text>`;
}
const sqr = (x, y, s, fill, cls, rx = s * 0.22) =>
  `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(s)}" height="${r1(s)}" rx="${r1(rx)}" fill="${fill}"${cls ? ` class="${cls}"` : ''}/>`;

/* ------------------------------------------------------------ animation */
// Every card loops: build, hold, clear, build again. Each element shares one keyframe set and the
// loop length; only its delay differs, so the build ripples. Without animation (reduced motion,
// or a renderer that ignores CSS) every element just sits in its finished place.

class Anim {
  constructor(P) { this.P = P; this.delays = new Map(); this.used = new Set(); this.extra = ''; }
  d(sec) {
    const k = Math.max(0, Math.round(sec * 50) / 50);
    if (!this.delays.has(k)) this.delays.set(k, 'd' + this.delays.size.toString(36));
    return this.delays.get(k);
  }
  c(kind, sec) { this.used.add(kind); return `${kind} ${this.d(sec)}`; }
  css() {
    const P = this.P;
    const hold = (hidden, shown, i = 4) => `0%{${hidden}}${i}%{${shown}}88%{${shown}}93%,100%{${hidden}}`;
    const defs = {
      pop: `@keyframes pop{${hold('opacity:0;transform:scale(.2)', 'opacity:1;transform:scale(1)')}}`,
      fade: `@keyframes fade{${hold('opacity:0', 'opacity:1', 5)}}`,
      rise: `@keyframes rise{${hold('opacity:0;transform:translateY(10px)', 'opacity:1;transform:translateY(0)', 5)}}`,
      flip: `@keyframes flip{${hold('opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1)', 5)}}`,
      drop: `@keyframes drop{${hold('opacity:0;transform:translateY(-48px)', 'opacity:1;transform:translateY(0)', 5)}}`,
      draw: `@keyframes draw{0%{stroke-dashoffset:1}16%{stroke-dashoffset:0}88%{stroke-dashoffset:0}93%,100%{stroke-dashoffset:1}}.draw{stroke-dasharray:1}`,
    };
    let s = '';
    for (const k of this.used) s += defs[k] + `.${k}{animation:${k} ${P}s infinite both}`;
    s += this.extra;
    for (const [k, c] of this.delays) s += `.${c}{animation-delay:${k}s}`;
    return `.pop,.flip,.drop,.rise{transform-box:fill-box;transform-origin:center}@media (prefers-reduced-motion:no-preference){${s}}`;
  }
}

/* ----------------------------------------------------------------- fonts */

const FONT_DIR = path.join(REPO, 'node_modules/@fontsource/jetbrains-mono/files');
const FONTS = {
  400: await fs.readFile(path.join(FONT_DIR, 'jetbrains-mono-latin-400-normal.woff2')),
  700: await fs.readFile(path.join(FONT_DIR, 'jetbrains-mono-latin-700-normal.woff2')),
};
function usedChars(svg) {
  let s = ' ';
  for (const m of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) s += m[1].replace(/<[^>]+>/g, '');
  s = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return [...new Set(s)].join('');
}
async function fontFaces(body) {
  const chars = usedChars(body);
  let css = '';
  for (const w of [400, 700]) {
    if (w === 700 && !/font-weight="700"/.test(body)) continue;
    const buf = await subsetFont(FONTS[w], chars, { targetFormat: 'woff2' });
    css += `@font-face{font-family:'JBM';font-weight:${w};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`;
  }
  return css;
}

/* ----------------------------------------------------------------- icons */

const LINE_ICONS = {
  linkedin: '<rect x="2.5" y="2.5" width="19" height="19" rx="4"/><path d="M7.5 10.5v6M11.5 16.5v-6M11.5 13.2a2.7 2.7 0 0 1 5.4 0v3.3"/><circle cx="7.5" cy="7.4" r=".6" fill="currentColor"/>',
  mail: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M3.5 6.8l8.5 6 8.5-6"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19M4 7h16M4 17h16"/>',
  code: '<path d="M8.5 7l-5 5 5 5M15.5 7l5 5-5 5"/>',
};
function icon(slug, x, y, size, color) {
  const key = 'si' + slug.charAt(0).toUpperCase() + slug.slice(1);
  const si = simpleIcons[key];
  const s = size / 24;
  if (si) return `<path transform="translate(${r1(x)} ${r1(y)}) scale(${r1(s * 1000) / 1000})" fill="${color}" d="${si.path}"/>`;
  const line = LINE_ICONS[slug] || LINE_ICONS.code;
  return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${r1(s * 1000) / 1000})" fill="none" stroke="${color}" color="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${line}</g>`;
}

/* --------------------------------------------------------- pixel font 5x7 */

const GLYPHS = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11111 00010 00100 00010 00001 10001 01110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  '-': '00000 00000 00000 11111 00000 00000 00000', '.': '00000 00000 00000 00000 00000 01100 01100',
  ' ': '00000 00000 00000 00000 00000 00000 00000',
};

/* ------------------------------------------------------------------ data */

async function loadData() {
  try {
    const d = JSON.parse(await fs.readFile(path.join(PROFILE, 'data', 'github.json'), 'utf8'));
    return { ...d, sample: false };
  } catch {
    return sampleData();
  }
}

// Made-up numbers, only used before the first fetch. Every card that shows them says "Sample data".
function sampleData() {
  const R = rng(42);
  const today = iso(new Date());
  const days = [];
  for (let i = 420; i >= 0; i--) {
    const d = addDays(day(today), -i);
    const wd = d.getUTCDay();
    const active = R() < (wd === 0 || wd === 6 ? 0.35 : 0.7) || (i > 20 && i < 42);
    const count = active ? 1 + Math.floor(R() ** 2 * 14) : 0;
    const level = count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 8 ? 3 : 4;
    days.push({ date: iso(d), count, level });
  }
  return {
    sample: true,
    today,
    stats: { commits: 1240, prs: 38, issues: 21, stars: 12, repos: 9 },
    languages: [
      { name: 'TypeScript', size: 46 }, { name: 'Python', size: 22 }, { name: 'Java', size: 18 },
      { name: 'JavaScript', size: 9 }, { name: 'CSS', size: 5 },
    ],
    days,
  };
}

function streaks(days) {
  let longest = { len: 0 }, run = null;
  for (const d of days) {
    if (d.count > 0) {
      if (!run) run = { len: 0, start: d.date };
      run.len++; run.end = d.date;
      if (run.len > longest.len) longest = { ...run };
    } else run = null;
  }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--; // today isn't over yet
  const current = { len: 0 };
  while (i >= 0 && days[i].count > 0) {
    current.len++; current.start = days[i].date; current.end ??= days[i].date; i--;
  }
  return { longest, current };
}

/* ---------------------------------------------------------------- avatar */
// The photo, cropped to the face, as an N x N grid: -1 for background, 0 (darkest) to 6 (lightest).

async function avatarGrid(N = 40) {
  const a = config.avatar || {};
  const file = path.join(PROFILE, a.file || 'avatar.jpg');
  const meta = await sharp(file).rotate().metadata();
  const side = Math.min(meta.width, meta.height);
  const c = a.crop || { left: Math.round((meta.width - side) / 2), top: Math.round((meta.height - side) / 2), size: side };
  const R = N * 5;
  const { data } = await sharp(file).rotate()
    .extract({ left: c.left, top: c.top, width: c.size, height: c.size })
    .resize(R, R).removeAlpha().clahe({ width: 40, height: 40, maxSlope: 3 }).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => { const i = (y * R + x) * 3; return [data[i], data[i + 1], data[i + 2]]; };
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const sat = (p) => Math.max(...p) - Math.min(...p);

  // Flood-fill the plain background in from the top and the upper sides.
  const bg = new Uint8Array(R * R);
  const queue = [];
  const seed = (x, y) => { if (!bg[y * R + x] && sat(px(x, y)) < 40) { bg[y * R + x] = 1; queue.push([x, y]); } };
  for (let x = 0; x < R; x++) seed(x, 0);
  for (let y = 0; y < R * 0.7; y++) { seed(0, y); seed(R - 1, y); }
  const ref = queue.length ? queue.map(([x, y]) => px(x, y)).reduce((s, p) => s.map((v, i) => v + p[i] / queue.length), [0, 0, 0]) : [200, 200, 200];
  while (queue.length) {
    const [x, y] = queue.pop();
    const p = px(x, y);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= R || ny >= R || bg[ny * R + nx]) continue;
      const q = px(nx, ny);
      if (dist(p, q) < 9 && dist(q, ref) < 60 && sat(q) < 40) { bg[ny * R + nx] = 1; queue.push([nx, ny]); }
    }
  }

  const cells = [];
  const lum = [];
  for (let r = 0; r < N; r++) {
    const row = [];
    for (let col = 0; col < N; col++) {
      let n = 0, L = 0, b = 0;
      for (let y = r * 5; y < r * 5 + 5; y++) for (let x = col * 5; x < col * 5 + 5; x++) {
        if (bg[y * R + x]) { b++; continue; }
        const p = px(x, y); L += 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; n++;
      }
      if (b > 12) row.push(-1);
      else { row.push(L / n); lum.push(L / n); }
    }
    cells.push(row);
  }
  // Rank the face cells into 7 even groups so the face uses every shade.
  lum.sort((p, q) => p - q);
  const level = (v) => Math.min(6, Math.floor((lum.indexOf(v) / lum.length) * 7));
  return cells.map((row) => row.map((v) => (v < 0 ? -1 : level(v))));
}

/* ----------------------------------------------------------------- cards */

const CARD_TITLE = (t, s) => text(40, 52, s, { size: 16, fill: t.muted });

async function header(mode, ctx) {
  const t = THEMES[mode], A = new Anim(12);
  const W = 1280, H = 420;
  let b = '';

  // Face
  const N = ctx.avatar.length, size = 340, x0 = 40, y0 = 40, cell = size / N, sq = cell * 0.8;
  const face = ramp(t.shades.slice(1), 7); // light: pale -> deep, dark: dim -> bright
  const mid = (N - 1) / 2;
  ctx.avatar.forEach((row, r) => row.forEach((v, c) => {
    const fill = v < 0 ? t.shades[0] : face[mode === 'light' ? 6 - v : v];
    const delay = (Math.hypot(r - mid, c - mid) / (mid * 1.42)) * 1.6 + (v < 0 ? 0.25 : 0);
    b += sqr(x0 + c * cell, y0 + r * cell, sq, fill, A.c('pop', delay));
  }));

  // Name on a contribution grid
  const name = config.name.toUpperCase().slice(0, 8);
  const nameCols = name.length * 6 - 1;
  const cols = Math.max(45, nameCols + 6), rows = 11;
  const gc = Math.min(20, 800 / cols), gs = gc * 0.82;
  const gx = 1240 - cols * gc, gy = 56;
  const sc = Math.floor((cols - nameCols) / 2), sr = 2;
  const lit = new Set();
  [...name].forEach((ch, i) => {
    (GLYPHS[ch] || GLYPHS[' ']).split(' ').forEach((line, r) => [...line].forEach((bit, c) => {
      if (bit === '1') lit.add(`${sc + i * 6 + c},${sr + r}`);
    }));
  });
  const R = rng(hashSeed(config.username));
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
    const v = R();
    // Quiet around the name so it reads; a livelier graph further out
    const near = c >= sc - 1 && c <= sc + nameCols && r >= sr - 1 && r <= sr + 7;
    const lvl = near ? (v < 0.82 ? 0 : 1) : v < 0.5 ? 0 : v < 0.8 ? 1 : v < 0.95 ? 2 : 3;
    b += sqr(gx + c * gc, gy + r * gc, gs, t.shades[lit.has(`${c},${r}`) ? 0 : lvl], A.c('pop', c * 0.03 + R() * 0.3));
  }
  let clipRects = '';
  for (const key of [...lit].sort((p, q) => +p.split(',')[0] - +q.split(',')[0])) {
    const [c, r] = key.split(',').map(Number);
    b += sqr(gx + c * gc, gy + r * gc, gs, t.shades[4], A.c('pop', 1.8 + (c - sc) * 0.045));
    clipRects += sqr(gx + c * gc, gy + r * gc, gs, '#000');
  }
  // A soft light sweeps across the name once it's lit
  const dist = cols * gc + 260;
  A.extra += `@keyframes sweep{0%{transform:translateX(0)}16%,100%{transform:translateX(${dist}px)}}.sweep{animation:sweep ${A.P}s infinite both}`;
  b += `<defs><clipPath id="nm">${clipRects}</clipPath><linearGradient id="sw"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${mode === 'light' ? 0.5 : 0.6}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
  b += `<g clip-path="url(#nm)"><rect x="${r1(gx - 220)}" y="${gy}" width="180" height="${r1(rows * gc)}" fill="url(#sw)" class="sweep ${A.d(4.4)}"/></g>`;

  const ty = gy + rows * gc + 58;
  b += text(gx, ty, clip(config.role, Math.floor((cols * gc) / (22 * CH))), { size: 22, weight: 700, fill: t.text, cls: A.c('rise', 2.6) });
  b += `<g class="${A.c('rise', 2.85)}">${sqr(gx, ty + 25, 12, accent(t, mode), '', 2)}${text(gx + 24, ty + 37, config.location, { size: 18, fill: t.muted })}${text(1240, ty + 37, '@' + config.username, { size: 18, fill: t.muted, anchor: 'end' })}</g>`;

  return { W, H, b, A, alt: `${config.name}: ${config.role}, ${config.location}` };
}

function about(mode) {
  const t = THEMES[mode], A = new Anim(12);
  const items = config.about;
  const top = 104, step = 54, W = 1280, H = top + (items.length - 1) * step + 56;
  let b = CARD_TITLE(t, '$ git log --graph --oneline');
  const lx = 58, ys = items.map((_, i) => top + i * step);
  b += `<path d="M${lx} ${ys[0]}V${ys.at(-1) + 26}" pathLength="1" stroke="${t.shades[2]}" stroke-width="3" stroke-linecap="round" fill="none" class="${A.c('draw', 0.2)}"/>`;
  items.forEach((it, i) => {
    const y = ys[i];
    const hash = crypto.createHash('sha1').update(it.message).digest('hex').slice(0, 7);
    const head = i === 0 ? '(HEAD -> main) ' : '';
    const room = Math.floor((1240 - 90 - (it.date.length + 3) * 17 * CH) / (18 * CH)) - hash.length - head.length - 1;
    b += sqr(lx - 8, y - 8, 16, i === 0 ? accent(t, mode) : t.shades[3], A.c('pop', 0.25 + i * 0.4), 4);
    // Monospace, so each part is placed by its character count instead of relying on spaces
    const cw = 18 * CH, hx = 90 + (hash.length + 1) * cw, mx = hx + (head ? head.length * cw : 0);
    b += `<text y="${y + 6}" font-size="18" class="${A.c('rise', 0.35 + i * 0.4)}"><tspan x="90" fill="${accent(t, mode)}" font-weight="700">${hash}</tspan>${head ? `<tspan x="${r1(hx)}" fill="${accent(t, mode)}" font-weight="700">${esc(head.trim())}</tspan>` : ''}<tspan x="${r1(mx)}" fill="${t.text}">${esc(clip(it.message, room))}</tspan></text>`;
    b += text(1240, y + 6, it.date, { size: 17, fill: t.muted, anchor: 'end', cls: A.c('fade', 0.5 + i * 0.4) });
  });
  return { W, H, b, A, alt: 'About me: ' + items.map((i) => i.message).join('; ') };
}

function stack(mode) {
  const t = THEMES[mode], A = new Anim(12);
  const per = 8, gap = 16, tile = (1200 - (per - 1) * gap) / per;
  const rows = Math.ceil(config.stack.length / per);
  const W = 1280, H = 84 + rows * (tile + gap) - gap + 40;
  let b = CARD_TITLE(t, '$ ls ~/stack');
  config.stack.forEach((s, i) => {
    const x = 40 + (i % per) * (tile + gap), y = 84 + Math.floor(i / per) * (tile + gap);
    b += `<g class="${A.c('flip', 0.15 + i * 0.14)}"><rect x="${r1(x)}" y="${y}" width="${r1(tile)}" height="${r1(tile)}" rx="12" fill="${t.shades[0]}" stroke="${t.border}"/>`;
    b += icon(s.icon, x + tile / 2 - 22, y + 30, 44, t.text);
    b += text(x + tile / 2, y + tile - 22, clip(s.name, 14), { size: 14, fill: t.muted, anchor: 'middle' }) + '</g>';
  });
  return { W, H, b, A, alt: 'Tech stack: ' + config.stack.map((s) => s.name).join(', ') };
}

function stats(mode, ctx) {
  const t = THEMES[mode], A = new Anim(12);
  const W = 630, H = 380, base = 318;
  const s = ctx.data.stats;
  const items = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const max = Math.max(1, ...items.map((i) => i[1]));
  const blocks = (n) => (n <= 0 ? 0 : Math.max(1, Math.round((10 * Math.log10(n + 1)) / Math.log10(max + 1))));
  let b = CARD_TITLE(t, '$ git stats');
  b += `<path d="M30 ${base + 4}H600" stroke="${t.border}" stroke-width="2"/>`;
  const colW = 570 / items.length;
  items.forEach(([label, n], i) => {
    const cx = 30 + colW * (i + 0.5), nb = blocks(n);
    for (let k = 0; k < nb; k++) {
      const fill = t.shades[1 + Math.min(3, Math.floor((k / 10) * 4))];
      b += `<rect x="${r1(cx - 28)}" y="${base - (k + 1) * 19}" width="56" height="15" rx="3" fill="${fill}" class="${A.c('drop', i * 0.3 + k * 0.08)}"/>`;
    }
    b += text(cx, base - nb * 19 - 12, fmt(n), { size: 20, weight: 700, fill: t.text, anchor: 'middle', cls: A.c('rise', i * 0.3 + nb * 0.08 + 0.2) });
    b += text(cx, base + 32, label, { size: 15, fill: t.muted, anchor: 'middle', cls: A.c('fade', i * 0.3) });
  });
  return { W, H, b, A, sample: ctx.data.sample, alt: `GitHub stats: ${items.map(([l, n]) => `${fmt(n)} ${l}`).join(', ')}` };
}

function languages(mode, ctx) {
  const t = THEMES[mode], A = new Anim(12);
  const W = 630, H = 380;
  const all = ctx.data.languages.filter((l) => l.size > 0);
  const total = all.reduce((s, l) => s + l.size, 0) || 1;
  let list = all.slice(0, 5).map((l) => ({ name: l.name, size: l.size }));
  const rest = all.slice(5).reduce((s, l) => s + l.size, 0);
  if (rest > 0) list.push({ name: 'Other', size: rest });
  // Whole percentages that add up to 100
  list = list.map((l) => ({ ...l, raw: (l.size / total) * 100 })).map((l) => ({ ...l, pct: Math.floor(l.raw) }));
  let left = 100 - list.reduce((s, l) => s + l.pct, 0);
  [...list].sort((p, q) => (q.raw - q.pct) - (p.raw - p.pct)).forEach((l) => { if (left > 0) { l.pct++; left--; } });
  list = list.filter((l) => l.pct > 0);
  const colors = ramp([t.shades[4], t.shades[3], t.shades[2], t.shades[1]], Math.max(list.length, 2));

  let b = CARD_TITLE(t, '$ git languages');
  const x0 = 36, y0 = 82, cell = 26.5, sq = 22.5;
  let idx = 0;
  list.forEach((l, li) => {
    for (let k = 0; k < l.pct; k++, idx++) {
      b += sqr(x0 + (idx % 10) * cell, y0 + Math.floor(idx / 10) * cell, sq, colors[li], A.c('pop', idx * 0.022), 4);
    }
  });
  list.forEach((l, li) => {
    const y = 108 + li * 40;
    b += `<g class="${A.c('rise', 0.4 + li * 0.25)}">${sqr(336, y - 13, 16, colors[li], '', 4)}${text(364, y, clip(l.name, 14), { size: 16, fill: t.text })}${text(600, y, l.pct + '%', { size: 16, fill: t.muted, anchor: 'end' })}</g>`;
  });
  return { W, H, b, A, sample: ctx.data.sample, alt: 'Most used languages: ' + list.map((l) => `${l.name} ${l.pct}%`).join(', ') };
}

function streak(mode, ctx) {
  const t = THEMES[mode], A = new Anim(12);
  const W = 1280, H = 316;
  const { days, today } = ctx.data;
  const byDate = new Map(days.map((d) => [d.date, d]));
  const end = day(today);
  const start = addDays(end, -(52 * 7 + end.getUTCDay()));
  const total = 52 * 7 + end.getUTCDay() + 1;
  const { longest, current } = streaks(days);
  const show = longest.len && longest.end >= iso(start) ? longest : current;
  const x0 = 80, y0 = 98, cell = 16.6, sq = 13.4;

  let b = CARD_TITLE(t, '$ git streak');
  ['Mon', 'Wed', 'Fri'].forEach((d, i) => { b += text(40, y0 + (1 + i * 2) * cell + 11, d, { size: 11, fill: t.muted }); });
  let sum = 0, lastMonth = -1;
  const hl = [];
  for (let i = 0; i < total; i++) {
    const date = addDays(start, i), key = iso(date);
    const col = Math.floor(i / 7), row = i % 7;
    const d = byDate.get(key) || { count: 0, level: 0 };
    sum += d.count;
    if (row === 0 && date.getUTCMonth() !== lastMonth) {
      lastMonth = date.getUTCMonth();
      if (col < 51 && (col > 0 || date.getUTCDate() <= 7)) b += text(x0 + col * cell, y0 - 10, date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 11, fill: t.muted });
    }
    const x = x0 + col * cell, y = y0 + row * cell;
    b += sqr(x, y, sq, t.shades[d.level], A.c('pop', col * 0.028 + row * 0.01), 3);
    if (show.len && key >= show.start && key <= show.end) hl.push([x, y]);
  }
  // The streak lights up one day at a time
  const step = Math.min(0.12, 3 / Math.max(1, hl.length));
  const ring = mode === 'light' ? t.shades[3] : t.text;
  hl.forEach(([x, y], k) => {
    b += `<rect x="${r1(x - 1)}" y="${r1(y - 1)}" width="${r1(sq + 2)}" height="${r1(sq + 2)}" rx="3.5" fill="${t.shades[4]}" stroke="${ring}" stroke-width="1.4" class="${A.c('pop', 1.9 + k * step)}"/>`;
  });
  // Legend
  const lx = x0 + 53 * cell - 5 * 16.6 - 40, ly = y0 + 7 * cell + 14;
  b += text(lx - 8, ly + 11, 'Less', { size: 11, fill: t.muted, anchor: 'end' });
  t.shades.forEach((c, i) => { b += sqr(lx + i * 16.6, ly, sq, c, '', 3); });
  b += text(lx + 5 * 16.6 + 4, ly + 11, 'More', { size: 11, fill: t.muted });

  const range = (s) => (s.len ? `${fmtDate(s.start)} - ${fmtDate(s.end)}` : 'no streak yet');
  const blocks = [
    ['contributions', fmt(sum), 'in the last year'],
    ['current streak', `${current.len} ${current.len === 1 ? 'day' : 'days'}`, range(current)],
    ['longest streak', `${longest.len} ${longest.len === 1 ? 'day' : 'days'}`, range(longest)],
  ];
  blocks.forEach(([label, big, sub], i) => {
    const y = 80 + i * 80;
    b += `<g class="${A.c('rise', 1.2 + i * 0.3)}">${text(1000, y, label, { size: 13, fill: t.muted })}${text(1000, y + 30, big, { size: 28, weight: 700, fill: i === 2 ? accent(t, mode) : t.text })}${text(1000, y + 50, sub, { size: 12, fill: t.muted })}</g>`;
  });
  return { W, H, b, A, sample: ctx.data.sample, alt: `Contribution graph: ${fmt(sum)} contributions in the last year, current streak ${current.len} days, longest streak ${longest.len} days` };
}

function projectsHead(mode) {
  const t = THEMES[mode], A = new Anim(12);
  const W = 1280, H = 110;
  let b = text(40, 44, '$ ls ~/projects', { size: 15, fill: t.muted, cls: A.c('fade', 0) });
  b += text(40, 82, "Things I've built", { size: 26, weight: 700, fill: t.text, cls: A.c('rise', 0.2) });
  const R = rng(7);
  for (let c = 0; c < 30; c++) for (let r = 0; r < 3; r++) {
    const v = R(), lvl = v < 0.35 ? 0 : v < 0.6 ? 1 : v < 0.8 ? 2 : v < 0.93 ? 3 : 4;
    b += sqr(1240 - 30 * 17 + c * 17, 30 + r * 17, 13.5, t.shades[lvl], A.c('pop', c * 0.04 + r * 0.03), 3);
  }
  return { W, H, b, A, alt: 'Projects' };
}

function project(mode, p, i) {
  const t = THEMES[mode], A = new Anim(12);
  const W = 630, H = 210;
  const R = rng(hashSeed(p.name));
  let b = '';
  for (let c = 0; c < 8; c++) b += sqr(600 - 8 * 15 + c * 15, 32, 11, t.shades[Math.min(4, 1 + Math.floor(R() * 4))], A.c('pop', 0.1 + c * 0.07), 2.5);
  b += `<g class="${A.c('rise', 0.2)}">${icon('code', 30, 30, 24, accent(t, mode))}${text(64, 50, clip(p.name, 30), { size: 22, weight: 700, fill: accent(t, mode) })}</g>`;
  wrap(p.description, 64, 3).forEach((line, k) => { b += text(30, 92 + k * 24, line, { size: 15, fill: t.text, cls: A.c('fade', 0.45 + k * 0.12) }); });
  let x = 30;
  b += `<g class="${A.c('rise', 0.9)}">${sqr(x, 168, 12, t.shades[3], '', 6)}${text(x + 20, 179, p.language, { size: 14, fill: t.muted })}`;
  x += 20 + p.language.length * 14 * CH + 22;
  for (const tag of p.tags || []) {
    const w = tag.length * 12 * CH + 22;
    if (x + w > 600) break;
    b += `<rect x="${r1(x)}" y="162" width="${r1(w)}" height="24" rx="12" fill="${t.shades[0]}" stroke="${t.border}"/>${text(x + 11, 178, tag, { size: 12, fill: t.muted })}`;
    x += w + 8;
  }
  b += '</g>';
  return { W, H, b, A, alt: `${p.name}: ${p.description}` };
}

function link(mode, l) {
  const t = THEMES[mode], A = new Anim(12);
  const W = 300, H = 90;
  let b = `<g class="${A.c('pop', 0.2)}">${icon(l.icon, 26, 27, 36, t.text)}</g>`;
  b += text(80, 55, clip(l.label, 9), { size: 22, weight: 700, fill: t.text, cls: A.c('rise', 0.4) });
  b += `<path d="M252 52l14-14M256 38h10v10" fill="none" stroke="${accent(t, mode)}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" class="${A.c('fade', 0.6)}"/>`;
  for (let c = 0; c < 4; c++) b += sqr(232 + c * 12, 70, 8, t.shades[1 + c], A.c('pop', 0.5 + c * 0.08), 2);
  return { W, H, b, A, alt: `${l.label}: ${l.url.replace(/^mailto:/, '')}` };
}

function footer(mode) {
  const t = THEMES[mode], A = new Anim(14);
  const W = 1280, H = 220, cw = 18 * CH;
  let b = text(40, 58, '$', { size: 18, fill: t.muted, cls: A.c('fade', 0) });
  [...'git push origin main'].forEach((ch, i) => {
    if (ch !== ' ') b += text(40 + (i + 2) * cw, 58, ch, { size: 18, weight: 700, fill: t.text, cls: A.c('fade', 0.2 + i * 0.06) });
  });
  b += text(40, 98, `To github.com/${config.username}/${config.username}.git`, { size: 16, fill: t.muted, cls: A.c('fade', 1.6) });
  const label = 'Writing objects:';
  b += text(40, 140, label, { size: 16, fill: t.muted, cls: A.c('fade', 1.9) });
  const bx = 40 + (label.length + 1) * 16 * CH;
  for (let i = 0; i < 40; i++) b += sqr(bx + i * 18, 126, 14, t.shades[3], A.c('pop', 2.1 + i * 0.05), 3);
  b += text(bx + 40 * 18 + 10, 140, '100%', { size: 16, weight: 700, fill: t.text, cls: A.c('fade', 4.1) });
  b += text(40, 184, 'Everything up-to-date', { size: 18, weight: 700, fill: accent(t, mode), cls: A.c('rise', 4.4) });
  return { W, H, b, A, alt: 'git push origin main: Everything up-to-date' };
}

/* ----------------------------------------------------------------- write */

async function svg(card, mode) {
  const t = THEMES[mode];
  let body = `<rect x=".5" y=".5" width="${card.W - 1}" height="${card.H - 1}" rx="14" fill="${t.bg}" stroke="${t.border}"/>` + card.b;
  if (card.sample) {
    body += `<rect x="${card.W - 128}" y="22" width="104" height="24" rx="12" fill="${t.shades[0]}" stroke="${t.border}"/>${text(card.W - 76, 38, 'Sample data', { size: 12, fill: t.muted, anchor: 'middle' })}`;
  }
  const css = (await fontFaces(body)) + `text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,monospace}` + card.A.css();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${card.W}" height="${card.H}" viewBox="0 0 ${card.W} ${card.H}" role="img" aria-label="${esc(card.alt)}"><title>${esc(card.alt)}</title><style>${css}</style>${body}</svg>\n`;
}

const data = await loadData();
const ctx = { data, avatar: await avatarGrid(40) };
if (data.sample) console.log('No profile/data/github.json yet: using sample data (the cards say so).');

const plan = [
  ['header', (m) => header(m, ctx)],
  ['about', about],
  ['stack', stack],
  ['stats', (m) => stats(m, ctx)],
  ['languages', (m) => languages(m, ctx)],
  ['streak', (m) => streak(m, ctx)],
  ['projects', projectsHead],
  ...config.projects.map((p, i) => [`project-${i + 1}`, (m) => project(m, p, i)]),
  ...config.links.map((l, i) => [`link-${i + 1}`, (m) => link(m, l)]),
  ['footer', footer],
];

await fs.rm(CARDS, { recursive: true, force: true });
await fs.mkdir(CARDS, { recursive: true });
const alts = {};
for (const [name, make] of plan) {
  for (const mode of MODES) {
    const card = await make(mode);
    alts[name] = card.alt;
    await fs.writeFile(path.join(CARDS, `${name}-${mode}.svg`), await svg(card, mode));
  }
}

/* ---------------------------------------------------------------- README */

const pic = (name, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alts[name])}"></picture>`;
const a = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
const P = (...items) => `<p align="center">\n  ${items.join('\n  ')}\n</p>\n`;

const projectRows = [];
for (let i = 0; i < config.projects.length; i += 2) {
  projectRows.push(P(...config.projects.slice(i, i + 2).map((p, k) => a(p.url, pic(`project-${i + k + 1}`, '49%')))));
}
const readme = [
  `<!-- Generated by profile/render.mjs. Edit profile/config.json instead: the cards and this file are redrawn from it. -->\n`,
  P(pic('header', '100%')),
  P(pic('about', '100%')),
  P(pic('stack', '100%')),
  P(pic('stats', '49%'), pic('languages', '49%')),
  P(pic('streak', '100%')),
  P(pic('projects', '100%')),
  ...projectRows,
  P(...config.links.map((l, i) => a(l.url, pic(`link-${i + 1}`, '23%')))),
  P(pic('footer', '100%')),
].join('\n');
await fs.writeFile(path.join(REPO, 'README.md'), readme);

console.log(`Rendered ${plan.length * 2} cards into profile/cards/ and wrote README.md${data.sample ? ' (sample data)' : ''}.`);
