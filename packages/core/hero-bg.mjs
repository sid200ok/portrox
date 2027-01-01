/**
 * Hero background layers from the owner's own media. IMAGES ONLY.
 *
 * A video re-pushes its full size on EVERY publish; a 1600x1000 image is ~200 KB.
 * GIF and animated WebP are images and animate as-is, so animation is covered
 * without that cost.
 *
 * CSS-ONLY crossfade: no script, no new shipped asset, and the global
 * prefers-reduced-motion rule already stops it. The SCRIM lives in portrox.css and
 * uses the template's own bg token - text on an unscrimmed photo loses contrast.
 * The same stylesheet pins the first layer visible under reduced motion, because
 * layers rest at opacity:0 and only the animation raises them.
 *
 * THE CAP, THE FLOOR AND THE MATHS ARE SHARED with bg-layers.mjs. Three defects
 * came from having them twice:
 *  1. `Number(hero_seconds) || 8` swallowed an explicit 0 and gave the DEFAULT
 *     instead of the documented floor. bgFor had already been fixed; this had not.
 *  2. There was NO layer cap here, while bgFor capped at MAX_LAYERS. A long list
 *     emitted one full-size image fetch per entry at page load.
 *  3. hold/fade was written out in both files - one property, two implementations,
 *     already divergent. It is now imported, so it cannot drift again.
 *
 * Every name is allowlisted and STAT'D by resolveNames. A dangling pointer is
 * skipped, never emitted as a broken image. Zero images means no markup and no
 * CSS at all, and the template's own gradient stays.
 */
import { resolveNames, clampNum, cycle } from './bg-layers.mjs';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function heroLayers(siteDir, theme, base) {
  const names = resolveNames(siteDir, theme && theme.hero_images);
  if (!names.length) return { html: '', css: '', count: 0 };

  const secs = clampNum(theme && theme.hero_seconds, 8, 3, 120);
  const n = names.length;
  const html = '<div class="hero-bg" aria-hidden="true">'
    + names.map((f, i) => '<img src="' + esc(base + 'assets/media/' + f) + '" alt=""'
        + (n > 1 ? ' style="animation-delay:' + (i * secs) + 's"' : '') + '>').join('')
    + '</div>';
  if (n === 1) return { html, css: '.hero-bg img{opacity:1;animation:none}', count: 1 };

  const { hold, fade } = cycle(n);
  const css = '.hero-bg{--hero-total:' + (secs * n) + 's}'
    + '.hero-bg img{animation:herofade var(--hero-total) infinite}'
    + '@keyframes herofade{0%{opacity:0}' + fade.toFixed(2) + '%{opacity:1}'
    + hold.toFixed(2) + '%{opacity:1}' + (hold + fade).toFixed(2) + '%{opacity:0}100%{opacity:0}}';
  return { html, css, count: n };
}
