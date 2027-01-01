/**
 * The hero background is the owner's own media. IMAGES ONLY, CSS crossfade.
 *   node scripts/verify-hero-bg.mjs
 *
 * MY ERROR, recorded: the first probe counted <img> inside a span matched by
 * /hero-bg[\s\S]*?<\/div>/. The FIRST occurrence of that string is the class name
 * inside <style id="portrox-hero">, so the span ran from head to the nav's first
 * </div> and contained zero images. Same class as matching '>Posts<' and hitting
 * the nav label. Anchor on the ELEMENT, never on a name that appears in CSS too.
 */
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, cpSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderSite } from '../packages/core/render.mjs';
import { pxTmp, REPO } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));
const id = 'sid200ok.github.io';

// The ELEMENT, not the class name. The name also appears in the emitted CSS.
const bgOf = h => (h.match(/<div class="hero-bg"[^>]*>[\s\S]*?<\/div>/) || [''])[0];
const imgsIn = b => (b.match(/<img/g) || []).length;

mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const box = mkdtempSync(join(pxTmp(), 'px-herobg-'));
try {
  const dst = join(box, 'sites', id);
  mkdirSync(join(box, 'sites'), { recursive: true });
  cpSync(join(REPO, 'sites', id), dst, { recursive: true });
  const sj = join(dst, 'site.json');
  const orig = readFileSync(sj, 'utf8');
  const imgs = readdirSync(join(dst, 'assets')).filter(n => /\.(png|jpe?g|webp)$/i.test(n));
  t('two real images exist', imgs.length >= 2, imgs.join(', '));
  const set = theme => { const j = JSON.parse(orig); j.theme = { ...j.theme, ...theme }; writeFileSync(sj, JSON.stringify(j, null, 2) + '\n'); };
  const render = async tag => { const o = join(box, 'out-' + tag); await renderSite(dst, o); return { h: readFileSync(join(o, 'index.html'), 'utf8'), css: readFileSync(join(o, 'assets', 'portrox.css'), 'utf8') }; };

  console.log('-- no images: the template is untouched --');
  set({ hero_images: [] });
  const a = await render('none');
  t('no hero-bg element', !a.h.includes('<div class="hero-bg"'));
  t('no hero style block', !a.h.includes('id="portrox-hero"'));
  t('the gradient survives', a.css.includes('radial-gradient'));

  console.log('\n-- one image: static, no animation --');
  set({ hero_images: [imgs[0]] });
  const b = await render('one');
  t('one layer renders', imgsIn(bgOf(b.h)) === 1, String(imgsIn(bgOf(b.h))));
  t('no animation for a single image', b.h.includes('.hero-bg img{opacity:1;animation:none}'));
  t('no keyframe emitted', !b.h.includes('@keyframes herofade'));

  console.log('\n-- two images: a real crossfade --');
  set({ hero_images: [imgs[0], imgs[1]], hero_seconds: 6 });
  const c = await render('two');
  t('both layers render', imgsIn(bgOf(c.h)) === 2, String(imgsIn(bgOf(c.h))));
  t('a crossfade keyframe exists', c.h.includes('@keyframes herofade'));
  t('the cycle is secs x count', c.h.includes('--hero-total:12s'));
  t('the second layer is delayed by one hold', c.h.includes('animation-delay:6s'));
  // PROPERTY, not serialisation. animation-delay:0s IS emitted for i=0 and is
  // correct - 0s is the default. Asserting its ABSENCE tested my formatting, not
  // the behaviour. Every layer must start at i * secs; that catches an off-by-one,
  // which "the first has no attribute" never would.
  const delays = [...bgOf(c.h).matchAll(/animation-delay:(\d+(?:\.\d+)?)s/g)].map(m => Number(m[1]));
  t('every layer starts at i * secs', delays.length === 2 && delays[0] === 0 && delays[1] === 6, JSON.stringify(delays));
  t('the layers are decorative', /<div class="hero-bg" aria-hidden="true">/.test(c.h));
  t('every layer has empty alt', (bgOf(c.h).match(/alt=""/g) || []).length === 2);
  t('no script is added', !/hero[^"]*\.js/.test(c.h));
  t('the scrim exists and uses the bg token', c.css.includes('.hero-bg::after') && /hero-bg::after\{[^}]*var\(--bg\)/.test(c.css));
  t('the content sits above the layers', c.css.includes('.hero>.wrap{position:relative;z-index:2}'));

  console.log('\n-- the hero shares the CAP, the FLOOR and the MATHS --');
  const BG = await import('../packages/core/bg-layers.mjs');
  const heroSrc = readFileSync(join(process.cwd(), 'packages/core/hero-bg.mjs'), 'utf8');
  const hBgOf = h => (h.match(/<div class="hero-bg"[^>]*>[\s\S]*?<\/div>/) || [''])[0];
  t('the hero imports the shared helpers', heroSrc.includes("from './bg-layers.mjs'"));
  // COMMENT-STRIPPED, as verify-tool-pins already established. The doc block names
  // `|| 8` precisely to explain the defect it removed; scanning prose failed a
  // working file. The positive control below proves the strip did something.
  const heroCode = heroSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  t('the hero CODE carries no copy of the formula', !heroCode.includes('Math.min(4, hold / 3)'));
  t('the hero CODE never swallows an explicit zero with ||', !/\|\|\s*8/.test(heroCode));
  t('the doc block still names || 8, so the strip is not vacuous', /\|\| 8/.test(heroSrc));

  const hNames = [];
  for (let i = 0; i < BG.MAX_LAYERS + 2; i++) {
    const nm = 'hcap-' + i + '.png';
    writeFileSync(join(dst, 'assets', nm),
      Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(56)]));
    hNames.push(nm);
  }
  await set({ hero_images: hNames });
  const hCap = (await render('cap')).h;
  const capN = (hBgOf(hCap).match(/<img/g) || []).length;
  t('more distinct files exist than the cap allows', hNames.length > BG.MAX_LAYERS, String(hNames.length));
  t('the hero cap is EXACTLY MAX_LAYERS', capN === BG.MAX_LAYERS, String(capN));

  await set({ hero_images: [imgs[0], imgs[1]], hero_seconds: 0 });
  const hZero = (await render('zero')).h;
  t('hero_seconds 0 lands on the FLOOR 3, not the default 8',
    hZero.includes('--hero-total:6s'), (hZero.match(/--hero-total:[\d.]+s/) || [''])[0]);
  const c2 = BG.cycle(2);
  t('the emitted keyframe uses the SHARED numbers',
    hZero.includes(c2.fade.toFixed(2) + '%') && hZero.includes(c2.hold.toFixed(2) + '%'));

  console.log('\n-- hostile and stale pointers --');
  set({ hero_images: ['../../secret.png', 'zz-missing.png', imgs[0], imgs[0]] });
  const d = await render('guard');
  t('traversal refused', !d.h.includes('../../'));
  t('a missing file is skipped', !d.h.includes('zz-missing'));
  t('a duplicate is collapsed', imgsIn(bgOf(d.h)) === 1, String(imgsIn(bgOf(d.h))));
  t('the real one survives', d.h.includes(imgs[0]));
  set({ hero_images: [imgs[0], imgs[1]], hero_seconds: 999 });
  const e = await render('clamp');
  t('the interval is clamped, not trusted', e.h.includes('--hero-total:240s'));
  writeFileSync(sj, orig);
  t('site.json restored byte-identical', readFileSync(sj, 'utf8') === orig);
} catch (err) { fail('probe threw: ' + err.message); }
finally { try { rmSync(box, { recursive: true, force: true }); } catch {} }
console.log(bad === 0 ? '\nHERO BG OK' : '\nHERO BG BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
