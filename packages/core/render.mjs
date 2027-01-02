/** Portrox renderer: sites/<id>/ -> dist/<id>/  (static, zero CDN, zero runtime deps) */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, copyFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { heroLayers } from './hero-bg.mjs';
import { bgAll } from './bg-layers.mjs';
import { stamp } from './post-time.mjs';
const CORE = dirname(fileURLToPath(import.meta.url));

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const j = (p, f) => { try { return JSON.parse(readFileSync(p,'utf8')); } catch { return f; } };
const txt = (p, f) => { try { return readFileSync(p,'utf8'); } catch { return f; } };

/** Minimal XSS-safe Markdown. Raw HTML is NEVER passed through. */
function md(src) {
  const inline = t => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|#[^)\s]*|\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
  const out = []; let list = null, code = false, buf = [];
  const flush = () => { if (list) { out.push('<' + list + '>' + buf.map(x => '<li>' + inline(x) + '</li>').join('') + '</' + list + '>'); list = null; buf = []; } };
  for (const raw of String(src).replace(/\r\n?/g,'\n').split('\n')) {
    const l = raw.trimEnd();
    if (/^```/.test(l)) { if (code) { out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>'); buf = []; code = false; } else { flush(); code = true; } continue; }
    if (code) { buf.push(raw); continue; }
    if (l.trim() === '') { flush(); continue; }
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { flush(); const n = m[1].length; out.push('<h' + n + '>' + inline(m[2]) + '</h' + n + '>'); continue; }
    if ((m = l.match(/^[-*+]\s+(.*)$/))) { if (list !== 'ul') { flush(); list = 'ul'; } buf.push(m[1]); continue; }
    if ((m = l.match(/^\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { flush(); list = 'ol'; } buf.push(m[1]); continue; }
    if ((m = l.match(/^>\s?(.*)$/))) { flush(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); continue; }
    if (/^(-{3,}|\*{3,})$/.test(l)) { flush(); out.push('<hr>'); continue; }
    flush(); out.push('<p>' + inline(l) + '</p>');
  }
  if (code) out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
  flush();
  return out.join('\n');
}

const ICON = {
  mail:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  ext:'<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/>',
  lock:'<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  home:'<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  user:'<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  feed:'<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h10"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  cal:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
};
const svg = (n, sz) => '<svg width="' + (sz||18) + '" height="' + (sz||18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON[n]||'') + '</svg>';

function copyDir(src, dst) {
  if (existsSync(src) === false) return 0;
  let n = 0; mkdirSync(dst, { recursive:true });
  for (const e of readdirSync(src)) {
    const s = join(src,e), d = join(dst,e);
    if (statSync(s).isDirectory()) n += copyDir(s,d); else { copyFileSync(s,d); n++; }
  }
  return n;
}

export async function renderSite(siteDir, outDir) {
  let done_guard = false;
  const cfg = j(join(siteDir,'site.json'), {});
  const rawBase = String((cfg.pages && cfg.pages.base_path) || '').replace(/\/$/,'');
  const B = rawBase === '' ? './' : rawBase + '/';   // project mode MUST prefix assets
  const bg = bgAll(siteDir, cfg.theme || {}, B);
  const profile = j(join(siteDir,'data/profile.json'), {});
  const exp = j(join(siteDir,'data/experience.json'), []);
  const proj = j(join(siteDir,'data/projects.json'), []);
  const svc = j(join(siteDir,'data/services.json'), []);
  const avail = j(join(siteDir,'data/availability.json'), { timezone:'UTC', duration_minutes:30, weekly:[] });
  const name = profile.full_name || cfg.owner || cfg.id;
  const year = new Date().getFullYear();
  const nav = cfg.nav || {};
  // STAT-GUARDED, like the logo. A dangling avatar pointer emitted a broken
  // <img> in the profile AND in every feed card; the logo was fixed and these
  // two were not. Allowlisted, stat'd, one helper for both call sites.
  const mediaUrl = (n) => {
    const v = String(n || '');
    if (!v || !/^[A-Za-z0-9._-]+$/.test(v)) return '';
    try { return existsSync(join(siteDir, 'assets', v)) ? B + 'assets/media/' + v : ''; } catch { return ''; }
  };
  // One layout, many palettes. A template is a validated token set, not a fork
  // of the renderer. Explicit theme overrides still win, so an existing site is
  // unaffected. Dynamic import mirrors the checkout import below.
  const TPL = await import('./templates.mjs');
  const tok = TPL.tokensFor(cfg);
  // About's description comes from about.md's own first paragraph, not from
  // profile.headline. A headline is a title the owner may shorten at will - it
  // fell to 20 chars and silently degraded the About search snippet. The page
  // body is the honest source, and it is already rich.
  const aboutDesc = () => {
    try {
      const md = readFileSync(join(siteDir, 'content', 'about.md'), 'utf8');
      const para = md.split(/\n\s*\n/).map(x => x.trim())
        .find(x => x && !/^#/.test(x) && !/^[-*]/.test(x));
      if (para) {
        const plain = para.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/[*_`>#]/g, '').replace(/\s+/g, ' ').trim();
        if (plain.length >= 50) {
          return plain.length <= 160 ? plain : plain.slice(0, 157).replace(/\s+\S*$/, '').trim() + '...';
        }
      }
    } catch {}
    return profile.headline || '';
  };

  // Page descriptions are DERIVED from the owner's own data, never invented.
  // 'Book an appointment' (19 chars) is not a search snippet, and R8 forbids the
  // normalizer fabricating one. These live in renderSite scope, beside svc and
  // avail which the page body already renders, so the snippet cannot disagree
  // with the page. They MUST be declared before layout() and before first use.
  const clipDesc = (t) => t.length <= 160 ? t : t.slice(0, 157).replace(/\s+\S*$/, '').trim() + '...';
  const servicesDesc = () => {
    const titles = (Array.isArray(svc) ? svc : []).map(x => String((x && x.title) || '').trim()).filter(Boolean);
    if (titles.length === 0) return 'Engineering services and how to start a conversation. Book a short call to discuss scope.';
    return clipDesc('Engineering services: ' + titles.join(', ') + '. Book a short call to discuss scope.');
  };
  const bookDesc = () => {
    const w = (avail && Array.isArray(avail.weekly)) ? avail.weekly : [];
    if (w.length === 0) return 'Book a call. Available times are listed on this page once the owner sets them.';
    const parts = w.map(r => String(r.day) + ' ' + String(r.from) + '-' + String(r.to)).join(', ');
    return clipDesc('Book a ' + (avail.duration_minutes || 30) + '-minute call. ' + parts + ' (' + (avail.timezone || 'UTC') + ').');
  };

  const layout = (o) => {
    // Icon + label, per Material 3: an active indicator and a filled active icon,
    // vertical items in compact windows. The icon is DECORATIVE (aria-hidden by
    // svg()), so the label is the accessible name - never an icon-only control.
    // aria-label is REQUIRED, not decoration. The icon is aria-hidden, so the text
    // label was the accessible name. The owner wants the text hidden on mobile -
    // without aria-label that produces six UNNAMED links for a screen reader.
    const link = (href, label, key, icon, sec) => '<a href="' + B + href + '"'
      + ' aria-label="' + esc(label) + '"'
      + (o.active === key ? ' aria-current="page"' : '')
      + (sec && o.active !== key ? ' class="nav-sec"' : '') + '>'
      + '<span class="nav-i" aria-hidden="true">' + svg(icon, 18) + '</span>'
      + '<span class="nav-l">' + label + '</span></a>';
    // LOGO with a TEXT FALLBACK. A pointer to a missing file must not emit a
    // broken image, so the file is stat'd, not trusted. aria-label carries the
    // name either way - an image-only brand would otherwise be an unnamed link.
    const initials = esc(String(name).slice(0,2).toUpperCase()) + '<span>.</span>';
    let brandMark = initials;
    const logoName = String((profile && profile.logo) || '');
    if (logoName && /^[A-Za-z0-9._-]+$/.test(logoName)) {
      try {
        if (existsSync(join(siteDir, 'assets', logoName))) {
          brandMark = '<img class="brand-logo" src="' + esc(B + 'assets/media/' + logoName) + '" alt="' + esc(name) + '">';
        }
      } catch {}
    }
    const tabs = [link('index.html','Home','home','home')];
    if (nav.services !== false) tabs.push(link('services.html','Services','services','grid'));
    if (nav.appointments !== false) tabs.push(link('book.html','Book','book','cal'));
    if (nav.about !== false) tabs.push(link('about.html','About Me','about','user'));
    if (nav.client_auth === true) tabs.push(link('login.html','Login','login','lock'));
    tabs.push(link('posts.html','Posts','posts','feed'));
    // SIX destinations; M3 prefers 3-5 in a bottom bar. About Website is SECONDARY:
    // it stays in the desktop bar, is hidden from the mobile bar, and is linked from
    // the footer on EVERY page - so it is never unreachable.
    tabs.push(link('about-website.html','About Website','about-website','info', true));
    return '<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
      + '<title>' + esc(o.title) + '</title><meta name="description" content="' + esc(o.desc) + '">\n'
      + '<meta property="og:type" content="website"><meta property="og:title" content="' + esc(o.title) + '">\n'
      + '<meta property="og:description" content="' + esc(o.desc) + '">\n'
      + (cfg.seo && cfg.seo.og_image ? '<meta property="og:image" content="' + esc(cfg.seo.og_image) + '">\n' : '')
      + '<meta name="twitter:card" content="' + (cfg.seo && cfg.seo.og_image ? 'summary_large_image' : 'summary') + '"><meta name="generator" content="Portrox">\n'
      + '<link rel="stylesheet" href="' + B + 'assets/portrox.css">\n'
      + (o.heroCss ? '<style id="portrox-hero">' + o.heroCss + '</style>' : '')
      + (bg.css ? '<style id="portrox-bg">' + bg.css + '</style>' : '')
      + '<style id="portrox-theme">:root{' + Object.entries(tok).map(function(e){ return '--' + e[0] + ':' + esc(e[1]); }).join(';') + '}</style>\n</head><body>\n' + bg.targets.body.html
      + '<a class="skip" href="#main">Skip to content</a>\n'
      + '<nav class="nav" aria-label="Primary">' + bg.targets.nav.html + '<div class="wrap nav-in"><a class="brand" href="' + B + 'index.html" aria-label="' + esc(name) + ' - home">' + brandMark + '</a>'
      + '<div class="nav-links">' + tabs.join('') + '</div></div></nav>\n'
      + '<main id="main">' + o.body + '</main>\n'
      + '<footer>' + bg.targets.footer.html + '<div class="wrap">'
      + '<div class="foot-grid">'
      + '<div class="foot-brand"><b>' + esc(name) + '</b>'
      + (profile.headline ? '<p>' + esc(String(profile.headline)) + '</p>' : '')
      + (profile.location ? '<p class="foot-dim">' + esc(String(profile.location)) + '</p>' : '') + '</div>'
      + '<nav class="foot-col" aria-label="Pages"><b>Pages</b>'
      + '<a href="' + B + 'index.html">Home</a>'
      + (nav.services !== false ? '<a href="' + B + 'services.html">Services</a>' : '')
      + (nav.appointments !== false ? '<a href="' + B + 'book.html">Book a call</a>' : '')
      + '<a href="' + B + 'posts.html">Posts</a>'
      + (nav.about !== false ? '<a href="' + B + 'about.html">About me</a>' : '')
      + '<a href="' + B + 'about-website.html">About this site</a></nav>'
      + (function(){
          const L = (profile && profile.links) || {};
          const rows = [];
          if (L.github) rows.push('<a href="' + esc(L.github) + '" rel="noopener noreferrer" target="_blank">GitHub</a>');
          if (L.linkedin) rows.push('<a href="' + esc(L.linkedin) + '" rel="noopener noreferrer" target="_blank">LinkedIn</a>');
          if (L.email || profile.email) rows.push('<a href="mailto:' + esc(L.email || profile.email) + '">Email</a>');
          return rows.length ? '<nav class="foot-col" aria-label="Elsewhere"><b>Elsewhere</b>' + rows.join('') + '</nav>' : '';
        })()
      + '</div>'
      + '<div class="foot"><p>&copy; ' + year + ' ' + esc(name) + '. Built with <a href="' + B + 'about-website.html">Portrox</a>.</p>'
      + '<p>' + esc((cfg.pages && cfg.pages.mode) === 'project' ? 'Project site' : 'User site') + ' · static · HTTPS</p></div>'
      + '</div></footer>\n</body></html>';
  };

  rmSync(outDir, { recursive:true, force:true });
  mkdirSync(join(outDir,'assets'), { recursive:true });
  copyFileSync(join(CORE,'portrox.css'), join(outDir,'assets/portrox.css'));
  copyFileSync(join(CORE,'posts.js'), join(outDir,'assets/posts.js'));
  const media = copyDir(join(siteDir,'assets'), join(outDir,'assets/media'));

  // Public payment options. Lazy optional import so core still renders when the
  // CLI store is absent; failure degrades to an empty panel, never a broken page.
  // Only PUBLIC fields reach the bundle - checkout.publicOptions guarantees it.
  let pay = [];
  try { const CO = await import('../cli/checkout.mjs'); pay = CO.publicOptions(); } catch {}
  const payPanel = pay.length
    ? '<div class="card" style="margin-top:18px">' + bg.targets.card.html + '<h3>Payment</h3>'
      + pay.map(o => {
          if (o.kind === 'manual') return '<p><b>' + esc(o.label) + '</b><br>' + esc(o.payee_name)
            + (o.upi_id ? ' &middot; UPI <code>' + esc(o.upi_id) + '</code>' : '')
            + '<br>' + esc(o.instructions) + '</p>';
          if (o.kind === 'hosted_link') return '<p><a class="btn btn-p" href="' + esc(o.checkout_url)
            + '" rel="noopener noreferrer" target="_blank">Pay with ' + esc(o.label) + '</a></p>';
          return '<p class="note">' + esc(o.label) + ' &mdash; arranged directly after your request.</p>';
        }).join('')
      + '<p class="note">After paying, send the reference through the contact form. The owner confirms every booking; payment is never marked automatically.</p></div>'
    : '';
  const pages = {};

  // Posts belong on HOME only. Declared BEFORE the index assembly: a const
  // declared after it would be in its temporal dead zone when index reads it.
  // Validated by the store on write; render escapes on output. No second path.
  const posts = (() => { try { const a = JSON.parse(txt(join(siteDir,'data/posts.json'),'[]')); return Array.isArray(a) ? a : []; } catch { return []; } })();
  // A TIMLINE, not a grid. One column, newest first, each post a card with an
  // author header, the words, then the media - the shape a reader expects from a
  // feed. Lives on posts.html; the home page keeps only the rotating window.
  const tlAvatar = mediaUrl(profile.avatar);
  const postTz = String((avail && avail.timezone) || 'UTC');
  const timeline = posts.map(po => {
    const head = '<header class="tl-head">'
      + (tlAvatar ? '<img class="tl-av" src="' + esc(tlAvatar) + '" alt="' + esc(name) + '">' : '<span class="tl-av tl-av-i" aria-hidden="true"></span>')
      + '<div class="tl-who"><b>' + esc(name) + '</b>'
      + (function () {
          // datetime is REQUIRED once the label is not itself a machine time.
          // A legacy date-only value renders date-only: no fabricated clock.
          const st = stamp(po.posted_at, postTz);
          return st ? '<time datetime="' + esc(st.datetime) + '">' + esc(st.label) + '</time>' : '';
        })() + '</div></header>';
    const words = '<div class="tl-body"><h2 class="tl-title">' + esc(po.title) + '</h2>'
      + (po.caption ? '<p>' + esc(po.caption) + '</p>' : '') + '</div>';
    let media;
    if (po.kind === 'photo') {
      media = '<figure class="tl-media"><img src="' + esc(B + po.src) + '" alt="' + esc(po.alt || po.title) + '"></figure>';
    } else {
      const href = po.provider === 'vimeo' ? 'https://vimeo.com/' + po.videoId : 'https://www.youtube.com/watch?v=' + po.videoId;
      media = '<div class="tl-media tl-video"><span class="pill acc">' + esc(po.provider) + '</span>'
        + '<a class="btn btn-g" href="' + esc(href) + '" rel="noopener noreferrer" target="_blank">Watch</a></div>';
    }
    return '<article class="tl-post">' + bg.targets.tlpost.html + head + words + media + '</article>';
  }).join('');

  // The live window. Interval is user-settable via flags, clamped, default 10s.
  // Rotation is in a SHIPPED script, never an inline handler.
  const postSecs = (() => { const v = Number(cfg.flags && cfg.flags.posts_interval_seconds); return Number.isFinite(v) ? Math.min(120, Math.max(3, Math.round(v))) : 10; })();
  const postSlides = posts.map((po, k) => {
    const on = k === 0 ? ' is-on' : '';
    const hid = k === 0 ? 'false' : 'true';
    if (po.kind === 'photo') {
      return '<figure class="postslide' + on + '" aria-hidden="' + hid + '">'
        + '<img src="' + esc(B + po.src) + '" alt="' + esc(po.alt || po.title) + '">'
        + '<h3>' + esc(po.title) + '</h3>'
        + (po.caption ? '<p>' + esc(po.caption) + '</p>' : '') + '</figure>';
    }
    const href = po.provider === 'vimeo' ? 'https://vimeo.com/' + po.videoId : 'https://www.youtube.com/watch?v=' + po.videoId;
    return '<figure class="postslide' + on + '" aria-hidden="' + hid + '">'
      + '<span class="pill acc">' + esc(po.provider) + '</span>'
      + '<h3>' + esc(po.title) + '</h3>'
      + (po.caption ? '<p>' + esc(po.caption) + '</p>' : '')
      + '<a class="btn btn-g" href="' + esc(href) + '" rel="noopener noreferrer" target="_blank">Watch</a></figure>';
  }).join('');
  // NO POSTS, NO WINDOW. The empty state said "Add one in the Studio under Posts"
  // on a PUBLIC page - a visitor cannot use the Studio. An owner instruction must
  // not leak to visitors. With no posts the intro spans the full width and the
  // window appears when the first post exists. The owner hint lives in the Studio.
  const postWin = posts.length
    ? '<aside class="postwin" id="postwin" data-seconds="' + postSecs + '" aria-label="Latest posts">' + bg.targets.postwin.html
      + '<div class="poststage">' + postSlides + '</div>'
      + '<div class="postbar">'
      + posts.map((po, k) => '<button class="postdot' + (k === 0 ? ' is-on' : '') + '" type="button" aria-label="Post ' + (k + 1) + '"></button>').join('')
      + '<span class="note" data-postlive aria-live="polite">1 / ' + posts.length + '</span>'
      + '<span class="postnav"><button class="btn sm" type="button" data-postprev aria-label="Previous post">Prev</button>'
      + '<button class="btn sm" type="button" data-postnext aria-label="Next post">Next</button></span></div>'
      + '<div class="postbar"><a class="btn btn-g" href="' + B + 'posts.html">See all posts / timeline</a></div>'
      + '</aside>'
    : '';

  const heroBg = heroLayers(siteDir, cfg.theme || {}, B);
  pages['index.html'] = layout({ title: (cfg.seo && cfg.seo.title) || name, desc: (cfg.seo && cfg.seo.description) || '', active:'home', heroCss: heroBg.css,
    body: '<section class="hero">' + heroBg.html + '<div class="wrap' + (posts.length ? ' hero-split' : '') + '">'
      + '<div class="hero-left">'
      + (cfg.flags && cfg.flags.available_for_hire ? '<span class="pill"><i></i>Available for hire</span>' : '')
      + '<div class="prose" style="margin:0;text-align:left">' + md(txt(join(siteDir,'content/intro.md'), '# ' + name)) + '</div>'
      + '<div class="row" style="margin-top:26px"><a class="btn btn-p" href="' + B + 'book.html">' + svg('cal') + ' Book a call</a>'
      + '<a class="btn btn-g" href="' + B + 'about.html">About me</a></div></div>'
      + postWin
      + '</div></section>'
      + (proj.length ? '<section class="alt">' + bg.targets.alt.html + '<div class="wrap"><h2>Selected work</h2><div class="grid g3">'
        + proj.slice(0,6).map(p => '<article class="card">' + bg.targets.card.html + '<h3>' + esc(p.title) + '</h3><p>' + esc(p.summary) + '</p>'
          + '<div class="tags">' + (p.stack||[]).map(t => '<span class="tag">' + esc(t) + '</span>').join('') + '</div>'
          + (p.url ? '<p style="margin:14px 0 0"><a href="' + esc(p.url) + '" rel="noopener noreferrer" target="_blank">' + svg('ext',15) + ' View</a></p>' : '')
          + '</article>').join('') + '</div></div></section>' : '')
      + '<section id="contact"><div class="wrap" style="max-width:720px"><h2>Get in touch</h2><div class="card">' + bg.targets.card.html + ''
      + '<form id="contact-form" novalidate>'
      + '<label class="field"><span>Name</span><input name="full_name" required maxlength="120" autocomplete="name"></label>'
      + '<label class="field"><span>Email</span><input name="email" type="email" required maxlength="254" autocomplete="email"></label>'
      + '<label class="field"><span>Message</span><textarea name="message" required maxlength="5000" rows="5"></textarea></label>'
      + '<input class="hp" name="honeypot" tabindex="-1" autocomplete="off" aria-hidden="true">'
      + '<button class="btn btn-p" type="submit" style="width:100%">' + svg('mail') + ' Send message</button>'
      + '<p class="status" data-status role="status" aria-live="polite"></p></form></div></div></section>' });

  const avatar = mediaUrl(profile.avatar);
  pages['about.html'] = layout({ title:'About — ' + name, desc: aboutDesc(), active:'about',
    body:'<section><div class="wrap"><div class="profile">'
      + (avatar ? '<img class="avatar" src="' + esc(avatar) + '" alt="' + esc(name) + '" width="132" height="132">' : '<div class="avatar"></div>')
      + '<div><h1 style="font-size:2rem;margin:0 0 6px">' + esc(name) + '</h1>'
      + '<p class="lede" style="margin:0 0 10px;text-align:left">' + esc(profile.headline) + '</p>'
      + '<p class="org">' + esc(profile.location) + (profile.hourly_rate ? ' · <span class="rate">' + esc(profile.hourly_rate) + '</span>' : '') + '</p>'
      + (cfg.flags && cfg.flags.available_for_hire ? '<span class="avail">Available for hire</span>' : '')
      + '<div class="tags" style="margin-top:14px">' + (profile.skills||[]).map(s => {
          // A skill is either an ATOM ("Python") or a CATEGORY LINE
          // ("Languages: Python, Java, ..."). 52 atoms became 10 category lines
          // up to 224 chars, and a 224-char pill is a paragraph in a chip. Long
          // lines render as a labelled row. No comma splitting: a line like
          // "English (C1+, professional ...)" would break on the inner comma.
          const t = String(s), i = t.indexOf(': ');
          if (t.length > 60 && i > 0) {
            return '<div class="skillline"><b>' + esc(t.slice(0, i)) + '</b> ' + esc(t.slice(i + 2)) + '</div>';
          }
          return '<span class="tag">' + esc(t) + '</span>';
        }).join('') + '</div>'
      + '<!--PORTROX_LINKS--><div class="row" style="justify-content:flex-start;margin-top:16px">'
      + Object.entries(profile.links||{}).filter(([,v]) => typeof v === 'string' && v.length > 0).map(([k,v]) => {
          const href = k === 'email' ? 'mailto:' + v : v;
          if (/^(https?:\/\/|mailto:)/i.test(href) === false) return '';
          return '<a class="btn btn-g" href="' + esc(href) + '" rel="noopener noreferrer"' + (k === 'email' ? '' : ' target="_blank"') + '>' + esc(k) + '</a>';
        }).join('') + '</div></div></div>'
      + '<div class="prose" style="margin-top:34px">' + md(txt(join(siteDir,'content/about.md'),'')) + '</div>'
      + (exp.length ? '<h2 style="margin-top:44px">Work history</h2><div class="tl">' + exp.map(e =>
        '<article><div class="meta"><h3>' + esc(e.role) + '</h3><span class="when">' + esc(e.period) + '</span></div>'
        + '<p class="org">' + esc(e.org) + (e.location ? ' · ' + esc(e.location) : '') + '</p>'
        + '<p style="color:var(--dim);font-size:14px;margin:0">' + esc(e.summary) + '</p>'
        + ((e.stack||[]).length ? '<div class="tags" style="margin-top:9px">' + e.stack.map(t => '<span class="tag">' + esc(t) + '</span>').join('') + '</div>' : '')
        + '</article>').join('') + '</div>' : '')
      + (proj.length ? '<h2 style="margin-top:44px">Portfolio</h2><div class="grid g3">' + proj.map(p =>
        '<article class="card">' + bg.targets.card.html + '<h3>' + esc(p.title) + '</h3><p>' + esc(p.summary) + '</p>'
        + '<div class="tags">' + (p.stack||[]).map(t => '<span class="tag">' + esc(t) + '</span>').join('') + '</div>'
        + (p.url ? '<p style="margin:14px 0 0"><a href="' + esc(p.url) + '" rel="noopener noreferrer" target="_blank">' + svg('ext',15) + ' Open</a></p>' : '')
        + '</article>').join('') + '</div>' : '')
      + '</div></section>' });

  pages['services.html'] = layout({ title:'Services — ' + name, desc: servicesDesc(), active:'services',
    body:'<section><div class="wrap"><h2>Services</h2>'
      + (svc.length ? '<div class="grid g3">' + svc.map(s => '<article class="card">' + bg.targets.card.html + '<h3>' + esc(s.title) + '</h3><p>' + esc(s.description) + '</p>'
        + (s.price ? '<p class="rate" style="margin:0 0 12px">' + esc(s.price) + '</p>' : '')
        + ((s.deliverables||[]).length ? '<ul style="color:var(--dim);font-size:14px;padding-left:20px;margin:0 0 14px">' + s.deliverables.map(d => '<li>' + esc(d) + '</li>').join('') + '</ul>' : '')
        + (s.payment_url ? '<a class="btn btn-p" href="' + esc(s.payment_url) + '" rel="noopener noreferrer" target="_blank">Buy / Enquire</a>' : '<a class="btn btn-g" href="' + B + 'book.html">Discuss</a>')
        + '</article>').join('') + '</div>' : '<p class="note">No services listed yet.</p>')
      + '<p class="note" style="margin-top:22px">Checkout uses public payment links. Secret keys, webhook verification and payment confirmation run server-side, never in this static site.</p></div></section>' });

  const weekly = avail.weekly || [];
  pages['book.html'] = layout({ title:'Book — ' + name, desc: bookDesc(), active:'book',
    body:'<section><div class="wrap" style="max-width:760px"><h2>Book an appointment</h2><div class="card">' + bg.targets.card.html + ''
      + '<p class="org">' + esc(avail.duration_minutes || 30) + ' minutes · ' + esc(avail.timezone || 'UTC') + ' · ' + (cfg.flags && cfg.flags.paid_booking ? 'Paid booking' : 'Free booking') + '</p>'
      + (weekly.length ? '<h3>Weekly availability</h3><div class="slots" style="margin-bottom:18px">' + weekly.map(w => '<span class="slot">' + esc(w.day) + ' ' + esc(w.from) + '–' + esc(w.to) + '</span>').join('') + '</div>' : '<p class="note">Availability not configured yet.</p>')
      + '<form id="book-form" novalidate>'
      + '<label class="field"><span>Name</span><input name="full_name" required maxlength="120"></label>'
      + '<label class="field"><span>Email</span><input name="email" type="email" required maxlength="254"></label>'
      + '<label class="field"><span>Preferred slot (your local time)</span><input name="starts_at" type="datetime-local" required></label>'
      + '<label class="field"><span>Agenda</span><textarea name="message" rows="4" maxlength="2000"></textarea></label>'
      + '<input class="hp" name="honeypot" tabindex="-1" autocomplete="off" aria-hidden="true">'
      + '<button class="btn btn-p" type="submit" style="width:100%">' + svg('cal') + ' Request booking</button>'
      + '<p class="status" data-status role="status" aria-live="polite"></p></form></div>'
      + '<div class="card" id="pay-ref" hidden style="margin-top:18px">' + bg.targets.card.html + '<h3>Send your payment reference</h3>'
      + '<p class="note">Already paid? Paste the transaction reference. The owner verifies it and confirms your booking.</p>'
      + '<label class="field"><span>Reference</span><input id="pay-ref-val" maxlength="120" autocomplete="off"></label>'
      + '<button class="btn btn-p" type="button" id="pay-ref-send">Send reference</button>'
      + '<p class="status" data-ref-status role="status" aria-live="polite"></p></div>'
      + '<p class="note" style="margin-top:18px">Slots are locked server-side. The owner confirms every booking; payment is never marked automatically.</p>'
      + payPanel + '</div></section>' });

  if (nav.client_auth === true) {
    pages['login.html'] = layout({ title:'Client login — ' + name, desc:'Client portal', active:'login',
      body:'<section><div class="wrap" style="max-width:460px"><h2>Client portal</h2><div class="card">' + bg.targets.card.html + '<p class="note">Client authentication is enabled for this site. Supabase Auth wiring lands in Phase 3, scoped to <code>site_id</code>.</p></div></div></section>' });
  }

  // DERIVED, not padded. 41 chars is not a search snippet. The count comes from
  // the data so the snippet changes as posts are published, and clipDesc caps it.
  const postsDesc = () => {
    const base = 'Updates and timeline from ' + name + ' - notes, photos and video links, newest first.';
    const n = posts.length;
    return clipDesc(n
      ? base + ' ' + n + (n === 1 ? ' post' : ' posts') + ' published so far.'
      : base + ' New posts appear here as they are published.');
  };
  pages['posts.html'] = layout({ title:'Posts — ' + name, desc:postsDesc(), active:'posts',
    body:'<section><div class="wrap tl-wrap"><h1>Posts</h1>'
      + '<p class="lede">Everything posted, newest first.</p>'
      + (posts.length ? '<div class="timeline">' + timeline + '</div>' : '<p class="note">Nothing posted yet.</p>')
      + '</div></section>' });

  pages['about-website.html'] = layout({ title:'About this website — Portrox', desc:'Portrox: self-hostable portfolio engine by Siddhant Kumar.', active:'about-website',
    body:'<section><div class="wrap"><span class="lock">' + svg('lock',13) + ' System page · not editable</span>'
      + '<div class="prose" style="margin-top:20px">' + md(txt(join(CORE,'system-pages/about-website.md'), '# Portrox')) + '</div></div></section>' });

  if (cfg.supabase && cfg.supabase.url && cfg.supabase.publishable_key) {
    if (/^https:\/\/[a-z0-9.-]+\.supabase\.(co|in)$/i.test(cfg.supabase.url) === false) throw new Error('bad supabase.url');
    if (/^sb_(secret|service)_/.test(cfg.supabase.publishable_key)) throw new Error('REFUSING secret key in public site');
    writeFileSync(join(outDir,'assets/site-config.js'), 'window.PORTROX=' + JSON.stringify({ url:cfg.supabase.url, key:cfg.supabase.publishable_key, site:cfg.id, pay:pay, minutes:(avail.duration_minutes || 30) }) + ';\n');
    writeFileSync(join(outDir,'assets/forms.js'), readFileSync(join(CORE,'forms.js'),'utf8'));
    for (const k of Object.keys(pages)) {
      pages[k] = pages[k].replace('</body>', '<script src="' + B + 'assets/site-config.js"></script><script src="' + B + 'assets/forms.js"></script></body>');
    }
  }

  // PORTROX_FORMGUARD: an unconfigured form must not native-GET-submit.
  if (!(cfg.supabase && cfg.supabase.url && cfg.supabase.publishable_key)) {
    for (const k of Object.keys(pages)) {
      pages[k] = pages[k].replace('</body>',
        '<script>document.querySelectorAll("#contact-form,#book-form").forEach(function(f){'
        + 'f.addEventListener("submit",function(e){e.preventDefault();'
        + 'var s=f.querySelector("[data-status]");if(s){s.textContent="Form not configured yet.";s.className="status err";}});'
        + 'var b=f.querySelector("button[type=submit]");if(b){b.disabled=true;b.title="Not configured";}});<\/script></body>');
    }
    done_guard = true;
  }
  let bytes = 0;
  for (const [n, html] of Object.entries(pages)) {
    // Only the page that HAS the window loads the script. No inline handler.
    const out = html.includes('id="postwin"')
      ? html.replace('</body>', '<script src="' + B + 'assets/posts.js"></script></body>')
      : html;
    writeFileSync(join(outDir,n), out); bytes += Buffer.byteLength(out);
  }
  writeFileSync(join(outDir,'.nojekyll'), '');
  writeFileSync(join(outDir,'robots.txt'), 'User-agent: *\nAllow: /\n');
  writeFileSync(join(outDir,'404.html'), layout({ title:'Not found', desc:'', active:'', body:'<section><div class="wrap"><h1>404</h1><p class="lede">That page does not exist.</p><p><a class="btn btn-p" href="' + B + 'index.html">Go home</a></p></div></section>' }));
  const origin = String(cfg.live_url || '').replace(/\/$/,'');
  const urls = Object.keys(pages).concat(['404.html']).filter(n => n !== '404.html')
    .map(n => '  <url><loc>' + esc(origin + '/' + (n === 'index.html' ? '' : n)) + '</loc></url>').join('\n');
  writeFileSync(join(outDir,'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '\n</urlset>\n');
  writeFileSync(join(outDir,'robots.txt'), 'User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml\n');
  if (cfg.pages && cfg.pages.mode === 'custom' && cfg.pages.cname) writeFileSync(join(outDir,'CNAME'), cfg.pages.cname + '\n');
  return { pages: Object.keys(pages).length, bytes, media, base: B };
}
