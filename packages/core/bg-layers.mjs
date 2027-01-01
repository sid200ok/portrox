/**
 * Backgrounds for EVERY layout, from the owner's own media. IMAGES ONLY.
 *
 * A video re-pushes its full size on every Publish; GIF and animated WebP are
 * images and animate as-is, so animation is covered without that cost. The same
 * files ship once regardless of how many targets reference them, so adding a
 * target costs markup, not bytes.
 *
 * FIT: inset:0 + width/height:100% + object-fit:cover. The image fills its box at
 * every viewport and every zoom level, cropping rather than stretching.
 *
 * FOUR HAZARDS this module exists to avoid:
 *  1. REDUCED MOTION. Layers rest at opacity:0 and the animation raises them, so
 *     killing the animation hid the background entirely. First layer is pinned
 *     visible under prefers-reduced-motion. Motion off, content still there.
 *  2. POINTER EVENTS. Cards, nav and footer contain links; a layer over them eats
 *     clicks unless pointer-events:none.
 *  3. POSITION. .nav is STICKY and .postwin is already relative. Blanket
 *     position:relative would unstick the nav. needsPos is per target.
 *  4. CORNERS. .card is 16px, .tl-post and .postwin are 14px. A child's background
 *     BLEEDS OUTSIDE the parent's border-radius, so a square layer paints outside
 *     the rounded silhouette. overflow:hidden on the HOST is the wrong fix: it
 *     would clip .tl-media's negative margins. border-radius:inherit on the LAYER
 *     matches the host without clipping anything.
 *
 * isolation:isolate creates a STACKING CONTEXT, NOT a containing block for fixed
 * descendants - so the fixed mobile bar still resolves against the viewport. The
 * properties that WOULD re-parent it are transform, perspective, filter,
 * backdrop-filter, will-change, contain:paint/layout/strict/content and
 * content-visibility. None is used here, and the gate forbids all of them.
 *
 * Every name is allowlisted and STAT'D. A dangling pointer is skipped, never
 * emitted as a broken image. Zero images means no markup and no CSS at all.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const NAME = /^[A-Za-z0-9._-]+$/;
const IMG = /\.(png|jpe?g|webp|gif|avif)$/i;
export const MAX_LAYERS = 6;

/** needsPos=false where the element is ALREADY positioned. */
export const TARGETS = {
  body:    { cls: 'bg-body',    sel: 'body',         fixed: true,  needsPos: false, scrim: 74 },
  alt:     { cls: 'bg-alt',     sel: 'section.alt',  fixed: false, needsPos: true,  scrim: 78 },
  card:    { cls: 'bg-card',    sel: '.card',        fixed: false, needsPos: true,  scrim: 82 },
  postwin: { cls: 'bg-postwin', sel: '.postwin',     fixed: false, needsPos: false, scrim: 86 },
  tlpost:  { cls: 'bg-tlpost',  sel: '.tl-post',     fixed: false, needsPos: true,  scrim: 86 },
  nav:     { cls: 'bg-nav',     sel: '.nav',         fixed: false, needsPos: false, scrim: 88 },
  footer:  { cls: 'bg-footer',  sel: 'footer',       fixed: false, needsPos: true,  scrim: 84 }
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** FINITE check, not `||`. An explicit 0 must reach the CLAMP and land on the
 *  documented floor - `Number(0) || default` silently substituted the default. */
const num = (v, d) => { const x = Number(v); return Number.isFinite(x) ? x : d; };
/** SHARED with hero-bg. One cap, one floor, one crossfade formula. The hero had
 *  its own `Number(x) || 8`, which swallowed an explicit 0, and NO cap at all -
 *  the same property implemented twice, already divergent. */
export const clampNum = (v, d, lo, hi) => clamp(num(v, d), lo, hi);
export function cycle(n) { const hold = 100 / n; return { hold, fade: Math.min(4, hold / 3) }; }
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** The names that survive the allowlist, the dedupe, the cap and the stat. */
export function resolveNames(siteDir, list) {
  const want = Array.isArray(list) ? list : [];
  const names = [];
  for (const raw of want) {
    const n = String(raw || '');
    if (!NAME.test(n) || !IMG.test(n)) continue;
    if (names.includes(n)) continue;
    if (names.length >= MAX_LAYERS) break;
    try { if (existsSync(join(siteDir, 'assets', n))) names.push(n); } catch {}
  }
  return names;
}

/**
 * { html, css, count } for ONE target. Empty on an unknown key, no config, or no
 * surviving file - so an unset target changes nothing at all.
 */
export function bgFor(siteDir, theme, base, key) {
  const spec = TARGETS[key];
  if (!spec) return { html: '', css: '', count: 0 };
  const cfg = (theme && theme.backgrounds && theme.backgrounds[key]) || {};
  const names = resolveNames(siteDir, cfg.images);
  if (!names.length) return { html: '', css: '', count: 0 };

  const n = names.length;
  const secs = clamp(num(cfg.seconds, 8), 3, 120);
  const scrim = clamp(num(cfg.scrim, spec.scrim), 40, 95);
  const C = '.bg-layer.' + spec.cls;

  const html = '<div class="bg-layer ' + spec.cls + '" aria-hidden="true">'
    + names.map((f, i) => '<img src="' + esc(base + 'assets/media/' + f) + '" alt=""'
        + (n > 1 ? ' style="animation-delay:' + (i * secs) + 's"' : '') + '>').join('')
    + '</div>';

  let css = spec.sel + '{' + (spec.needsPos ? 'position:relative;' : '') + 'isolation:isolate}'
    + C + '{position:' + (spec.fixed ? 'fixed' : 'absolute') + ';inset:0;z-index:-1;overflow:hidden;pointer-events:none;border-radius:inherit}'
    + C + ' img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0}'
    + C + '::after{content:"";position:absolute;inset:0;background:color-mix(in srgb, var(--bg) ' + scrim + '%, transparent)}'
    // Motion off must NOT mean content off.
    + '@media (prefers-reduced-motion:reduce){' + C + ' img:first-child{opacity:1}}';

  if (n === 1) return { html, css: css + C + ' img{opacity:1;animation:none}', count: 1 };

  const { hold, fade } = cycle(n);
  const kf = 'bgfade-' + key;
  css += C + '{--bg-total:' + (secs * n) + 's}'
    + C + ' img{animation:' + kf + ' var(--bg-total) infinite}'
    + '@keyframes ' + kf + '{0%{opacity:0}' + fade.toFixed(2) + '%{opacity:1}'
    + hold.toFixed(2) + '%{opacity:1}' + (hold + fade).toFixed(2) + '%{opacity:0}100%{opacity:0}}';
  return { html, css, count: n };
}

/** Every configured target, in a stable order. Unused targets contribute nothing. */
export function bgAll(siteDir, theme, base) {
  const out = {};
  let css = '', total = 0;
  for (const key of Object.keys(TARGETS)) {
    const r = bgFor(siteDir, theme, base, key);
    out[key] = r;
    css += r.css;
    total += r.count;
  }
  return { targets: out, css, total };
}
