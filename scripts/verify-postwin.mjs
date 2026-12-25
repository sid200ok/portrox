/**
 * The live posts window must ROTATE, not merely parse.
 *
 *   node scripts/verify-postwin.mjs
 *
 * posts.js is browser code. Parsing it proves nothing about behaviour, and a
 * presence gate on the markup proves nothing about the script. So this gate
 * EXECUTES the shipped file against a minimal DOM stub with captured timers:
 * rotation is proven deterministically, with no browser and no dependency.
 *
 * It also renders scratch copies to prove the interval default, an override,
 * the clamp, and the empty state - none of which the artifact alone shows.
 */
import { readFileSync, existsSync, readdirSync, mkdirSync, mkdtempSync, cpSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { renderSite } from '../packages/core/render.mjs';
import * as P from '../packages/core/posts.mjs';
import { pxTmp } from '../packages/core/paths.mjs';
import { has } from './lib/css-rule.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c) => c ? ok(l) : fail(l);

/* ---------- a DOM small enough to audit, big enough to run posts.js ---------- */
class E {
  constructor(tag, attrs) {
    this.tag = tag; this.attrs = Object.assign({}, attrs || {});
    this.classes = new Set(String(this.attrs.class || '').split(' ').filter(Boolean));
    this.kids = []; this.listeners = {}; this.textContent = '';
  }
  getAttribute(n) { return n === 'class' ? [...this.classes].join(' ') : (n in this.attrs ? this.attrs[n] : null); }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  addEventListener(n, f) { (this.listeners[n] = this.listeners[n] || []).push(f); }
  fire(n) { (this.listeners[n] || []).forEach(f => f({})); }
  get classList() { const s = this.classes; return { toggle: (c, on) => { if (on) s.add(c); else s.delete(c); } }; }
  matches(sel) {
    if (sel[0] === '.') return this.classes.has(sel.slice(1));
    if (sel[0] === '[') return (sel.slice(1, -1)) in this.attrs;
    return this.tag === sel;
  }
  all(out) { for (const k of this.kids) { out.push(k); k.all(out); } return out; }
  querySelectorAll(sel) { return this.all([]).filter(k => k.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function runPosts(seconds, count, reduce) {
  const win = new E('aside', { id: 'postwin', 'data-seconds': String(seconds) });
  const stage = new E('div', { class: 'poststage' });
  for (let k = 0; k < count; k++) stage.kids.push(new E('figure', { class: 'postslide' + (k === 0 ? ' is-on' : '') }));
  win.kids.push(stage);
  const bar = new E('div', { class: 'postbar' });
  for (let k = 0; k < count; k++) bar.kids.push(new E('button', { class: 'postdot' + (k === 0 ? ' is-on' : '') }));
  bar.kids.push(new E('span', { 'data-postlive': '' }));
  bar.kids.push(new E('button', { 'data-postprev': '' }));
  bar.kids.push(new E('button', { 'data-postnext': '' }));
  win.kids.push(bar);
  const doc = { hidden: false, listeners: {}, getElementById: id => (id === 'postwin' ? win : null),
    addEventListener(n, f) { (this.listeners[n] = this.listeners[n] || []).push(f); } };
  const w = { matchMedia: () => ({ matches: !!reduce }) };
  const timers = new Map(); let next = 1;
  const si = (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; };
  const ci = id => { timers.delete(id); };
  const src = readFileSync('packages/core/posts.js', 'utf8');
  new Function('document', 'window', 'setInterval', 'clearInterval', src)(doc, w, si, ci);
  return { win, timers, doc };
}
const onIndex = win => win.querySelectorAll('.postslide').findIndex(s => s.classes.has('is-on'));

console.log('-- the shipped script actually rotates --');
{
  const r = runPosts(10, 3, false);
  t('the first slide is shown on load', onIndex(r.win) === 0);
  t('exactly one timer is armed', r.timers.size === 1);
  const ms = [...r.timers.values()][0].ms;
  t('the default interval is 10s (' + ms + 'ms)', ms === 10000);
  [...r.timers.values()][0].fn();
  t('a tick advances to slide 2', onIndex(r.win) === 1);
  [...r.timers.values()][0].fn();
  [...r.timers.values()][0].fn();
  t('it wraps back to slide 1', onIndex(r.win) === 0);
  const live = r.win.querySelector('[data-postlive]');
  t('the live counter is updated', live.textContent === '1 / 3');
  r.win.querySelector('[data-postnext]').fire('click');
  t('Next advances', onIndex(r.win) === 1);
  r.win.querySelector('[data-postprev]').fire('click');
  t('Prev goes back', onIndex(r.win) === 0);
  r.win.fire('mouseenter');
  t('hover pauses rotation', r.timers.size === 0);
  r.win.fire('mouseleave');
  t('leaving resumes rotation', r.timers.size === 1);
}
console.log('\n-- the interval is read, clamped, and respected --');
t('3s is honoured', [...runPosts(3, 2, false).timers.values()][0].ms === 3000);
t('999 is clamped to 120s', [...runPosts(999, 2, false).timers.values()][0].ms === 120000);
t('1 is clamped up to the 10s default', [...runPosts(1, 2, false).timers.values()][0].ms === 10000);
t('a non-number falls back to 10s', [...runPosts('abc', 2, false).timers.values()][0].ms === 10000);
console.log('\n-- restraint --');
t('reduced motion arms no timer', runPosts(10, 3, true).timers.size === 0);
t('a single post arms no timer', runPosts(10, 1, false).timers.size === 0);
t('no posts arms no timer', runPosts(10, 0, false).timers.size === 0);

/* ---------- the artifact, on scratch copies ---------- */
console.log('\n-- the rendered window --');
const sites = existsSync('sites') ? readdirSync('sites').filter(d => existsSync(join('sites', d, 'site.json'))) : [];
if (!sites.length) { fail('no sites - the window cannot be proven'); }
else {
  const base = pxTmp();
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const box = mkdtempSync(join(base, 'px-postwin-'));
  const id = sites[0];
  try {
    const dst = join(box, 'sites', id);
    mkdirSync(join(box, 'sites'), { recursive: true });
    cpSync(join(process.cwd(), 'sites', id), dst, { recursive: true });
    // BUILD THE FIXTURE, do not inherit the owner's state. This asserted "with no
    // posts" against a copy of the LIVE site, so it failed the moment a real post
    // existed - and would block the first release after the owner adds content.
    // Clear posts in the SCRATCH copy only; production is never touched.
    try { unlinkSync(join(dst, 'data', 'posts.json')); } catch {}
    const out = join(box, 'out');
    await renderSite(dst, out);
    const h = readFileSync(join(out, 'index.html'), 'utf8');
    // DESIGN CHANGED: with no posts there is NO window and NO split. The old
    // empty state told a VISITOR to "add one in the Studio" - an owner instruction
    // on a public page. Assert the absence, not a placeholder.
    t('with no posts the window is ABSENT', !h.includes('id="postwin"'));
    t('with no posts the hero is single-column', !h.includes('hero-split'));
    t('no owner instruction leaks to a visitor', !h.includes('under Posts'));
    t('with no posts the page does not load the script', !h.includes('assets/posts.js'));
    t('the script is still SHIPPED as an asset', existsSync(join(out, 'assets', 'posts.js')));
    t('no inline handler on the window', !/on(click|mouse|load)=/i.test(h));
    const about = readFileSync(join(out, 'about.html'), 'utf8');
    t('other pages do not load it', !about.includes('posts.js'));

    P.addPost(box, id, { id: 'pw-one', kind: 'video', title: 'One', url: 'https://youtu.be/dQw4w9WgXcQ' });
    P.addPost(box, id, { id: 'pw-two', kind: 'video', title: 'Two', url: 'https://vimeo.com/123456789' });
    const out2 = join(box, 'out2');
    await renderSite(dst, out2);
    const h2 = readFileSync(join(out2, 'index.html'), 'utf8');
    t('with posts the window returns', h2.includes('id="postwin"'));
    t('with posts the hero splits', h2.includes('hero-split'));
    t('with posts the script is referenced', h2.includes('assets/posts.js'));
    t('the default interval is 10', h2.includes('data-seconds="10"'));
    t('two slides render', (h2.match(/class="postslide/g) || []).length === 2);
    t('exactly one slide starts visible', (h2.match(/postslide is-on/g) || []).length === 1);
    t('the button leads to posts.html', h2.includes('posts.html'));
    t('the home page has no timeline block', !h2.includes('class="tl-post"'));
    t('still no iframe', !h2.includes('<iframe'));
    // AUTO-FIT was asked for and not delivered: a fixed 4/3 stage with absolute
    // slides could not grow, so a long caption squeezed the image or spilled.
    // Assert the layout RULES, and render a 300-char caption to prove it survives.
    const css = readFileSync(join(out2, 'assets', 'portrox.css'), 'utf8');
    // PROPERTY, NOT RULE TEXT. This compared the whole declaration block, so
    // merging min-width:0 into the same rule broke it while the layout was correct.
    // Third occurrence of this class in this file's family. A helper checks that a
    // selector's block CONTAINS a declaration, whatever else is merged into it.
    const rule = (sel, decl) => has(css, sel, decl);
    t('the stage is a grid, not a fixed ratio', rule('.postwin .poststage', 'display:grid'));
    t('the stage is positioned', rule('.postwin .poststage', 'position:relative'));
    t('slides share one cell so the stage grows', css.includes('grid-area:1/1'));
    t('the image keeps its own ratio', css.includes('aspect-ratio:16/10'));
    t('the caption is NOT cropped - the owner wrote it', !css.includes('-webkit-line-clamp'));
    t('the caption preserves line breaks', css.includes('white-space:pre-wrap'));
    t('long words wrap instead of overflowing', css.includes('overflow-wrap:anywhere'));
    t('the old fixed 4/3 stage is gone', !css.includes('aspect-ratio:4/3'));
    const LONG = 'Portrox: Self-Hostable Portfolio Engine. Meet Portrox - a free, open-source, self-hostable portfolio engine where your laptop authors locally and GitHub Pages plus Supabase serve 24x7 with zero runtime dependencies. https://github.com/sid200ok/portrox #OpenSource #SelfHosted #WebDev and more words to fill the clamp';
    P.addPost(box, id, { id: 'pw-long', kind: 'video', title: 'A very long announcement title that must clamp to two lines', url: 'https://youtu.be/dQw4w9WgXcQ', caption: LONG.slice(0, 300) });
    const out5 = join(box, 'out5');
    await renderSite(dst, out5);
    const h5 = readFileSync(join(out5, 'index.html'), 'utf8');
    t('a 300-char caption renders', h5.includes('#OpenSource'));
    t('three slides now', (h5.match(/class="postslide/g) || []).length === 3);
    t('still exactly one visible', (h5.match(/postslide is-on/g) || []).length === 1);

    const sj = JSON.parse(readFileSync(join(dst, 'site.json'), 'utf8'));
    sj.flags = Object.assign({}, sj.flags, { posts_interval_seconds: 25 });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dst, 'site.json'), JSON.stringify(sj, null, 2) + '\n');
    const out3 = join(box, 'out3');
    await renderSite(dst, out3);
    t('a user override reaches the artifact', readFileSync(join(out3, 'index.html'), 'utf8').includes('data-seconds="25"'));
    sj.flags.posts_interval_seconds = 9999;
    writeFileSync(join(dst, 'site.json'), JSON.stringify(sj, null, 2) + '\n');
    const out4 = join(box, 'out4');
    await renderSite(dst, out4);
    t('the renderer clamps the override', readFileSync(join(out4, 'index.html'), 'utf8').includes('data-seconds="120"'));
  } catch (e) { fail('window proof threw: ' + e.message); }
  try { rmSync(box, { recursive: true, force: true }); } catch {}
}
console.log('\n-- the interval control must not destroy its siblings --');
// MEASURED: a partial write to flags REPLACES the object and dropped
// available_for_hire, paid_booking and auto_email. A carousel setting must not
// silently change the hire pill, the booking flow or email behaviour.
{
  const ui = readFileSync('packages/cli/studio-ui.mjs', 'utf8');
  const i = ui.indexOf("a==='pssecs'");
  const body = i < 0 ? '' : ui.slice(i, i + 1600);
  t('the interval control exists', i > 0);
  // DISCOVERABILITY: the window is conditional, and nothing told the owner so.
  // After cleaning up probes the feature looked removed. The panel must say it.
  t('the panel states the window needs at least one post', ui.includes('appears only when at least one post exists'));
  t('the panel states rotation needs two posts', ui.includes('Rotation needs two or more posts'));
  t('it LOADS site.json before writing (source assertion)', body.includes("/site.json')") && body.indexOf("/site.json')") < body.indexOf('/api/content/write'));
  t('it refuses to write blind when the read is empty', body.includes('refusing to write blind'));
  t('it merges into existing flags', body.includes('cfg.flags=cfg.flags||{}'));
  if (sites.length) {
    const base2 = pxTmp();
    mkdirSync(base2, { recursive: true, mode: 0o700 });
    const box2 = mkdtempSync(join(base2, 'px-secs-'));
    const id2 = sites[0];
    try {
      mkdirSync(join(box2, 'sites'), { recursive: true });
      cpSync(join(process.cwd(), 'sites', id2), join(box2, 'sites', id2), { recursive: true });
      const f2 = join(box2, 'sites', id2, 'site.json');
      const before = JSON.parse(readFileSync(f2, 'utf8'));
      const CS = await import('../packages/cli/content-store.mjs');
      const merged = Object.assign({}, before.flags, { posts_interval_seconds: 25 });
      CS.writeContent(box2, id2, 'site.json', JSON.stringify(Object.assign({}, before, { flags: merged }), null, 2) + '\n');
      const after = JSON.parse(readFileSync(f2, 'utf8'));
      const lost = Object.keys(before.flags || {}).filter(k => !(k in (after.flags || {})));
      t('load-merge-write keeps every sibling flag', lost.length === 0);
      t('the number survives as a number', typeof after.flags.posts_interval_seconds === 'number' && after.flags.posts_interval_seconds === 25);
      const blind = Object.assign({}, before, { flags: { posts_interval_seconds: 25 } });
      CS.writeContent(box2, id2, 'site.json', JSON.stringify(blind, null, 2) + '\n');
      const dropped = JSON.parse(readFileSync(f2, 'utf8'));
      const gone = Object.keys(before.flags || {}).filter(k => !(k in (dropped.flags || {})));
      t('a BLIND partial write really does drop siblings (the hazard is real)', gone.length > 0);
    } catch (e) { fail('sibling proof threw: ' + e.message); }
    try { rmSync(box2, { recursive: true, force: true }); } catch {}
  }
}

console.log(bad === 0 ? '\nPOSTWIN OK' : '\nPOSTWIN BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
