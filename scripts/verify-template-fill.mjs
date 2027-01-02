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
import { mkdtempSync, mkdirSync, cpSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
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
    // EVERY var() MUST NAME A REAL TOKEN. --accent was undefined, so the active
    // post dot had no fill and the current-slide indicator was invisible. An
    // undefined var() with no fallback makes the whole declaration invalid - it
    // fails SILENTLY in the browser and no gate looked. This catches the class.
    const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(m => m[1]));
    const used = [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]);
    const missing = [...new Set(used.filter(v => !defined.has(v)))];
    t(tpl + ': every var() names a defined token', missing.length === 0, missing.join(', '));
    t(tpl + ': window caption justified', css.includes('pre-wrap;text-align:justify'));
    t(tpl + ': prose justified', (has(css,'.prose p','text-align:justify') && has(css,'.prose li','text-align:justify')));
    // THE REAL SUBJECT. This asserted `#posts .card p`, which matches NOTHING -
    // id="posts" exists in no page. A vacuous assertion satisfied by dead CSS.
    // The timeline caption is .tl-body p. Measure THAT, and prove the selector
    // is LIVE so this cannot go vacuous again.
    // The SHARED helper, not a fifth hand-rolled matcher. css-rule.mjs exists
    // because four copies drifted; I added one in a file that already imports it.
    t(tpl + ': timeline caption justified', has(css, '.tl-body p', 'text-align:justify'));
    t(tpl + ': the timeline caption selector is LIVE', readFileSync('packages/core/render.mjs', 'utf8').includes('class="tl-body"'));
    t(tpl + ': the dead #posts selector is gone', !css.includes('#posts'));
    t(tpl + ': nothing is cropped', !css.includes('line-clamp'));
    t(tpl + ': the window does not clip', !/\.postwin\{[^}]*overflow:hidden/.test(css));
    t(tpl + ': hero columns can shrink', has(css,'.hero-split>*','min-width:0'));
    t(tpl + ': the caption is in the artifact', h.includes('#OpenSource'));
    t(tpl + ': about prose is present', ab.includes('Professional overview'));
    t(tpl + ': links the shared stylesheet', h.includes('assets/portrox.css'));
    // PRODUCTION NAV, per template. Guidance: bottom bar over hamburger for a small
    // destination set; M3 icon+label with an active indicator; 44pt/48dp targets.
    const nav = (h.match(/<div class="nav-links">([\s\S]*?)<\/div>/) || [])[1] || '';
    const links = [...nav.matchAll(/<a href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g)];
    t(tpl + ': every nav item has an icon', links.length > 0 && links.every(m => m[3].includes('<svg')));
    t(tpl + ': every nav item has a text label', links.every(m => m[3].includes('nav-l')));
    t(tpl + ': icons are decorative, labels are the name', (nav.match(/aria-hidden="true"/g) || []).length >= (nav.match(/<svg/g) || []).length);
    t(tpl + ': the current page is marked', nav.includes('aria-current="page"'));
    t(tpl + ': About Website is secondary', nav.includes('nav-sec'));
    t(tpl + ': About Website is still reachable via the footer', h.includes('about-website.html') && h.includes('<footer>'));
    t(tpl + ': no external icon origin', !/fontawesome|iconify|cdn|fonts\.googleapis/i.test(nav));
    t(tpl + ': viewport-fit=cover for safe areas', h.includes('viewport-fit=cover'));
    // PROPERTY, not a literal. Demanding min-width:44px broke when it became 56,
    // and 56 SATISFIES the minimum. It passes now only because 44 happens to be
    // present again - luck, not a measurement. Parse the numbers and compare.
    const mh = /min-height:(\d+)px;min-width:(\d+)px;max-width:(\d+)px;flex:1 1 0/.exec(css);
    t(tpl + ': touch targets meet the 44px HIG minimum', !!mh && Number(mh[1]) >= 44 && Number(mh[2]) >= 44);
    // ZERO SLACK is stated, not hidden: six cells need exactly 320px. 280 is
    // below any shipping phone (narrowest common is 320), so that NOTE is a stress
    // bound, not a real device. 6x44 + 5x6 + 8 = 302 is the arithmetic floor.
    // The gap is clamp(6px,3vw,26px), so at the width under test it is 3vw - NOT
    // the clamp floor. Using 6 printed 302 where the truth is 320. Compute the gap
    // at each width and test the narrowest common phone too.
    const gapAt = w => Math.min(26, Math.max(6, w * 0.03));
    const need = (n, w) => n * Number(mh[2]) + (n - 1) * gapAt(w) + 8;
    t(tpl + ': five cells fit 320px (' + (mh ? need(5,320).toFixed(0) : '?') + 'px)', !!mh && need(5,320) <= 320);
    t(tpl + ': five cells fit 280px (' + (mh ? need(5,280).toFixed(0) : '?') + 'px)', !!mh && need(5,280) <= 280);
    t(tpl + ': six cells fit 320px (' + (mh ? need(6,320).toFixed(0) : '?') + 'px)', !!mh && need(6,320) <= 320);
    // 44px x 6 + gaps cannot fit 280 at ANY gap. Six only occurs when the login tab
    // is enabled; it is off today. State the boundary rather than imply it fits.
    if (mh && need(6,280) > 280) console.log('NOTE ' + tpl + ': six cells need ' + need(6,280).toFixed(0) + 'px at 280 - login tab off today; enabling it would overflow that width');
    t(tpl + ': the cell is capped so gaps cannot explode', !!mh && Number(mh[3]) <= 80);
    t(tpl + ': the cell can shrink to its floor', css.includes('flex:1 1 0'));
    t(tpl + ': the bar respects the home indicator', css.includes('env(safe-area-inset-bottom'));
    // PROPERTY, not a literal pixel count. Asserting calc(64px broke the moment the
    // bar grew to 70px for icon-only. The property is: body reserves at least the
    // bar height, plus the safe area. Fifth instance of this brittleness class.
    const pad = /body\{padding-bottom:calc\((\d+)px\s*\+\s*env\(safe-area-inset-bottom/.exec(css);
    t(tpl + ': content is not hidden behind the bar', !!pad && Number(pad[1]) >= 56);
    t(tpl + ': the reserved space covers the icon-only bar', !!pad && Number(pad[1]) >= 70);
    // The DESIGN changed: a 1fr grid spread five 22px icons across the viewport.
    // The requirement is a fixed bottom bar, not a display primitive.
    t(tpl + ': the bar is fixed to the bottom on compact screens', /\.nav-links\{[\s\S]{0,200}position:fixed[\s\S]{0,200}bottom:0/.test(css));
    // PLACEMENT IS NOT ENOUGH. filter/backdrop-filter/transform/will-change on an
    // ANCESTOR make it the containing block for a fixed child, so bottom:0 resolved
    // against the 62px top bar and clipped the icons. Assert the ancestor is clean.
    const navRule = /\.nav\{([^}]*)\}/.exec(css);
    t(tpl + ': the nav rule exists', !!navRule);
    t(tpl + ': the nav cannot re-parent the fixed bar', !!navRule && !/backdrop-filter|[^-]filter:|transform:|will-change:|contain:/.test(navRule[1]));
    t(tpl + ': the secondary item leaves the mobile bar', css.includes('.nav-sec{display:none}'));
    // ONE declaration per property. I removed this drift from .prose h2 and then
    // reintroduced it in the nav: base padding/font-size competing with the media
    // query. Sizing must live in ONE place. And a rule for a class nothing carries
    // is dead CSS from my own change.
    // TWO media queries legitimately set font-size for different breakpoints -
    // that is responsive design, not drift. Counting occurrences demanded 1 and
    // would fail on correct CSS. The drift was BASE + media query applying at the
    // SAME width, so assert the base no longer competes.
    t(tpl + ': the competing base nav sizing is gone', !css.includes('font-size:14px;padding:8px 11px'));
    t(tpl + ': the desktop breakpoint sizes the nav', css.includes('.nav-links a{padding:8px 12px;border-radius:10px;font-size:13.5px}'));
    t(tpl + ': no dead .cta nav rule', !css.includes('.nav-links a.cta'));
    // On the secondary page itself the bar must still show a selected tab.
    const aw = readFileSync(join(out, 'about-website.html'), 'utf8');
    const awNav = (aw.match(/<div class="nav-links">([\s\S]*?)<\/div>/) || [])[1] || '';
    const cur = (awNav.match(/<a[^>]*aria-current="page"[^>]*>/) || [''])[0];
    t(tpl + ': the current secondary tab is NOT hidden', cur.length > 0 && !cur.includes('nav-sec'));
    // ICON-ONLY MOBILE is only safe because every anchor is NAMED. Hiding the text
    // without aria-label gives a screen reader six unnamed links. And a hard height
    // clips the bar under text-only zoom - min-height lets it grow.
    t(tpl + ': every nav anchor has an accessible name', links.length > 0 && links.every(m => /aria-label="[^"]+"/.test(m[2])));
    t(tpl + ': the mobile bar is icon-only', css.includes('.nav-links a .nav-l{display:none}'));
    t(tpl + ': the icon is enlarged for a finger', css.includes('.nav-links a .nav-i svg{width:22px;height:22px}'));
    t(tpl + ': the top bar can grow, not clip', css.includes('.nav-in{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:62px;flex-wrap:wrap'));
    t(tpl + ': no hard nav height survives', !/\.nav-in\{[^}]*[^-]height:62px/.test(css) && !css.includes('.nav-in{height:56px}'));
    // ZOOM. A hard height clips; a flex item's min-content floor overflows. Both
    // were reported by the owner as "part of the layout goes hidden at high zoom".
    // REVERSED, and the reason matters. min-width:0 on a THREE-CHARACTER brand let
    // it shrink to zero and overflow-wrap:anywhere broke it into nothing - the owner
    // saw it vanish. The property is that it CANNOT collapse, not that it can shrink.
    t(tpl + ': the brand cannot collapse', /\.brand\{[^}]*flex:0 0 auto/.test(css) && !/\.brand\{[^}]*min-width:0/.test(css));
    t(tpl + ': the brand does not break mid-word', !/\.brand\{[^}]*overflow-wrap:anywhere/.test(css));
    // LOGO with a FALLBACK. Which branch applies depends on the OWNER's data,
    // so it is read, never assumed. The anchor must be NAMED either way.
    const brandA = (h.match(/<a class="brand"[^>]*>/) || [''])[0];
    t(tpl + ': the brand anchor is named', /aria-label="[^"]+"/.test(brandA));
    // CONDITIONAL ON THE DATA, not on "today". The owner SET a logo, and this
    // assertion - which hard-coded its absence - failed on a WORKING feature.
    // Derive the expectation from the scratch profile and the file's existence.
    const pj = JSON.parse(readFileSync(join(dst, 'data', 'profile.json'), 'utf8'));
    const lg = String(pj.logo || '');
    const lgLive = !!lg && /^[A-Za-z0-9._-]+$/.test(lg) && existsSync(join(dst, 'assets', lg));
    const hasImg = h.includes('class="brand-logo"');
    lgLive
      ? t(tpl + ': a SET logo renders as an image', hasImg && h.includes('assets/media/' + lg))
      : t(tpl + ': with no live logo the TEXT mark renders', !hasImg && /<a class="brand"[^>]*>[^<]*<span>\.<\/span>/.test(h));
    // STRUCTURAL, not name-shaped. [A-Z]{2} hard-coded today's initials: a
    // non-ASCII or one-character name would false-FAIL with no logo set. The
    // property is image XOR visible text inside the brand, whatever the name.
    const brandInner = (h.match(/<a class="brand"[^>]*>([\s\S]*?)<\/a>/) || [''])[1];
    const brandImg = brandInner.includes('<img');
    const brandText = brandInner.replace(/<[^>]*>/g, '').trim();
    t(tpl + ': the brand mark is one or the other, never both', brandImg ? brandText === '' : brandText.length > 0);
    t(tpl + ': the mark agrees with the live pointer', brandImg === lgLive);
    t(tpl + ': the logo is height-bound so any ratio fits', css.includes('.brand-logo{display:block;height:30px;width:auto'));
    // THE FOOTER WAS SHIPPED UNGUARDED. The only existing check was '<footer>
    // exists', written before the three-column footer. Assert the columns, the
    // collapse, and that the content is DERIVED from profile and nav - not typed.
    const foot = (h.match(/<footer>[\s\S]*?<\/footer>/) || [''])[0];
    const pj2 = JSON.parse(readFileSync(join(dst, 'data', 'profile.json'), 'utf8'));
    const sj2 = JSON.parse(readFileSync(join(dst, 'site.json'), 'utf8'));
    const nv = sj2.nav || {};
    // DERIVE from the owner's data, do not hard-code today's shape. The renderer
    // omits the Elsewhere column when there are no links, so a fixed count of 2
    // and a demanded Elsewhere label would FALSE-FAIL a working feature - the same
    // mistake as 'no logo today', one turn later. Both branches must MEASURE.
    const lk0 = pj2.links || {};
    const anyLink = !!(lk0.github || lk0.linkedin || lk0.email || pj2.email);
    const wantCols = anyLink ? 2 : 1;
    t(tpl + ': the footer has a brand column', foot.includes('class="foot-brand"'));
    t(tpl + ': the brand column names the owner', foot.includes('>' + pj2.full_name + '<'));
    t(tpl + ': the footer has the columns the data implies (' + wantCols + ')', (foot.match(/class="foot-col"/g) || []).length === wantCols);
    t(tpl + ': the Pages nav is labelled', foot.includes('aria-label="Pages"'));
    anyLink
      ? t(tpl + ': the Elsewhere nav is labelled', foot.includes('aria-label="Elsewhere"'))
      : t(tpl + ': with no links the Elsewhere nav is ABSENT', !foot.includes('aria-label="Elsewhere"'));
    t(tpl + ': the primary nav is labelled too', /<nav class="nav" aria-label="Primary"/.test(h));
    t(tpl + ': Pages lists Posts', foot.includes('posts.html'));
    t(tpl + ': Pages honours the nav flags', nv.services === false ? !foot.includes('services.html') : foot.includes('services.html'));
    const lk = pj2.links || {};
    // BOTH branches measure. 'absent OR present' asserted nothing when absent.
    if (anyLink) {
      const want = [lk.github, lk.linkedin, lk.email || pj2.email].filter(Boolean);
      t(tpl + ': every profile link appears in Elsewhere', want.every(u => foot.includes(u)), want.filter(u => !foot.includes(u)).join(', '));
    } else {
      t(tpl + ': with no links there is no Elsewhere column', !foot.includes('class="foot-col" aria-label="Elsewhere"'));
    }
    t(tpl + ': the legal row survives', foot.includes('Built with') && foot.includes('class="foot"'));
    // PER ANCHOR, not one global regex. A single rel somewhere made this pass
    // while another _blank anchor could lack it.
    const blanks = [...foot.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)].map(m => m[0]);
    t(tpl + ': EVERY _blank anchor is noopener noreferrer (' + blanks.length + ')', blanks.every(a => /rel="noopener noreferrer"/.test(a)));
    t(tpl + ': three columns on desktop', /\.foot-grid\{[^}]*grid-template-columns:2fr 1fr 1fr/.test(css));
    t(tpl + ': collapses to two, then one', css.includes('.foot-grid{grid-template-columns:1fr 1fr') && css.includes('@media (max-width:420px){.foot-grid{grid-template-columns:1fr}}'));
    t(tpl + ': icons are pinned and cannot shrink', /\.nav-i svg\{[^}]*flex:0 0 auto/.test(css));
    t(tpl + ': the icon stroke cannot clip', /\.nav-i svg\{[^}]*overflow:visible/.test(css));
    t(tpl + ': the icon size is explicit', /\.nav-i svg\{[^}]*width:22px/.test(css));
    // The cap evaluated to max(4px, NEGATIVE) on every phone - it never engaged.
    // The property is a BOUNDED gap and a centred group, at every width.
    t(tpl + ': the mobile bar centres a bounded group', css.includes('justify-content:center;align-items:stretch;gap:clamp(6px,3vw,26px)'));
    t(tpl + ': no 1fr grid spreading icons across the viewport', !css.includes('grid-auto-columns:1fr'));
    t(tpl + ': the dead viewport cap is gone', !css.includes('padding-inline:max(4px'));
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
