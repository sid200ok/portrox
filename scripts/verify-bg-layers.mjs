/**
 * Backgrounds for every layout. Offline: a scratch site with real PNGs.
 *   node scripts/verify-bg-layers.mjs
 *
 * Measures PROPERTIES - fit, scrim, pointer transparency, reduced-motion survival,
 * keyframe isolation, stickiness, corners, clamps - never my formatting.
 *
 * THREE OF MY ERRORS, recorded so the next reader does not repeat them:
 *  1. The cap test passed 7 names that DEDUPE TO 3, so 3 <= 6 passed even with the
 *     cap REMOVED. A cap needs MORE DISTINCT EXISTING FILES than the cap allows.
 *  2. `const zero` was declared twice in one try scope - the fourth identifier
 *     collision of this session. Every binding here is unique.
 *  3. The re-parenting scan covered two targets and omitted perspective and
 *     content-visibility, while the module comment claimed all of them. It now
 *     configures ALL SEVEN targets and scans the full property set.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bgFor, bgAll, resolveNames, TARGETS, MAX_LAYERS } from '../packages/core/bg-layers.mjs';
import { pxTmp } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));

mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const box = mkdtempSync(join(pxTmp(), 'px-bg-'));
const site = join(box, 'site');
mkdirSync(join(site, 'assets'), { recursive: true });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(56)]);
for (const n of ['one.png', 'two.png', 'three.png']) writeFileSync(join(site, 'assets', n), PNG);
const B = './';
const th = imgs => ({ backgrounds: { card: { images: imgs, seconds: 6 } } });
const SHIPPED = readFileSync(join(process.cwd(), 'packages/core/portrox.css'), 'utf8');

/** EVERY property that makes an element the containing block for a fixed child. */
const REPARENT = /(?:^|[;{])(?:transform|perspective|filter|backdrop-filter|will-change|contain|content-visibility)\s*:/;

try {
  console.log('-- an unset target changes NOTHING --');
  t('unknown key is empty', bgFor(site, th(['one.png']), B, 'nope').count === 0);
  t('no config is empty', bgFor(site, {}, B, 'card').count === 0);
  t('empty list is empty', bgFor(site, th([]), B, 'card').count === 0);
  t('hero is NOT a target here - it keeps its own proven path', !('hero' in TARGETS));
  const emptyCfg = bgFor(site, {}, B, 'card');
  t('empty means no markup AND no css', emptyCfg.html === '' && emptyCfg.css === '');

  console.log('\n-- pointers, traversal, duplicates, cap --');
  t('traversal refused', resolveNames(site, ['../../etc/passwd.png']).length === 0);
  t('a missing file is skipped', resolveNames(site, ['zz-nope.png', 'one.png']).join() === 'one.png');
  t('a duplicate collapses', resolveNames(site, ['one.png', 'one.png']).length === 1);
  t('a non-image is refused', resolveNames(site, ['evil.svg']).length === 0);
  const manyNames = [];
  for (let i = 0; i < MAX_LAYERS + 2; i++) {
    const nm = 'cap-' + i + '.png';
    writeFileSync(join(site, 'assets', nm), PNG);
    manyNames.push(nm);
  }
  const capped = resolveNames(site, manyNames);
  t('more distinct files exist than the cap allows', manyNames.length > MAX_LAYERS, String(manyNames.length));
  t('the cap is enforced at EXACTLY MAX_LAYERS', capped.length === MAX_LAYERS, String(capped.length));
  t('the cap keeps the first N in order', capped.join() === manyNames.slice(0, MAX_LAYERS).join());

  console.log('\n-- FIT: the image fills its box at every viewport --');
  const one = bgFor(site, th(['one.png']), B, 'card');
  t('one layer renders', one.count === 1 && one.html.includes('class="bg-layer bg-card"'));
  t('the layer is inset:0', /\.bg-layer\.bg-card\{[^}]*inset:0/.test(one.css));
  t('the image is 100% x 100%', /\.bg-layer\.bg-card img\{[^}]*width:100%;height:100%/.test(one.css));
  t('the image is object-fit:cover', /\.bg-layer\.bg-card img\{[^}]*object-fit:cover/.test(one.css));
  t('a single image does not animate', one.css.includes('.bg-layer.bg-card img{opacity:1;animation:none}'));
  t('no keyframe for a single image', !one.css.includes('@keyframes'));

  console.log('\n-- the layer must not eat clicks or hide text --');
  t('pointer-events:none', /\.bg-layer\.bg-card\{[^}]*pointer-events:none/.test(one.css));
  t('the layer sits behind content', /\.bg-layer\.bg-card\{[^}]*z-index:-1/.test(one.css));
  t('the target isolates so -1 stays inside it', /\.card\{[^}]*isolation:isolate/.test(one.css));
  t('a scrim exists and uses the bg token', /\.bg-layer\.bg-card::after\{[^}]*var\(--bg\)/.test(one.css));
  t('the scrim is clipped to the box', /\.bg-layer\.bg-card\{[^}]*overflow:hidden/.test(one.css));
  t('layers are decorative', one.html.includes('aria-hidden="true"') && one.html.includes('alt=""'));

  console.log('\n-- CORNERS: the layer matches the host silhouette --');
  // Non-vacuous: prove the hosts really are rounded, or the check is decoration.
  const roundedHosts = [
    ['.card', /\.card\{[^}]*border-radius:(\d+)px/],
    ['.tl-post', /\.tl-post\{[^}]*border-radius:(\d+)px/],
    ['.postwin', /\.postwin\{[^}]*border-radius:(\d+)px/]
  ].filter(([, re]) => { const m = re.exec(SHIPPED); return m && Number(m[1]) > 0; }).map(([s]) => s);
  t('rounded hosts exist, so the radius check can fail', roundedHosts.length === 3, roundedHosts.join(', '));
  t('the layer INHERITS the host radius', /\.bg-layer\.bg-card\{[^}]*border-radius:inherit/.test(one.css));

  console.log('\n-- MOTION OFF MUST NOT MEAN CONTENT OFF --');
  const two = bgFor(site, th(['one.png', 'two.png']), B, 'card');
  t('two layers render', two.count === 2);
  t('reduced motion pins the first layer visible',
    two.css.includes('@media (prefers-reduced-motion:reduce){.bg-layer.bg-card img:first-child{opacity:1}}'));
  const delays = [...two.html.matchAll(/animation-delay:(\d+(?:\.\d+)?)s/g)].map(m => Number(m[1]));
  t('every layer starts at i * secs', delays.length === 2 && delays[0] === 0 && delays[1] === 6, JSON.stringify(delays));
  t('the cycle is secs x count', two.css.includes('--bg-total:12s'));

  console.log('\n-- ALL SEVEN targets: hosts, stickiness, no re-parenting --');
  const seven = {};
  for (const k of Object.keys(TARGETS)) seven[k] = { images: ['one.png', 'two.png'], seconds: 6 };
  const allSeven = bgAll(site, { backgrounds: seven }, B);
  t('every target produced layers', Object.values(allSeven.targets).every(r => r.count === 2));
  const kfs = [...allSeven.css.matchAll(/@keyframes ([\w-]+)/g)].map(m => m[1]);
  t('a keyframe per animating target', kfs.length === Object.keys(TARGETS).length, String(kfs.length));
  t('keyframe names are unique per target', new Set(kfs).size === kfs.length, kfs.join(', '));

  const hostRules = Object.values(TARGETS).map(sp => {
    const m = new RegExp(sp.sel.replace(/\./g, '\\.') + '\\{[^}]*\\}').exec(allSeven.css);
    return { sp, rule: m ? m[0] : '' };
  });
  t('every target emits a host rule', hostRules.every(h => h.rule.length > 0),
    hostRules.filter(h => !h.rule).map(h => h.sp.sel).join(', '));
  t('no HOST is given overflow:hidden - negative margins survive',
    hostRules.every(h => !/overflow:hidden/.test(h.rule)));
  t('already-positioned hosts are NOT redeclared',
    hostRules.filter(h => !h.sp.needsPos).every(h => !/position:/.test(h.rule)),
    hostRules.filter(h => !h.sp.needsPos && /position:/.test(h.rule)).map(h => h.sp.sel).join(', '));
  t('unpositioned hosts DO get position:relative',
    hostRules.filter(h => h.sp.needsPos).every(h => /position:relative/.test(h.rule)));
  t('the NAV stays sticky - no position in its host rule',
    !/position:/.test(hostRules.find(h => h.sp.sel === '.nav').rule));
  t('the body layer is FIXED so it covers the viewport at any scroll',
    /\.bg-layer\.bg-body\{position:fixed/.test(allSeven.css));
  t('NO rule can re-parent a fixed descendant', !REPARENT.test(allSeven.css),
    (REPARENT.exec(allSeven.css) || [''])[0]);
  // SCOPE. The only position:fixed element on the published site is the mobile
  // bar, and its ancestors are .nav, .nav-in, .wrap and body - NOT .card.
  // .card:hover DOES carry a transform in the shipped stylesheet; it is harmless
  // because no card contains the fixed bar. Assert the ANCESTORS, and prove the
  // card transform is real so this is a measured exclusion, not an oversight.
  // The ancestry itself is measured on the DOM in verify-bg-wiring, not assumed
  // here. This gate only proves the excluded transform is a real one.
  const ancSels = ['body', '.wrap', '.nav-in', '.nav'];
  const ancRules = ancSels.map(sel => {
    const re = new RegExp('(?:^|\\n)\\s*' + sel.replace(/\./g, '\\.') + '\\{([^}]*)\\}');
    const m = re.exec(SHIPPED);
    return { sel, body: m ? m[1] : null };
  });
  t('every fixed-bar ancestor rule was found', ancRules.every(r => r.body !== null),
    ancRules.filter(r => r.body === null).map(r => r.sel).join(', '));
  t('no fixed-bar ANCESTOR can re-parent it',
    ancRules.every(r => !REPARENT.test('{' + (r.body || '') + '}')),
    ancRules.filter(r => REPARENT.test('{' + (r.body || '') + '}')).map(r => r.sel).join(', '));
  t('the card hover transform is real, so the exclusion is not vacuous',
    /\.card:hover\{[^}]*transform:/.test(SHIPPED));

  console.log('\n-- clamps are enforced, not trusted --');
  const wild = bgFor(site, { backgrounds: { card: { images: ['one.png','two.png'], seconds: 9999, scrim: 5 } } }, B, 'card');
  t('seconds clamped to 120', wild.css.includes('--bg-total:240s'));
  t('scrim clamped to at least 40', /var\(--bg\) 40%/.test(wild.css));
  // An explicit 0 must reach the CLAMP, not be swallowed by `||` into the default.
  const floorCfg = bgFor(site, { backgrounds: { card: { images: ['one.png','two.png'], seconds: 0, scrim: 0 } } }, B, 'card');
  t('scrim 0 lands on the FLOOR 40, not the default 82', /var\(--bg\) 40%/.test(floorCfg.css));
  t('seconds 0 lands on the FLOOR 3, not the default 8', floorCfg.css.includes('--bg-total:6s'));

  console.log('\n-- the shipped hero has the same reduced-motion fix --');
  t('hero pins the first layer under reduced motion',
    SHIPPED.includes('@media (prefers-reduced-motion:reduce){.hero-bg img:first-child{opacity:1}}'));
} catch (e) { fail('probe threw: ' + e.message); }
finally { try { rmSync(box, { recursive: true, force: true }); } catch {} }
console.log(bad === 0 ? '\nBG LAYERS OK' : '\nBG LAYERS BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
