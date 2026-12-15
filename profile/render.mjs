// Draws every profile card (light and dark) into profile/cards/ and writes README.md.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import * as icons from 'simple-icons';
import subsetFont from 'subset-font';

const root = new URL('../', import.meta.url);
const p = (f) => new URL(f, root);
const config = JSON.parse(await readFile(p('profile/config.json'), 'utf8'));

let data = null;
try { data = JSON.parse(await readFile(p('profile/data/github.json'), 'utf8')); } catch { data = null; }
const SAMPLE = !data;
if (SAMPLE) {
  // Sample data, only used when no fetched data exists. Cards that use it are labelled "Sample data".
  const days = [];
  const start = new Date(Date.UTC(new Date().getUTCFullYear() - 1, new Date().getUTCMonth(), new Date().getUTCDate()));
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 365; i++) {
    const d = new Date(start.getTime() + i * 864e5);
    days.push({ date: d.toISOString().slice(0, 10), count: rnd() < 0.55 ? 0 : Math.floor(rnd() * 9), weekday: d.getUTCDay() });
  }
  data = {
    stats: { commits: 420, pullRequests: 24, issues: 9, stars: 13, repos: 18 },
    languages: [{ name: 'Python', size: 50 }, { name: 'Jupyter Notebook', size: 30 }, { name: 'HTML', size: 12 }, { name: 'TypeScript', size: 8 }],
    calendar: { total: days.reduce((a, d) => a + d.count, 0), days },
  };
}

