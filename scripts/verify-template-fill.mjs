/**
 * Text must fill the width in EVERY template, not just the one I looked at.
 *   node scripts/verify-template-fill.mjs
 *
 * There were THREE measure caps, each hiding the next: .prose 74ch, then
 * main p,main li 78ch, then .lede 62ch. Removing one and declaring victory left the
 * text stopping short. Rendering all four templates is what exposed the third.
 * This gate renders each one so the next cap cannot slip through.
 *
 * Templates are TOKEN sets sharing ONE stylesheet. That is asserted too, so a
 * future per-template CSS fork cannot make this proof partial.
 */
import { mkdtempSync, mkdirSync, cpSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderSite } from '../packages/core/render.mjs';
import { pxTmp, REPO } from '../packages/core/paths.mjs';
import { catalogue } from '../packages/core/templates.mjs';
import { has } from './lib/css-rule.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };


const t = (l, c) => c ? ok(l) : fail(l);
const id = 'sid200ok.github.io';

const ids = catalogue().map(c => c.id);
t('every seeded template is covered', ids.length >= 4 && ['forest','midnight','paper','slate'].every(x => ids.includes(x)));

mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const box = mkdtempSync(join(pxTmp(), 'px-fill-'));
try {
  const dst = join(box, 'sites', id);
  mkdirSync(join(box, 'sites'), { recursive: true });
  cpSync(join(REPO, 'sites', id), dst, { recursive: true });
  // A LONG caption with a URL: the exact content that exposed the overflow.
  const LONG = 'Meet Portrox - a free, open-source, self-hostable portfolio engine where your laptop authors locally and GitHub Pages plus Supabase serve 24x7 with zero runtime dependencies. https://github.com/sid200ok/portrox #OpenSource #SelfHosted #WebDev';
  writeFileSync(join(dst, 'data', 'posts.json'), JSON.stringify([
    { id: 'fill-one', kind: 'video', title: 'Portrox: Self-Hostable Portfolio Engine', caption: LONG.slice(0, 300), url: 'https://youtu.be/dQw4w9WgXcQ', posted_at: '2026-12-24' }
  ], null, 2) + '\n');

  for (const tpl of ids) {
    const sj = JSON.parse(readFileSync(join(dst, 'site.json'), 'utf8'));
    sj.theme = Object.assign({}, sj.theme, { template: tpl });
    writeFileSync(join(dst, 'site.json'), JSON.stringify(sj, null, 2) + '\n');
    const out = join(box, 'out-' + tpl);
    await renderSite(dst, out);
    const css = readFileSync(join(out, 'assets', 'portrox.css'), 'utf8');
    const h = readFileSync(join(out, 'index.html'), 'utf8');
    const ab = readFileSync(join(out, 'about.html'), 'utf8');
    t(tpl + ': NO ch measure cap anywhere', !/max-width:\d+ch/.test(css));
    t(tpl + ': window caption justified', css.includes('pre-wrap;text-align:justify'));
    t(tpl + ': prose justified', (has(css,'.prose p','text-align:justify') && has(css,'.prose li','text-align:justify')));
    t(tpl + ': timeline caption justified', has(css,'#posts .card p','text-align:justify'));
    t(tpl + ': nothing is cropped', !css.includes('line-clamp'));
    t(tpl + ': the window does not clip', !/\.postwin\{[^}]*overflow:hidden/.test(css));
    t(tpl + ': hero columns can shrink', has(css,'.hero-split>*','min-width:0'));
    t(tpl + ': the caption is in the artifact', h.includes('#OpenSource'));
    t(tpl + ': about prose is present', ab.includes('Professional overview'));
    t(tpl + ': links the shared stylesheet', h.includes('assets/portrox.css'));
  }
} catch (e) { fail('render threw: ' + e.message); }
finally { try { rmSync(box, { recursive: true, force: true }); } catch {} }

console.log('\n-- one layout, many palettes --');
{
  const rn = readFileSync(join(REPO, 'packages/core/render.mjs'), 'utf8');
  const tp = readFileSync(join(REPO, 'packages/core/templates.mjs'), 'utf8');
  t('the renderer ships exactly one stylesheet', (rn.match(/copyFileSync\(join\(CORE,'portrox\.css'\)/g) || []).length === 1);
  t('no template carries its own CSS', !/\.postslide|\.prose\{|text-align/.test(tp));
}
console.log(bad === 0 ? '\nTEMPLATE FILL OK (' + ids.length + ' templates)' : '\nTEMPLATE FILL BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
