/**
 * Upload a stylesheet or an HTML page, get a template out. Deterministic.
 *
 *   node scripts/template-import.mjs <file.css|file.html|file.json>
 *   node scripts/template-import.mjs <file> --fix-contrast
 *   node scripts/template-import.mjs <file> --id my-brand --apply --confirm my-brand
 *
 * WHY NO AI HERE: colour roles are readable from the source. A background is a
 * background, a border is a border, and the most saturated recurring colour is
 * the accent. Guessing with a model would add cost, latency and nondeterminism
 * to a step that arithmetic does correctly. AI belongs in the QUESTIONS about
 * intent, not in reading a hex value.
 *
 * WHAT IT REFUSES: an imported palette that fails WCAG is reported with the exact
 * deficit and NOT saved. --fix-contrast is an explicit opt-in that nudges
 * lightness minimally and prints every change, because silently recolouring
 * someone's brand is not an import, it is a rewrite.
 *
 * A JSON file in this tool's own template shape is accepted verbatim, so an
 * exported template round-trips.
 */
import { readFileSync, existsSync } from 'node:fs';
import * as T from '../packages/core/templates.mjs';

const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith('--'));
const FIX = argv.includes('--fix-contrast');
const APPLY = argv.includes('--apply');
const gi = argv.indexOf('--id'); const ID = gi > -1 ? argv[gi + 1] : null;
const ci = argv.indexOf('--confirm'); const CONFIRM = ci > -1 ? argv[ci + 1] : null;
const die = m => { console.log('FAIL ' + m); process.exit(1); };
if (!file) die('usage: template-import.mjs <file.css|file.html|file.json> [--fix-contrast] [--id X --apply --confirm X]');
if (!existsSync(file)) die('no such file: ' + file);

/* ---------- colour maths ---------- */
const hex2 = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
const toHex = (r, g, b) => '#' + hex2(r) + hex2(g) + hex2(b);
function parseColour(s) {
  const t = String(s).trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(t);
  if (m) return '#' + m[1].split('').map(c => c + c).join('');
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(t);
  if (m) return '#' + m[1];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(t);
  if (m) return toHex(+m[1], +m[2], +m[3]);
  return null;
}
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function toHsl(h) {
  const [r, g, b] = rgb(h).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  const l = (mx + mn) / 2;
  let s = 0, hh = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    hh = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hh *= 60;
  }
  return [hh, s, l];
}
function fromHsl(h, s, l) {
  const f = n => {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1));
  };
  return toHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
const mix = (a, b, t) => { const A = rgb(a), B = rgb(b); return toHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); };

