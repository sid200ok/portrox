/**
 * The seven background targets are REACHABLE from the renderer, not just built.
 *   node scripts/verify-bg-wiring.mjs
 *
 * MY ERROR, recorded: the first probe used /bg-layer[^>]*>[\s\S]{0,200}?alt="[^"]+"/.
 * That span ran past the layer into a POST SLIDE's image, whose descriptive alt is
 * correct and required - so it failed on a working feature. Same class as the
 * hero-bg span that matched the CSS class name. Anchor on the ELEMENT.
 *
 * A second assertion was VACUOUS: indexOf('bg-nav') finds the head CSS first, so
 * it was always less than indexOf('nav-links') regardless of where the layer sat.
 *
 * Both directions are measured here: layer images are decorative, content images
 * stay described.
 */
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderSite } from '../packages/core/render.mjs';
import { pxTmp, REPO } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));

const ID = 'sid200ok.github.io';
const LAYER = /<div class="bg-layer[^"]*"[^>]*>[\s\S]*?<\/div>/g;
const layersOf = h => [...h.matchAll(LAYER)].map(m => m[0]);
const imgsOf = s => [...s.matchAll(/<img[^>]*>/g)].map(m => m[0]);
const withoutLayers = h => h.replace(LAYER, '');

mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const box = mkdtempSync(join(pxTmp(), 'px-bgwire-'));
try {
  const dst = join(box, 'sites', ID);
  mkdirSync(join(box, 'sites'), { recursive: true });
  cpSync(join(REPO, 'sites', ID), dst, { recursive: true });
  const sj = join(dst, 'site.json');
  const orig = readFileSync(sj, 'utf8');
  const imgs = readdirSync(join(dst, 'assets')).filter(n => /\.(png|jpe?g|webp|gif|avif)$/i.test(n));
  t('two real images exist', imgs.length >= 2, imgs.slice(0, 3).join(', '));

  const render = async tag => {
    const o = join(box, 'out-' + tag);
    await renderSite(dst, o);
    return {
      home: readFileSync(join(o, 'index.html'), 'utf8'),
      feed: readFileSync(join(o, 'posts.html'), 'utf8'),
      css: readFileSync(join(o, 'assets', 'portrox.css'), 'utf8')
    };
  };

  console.log('-- UNSET must change NOTHING --');
  const a = await render('unset');
  t('no layer markup', !a.home.includes('bg-layer') && !a.feed.includes('bg-layer'));
  t('no bg style block', !a.home.includes('portrox-bg'));
  t('the hero path is untouched', a.home.includes('portrox-theme'));
  t('content images still described', imgsOf(withoutLayers(a.home)).every(g => /\balt="[^"]+"/.test(g)));

  console.log('\n-- SET: every target renders where it belongs --');
  const j = JSON.parse(orig);
  j.theme = { ...j.theme, backgrounds: {
    body:    { images: [imgs[0]] },
    nav:     { images: [imgs[0]] },
    footer:  { images: [imgs[0]] },
    alt:     { images: [imgs[0], imgs[1]], seconds: 6 },
    card:    { images: [imgs[0]] },
    tlpost:  { images: [imgs[0]] },
    postwin: { images: [imgs[0]] }
  } };
  writeFileSync(sj, JSON.stringify(j, null, 2) + '\n');
  const b = await render('set');
  const both = b.home + '\n' + b.feed;

  for (const c of ['bg-body', 'bg-nav', 'bg-footer', 'bg-alt', 'bg-card', 'bg-postwin'])
    t('home renders ' + c, b.home.includes('bg-layer ' + c));
  t('the feed renders bg-tlpost', b.feed.includes('bg-layer bg-tlpost'));

  console.log('\n-- the extraction is SELF-VALIDATING, not a hopeful span --');
  const layers = layersOf(both);
  t('layers were found', layers.length > 0, String(layers.length));
  t('every span is ONE element, no nested div', layers.every(s => !/<div/.test(s.slice(1))));
  const li = layers.flatMap(imgsOf);
  t('every layer image exists', li.length > 0, String(li.length));
  t('every layer image has EMPTY alt', li.every(g => /\balt=""/.test(g)));
  t('every layer is aria-hidden', layers.every(s => /aria-hidden="true"/.test(s)));
  const content = imgsOf(withoutLayers(both));
  t('content images survive', content.length > 0, String(content.length));
  t('content images KEEP a descriptive alt', content.every(g => /\balt="[^"]+"/.test(g)));

  console.log('\n-- placement measured on the ELEMENT, not on a name in the CSS --');
  const nav = (b.home.match(/<nav class="nav"[^>]*>[\s\S]*?<\/nav>/) || [''])[0];
  t('the nav element was captured', nav.length > 0);
  t('the nav layer is INSIDE the nav', nav.includes('bg-layer bg-nav'));
  t('the mobile bar is inside the SAME nav', nav.includes('nav-links'));
  t('the nav keeps its accessible name', /<nav class="nav" aria-label="Primary">/.test(b.home));
  // THE ANCESTRY, measured. The only position:fixed element is the mobile bar;
  // its ancestors are body, .nav, .wrap, .nav-in. .card:hover carries a transform,
  // which is harmless ONLY if no card contains the bar. Prove it on the document.
  const bodyAt = b.home.indexOf('<body>');
  const navAt = b.home.indexOf('<nav class="nav"');
  t('the body and the nav were both located', bodyAt >= 0 && navAt > bodyAt);
  t('no CARD ancestor sits between body and the nav',
    !b.home.slice(bodyAt, navAt).includes('class="card"'));
  t('the fixed bar is inside that nav', (b.home.match(/<nav class="nav"[\s\S]*?<\/nav>/) || [''])[0].includes('nav-links'));
  const foot = (b.home.match(/<footer>[\s\S]*?<\/footer>/) || [''])[0];
  t('the footer layer is INSIDE the footer', foot.includes('bg-layer bg-footer'));
  t('the body layer follows the body open', /<body>\s*<div class="bg-layer bg-body"/.test(b.home));

  console.log('\n-- one style block, valid CSS, no leakage --');
  t('exactly one bg style block', (b.home.match(/id="portrox-bg"/g) || []).length === 1);
  t('no undefined leaked', !/\bundefined\b/.test(both));
  t('sticky nav survives', /\.nav\{position:sticky/.test(b.css));
  t('the bg rule never re-parents a fixed descendant',
    !/filter:|transform:|will-change:|contain:/.test((b.home.match(/<style id="portrox-bg">([\s\S]*?)<\/style>/) || ['', ''])[1]));

  console.log('\n-- reduced motion must not mean content off, in BOTH paths --');
  t('the hero pins its first layer', b.css.includes('@media (prefers-reduced-motion:reduce){.hero-bg img:first-child{opacity:1}}'));
  t('the bg layers pin their first layer', /prefers-reduced-motion:reduce\)\{\.bg-layer\.bg-alt img:first-child\{opacity:1\}\}/.test(b.home));

  writeFileSync(sj, orig);
  t('site.json restored byte-identical', readFileSync(sj, 'utf8') === orig);
} catch (e) { fail('probe threw: ' + e.message); }
finally { try { rmSync(box, { recursive: true, force: true }); } catch {} }
console.log(bad === 0 ? '\nBG WIRING OK' : '\nBG WIRING BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
