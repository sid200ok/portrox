/**
 * Answer questions, get a template. No AI required.
 *
 *   node scripts/template-wizard.mjs
 *   node scripts/template-wizard.mjs --mood dark --hue violet --id my-brand --apply --confirm my-brand
 *
 * WHY THIS SHAPE: the wizard is the ASSEMBLY CONTRACT. Answers in, validated
 * token set out. When an AI provider is configured it can PROPOSE ANSWERS to these
 * same questions - it never writes the palette itself. That keeps one validated
 * path whether a human or a model supplies the intent, and it means the model
 * cannot produce an unreadable or malformed template.
 *
 * GENERATIVE, SO REPAIR IS EXPECTED. Unlike the importer - where nudging someone's
 * brand colours is a rewrite - here the palette is being created, so lightness is
 * adjusted until WCAG passes and every adjustment is printed.
 */
import { createInterface } from 'node:readline';
import * as T from '../packages/core/templates.mjs';

const argv = process.argv.slice(2);
const flag = n => { const i = argv.indexOf('--' + n); return i > -1 ? argv[i + 1] : null; };
const APPLY = argv.includes('--apply');
const CONFIRM = flag('confirm');
const die = m => { console.log('FAIL ' + m); process.exit(1); };

/* ---------- colour maths ---------- */
const hex2 = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
const toHex = (r, g, b) => '#' + hex2(r) + hex2(g) + hex2(b);
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function fromHsl(h, s, l) {
  const f = n => { const k = (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1)); };
  return toHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
function toHsl(hex) {
  const [r, g, b] = rgb(hex).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  const l = (mx + mn) / 2; let s = 0, hh = 0;
  if (d) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    hh = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; }
  return [hh, s, l];
}
const HUES = { cyan: 190, teal: 175, lime: 85, amber: 38, rose: 345, violet: 265, blue: 215 };

function build(mood, hue) {
  const dark = mood === 'dark';
  const h = HUES[hue] !== undefined ? HUES[hue] : Number(hue);
  if (!Number.isFinite(h)) die('unknown hue: ' + hue + '. Use ' + Object.keys(HUES).join(', ') + ' or a number 0-360');
  const bg = dark ? fromHsl(h, 0.35, 0.045) : fromHsl(h, 0.30, 0.975);
  const panel = dark ? fromHsl(h, 0.30, 0.09) : '#ffffff';
  const line = dark ? fromHsl(h, 0.22, 0.18) : fromHsl(h, 0.20, 0.85);
  const fg = dark ? fromHsl(h, 0.12, 0.92) : fromHsl(h, 0.35, 0.12);
  const dim = dark ? fromHsl(h, 0.10, 0.68) : fromHsl(h, 0.18, 0.35);
  const acc = fromHsl(h, 0.85, dark ? 0.62 : 0.38);
  const ok = fromHsl(145, 0.70, dark ? 0.65 : 0.32);
  const bad = fromHsl(0, 0.75, dark ? 0.68 : 0.42);
  const onAcc = T.contrast('#ffffff', acc) >= T.contrast('#000000', acc) ? '#ffffff' : '#000000';
  return { bg, panel, line, fg, dim, acc, ok, bad, onAcc };
}

function repair(tokens) {
  const before = { ...tokens };
  const order = ['fg', 'dim', 'onAcc', 'acc', 'line'];
  let fails = T.auditContrast(tokens).filter(r => !r.ok);
  for (let pass = 0; pass < 4 && fails.length; pass++) {
    for (const f of fails) {
      const [a, b] = f.pair.split('/');
      const move = order.includes(a) ? a : (order.includes(b) ? b : null);
      if (!move) continue;
      const other = move === a ? tokens[b] : tokens[a];
      const [h, s] = toHsl(tokens[move]);
      const darker = T.contrast(fromHsl(h, s, 0), other) > T.contrast(fromHsl(h, s, 1), other);
      let l = toHsl(tokens[move])[2];
      for (let step = 0; step < 40; step++) {
        l += darker ? -0.025 : 0.025;
        if (l < 0 || l > 1) break;
        const cand = fromHsl(h, s, l);
        if (T.contrast(cand, other) >= f.min) { tokens[move] = cand; break; }
      }
    }
    fails = T.auditContrast(tokens).filter(r => !r.ok);
  }
  for (const k of Object.keys(tokens)) if (tokens[k] !== before[k]) console.log('  adjusted ' + k + ': ' + before[k] + ' -> ' + tokens[k]);
  return fails;
}

function finish(mood, hue, id, label) {
  const tokens = build(mood, hue);
  console.log('\n== generated ==');
  console.log(JSON.stringify(tokens, null, 2));
  console.log('\n== contrast ==');
  const fails = repair(tokens);
  for (const r of T.auditContrast(tokens)) console.log((r.ok ? 'OK   ' : 'FAIL ') + r.pair + ' ' + r.ratio + ' (min ' + r.min + ')');
  if (fails.length) die('could not reach WCAG; nothing written');
  const o = { id: id, label: label || (mood + ' ' + hue), version: 1, tokens };
  if (!APPLY) {
    console.log('\nPROPOSAL ONLY - nothing written. To save:');
    console.log('  node scripts/template-wizard.mjs --mood ' + mood + ' --hue ' + hue + ' --id ' + id + ' --apply --confirm ' + id);
    process.exit(0);
  }
  if (CONFIRM !== id) die('--apply requires --confirm equal to --id');
  try { T.saveTemplate(o); } catch (e) { die(e.message); }
  console.log('\nSAVED templates/' + id + '.json');
  console.log('Preview: node scripts/template-preview.mjs');
  console.log('Apply  : node scripts/template.mjs apply ' + id);
  process.exit(0);
}

const m0 = flag('mood'), h0 = flag('hue'), i0 = flag('id');
if (m0 && h0 && i0) { finish(m0, h0, i0, flag('label')); }
else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = q => new Promise(r => rl.question(q, a => r(String(a).trim())));
  (async () => {
    console.log('Portrox template wizard. Four questions, then a validated palette.\n');
    const mood = (await ask('1. Mood - dark or light? [dark] ')) || 'dark';
    if (!['dark', 'light'].includes(mood)) { rl.close(); die('mood must be dark or light'); }
    const hue = (await ask('2. Accent - ' + Object.keys(HUES).join(', ') + ', or a hue 0-360? [cyan] ')) || 'cyan';
    const id = (await ask('3. Template id (lowercase, dashes)? [my-brand] ')) || 'my-brand';
    const label = (await ask('4. Display label? [' + mood + ' ' + hue + '] ')) || (mood + ' ' + hue);
    rl.close();
    finish(mood, hue, id, label);
  })();
}