/* ---------- extract ---------- */
const raw = readFileSync(file, 'utf8');
let proposal = null;
if (file.endsWith('.json')) {
  try {
    const o = JSON.parse(raw);
    if (o && o.tokens) { proposal = { id: ID || o.id, label: o.label || 'Imported', version: 1, tokens: o.tokens }; }
  } catch {}
  if (!proposal) die('a .json import must be a template with a tokens object');
} else {
  const css = file.endsWith('.html')
    ? (raw.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) || []).map(s => s.replace(/<\/?style[^>]*>/gi, '')).join('\n')
      + ' ' + (raw.match(/style="([^"]*)"/gi) || []).join(' ')
    : raw;
  // A tokenised stylesheet declares its palette as CUSTOM PROPERTIES. Reading
  // those is higher-signal than counting occurrences, and it is the ONLY source
  // in a sheet whose declarations are all var(--...). The first version of this
  // tool could not read the project's own stylesheet for exactly that reason.
  const NAMED = {
    bg: ['bg', 'background', 'base', 'canvas', 'body-bg'],
    panel: ['panel', 'surface', 'card', 'elevated', 'surface-1'],
    line: ['line', 'border', 'stroke', 'divider'],
    fg: ['fg', 'text', 'foreground', 'ink', 'body-color'],
    dim: ['dim', 'muted', 'subtle', 'text-muted', 'secondary'],
    acc: ['acc', 'accent', 'primary', 'brand', 'link'],
    ok: ['ok', 'success', 'positive'],
    bad: ['bad', 'danger', 'error', 'negative'],
    onAcc: ['on-acc', 'on-accent', 'on-primary', 'accent-contrast']
  };
  const decl = new Map();
  for (const m of css.matchAll(/--([a-zA-Z0-9-]+)\s*:\s*([^;{}]+)/g)) {
    const c = parseColour(m[2]); if (c) decl.set(m[1].toLowerCase(), c);
  }
  const named = {};
  for (const [role, keys] of Object.entries(NAMED)) {
    for (const k of keys) if (decl.has(k)) { named[role] = decl.get(k); break; }
  }
  if (named.bg && named.fg) {
    const bg = named.bg, fg = named.fg;
    const panel = named.panel || mix(bg, fg, 0.06);
    const dim = named.dim || mix(fg, bg, 0.35);
    const line = named.line || mix(bg, fg, 0.18);
    const acc = named.acc || fg;
    const onAcc = named.onAcc || (T.contrast('#ffffff', acc) >= T.contrast('#000000', acc) ? '#ffffff' : '#000000');
    proposal = { id: ID || 'imported', label: 'Imported from ' + file.split('/').pop(), version: 1,
      tokens: { bg, panel, line, fg, dim, acc, ok: named.ok || '#4ade80', bad: named.bad || '#f87171', onAcc } };
    console.log('== evidence: custom properties ==');
    console.log('declared tokens found: ' + [...decl.keys()].join(', '));
    for (const r of Object.keys(proposal.tokens)) {
      console.log('  ' + r.padEnd(6) + ' ' + proposal.tokens[r] + (named[r] ? '  (declared)' : '  (derived)'));
    }
    if (!named.acc) console.log('NOTE no accent declared in the source; derived from foreground. Set --accent or edit the template.');
  }
  if (!proposal) {
  const buckets = { bg: new Map(), text: new Map(), line: new Map(), all: new Map() };
  const bump = (m, c) => m.set(c, (m.get(c) || 0) + 1);
  for (const m of css.matchAll(/([a-zA-Z-]+)\s*:\s*([^;{}"<>]+)/g)) {
    const prop = m[1].toLowerCase(), val = m[2];
    for (const cm of val.matchAll(/#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)/g)) {
      const c = parseColour(cm[0]); if (!c) continue;
      bump(buckets.all, c);
      if (prop.startsWith('background')) bump(buckets.bg, c);
      else if (prop === 'color') bump(buckets.text, c);
      else if (/border|outline|shadow/.test(prop)) bump(buckets.line, c);
    }
  }
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]);
  const bgs = top(buckets.bg, 3), texts = top(buckets.text, 3), lines = top(buckets.line, 2);
  if (!bgs.length || !texts.length) die('no background AND text colours found - nothing to infer a palette from');
  const bg = bgs[0], panel = bgs[1] || mix(bg, texts[0], 0.06);
  const fg = texts[0], dim = texts[1] || mix(fg, bg, 0.35);
  const line = lines[0] || mix(bg, fg, 0.18);
  const taken = new Set([bg, panel, fg, dim, line]);
  const sat = c => { const [, s, l] = toHsl(c); return s * (1 - Math.abs(2 * l - 1)); };
  const acc = [...buckets.all.keys()].filter(c => !taken.has(c)).sort((a, b) => sat(b) - sat(a))[0] || fg;
  const hue = c => toHsl(c)[0];
  const pool = [...buckets.all.keys()];
  const ok = pool.filter(c => sat(c) > 0.2 && hue(c) >= 90 && hue(c) <= 165).sort((a, b) => sat(b) - sat(a))[0] || '#4ade80';
  const bad = pool.filter(c => sat(c) > 0.2 && (hue(c) <= 20 || hue(c) >= 340)).sort((a, b) => sat(b) - sat(a))[0] || '#f87171';
  const onAcc = T.contrast('#ffffff', acc) >= T.contrast('#000000', acc) ? '#ffffff' : '#000000';
  proposal = { id: ID || 'imported', label: 'Imported from ' + file.split('/').pop(), version: 1, tokens: { bg, panel, line, fg, dim, acc, ok, bad, onAcc } };
  console.log('== evidence ==');
  console.log('backgrounds: ' + (bgs.join(', ') || '(none)'));
  console.log('text       : ' + (texts.join(', ') || '(none)'));
  console.log('borders    : ' + (lines.join(', ') || '(none)'));
  console.log('accent     : ' + acc + '  (most saturated colour not already a surface or text)');
  if (acc === fg) console.log('NOTE no distinct accent in the source; derived from foreground.');
  }
}

/* ---------- audit, and optional minimal repair ---------- */
function report(t) {
  const a = T.auditContrast(t);
  for (const r of a) console.log((r.ok ? 'OK   ' : 'FAIL ') + r.pair + ' ' + r.ratio + ' (min ' + r.min + ')' + (r.ok ? '' : '  deficit ' + (r.min - r.ratio).toFixed(2)));
  return a.filter(r => !r.ok);
}
console.log('\n== proposed tokens ==');
console.log(JSON.stringify(proposal.tokens, null, 2));
console.log('\n== contrast ==');
let fails = report(proposal.tokens);

if (fails.length && FIX) {
  console.log('\n== --fix-contrast: minimal lightness nudges, every change printed ==');
  const before = { ...proposal.tokens };
  const order = ['fg', 'dim', 'onAcc', 'acc', 'line'];
  for (let pass = 0; pass < 3 && fails.length; pass++) {
    for (const f of fails) {
      const [a, b] = f.pair.split('/');
      const move = order.includes(a) ? a : b;
      if (!order.includes(move)) continue;
      const other = move === a ? proposal.tokens[b] : proposal.tokens[a];
      const [h, s] = toHsl(proposal.tokens[move]);
      const darker = T.contrast(fromHsl(h, s, 0), other) > T.contrast(fromHsl(h, s, 1), other);
      let l = toHsl(proposal.tokens[move])[2];
      for (let step = 0; step < 40; step++) {
        l += darker ? -0.025 : 0.025;
        if (l < 0 || l > 1) break;
        const cand = fromHsl(h, s, l);
        if (T.contrast(cand, other) >= f.min) { proposal.tokens[move] = cand; break; }
      }
    }
    fails = report(proposal.tokens);
  }
  for (const k of Object.keys(proposal.tokens)) {
    if (proposal.tokens[k] !== before[k]) console.log('changed ' + k + ': ' + before[k] + ' -> ' + proposal.tokens[k]);
  }
  console.log('');
  fails = report(proposal.tokens);
}

if (fails.length) {
  console.log('\nREFUSED: ' + fails.length + ' pair(s) below WCAG. Nothing written.');
  console.log('Adjust the source, or re-run with --fix-contrast to nudge lightness minimally.');
  process.exit(1);
}

if (!APPLY) {
  console.log('\nPROPOSAL ONLY - nothing written. To save:');
  console.log('  node scripts/template-import.mjs ' + file + (FIX ? ' --fix-contrast' : '') + ' --id ' + proposal.id + ' --apply --confirm ' + proposal.id);
  process.exit(0);
}
if (!ID) die('--apply requires --id');
if (CONFIRM !== ID) die('--apply requires --confirm equal to --id');
proposal.id = ID;
try { T.saveTemplate(proposal); } catch (e) { die(e.message); }
console.log('\nSAVED templates/' + ID + '.json');
console.log('Apply it: node scripts/template.mjs apply ' + ID);
process.exit(0);
