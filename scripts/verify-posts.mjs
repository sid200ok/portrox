/**
 * A post is data, and a video link is an attack surface if you trust it.
 *
 *   node scripts/verify-posts.mjs
 *
 * The embed origin must be DERIVED from a parsed, allowlisted provider id - never
 * a caller-supplied embed URL, which would point an iframe anywhere. A photo must
 * reference local media, because a remote img would break the zero-CDN invariant.
 */
import { existsSync, readdirSync, statSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as P from '../packages/core/posts.mjs';
import { pxTmp } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c) => c ? ok(l) : fail(l);

console.log('-- video links are parsed, not trusted --');
const cases = [
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
  ['https://youtu.be/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
  ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
  ['https://vimeo.com/123456789', 'vimeo', '123456789'],
  ['https://player.vimeo.com/video/123456789', 'vimeo', '123456789']
];
for (const [u, prov, id] of cases) {
  try { const p = P.parseVideoUrl(u); t(u.slice(0, 46) + ' -> ' + prov + ' ' + id, p.provider === prov && p.videoId === id); }
  catch (e) { fail(u + ' was refused: ' + e.message); }
}
t('the embed origin is derived, not supplied', P.embedUrl({ provider: 'youtube', videoId: 'dQw4w9WgXcQ' }) === 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');

console.log('\n-- refusals --');
const refuses = (l, f, r) => { try { f(); fail(l + ' was ACCEPTED'); } catch (e) { t(l + ' refused: ' + e.message.slice(0, 56), e.message.includes(r)); } };
refuses('plain http', () => P.parseVideoUrl('http://youtu.be/dQw4w9WgXcQ'), 'https');
refuses('an arbitrary host', () => P.parseVideoUrl('https://evil.example/watch?v=dQw4w9WgXcQ'), 'only YouTube and Vimeo');
refuses('credentials in the URL', () => P.parseVideoUrl('https://u:p@youtu.be/dQw4w9WgXcQ'), 'credentials');
refuses('a malformed YouTube id', () => P.parseVideoUrl('https://youtu.be/short'), 'malformed');
// javascript: PARSES as a URL, so the protocol guard fires, not the parse guard.
// Assert the reason that actually applies, and cover the parse branch separately.
refuses('a javascript: URL', () => P.parseVideoUrl('javascript:alert(1)'), 'https');
refuses('a data: URL', () => P.parseVideoUrl('data:text/html,x'), 'https');
refuses('an unparseable string', () => P.parseVideoUrl('not a url at all'), 'not a URL');
refuses('an unknown kind', () => P.validatePost({ id: 'abc', kind: 'audio', title: 'A title' }), 'photo or video');
// The title must be VALID, or the title guard fires first and the src branch is
// never reached. Three fixtures here failed for a reason other than the one they
// named - the same error as a duplicate-path probe failing on the write, not the 409.
refuses('a remote photo', () => P.validatePost({ id: 'abc', kind: 'photo', title: 'A photo', src: 'https://evil.example/a.png' }), 'zero-CDN');
refuses('a traversal photo', () => P.validatePost({ id: 'abc', kind: 'photo', title: 'A photo', src: 'assets/media/../../x.png' }), 'assets/media');
refuses('a photo with no src', () => P.validatePost({ id: 'abc', kind: 'photo', title: 'A photo' }), 'assets/media');
refuses('a one-char title', () => P.validatePost({ id: 'abc', kind: 'video', title: 'x', url: 'https://youtu.be/dQw4w9WgXcQ' }), 'title');

// clean() SANITISES rather than refuses, by design - the intro wizard does the
// same. Asserting refusal here was the wrong expectation. The security property
// is that no angle bracket survives into the stored value.
const inj = P.validatePost({ id: 'abc', kind: 'video', title: '<script>x</script>', alt: '<img onerror=1>', url: 'https://youtu.be/dQw4w9WgXcQ' });
t('angle brackets stripped from the title', !/[<>]/.test(inj.title) && inj.title.length >= 2);
t('angle brackets stripped from the alt', !/[<>]/.test(inj.alt));

console.log('\n-- a round trip through the guarded store, then cleaned up --');
const sites = existsSync('sites') ? readdirSync('sites').filter(d => existsSync(join('sites', d, 'site.json'))) : [];
if (!sites.length) console.log('NOTE no sites - store round trip skipped');
// RESIDUE IS FILESYSTEM STATE, not a parsed array. addPost CREATES data/posts.json
// and writeContent archives the previous bytes. Removing the post left an empty
// file plus archive entries behind, which changed the artifact digest and blocked
// the release. The old assertion compared the LIST and called that zero residue.
// Snapshot every file under the site, then remove exactly what the probe added.
const walkFiles = (base, rel = '', out = []) => {
  // READ base/rel, not base. The first version passed rel down but read base
  // every time, so statSync(base/rel/name) failed, continue fired, and no
  // directory was ever entered. It returned only top-level files and reported
  // "zero residue" while data/posts.json sat there. A walker that cannot see
  // is an assertion that measures nothing.
  const dir = rel ? join(base, rel) : base;
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) {
    const r = rel ? rel + '/' + n : n;
    const p = join(base, r);
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walkFiles(base, r, out); else out.push(r);
  }
  return out;
};

for (const id of sites) {
  const root = join(process.cwd(), 'sites', id);
  // POSITIVE CONTROL: the walker must find a KNOWN NESTED file, or the residue
  // assertion below is vacuous. This is the guard against the bug it just had.
  const seen = walkFiles(root);
  t(id + ': the walker sees nested files (' + seen.length + ')', seen.includes('data/profile.json') && seen.includes('content/intro.md'));
  const filesBefore = new Set(seen);
  const before = P.loadPosts(process.cwd(), id);
  try {
    P.addPost(process.cwd(), id, { id: 'zz-probe-post', kind: 'video', title: 'Probe', url: 'https://youtu.be/dQw4w9WgXcQ' });
    const mid = P.loadPosts(process.cwd(), id);
    t('the post is stored', mid.some(p => p.id === 'zz-probe-post'));
    refuses('a duplicate id', () => P.addPost(process.cwd(), id, { id: 'zz-probe-post', kind: 'video', title: 'Again', url: 'https://youtu.be/dQw4w9WgXcQ' }), 'already exists');
    refuses('remove without a matching confirm', () => P.removePost(process.cwd(), id, 'zz-probe-post', 'wrong'), 'confirmation');
    P.removePost(process.cwd(), id, 'zz-probe-post', 'zz-probe-post');
    const after = P.loadPosts(process.cwd(), id);
    t('the post list is restored', JSON.stringify(after) === JSON.stringify(before));
  } catch (e) { fail('round trip threw: ' + e.message); }
  const added = walkFiles(root).filter(f => !filesBefore.has(f));
  for (const f of added) { try { rmSync(join(root, f)); } catch {} }
  const left = walkFiles(root).filter(f => !filesBefore.has(f));
  left.length ? fail('probe residue: ' + left.join(', ')) : ok(id + ': zero FILE residue (' + added.length + ' probe file(s) removed)');
}
console.log('\n-- a post RENDERS, and no third-party origin loads at page load --');
// The store existing is not the feature. A post must reach the artifact. Render a
// SCRATCH copy so production is untouched, and assert both the presence of the
// section and the ABSENCE of an iframe: a watch card links out, it does not embed.
// The scratch layout must be box/sites/<id>, because that is what addPost and
// renderSite resolve. The first attempt copied to box/site and would have thrown.
{
  const os = await import('node:os');
  const FS = await import('node:fs');
  const { renderSite } = await import('../packages/core/render.mjs');
  const base = pxTmp();
  FS.mkdirSync(base, { recursive: true, mode: 0o700 });
  const box = FS.mkdtempSync(join(base, 'px-posts-'));
  try {
    const id = sites[0];
    if (!id) { console.log('NOTE no sites - render proof skipped'); }
    else {
      FS.mkdirSync(join(box, 'sites'), { recursive: true });
      FS.cpSync(join(process.cwd(), 'sites', id), join(box, 'sites', id), { recursive: true });
      P.addPost(box, id, { id: 'zz-render-probe', kind: 'video', title: 'Render probe', url: 'https://youtu.be/dQw4w9WgXcQ' });
      const out = join(box, 'out');
      await renderSite(join(box, 'sites', id), out);
      const html = FS.readFileSync(join(out, 'index.html'), 'utf8');
      const about = FS.readFileSync(join(out, 'about.html'), 'utf8');
      const feed = FS.readFileSync(join(out, 'posts.html'), 'utf8');
      // '>Posts<' now matches the NAV LABEL on every page. Asserting the word
      // proved nothing. The timeline is marked by .tl-post; the window by postwin.
      t('HOME keeps the rotating window', html.includes('id="postwin"'));
      t('HOME no longer carries the timeline', !html.includes('class="tl-post"'));
      t('the timeline lives on posts.html', feed.includes('class="tl-post"'));
      t('posts.html has one h1', (feed.match(/<h1[ >]/g) || []).length === 1);
      // Length is gated in verify-meta. DERIVATION is gated here: a description
      // padded to hit 50 chars would pass that and still be invented.
      const d = (feed.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
      t('the feed description names the owner', d.length > 0 && feed.includes('tl-who') && d.includes('Updates and timeline from'));
      t('the feed description states the post count', /\d+ posts? published so far|New posts appear here/.test(d));
      // POSITION, not just presence. The owner wants posts below the intro, not
      // buried under the contact form at the very bottom.
      t('the button leads to the feed PAGE, not an anchor', html.includes('href="./posts.html"') || html.includes('href="posts.html"'));
      t('the old #posts anchor is gone', !html.includes('href="#posts"'));
      t('About carries no timeline', !about.includes('class="tl-post"'));
      t('the feed shows the author and the words', feed.includes('tl-who') && feed.includes('Render probe'));
      t('the feed is one column, not a grid', !feed.includes('grid g3'));
      t('the watch link is derived from the validated id', html.includes('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
      t('no iframe: zero CDN holds at page load', !/<iframe/i.test(html));
      t('no embed origin at page load', !/youtube-nocookie|player\.vimeo/.test(html));

      // The video path was proven; the PHOTO path, the caption and the alt were
      // not. A control nobody asserts is a control that silently rots.
      // A SKIP IS NOT A PASS. The first version printed NOTE and exited 0, so the
      // gate reported OK while the photo path went unproven - the exact failure it
      // was added to prevent. Absence of a fixture is a FAILURE, not a note.
      // Search RECURSIVELY: media may sit in kind subdirectories, and a top-level
      // readdir filtered by extension returns only directories.
      const mediaRoot = join(box, 'sites', id, 'assets');
      const found = [];
      const walkImg = (d, rel) => {
        if (!FS.existsSync(d)) return;
        for (const e of FS.readdirSync(d, { withFileTypes: true })) {
          const r = rel ? rel + '/' + e.name : e.name;
          if (e.isDirectory()) walkImg(join(d, e.name), r);
          else if (/\.(png|jpe?g|webp|gif|avif)$/i.test(e.name)) found.push('assets/' + r);
        }
      };
      walkImg(mediaRoot, '');
      // validatePost admits assets/media/<name> only - no subdirectory - so pick a
      // top-level file. If none exists, that is a real finding, not a skip.
      // Top-level files of assets/ are the SOURCE media. src is the published
      // path, built from the bare name - not from a path that already has it.
      const imgs = found.filter(f => /^assets\/[A-Za-z0-9._-]+$/.test(f)).map(f => f.slice('assets/'.length));
      if (!imgs.length) fail('no top-level image under assets/media - the photo path CANNOT be proven (found ' + found.length + ' image(s) elsewhere: ' + found.slice(0, 3).join(', ') + ')');
      else {
        P.addPost(box, id, { id: 'zz-photo-probe', kind: 'photo', title: 'Photo probe', caption: 'A caption with <b>stripped</b> markup', alt: 'Alt text here', src: 'assets/media/' + imgs[0] });
        const out2 = join(box, 'out2');
        await renderSite(join(box, 'sites', id), out2);
        const h2 = FS.readFileSync(join(out2, 'index.html'), 'utf8');
        t('the photo card renders', h2.includes('Photo probe'));
        t('the photo src points at local media', h2.includes('assets/media/' + imgs[0]));
        t('the alt reaches the img', h2.includes('Alt text here'));
        t('the caption renders', h2.includes('A caption with'));
        t('angle brackets in the caption are stripped', !h2.includes('<b>stripped</b>'));
        t('the image is SHIPPED to dist/assets/media', FS.existsSync(join(out2, 'assets', 'media', imgs[0])));
        t('still no iframe with a photo post', !/<iframe/i.test(h2));
      }
    }
  } catch (e) { fail('render proof threw: ' + e.message); }
  try { FS.rmSync(box, { recursive: true, force: true }); } catch {}
}

console.log('\n-- a refused action writes nothing, and removal is never locked out --');
{
  const FS = await import('node:fs');
  const os = await import('node:os');
  const base = pxTmp();
  FS.mkdirSync(base, { recursive: true, mode: 0o700 });
  const id = sites[0];
  if (!id) fail('no sites - the lockout cannot be proven');
  else {
    const mk = () => {
      const b = FS.mkdtempSync(join(base, 'px-lock-'));
      FS.mkdirSync(join(b, 'sites'), { recursive: true });
      FS.cpSync(join(process.cwd(), 'sites', id), join(b, 'sites', id), { recursive: true });
      try { FS.unlinkSync(join(b, 'sites', id, 'data', 'posts.json')); } catch {}
      return b;
    };
    const F = b => join(b, 'sites', id, 'data', 'posts.json');
    const VID = 'https://youtu.be/dQw4w9WgXcQ';
    let b = mk();
    try { P.addPost(b, id, { id: 'bad one', kind: 'video', title: 'Bad id', url: VID }); fail('a bad id was accepted'); }
    catch { t('a refused post creates NO file', !FS.existsSync(F(b))); }
    FS.rmSync(b, { recursive: true, force: true });
    b = mk();
    const img = FS.readdirSync(join(b, 'sites', id, 'assets')).find(n => /\.(png|jpe?g|webp)$/i.test(n));
    if (!img) fail('no top-level image - the lockout cannot be proven');
    else {
      P.addPost(b, id, { id: 'has-media', kind: 'photo', title: 'Has media', src: 'assets/media/' + img });
      P.addPost(b, id, { id: 'no-media', kind: 'video', title: 'A video', url: VID });
      FS.unlinkSync(join(b, 'sites', id, 'assets', img));
      let ok1 = true, ok2 = true;
      try { P.removePost(b, id, 'no-media', 'no-media'); } catch { ok1 = false; }
      t('media loss does NOT block removing an unrelated post', ok1);
      try { P.removePost(b, id, 'has-media', 'has-media'); } catch { ok2 = false; }
      t('the orphaned post itself can be removed', ok2);
      t('the list is empty afterwards', P.loadPosts(b, id).length === 0);
      let refused = false;
      try { P.addPost(b, id, { id: 'new-bad', kind: 'photo', title: 'New bad', src: 'assets/media/gone.png' }); } catch { refused = true; }
      t('a NEW post with missing media is still refused', refused);
    }
    FS.rmSync(b, { recursive: true, force: true });
  }
}

console.log(bad === 0 ? '\nPOSTS OK' : '\nPOSTS BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
