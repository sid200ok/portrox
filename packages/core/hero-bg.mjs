/**
 * Hero background layers from the owner's own media. IMAGES ONLY.
 *
 * A video would re-push its full size on EVERY publish; a 1600x1000 image is
 * ~200 KB. GIF and animated WebP are images and animate as-is, so "animation"
 * is covered without that cost.
 *
 * CSS-ONLY crossfade: no script, no new shipped asset, and the existing global
 * prefers-reduced-motion rule already stops it. A SCRIM sits over the images -
 * text on an unscrimmed photo loses contrast, which is a readability defect.
 *
 * Every name is allowlisted and STAT'D. A dangling pointer is skipped, never
 * emitted as a broken image. Zero images means no markup at all and the
 * template's own gradient stays.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const NAME = /^[A-Za-z0-9._-]+$/;
const IMG = /\.(png|jpe?g|webp|gif|avif)$/i;

export function heroLayers(siteDir, theme, base) {
  const want = Array.isArray(theme && theme.hero_images) ? theme.hero_images : [];
  const names = [];
  for (const raw of want) {
    const n = String(raw || '');
    if (!NAME.test(n) || !IMG.test(n)) continue;
    if (names.includes(n)) continue;
    try { if (existsSync(join(siteDir, 'assets', n))) names.push(n); } catch {}
  }
  if (!names.length) return { html: '', css: '', count: 0 };

  const secs = Math.min(120, Math.max(3, Number(theme && theme.hero_seconds) || 8));
  const n = names.length;
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const html = '<div class="hero-bg" aria-hidden="true">'
    + names.map((f, i) => '<img src="' + esc(base + 'assets/media/' + f) + '" alt=""'
        + (n > 1 ? ' style="animation-delay:' + (i * secs) + 's"' : '') + '>').join('')
    + '</div>';
  if (n === 1) return { html, css: '.hero-bg img{opacity:1;animation:none}', count: 1 };

  // Each layer is visible 1/n of the cycle, with a short fade either side.
  const hold = 100 / n;
  const fade = Math.min(4, hold / 3);
  const css = '.hero-bg{--hero-total:' + (secs * n) + 's}'
    + '.hero-bg img{animation:herofade var(--hero-total) infinite}'
    + '@keyframes herofade{0%{opacity:0}' + fade.toFixed(2) + '%{opacity:1}'
    + hold.toFixed(2) + '%{opacity:1}' + (hold + fade).toFixed(2) + '%{opacity:0}100%{opacity:0}}';
  return { html, css, count: n };
}
