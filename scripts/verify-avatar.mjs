/**
 * The avatar pointer is STAT-GUARDED on BOTH call sites.
 *   node scripts/verify-avatar.mjs
 *
 * MY ERROR, recorded: the first probe read index.html for the profile avatar.
 * That image renders on ABOUT; index carries none. So "a LIVE avatar renders"
 * failed on a WORKING feature - and three absence assertions PASSED VACUOUSLY,
 * because that page never had the image at all. They would have passed with the
 * guard removed. A fourth had no positive control, so its non-vacuity was unproven.
 *
 * Now: the LIVE case is asserted FIRST on both pages, so every absence is
 * meaningful, and the page fact itself is measured so this cannot recur.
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
mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const box = mkdtempSync(join(pxTmp(), 'px-avatar-'));
try {
  const dst = join(box, 'sites', ID);
  mkdirSync(join(box, 'sites'), { recursive: true });
  cpSync(join(REPO, 'sites', ID), dst, { recursive: true });
  const pf = join(dst, 'data', 'profile.json');
  const orig = readFileSync(pf, 'utf8');
  const realAvatar = String(JSON.parse(orig).avatar || '');
  const imgs = readdirSync(join(dst, 'assets')).filter(n => /\.(png|jpe?g|webp|gif|avif)$/i.test(n));
  t('a real avatar is configured', realAvatar.length > 0, realAvatar);
  t('a real image exists for the feed probe', imgs.length > 0, imgs[0]);

  // The feed renders an author avatar ONLY if a post exists. With zero posts every
  // feed absence would be vacuous. Scratch-only write, removed with the box.
  writeFileSync(join(dst, 'data', 'posts.json'), JSON.stringify([
    { id: 'zz-avatar-probe', kind: 'photo', title: 'Avatar probe',
      src: 'assets/media/' + imgs[0], alt: 'probe', caption: '', posted_at: '2027-01-01' }
  ], null, 2) + '\n');

  const run = async tag => {
    const o = join(box, 'out-' + tag);
    await renderSite(dst, o);
    return {
      about: readFileSync(join(o, 'about.html'), 'utf8'),
      feed: readFileSync(join(o, 'posts.html'), 'utf8'),
      index: readFileSync(join(o, 'index.html'), 'utf8')
    };
  };
  const setAvatar = v => {
    const j = JSON.parse(orig);
    if (v === null) delete j.avatar; else j.avatar = v;
    writeFileSync(pf, JSON.stringify(j, null, 2) + '\n');
  };

  console.log('-- POSITIVE CONTROL: the live pointer renders on BOTH pages --');
  const live = await run('live');
  t('about renders the profile avatar', live.about.includes('<img class="avatar"'));
  t('the src points at local media', live.about.includes('assets/media/' + realAvatar));
  t('the feed renders the author avatar', live.feed.includes('<img class="tl-av"'));
  t('the profile avatar is NOT on index - the page my probe wrongly read',
    !live.index.includes('<img class="avatar"'));

  console.log('\n-- a DANGLING pointer falls back, on BOTH pages --');
  await setAvatar('zz-does-not-exist.jpg');
  const dang = await run('dangling');
  t('about emits no broken img', !dang.about.includes('<img class="avatar"'));
  t('about keeps the placeholder', dang.about.includes('<div class="avatar">'));
  t('the feed emits no broken img', !dang.feed.includes('<img class="tl-av"'));
  t('the feed keeps its placeholder', dang.feed.includes('tl-av-i'));

  console.log('\n-- TRAVERSAL cannot escape --');
  await setAvatar('../../secret.jpg');
  const trav = await run('traversal');
  t('no traversal path in about', !trav.about.includes('../../secret'));
  t('no traversal path in the feed', !trav.feed.includes('../../secret'));
  t('traversal emits no img on either page',
    !trav.about.includes('<img class="avatar"') && !trav.feed.includes('<img class="tl-av"'));

  console.log('\n-- UNSET is the same fallback --');
  await setAvatar(null);
  const off = await run('unset');
  t('unset emits no img on either page',
    !off.about.includes('<img class="avatar"') && !off.feed.includes('<img class="tl-av"'));
  t('unset keeps both placeholders',
    off.about.includes('<div class="avatar">') && off.feed.includes('tl-av-i'));

  writeFileSync(pf, orig);
  t('profile.json restored byte-identical', readFileSync(pf, 'utf8') === orig);
} catch (e) { fail('probe threw: ' + e.message); }
finally { try { rmSync(box, { recursive: true, force: true }); } catch {} }
console.log(bad === 0 ? '\nAVATAR OK' : '\nAVATAR BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