// ---------- theme ----------
const THEME = {
  light: { bg: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', sub: '#7A5E5A', sq: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'] },
  dark: { bg: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', sub: '#A98F8B', sq: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'] },
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t = 0.5) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
const ramp7 = (sq) => [sq[0], sq[1], mix(sq[1], sq[2]), sq[2], mix(sq[2], sq[3]), sq[3], sq[4]];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => n >= 10000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : n.toLocaleString('en-US');

// ---------- fonts ----------
const FONT = {
  400: await readFile(p('profile/fonts/JetBrainsMono-Regular.ttf')),
  700: await readFile(p('profile/fonts/JetBrainsMono-Bold.ttf')),
};
async function fontCss(text) {
  const chars = [...new Set(text + ' ')].join('');
  let css = '';
  for (const w of [400, 700]) {
    const buf = await subsetFont(FONT[w], chars, { targetFormat: 'woff2' });
    css += '@font-face{font-family:"JBM";font-weight:' + w + ';src:url(data:font/woff2;base64,' + buf.toString('base64') + ') format("woff2")}';
  }
  return css;
}

// ---------- line icons (used when simple-icons has no logo) ----------
const LINE = {
  tree: 'M12 3v6M12 9l-6 5M12 9l6 5M6 14v4M18 14v4M12 9v9M4 18h4M10 18h4M16 18h4',
  bars: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  chart: 'M5 20V12M10 20V8M15 20V4M20 20v-9',
  db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  plus: 'M12 3v18M3 12h18M6 6v4M4 8h4M18 14v4M16 16h4',
  grid: 'M3 4h18v16H3zM3 9h18M3 14h18M9 4v16M15 4v16',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  in: 'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8 10v7M8 7v.5M12 17v-7M12 13c0-2 1.5-3 3-3s2 1 2 3v4',
};
function logo(item, x, y, size, color) {
  const ic = item.icon && icons[item.icon];
  if (ic) return '<path transform="translate(' + x + ' ' + y + ') scale(' + r2(size / 24) + ')" d="' + ic.path + '" fill="' + color + '"/>';
  const d = LINE[item.line || 'grid'];
  return '<path transform="translate(' + x + ' ' + y + ') scale(' + r2(size / 24) + ')" d="' + d + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
}

// ---------- card shell ----------
// Every card loops: build, hold, clear, build again. Each animated element gets a delay so the build ripples.
function keyframes(P) {
  const pc = (s) => r2((s / P) * 100) + '%';
  const holdEnd = pc(P - 1.3), clearEnd = pc(P - 0.6);
  return [
    '@keyframes pop{0%{opacity:0;transform:scale(.2)}' + pc(0.32) + '{opacity:1;transform:scale(1.18)}' + pc(0.5) + '{opacity:1;transform:scale(1)}' + holdEnd + '{opacity:1;transform:scale(1)}' + clearEnd + ',100%{opacity:0;transform:scale(.2)}}',
    '@keyframes fade{0%{opacity:0;transform:translateY(6px)}' + pc(0.45) + '{opacity:1;transform:none}' + holdEnd + '{opacity:1;transform:none}' + clearEnd + ',100%{opacity:0;transform:none}}',
    '@keyframes flip{0%{opacity:0;transform:scaleX(0)}' + pc(0.25) + '{opacity:1;transform:scaleX(-.6)}' + pc(0.55) + '{opacity:1;transform:scaleX(1)}' + holdEnd + '{opacity:1;transform:scaleX(1)}' + clearEnd + ',100%{opacity:0;transform:scaleX(0)}}',
    '@keyframes drop{0%{opacity:0;transform:translateY(-70px)}' + pc(0.35) + '{opacity:1;transform:translateY(3px)}' + pc(0.5) + '{opacity:1;transform:none}' + holdEnd + '{opacity:1;transform:none}' + clearEnd + ',100%{opacity:0;transform:none}}',
    '@keyframes lit{0%{opacity:0}' + pc(0.3) + '{opacity:1}' + holdEnd + '{opacity:1}' + clearEnd + ',100%{opacity:0}}',
    '@keyframes draw{0%{stroke-dashoffset:var(--len)}' + pc(2.4) + '{stroke-dashoffset:0}' + holdEnd + '{stroke-dashoffset:0;opacity:1}' + clearEnd + ',100%{stroke-dashoffset:0;opacity:0}}',
    '@keyframes sweep{0%{transform:translateX(0);opacity:0}' + pc(0.1) + '{opacity:1}' + pc(1.6) + '{transform:translateX(var(--dist));opacity:1}' + pc(1.7) + ',100%{transform:translateX(var(--dist));opacity:0}}',
  ].join('');
}
const A = (name, delay, P) => ' class="a ' + name + '" style="animation-delay:' + r2(delay) + 's"';

async function card({ w, h, mode, title, body, texts, P = 12, sample = false }) {
  const T = THEME[mode];
  let extra = '';
  let all = texts.join('') + (sample ? 'Sample data' : '');
  if (sample) extra = '<text x="' + (w - 22) + '" y="30" text-anchor="end" font-size="12" fill="' + T.sub + '" font-weight="700">Sample data</text>';
  const css = await fontCss(all);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(title) + '">' +
    '<title>' + esc(title) + '</title>' +
    '<style>' + css + 'text{font-family:"JBM",ui-monospace,monospace}' +
    '.a{animation-duration:' + P + 's;animation-iteration-count:infinite;animation-fill-mode:backwards;animation-timing-function:cubic-bezier(.3,.7,.4,1);transform-box:fill-box;transform-origin:center}' +
    '.pop{animation-name:pop}.fade{animation-name:fade}.flip{animation-name:flip}.drop{animation-name:drop}.lit{animation-name:lit}.draw{animation-name:draw;animation-timing-function:linear}.sweep{animation-name:sweep;animation-timing-function:ease-in-out}' +
    keyframes(P) +
    '@media (prefers-reduced-motion:reduce){.a{animation:none!important}.sweep{display:none}}</style>' +
    '<rect x=".5" y=".5" width="' + (w - 1) + '" height="' + (h - 1) + '" rx="14" fill="' + T.bg + '" stroke="' + T.border + '"/>' +
    body + extra + '</svg>';
}

// ---------- 5x7 pixel font ----------
const PIX = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110', C: '01110 10001 10000 10000 10000 10001 01110',
  D: '11110 10001 10001 10001 10001 10001 11110', E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001', I: '01110 00100 00100 00100 00100 00100 01110',
  J: '00111 00010 00010 00010 00010 10010 01100', K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001', O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000', Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100', U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100', W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111', ' ': '00000 00000 00000 00000 00000 00000 00000',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110', 2: '01110 10001 00001 00010 00100 01000 11111',
  3: '11110 00001 00001 01110 00001 00001 11110', 4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000', 8: '01110 10001 10001 01110 10001 10001 01110',
  9: '01110 10001 10001 01111 00001 00010 01100',
};

// ---------- 1. Header ----------
async function avatarLevels() {
  const c = config.photoCrop;
  const img = sharp(await readFile(p(config.photo))).flatten({ background: '#ffffff' });
  const meta = await img.metadata();
  const crop = c ? { left: c.left, top: c.top, width: Math.min(c.size, meta.width - c.left), height: Math.min(c.size, meta.height - c.top) } : null;
  let pipe = sharp(await readFile(p(config.photo))).flatten({ background: '#ffffff' });
  if (crop) pipe = pipe.extract(crop);
  const { data: px } = await pipe.resize(40, 40, { fit: 'cover', position: 'attention' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // Background = the plain backdrop: light, low-saturation pixels, or a strongly blue backdrop.
  const cells = [];
  for (let i = 0; i < 1600; i++) {
    const [r, g, b] = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const bg = (lum > 215 && sat < 30) || (b > r + 25 && b >= g);
    cells.push({ lum, bg });
  }
  const fg = cells.filter((c) => !c.bg).map((c) => c.lum).sort((a, b) => a - b);
  const lo = fg[Math.floor(fg.length * 0.03)] ?? 0, hi = fg[Math.floor(fg.length * 0.97)] ?? 255;
  return cells.map((c) => (c.bg ? null : Math.min(1, Math.max(0, (c.lum - lo) / (hi - lo || 1)))));
}
const AVATAR = await avatarLevels();

async function header(mode) {
  const T = THEME[mode], R = ramp7(T.sq), P = 14;
  const W = 1280, H = 420;
  let s = '';
  // photo as 40x40 grid
  const cell = 7.6, gap = 1.4, ox = 30, oy = 30;
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const v = AVATAR[y * 40 + x];
    let lvl = 0;
    if (v !== null) lvl = mode === 'light' ? 1 + Math.min(5, Math.floor((1 - v) * 6)) : 1 + Math.min(5, Math.floor(v * 6));
    const d = 0.1 + ((x + y) / 78) * 2.3 + ((x * 7 + y * 13) % 10) * 0.012;
    s += '<rect x="' + r2(ox + x * (cell + gap)) + '" y="' + r2(oy + y * (cell + gap)) + '" width="' + cell + '" height="' + cell + '" rx="2" fill="' + R[lvl] + '"' + A('pop', d, P) + '/>';
  }
  // name on a contribution-style grid
  const name = config.shortName.toUpperCase();
  const cols = name.length * 6 + 1, rows = 9;
  const avail = W - 440 - 40;
  const pitch = Math.min(15, Math.floor((avail / cols) * 10) / 10), sz = r2(pitch * 0.8);
  const nx = 440 + (avail - cols * pitch) / 2, ny = 70;
  const on = new Set();
  [...name].forEach((ch, i) => {
    const rowsBits = (PIX[ch] || PIX[' ']).split(' ');
    rowsBits.forEach((bits, ry) => [...bits].forEach((b, rx) => { if (b === '1') on.add((1 + i * 6 + rx) + ',' + (1 + ry)); }));
  });
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let lit = '', clip = '';
  for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
    const r = rnd(); const lvl = r < 0.62 ? 0 : r < 0.9 ? 1 : 2;
    const X = r2(nx + x * pitch), Y = r2(ny + y * pitch);
    s += '<rect x="' + X + '" y="' + Y + '" width="' + sz + '" height="' + sz + '" rx="2" fill="' + T.sq[lvl] + '"' + A('pop', 0.2 + x * 0.025 + y * 0.03, P) + '/>';
    if (on.has(x + ',' + y)) {
      lit += '<rect x="' + X + '" y="' + Y + '" width="' + sz + '" height="' + sz + '" rx="2" fill="' + T.sq[4] + '"' + A('lit', 2.6 + x * 0.035, P) + '/>';
      clip += '<rect x="' + X + '" y="' + Y + '" width="' + sz + '" height="' + sz + '" rx="2"/>';
    }
  }
  s += lit;
  const gw = cols * pitch;
  s += '<defs><clipPath id="nm">' + clip + '</clipPath><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="' + (mode === 'dark' ? 0.55 : 0.6) + '"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>';
  s += '<g clip-path="url(#nm)"><rect x="' + r2(nx - 140) + '" y="' + ny + '" width="140" height="' + r2(rows * pitch) + '" fill="url(#sw)" style="--dist:' + r2(gw + 140) + 'px;animation-delay:' + r2(2.6 + cols * 0.035 + 0.2) + 's" class="a sweep"/></g>';
  const ty = ny + rows * pitch + 52;
  const texts = [config.role, config.location, config.fullName, '@' + config.displayLogin, '·'];
  s += '<text x="' + r2(nx) + '" y="' + r2(ty) + '" font-size="22" font-weight="700" fill="' + T.text + '"' + A('fade', 3.2, P) + '>' + esc(config.fullName) + '</text>';
  s += '<text x="' + r2(nx) + '" y="' + r2(ty + 34) + '" font-size="17" fill="' + T.text + '"' + A('fade', 3.4, P) + '>' + esc(config.role) + '</text>';
  s += '<g' + A('fade', 3.6, P) + '><rect x="' + r2(nx) + '" y="' + r2(ty + 54) + '" width="12" height="12" rx="2" fill="' + T.sq[3] + '"/><text x="' + r2(nx + 22) + '" y="' + r2(ty + 65) + '" font-size="15" fill="' + T.sub + '">' + esc(config.location + '  ·  @' + config.displayLogin) + '</text></g>';
  return card({ w: W, h: H, mode, title: config.fullName + ': ' + config.role + ', ' + config.location, body: s, texts: [...texts, config.location + '  ·  @' + config.displayLogin], P });
}

// ---------- 2. About (git log --graph) ----------
async function about(mode) {
  const T = THEME[mode], P = 13;
  const items = config.about;
  const lh = 40, top = 92, W = 1280, H = top + items.length * lh + 28;
  let s = '', texts = ['$ git log --graph --oneline', '(HEAD -> main)', '*'];
  s += '<text x="40" y="52" font-size="16" fill="' + T.sub + '"' + A('fade', 0, P) + '><tspan fill="' + T.sq[3] + '">$</tspan> git log --graph --oneline</text>';
  const gx = 52, y0 = top, y1 = top + (items.length - 1) * lh;
  const len = y1 - y0 + 4;
  s += '<line x1="' + gx + '" y1="' + y0 + '" x2="' + gx + '" y2="' + y1 + '" stroke="' + T.sq[2] + '" stroke-width="3" stroke-dasharray="' + len + '" style="--len:' + len + ';animation-delay:.3s" class="a draw"/>';
  items.forEach((it, i) => {
    const y = top + i * lh, d = 0.3 + i * (2.4 / items.length);
    const h = createHash('sha1').update(it.message).digest('hex').slice(0, 7);
    texts.push(h, it.message, it.date);
    s += '<rect x="' + (gx - 8) + '" y="' + (y - 8) + '" width="16" height="16" rx="3" fill="' + (i === 0 ? T.sq[4] : T.sq[3]) + '"' + A('pop', d, P) + '/>';
    let t = '<tspan fill="' + T.sq[i === 0 ? 4 : 3] + '" font-weight="700">' + h + '</tspan> ';
    if (i === 0) t += '<tspan fill="' + T.sq[3] + '" font-weight="700">(HEAD -&gt; main)</tspan> ';
    t += '<tspan fill="' + T.text + '">' + esc(it.message) + '</tspan>';
    s += '<g' + A('fade', d + 0.1, P) + '><text x="' + (gx + 30) + '" y="' + (y + 6) + '" font-size="17">' + t + '</text>' +
      '<text x="' + (W - 40) + '" y="' + (y + 6) + '" font-size="15" text-anchor="end" fill="' + T.sub + '">' + esc(it.date) + '</text></g>';
  });
  return card({ w: W, h: H, mode, title: 'About ' + config.fullName + ' as a git log: ' + items.map((i) => i.message).join('; '), body: s, texts: [...texts, '$ -> '], P });
}

// ---------- 3. Stack ----------
async function stack(mode) {
  const T = THEME[mode], P = 12;
  const items = config.stack.slice(0, 16), perRow = 8;
  const W = 1280, tw = 136, gapX = (W - 80 - perRow * tw) / (perRow - 1), th = 120, top = 72;
  const rowsN = Math.ceil(items.length / perRow), H = top + rowsN * (th + 16) + 22;
  let s = '<text x="40" y="46" font-size="18" font-weight="700" fill="' + T.text + '"' + A('fade', 0, P) + '>stack<tspan fill="' + T.sub + '" font-weight="400">  ' + items.length + ' tools</tspan></text>';
  items.forEach((it, i) => {
    const col = i % perRow, row = Math.floor(i / perRow);
    const x = 40 + col * (tw + gapX), y = top + row * (th + 16), d = 0.2 + i * 0.16;
    s += '<g' + A('flip', d, P) + '><rect x="' + r2(x) + '" y="' + y + '" width="' + tw + '" height="' + th + '" rx="10" fill="' + T.sq[0] + '" stroke="' + T.border + '"/>' +
      logo(it, r2(x + tw / 2 - 20), y + 20, 40, mode === 'dark' ? T.sq[4] : T.sq[4]) +
      '<text x="' + r2(x + tw / 2) + '" y="' + (y + 96) + '" font-size="14" text-anchor="middle" fill="' + T.text + '">' + esc(it.name) + '</text></g>';
  });
  return card({ w: W, h: H, mode, title: 'Tech stack: ' + items.map((i) => i.name).join(', '), body: s, texts: ['stack', items.length + ' tools', ...items.map((i) => i.name)], P });
}

// ---------- 4. Stats ----------
async function stats(mode) {
  const T = THEME[mode], P = 12, W = 630, H = 360;
  const st = data.stats;
  const list = [['commits', st.commits], ['PRs', st.pullRequests], ['issues', st.issues], ['stars', st.stars], ['repos', st.repos]];
  const maxB = 9, bs = 18, bg = 4, base = H - 52;
  const maxLog = Math.max(...list.map(([, v]) => Math.log10(v + 1)), 1);
  let s = '<text x="28" y="44" font-size="18" font-weight="700" fill="' + T.text + '"' + A('fade', 0, P) + '>stats</text>';
  const colW = (W - 56) / list.length;
  list.forEach(([label, v], i) => {
    const n = v === 0 ? 0 : Math.max(1, Math.round((Math.log10(v + 1) / maxLog) * maxB));
    const cx = 28 + colW * i + colW / 2;
    for (let b = 0; b < n; b++) {
      const lvl = 1 + Math.min(3, Math.floor((b / maxB) * 4));
      const y = base - (b + 1) * (bs + bg);
      for (let k = 0; k < 2; k++) s += '<rect x="' + r2(cx - bs - bg / 2 + k * (bs + bg)) + '" y="' + y + '" width="' + bs + '" height="' + bs + '" rx="3" fill="' + T.sq[lvl] + '"' + A('drop', 0.2 + i * 0.25 + b * 0.12, P) + '/>';
    }
    const topY = base - n * (bs + bg) - 12;
    s += '<text x="' + r2(cx) + '" y="' + topY + '" font-size="22" font-weight="700" text-anchor="middle" fill="' + T.text + '"' + A('fade', 0.4 + i * 0.25 + n * 0.12, P) + '>' + fmt(v) + '</text>';
    s += '<text x="' + r2(cx) + '" y="' + (base + 26) + '" font-size="14" text-anchor="middle" fill="' + T.sub + '"' + A('fade', 0.1, P) + '>' + label + '</text>';
  });
  s += '<line x1="28" x2="' + (W - 28) + '" y1="' + (base + 2) + '" y2="' + (base + 2) + '" stroke="' + T.border + '" stroke-width="2"/>';
  return card({ w: W, h: H, mode, title: 'GitHub stats: ' + list.map(([l, v]) => v + ' ' + l).join(', '), body: s, texts: ['stats', ...list.map(([l, v]) => l + fmt(v))], P, sample: SAMPLE });
}

// ---------- 5. Languages ----------
async function languages(mode) {
  const T = THEME[mode], P = 12, W = 630, H = 360;
  const total = data.languages.reduce((a, l) => a + l.size, 0) || 1;
  let langs = data.languages.slice(0, 5).map((l) => ({ name: l.name, pct: (l.size / total) * 100 }));
  const rest = 100 - langs.reduce((a, l) => a + l.pct, 0);
  if (data.languages.length > 5 && rest > 0.05) langs.push({ name: 'Other', pct: rest });
  // largest remainder so the grid has exactly 100 squares
  const fl = langs.map((l) => Math.floor(l.pct));
  let left = 100 - fl.reduce((a, b) => a + b, 0);
  langs.map((l, i) => [l.pct - fl[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { fl[i]++; left--; } });
  const shades = [T.sq[4], T.sq[3], T.sq[2], mix(T.sq[2], T.sq[1]), T.sq[1], mix(T.sq[1], T.sq[0], 0.4)];
  const cells = [];
  fl.forEach((n, i) => { for (let k = 0; k < n; k++) cells.push(i); });
  let s = '<text x="28" y="44" font-size="18" font-weight="700" fill="' + T.text + '"' + A('fade', 0, P) + '>languages</text>';
  const cs = 22, g = 4, ox = 28, oy = 70;
  cells.forEach((li, idx) => {
    const x = idx % 10, y = Math.floor(idx / 10);
    s += '<rect x="' + (ox + x * (cs + g)) + '" y="' + (oy + y * (cs + g)) + '" width="' + cs + '" height="' + cs + '" rx="4" fill="' + shades[li] + '"' + A('pop', 0.2 + idx * 0.028, P) + '/>';
  });
  const texts = ['languages', '%'];
  langs.forEach((l, i) => {
    const y = 92 + i * 38, label = l.name, pct = (l.pct < 1 ? l.pct.toFixed(1) : Math.round(l.pct)) + '%';
    texts.push(label, pct);
    s += '<g' + A('fade', 0.4 + i * 0.3, P) + '><rect x="320" y="' + (y - 13) + '" width="16" height="16" rx="3" fill="' + shades[i] + '"/>' +
      '<text x="346" y="' + y + '" font-size="15" fill="' + T.text + '">' + esc(label) + '</text>' +
      '<text x="' + (W - 28) + '" y="' + y + '" font-size="15" text-anchor="end" fill="' + T.sub + '">' + pct + '</text></g>';
  });
  return card({ w: W, h: H, mode, title: 'Languages: ' + langs.map((l) => l.name + ' ' + l.pct.toFixed(1) + '%').join(', '), body: s, texts, P, sample: SAMPLE });
}

// ---------- 6. Streak ----------
function streaks(days) {
  let longest = { len: 0, start: null, end: null }, cur = { len: 0, start: null };
  for (const d of days) {
    if (d.count > 0) { if (!cur.len) cur.start = d.date; cur.len++; if (cur.len > longest.len) longest = { len: cur.len, start: cur.start, end: d.date }; }
    else cur = { len: 0, start: null };
  }
  // current streak: ends today, or yesterday if today has nothing yet
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  let c = 0, cs = null, ce = i >= 0 ? days[i].date : null;
  while (i >= 0 && days[i].count > 0) { c++; cs = days[i].date; i--; }
  return { longest, current: { len: c, start: cs, end: c ? ce : null } };
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dshort = (s) => s ? MON[+s.slice(5, 7) - 1] + ' ' + +s.slice(8, 10) + (s.slice(0, 4) !== String(new Date().getUTCFullYear()) ? ', ' + s.slice(0, 4) : '') : '-';

async function streak(mode) {
  const T = THEME[mode], P = 14, W = 1280, H = 250;
  const days = data.calendar.days;
  const { longest, current } = streaks(days);
  const max = Math.max(...days.map((d) => d.count), 1);
  const lvl = (c) => (c === 0 ? 0 : 1 + Math.min(3, Math.floor((c / max) * 4)));
  const cs = 13, g = 3, ox = 28, oy = 64;
  let s = '<text x="28" y="44" font-size="18" font-weight="700" fill="' + T.text + '"' + A('fade', 0, P) + '>contributions<tspan fill="' + T.sub + '" font-weight="400">  last 12 months</tspan></text>';
  const firstW = days.length ? days[0].weekday : 0;
  const pos = days.map((d, i) => { const k = i + firstW; return [Math.floor(k / 7), k % 7]; });
  const texts = ['contributions', 'last 12 months', 'Sun', 'Mon', 'Wed', 'Fri', ...MON];
  let monthLbl = '';
  days.forEach((d, i) => {
    const [wx, wy] = pos[i];
    s += '<rect x="' + (ox + wx * (cs + g)) + '" y="' + (oy + 16 + wy * (cs + g)) + '" width="' + cs + '" height="' + cs + '" rx="2.5" fill="' + T.sq[lvl(d.count)] + '"' + A('pop', 0.1 + wx * 0.028 + wy * 0.02, P) + '/>';
    if (d.date.slice(8) === '01' && wx < 52) monthLbl += '<text x="' + (ox + wx * (cs + g)) + '" y="' + (oy + 8) + '" font-size="11" fill="' + T.sub + '">' + MON[+d.date.slice(5, 7) - 1] + '</text>';
  });
  s += '<g' + A('fade', 0.2, P) + '>' + monthLbl + '</g>';
  // longest streak lights up one day at a time
  if (longest.len) {
    const si = days.findIndex((d) => d.date === longest.start);
    const step = Math.min(0.18, 3 / longest.len);
    for (let k = 0; k < longest.len; k++) {
      const [wx, wy] = pos[si + k];
      s += '<rect x="' + (ox + wx * (cs + g) - 1) + '" y="' + (oy + 16 + wy * (cs + g) - 1) + '" width="' + (cs + 2) + '" height="' + (cs + 2) + '" rx="3" fill="' + T.sq[4] + '" stroke="' + T.text + '" stroke-opacity=".55" stroke-width="1.2"' + A('lit', 2.0 + k * step, P) + '/>';
    }
  }
  const sx = ox + 54 * (cs + g) + 26;
  const blocks = [
    ['total', fmt(data.calendar.total), days.length ? dshort(days[0].date) + ' - ' + dshort(days[days.length - 1].date) : ''],
    ['current streak', current.len + (current.len === 1 ? ' day' : ' days'), current.len ? dshort(current.start) + ' - ' + dshort(current.end) : 'no streak right now'],
    ['longest streak', longest.len + (longest.len === 1 ? ' day' : ' days'), longest.len ? dshort(longest.start) + ' - ' + dshort(longest.end) : '-'],
  ];
  blocks.forEach(([l, v, sub], i) => {
    const y = 74 + i * 56;
    texts.push(l, v, sub);
    s += '<g' + A('fade', 1.2 + i * 0.4, P) + '><text x="' + sx + '" y="' + y + '" font-size="13" fill="' + T.sub + '">' + l + '</text>' +
      '<text x="' + sx + '" y="' + (y + 24) + '" font-size="21" font-weight="700" fill="' + (i === 2 ? T.sq[4] : T.text) + '">' + esc(v) + '</text>' +
      '<text x="' + (W - 28) + '" y="' + (y + 24) + '" font-size="12" text-anchor="end" fill="' + T.sub + '">' + esc(sub) + '</text></g>';
  });
  return card({ w: W, h: H, mode, title: 'Contributions: ' + data.calendar.total + ' in the last year, current streak ' + current.len + ' days, longest streak ' + longest.len + ' days', body: s, texts, P, sample: SAMPLE });
}

// ---------- 7. Projects ----------
async function projectsHeading(mode) {
  const T = THEME[mode], P = 12, W = 1280, H = 84;
  let s = '<text x="40" y="51" font-size="20" font-weight="700" fill="' + T.text + '"' + A('fade', 0, P) + '>projects<tspan fill="' + T.sub + '" font-weight="400" font-size="15">  ' + config.projects.length + ' repos, tap a card to open it</tspan></text>';
  for (let i = 0; i < 24; i++) s += '<rect x="' + (W - 40 - (24 - i) * 17) + '" y="34" width="13" height="13" rx="2.5" fill="' + T.sq[(i * 7) % 5] + '"' + A('pop', 0.2 + i * 0.05, P) + '/>';
  return card({ w: W, h: H, mode, title: 'Projects', body: s, texts: ['projects', config.projects.length + ' repos, tap a card to open it'], P });
}
function wrap(text, n) {
  const out = []; let line = '';
  for (const w of text.split(' ')) { if ((line + ' ' + w).trim().length > n) { out.push(line.trim()); line = w; } else line += ' ' + w; }
  if (line.trim()) out.push(line.trim());
  return out;
}
async function project(mode, pr, idx) {
  const T = THEME[mode], P = 12, W = 630, H = 200;
  let s = '<g' + A('fade', 0.1, P) + '>' + logo({ line: 'grid', icon: 'siGithub' }, 28, 26, 22, T.sub) +
    '<text x="62" y="44" font-size="19" font-weight="700" fill="' + T.text + '">' + esc(pr.name) + '</text></g>';
  s += '<text x="' + (W - 28) + '" y="44" font-size="12" text-anchor="end" fill="' + T.sub + '"' + A('fade', 0.2, P) + '>' + esc('t31sha/' + pr.repo).slice(0, 44) + '</text>';
  const lines = wrap(pr.description, 54);
  lines.slice(0, 3).forEach((l, i) => { s += '<text x="28" y="' + (84 + i * 22) + '" font-size="15" fill="' + T.text + '" fill-opacity=".9"' + A('fade', 0.4 + i * 0.15, P) + '>' + esc(l) + '</text>'; });
  let tx = 28; const ty = H - 32;
  s += '<g' + A('pop', 1.0, P) + '><circle cx="' + (tx + 6) + '" cy="' + (ty - 5) + '" r="6" fill="' + (pr.languageColor || T.sq[3]) + '"/></g>';
  s += '<text x="' + (tx + 18) + '" y="' + ty + '" font-size="13" fill="' + T.sub + '"' + A('fade', 1.0, P) + '>' + esc(pr.language) + '</text>';
  tx += 18 + pr.language.length * 7.8 + 18;
  pr.tags.forEach((t, i) => {
    const w = t.length * 7.4 + 18;
    s += '<g' + A('pop', 1.2 + i * 0.18, P) + '><rect x="' + r2(tx) + '" y="' + (ty - 18) + '" width="' + r2(w) + '" height="24" rx="6" fill="' + T.sq[1] + '" fill-opacity="' + (mode === 'dark' ? 0.8 : 0.7) + '"/>' +
      '<text x="' + r2(tx + w / 2) + '" y="' + (ty - 1) + '" font-size="12" text-anchor="middle" fill="' + T.text + '">' + esc(t) + '</text></g>';
    tx += w + 8;
  });
  for (let i = 0; i < 6; i++) s += '<rect x="' + (W - 28 - (6 - i) * 14) + '" y="' + (ty - 14) + '" width="10" height="10" rx="2" fill="' + T.sq[1 + ((i + idx) % 4)] + '"' + A('pop', 0.6 + i * 0.08, P) + '/>';
  return card({ w: W, h: H, mode, title: pr.name + ': ' + pr.description, body: s, texts: [pr.name, 't31sha/' + pr.repo, pr.description, pr.language, ...pr.tags], P });
}

// ---------- 8. Links ----------
async function link(mode, ln, i) {
  const T = THEME[mode], P = 12, W = 300, H = 96;
  let s = '<g' + A('flip', 0.2 + i * 0.25, P) + '><rect x="18" y="24" width="48" height="48" rx="10" fill="' + T.sq[0] + '" stroke="' + T.border + '"/>' + logo(ln, 30, 36, 24, T.sq[4]) + '</g>';
  s += '<text x="84" y="46" font-size="18" font-weight="700" fill="' + T.text + '"' + A('fade', 0.4 + i * 0.25, P) + '>' + esc(ln.name) + '</text>';
  const lab = ln.label.length > 22 ? ln.label.slice(0, 21) + '…' : ln.label;
  s += '<text x="84" y="68" font-size="12" fill="' + T.sub + '"' + A('fade', 0.5 + i * 0.25, P) + '>' + esc(lab) + '</text>';
  return card({ w: W, h: H, mode, title: ln.name + ': ' + ln.label, body: s, texts: [ln.name, lab], P });
}

// ---------- 9. Footer ----------
async function footer(mode) {
  const T = THEME[mode], P = 12, W = 1280, H = 170;
  let s = '<text x="40" y="52" font-size="17" fill="' + T.text + '"' + A('fade', 0, P) + '><tspan fill="' + T.sq[3] + '">$</tspan> git push origin main</text>';
  const n = 48, cs = 16, g = 5;
  for (let i = 0; i < n; i++) s += '<rect x="' + (40 + i * (cs + g)) + '" y="78" width="' + cs + '" height="' + cs + '" rx="3" fill="' + T.sq[1 + Math.min(3, Math.floor((i / n) * 4))] + '"' + A('pop', 0.6 + i * 0.045, P) + '/>';
  const end = 0.6 + n * 0.045;
  s += '<text x="' + (40 + n * (cs + g) + 10) + '" y="92" font-size="14" fill="' + T.sub + '"' + A('fade', end, P) + '>100%</text>';
  s += '<text x="40" y="132" font-size="17" fill="' + T.sq[4] + '" font-weight="700"' + A('fade', end + 0.3, P) + '>Everything up-to-date</text>';
  s += '<text x="' + (W - 40) + '" y="132" font-size="13" text-anchor="end" fill="' + T.sub + '"' + A('fade', end + 0.5, P) + '>' + esc((SAMPLE ? 'sample data' : 'updated ' + data.fetchedAt.slice(0, 10)) + ' · github.com/' + config.username) + '</text>';
  return card({ w: W, h: H, mode, title: 'git push origin main: Everything up-to-date', body: s, texts: ['$ git push origin main', '100%', 'Everything up-to-date', (SAMPLE ? 'sample data' : 'updated ' + data.fetchedAt.slice(0, 10)) + ' · github.com/' + config.username], P });
}

// ---------- write ----------
await mkdir(p('profile/cards/'), { recursive: true });
const out = [];
async function emit(name, fn) {
  for (const mode of ['light', 'dark']) {
    const svg = await fn(mode);
    await writeFile(p('profile/cards/' + name + '-' + mode + '.svg'), svg);
    out.push(name + '-' + mode + '.svg ' + Math.round(svg.length / 1024) + 'KB');
  }
}
await emit('header', header);
await emit('about', about);
await emit('stack', stack);
await emit('stats', stats);
await emit('languages', languages);
await emit('streak', streak);
await emit('projects', projectsHeading);
for (const [i, pr] of config.projects.entries()) await emit('project-' + (i + 1), (m) => project(m, pr, i));
for (const [i, ln] of config.links.entries()) await emit('link-' + (i + 1), (m) => link(m, ln, i));
await emit('footer', footer);

const pic = (name, alt, width) => '<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/' + name + '-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/' + name + '-light.svg"><img alt="' + esc(alt) + '" src="profile/cards/' + name + '-dark.svg" width="' + width + '"></picture>';
const a = (url, inner) => '<a href="' + esc(url) + '">' + inner + '</a>';
const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->',
  '<p align="center">' + pic('header', config.fullName + ', ' + config.role + ', ' + config.location, '100%') + '</p>',
  '<p align="center">' + pic('about', 'About me as a git log', '100%') + '</p>',
  '<p align="center">' + pic('stack', 'Tech stack: ' + config.stack.map((s) => s.name).join(', '), '100%') + '</p>',
  '<p align="center">' + pic('stats', 'GitHub stats: commits, pull requests, issues, stars and repos', '49%') + ' ' + pic('languages', 'Top languages as a 10 by 10 grid', '49%') + '</p>',
  '<p align="center">' + pic('streak', 'Contribution graph with current and longest streak', '100%') + '</p>',
  '<p align="center">' + pic('projects', 'Projects', '100%') + '</p>',
  '<p align="center">' + a(config.projects[0].link, pic('project-1', config.projects[0].name, '49%')) + ' ' + a(config.projects[1].link, pic('project-2', config.projects[1].name, '49%')) + '</p>',
  '<p align="center">' + a(config.projects[2].link, pic('project-3', config.projects[2].name, '49%')) + ' ' + a(config.projects[3].link, pic('project-4', config.projects[3].name, '49%')) + '</p>',
  '<p align="center">' + config.links.map((l, i) => a(l.url, pic('link-' + (i + 1), l.name + ': ' + l.label, '23%'))).join(' ') + '</p>',
  '<p align="center">' + pic('footer', 'git push origin main: Everything up-to-date', '100%') + '</p>',
  '',
].join('\n\n');
await writeFile(p('README.md'), readme);
console.log((SAMPLE ? '[sample data] ' : '') + 'Rendered ' + out.length + ' cards:\n' + out.join('\n'));
