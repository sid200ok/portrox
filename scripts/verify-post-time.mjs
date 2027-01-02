/**
 * Post timestamps: the clock survives the write, no clock is invented, a malformed
 * sibling can never lock removal, and the LIVE site is never written.
 *   node scripts/verify-post-time.mjs
 *
 * FOUR OF MY ERRORS, recorded so the next reader does not repeat them:
 *  1. isStamp used regex + Date.parse. The runtime NORMALISED 2027-02-31 instead
 *     of refusing it, so an impossible day was accepted. Now round-tripped.
 *  2. Validating stamps on the removal path reintroduced the lockout the media
 *     check was relaxed to prevent. Removal is lenient; a new write is not.
 *  3. MAX_STAMP was 32 while the longest legal shape is 24, so the bound was
 *     unreachable and the 'oversize' label named the wrong mechanism.
 *  4. The store half wrote the LIVE posts.json and restored it in a finally. A
 *     crash between write and restore left a probe row, and a daemon reading
 *     concurrently saw it. content-store takes repo as an ARGUMENT with no
 *     process.cwd fallback - measured, not assumed - so the whole store half now
 *     runs against a scratch repo. The live file is asserted UNTOUCHED, which is
 *     stronger than 'restored byte-identical'.
 */
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { renderSite } from '../packages/core/render.mjs';
import * as PT from '../packages/core/post-time.mjs';
import * as PS from '../packages/core/posts.mjs';
import { pxTmp, REPO } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));

const ID = 'sid200ok.github.io';
const ZONE = 'Asia/Kolkata';
const INST = '2027-01-02T18:45:00.000Z';   // 00:15 next day in Kolkata
const MID = '2027-01-02T18:30:00.000Z';    // 00:00 next day in Kolkata
const DATE = '2026-12-23';
const LONGEST = '2027-01-02T18:45:00.000Z';

mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const box = mkdtempSync(join(pxTmp(), 'px-posttime-'));

// The LIVE file is read once and compared at the end. Nothing writes to it.
const livePosts = join(REPO, 'sites', ID, 'data', 'posts.json');
const liveBefore = readFileSync(livePosts, 'utf8');

// SCRATCH REPO. content-store honours its repo argument, so every store call
// below is directed here. The renderer uses the same scratch site.
const scratchRepo = join(box, 'repo');
const scratchSite = join(scratchRepo, 'sites', ID);
mkdirSync(join(scratchRepo, 'sites'), { recursive: true });
cpSync(join(REPO, 'sites', ID), scratchSite, { recursive: true });
const scratchPosts = join(scratchSite, 'data', 'posts.json');

try {
  console.log('-- the two shapes, and refusals --');
  t('a full instant is accepted', PT.isStamp(INST));
  t('a legacy date-only value is accepted', PT.isStamp(DATE));
  t('empty is accepted (unset)', PT.isStamp(''));
  t('a bare clock is refused', !PT.isStamp('18:45'));
  t('a prose date is refused', !PT.isStamp('23 Dec 2026'));
  t('an offset form is refused', !PT.isStamp('2027-01-02T18:45:00+05:30'));
  t('a non-shape oversize value is refused', !PT.isStamp(LONGEST + 'x'.repeat(40)));
  t('a script payload is refused', !PT.isStamp('<script>alert(1)</script>'));

  console.log('\n-- the CALENDAR, not just the shape --');
  for (const badDate of ['2027-02-31', '2027-01-32', '2027-13-01', '2027-00-10', '2027-02-30']) {
    t('impossible date refused: ' + badDate, !PT.isStamp(badDate));
  }
  t('a rolled-over clock is refused', !PT.isStamp('2027-01-02T18:45:60Z'));
  t('a real leap day IS accepted', PT.isStamp('2028-02-29'));
  t('a non-leap 29 Feb is refused', !PT.isStamp('2027-02-29'));

  console.log('\n-- MAX_STAMP is an invariant, not an unreachable guard --');
  t('MAX_STAMP equals the longest legal shape', PT.MAX_STAMP === LONGEST.length, PT.MAX_STAMP + ' vs ' + LONGEST.length);
  t('the longest legal shape is accepted', PT.isStamp(LONGEST));

  console.log('\n-- a legacy date invents NO clock --');
  const dateStamp = PT.stamp(DATE, ZONE);
  t('date-only has no time flag', !!dateStamp && dateStamp.hasTime === false);
  t('date-only datetime stays the DATE', !!dateStamp && dateStamp.datetime === DATE, dateStamp && dateStamp.datetime);
  t('date-only label carries no clock', !!dateStamp && !/\d{2}:\d{2}/.test(dateStamp.label), dateStamp && dateStamp.label);
  t('date-only is NOT shifted to 05:30', !!dateStamp && !dateStamp.label.includes('05:30'), dateStamp && dateStamp.label);

  console.log('\n-- a full instant renders in the SITE zone --');
  const instStamp = PT.stamp(INST, ZONE);
  t('instant has a time flag', !!instStamp && instStamp.hasTime === true);
  t('datetime is the machine instant', !!instStamp && instStamp.datetime === INST);
  t('the label names the zone', !!instStamp && instStamp.label.includes(ZONE), instStamp && instStamp.label);
  t('the clock is the SITE clock, not UTC', !!instStamp && instStamp.label.includes('00:15'), instStamp && instStamp.label);

  console.log('\n-- midnight is 00, never 24 --');
  const midStamp = PT.stamp(MID, ZONE);
  t('midnight renders 00:00', !!midStamp && midStamp.label.includes('00:00'), midStamp && midStamp.label);
  t('no hour 24 anywhere', !!midStamp && !/\b24:/.test(midStamp.label), midStamp && midStamp.label);

  console.log('\n-- an unknown zone degrades, it does not throw --');
  t('safeZone falls back to UTC', PT.safeZone('Not/AZone') === 'UTC');
  let zoneThrew = false; let fallback = null;
  try { fallback = PT.stamp(INST, 'Not/AZone'); } catch { zoneThrew = true; }
  t('stamp survives a bad zone', !zoneThrew && !!fallback);
  t('the fallback names UTC', !!fallback && fallback.label.includes('UTC'), fallback && fallback.label);
  t('empty and invalid render nothing', PT.stamp('', ZONE) === null && PT.stamp('nope', ZONE) === null);

  console.log('\n-- the STORE refuses a bad stamp, and names the field --');
  const base = { id: 'zz-time-probe', kind: 'video', title: 'Time probe', url: 'https://youtu.be/dQw4w9WgXcQ' };
  const refusal = o => { try { PS.validatePost(o, scratchRepo, ID); return ''; } catch (e) { return String(e && e.message || e); } };
  t('a prose stamp is refused AS a stamp', /posted_at/.test(refusal({ ...base, posted_at: '23 Dec 2026' })));
  t('an impossible day is refused AS a stamp', /posted_at/.test(refusal({ ...base, posted_at: '2027-02-31' })));
  t('an oversize stamp is refused AS a stamp', /posted_at/.test(refusal({ ...base, posted_at: 'x'.repeat(200) })));
  t('a legacy date is accepted', refusal({ ...base, posted_at: DATE }) === '');
  t('an instant is accepted', refusal({ ...base, posted_at: INST }) === '');

  console.log('\n-- addPost keeps the clock, in the SCRATCH repo --');
  const scratchBefore = readFileSync(scratchPosts, 'utf8');
  try {
    const list = PS.addPost(scratchRepo, ID, base);
    const added = list.find(x => x.id === base.id);
    t('addPost stores a FULL INSTANT, not a date', !!added && PT.INSTANT.test(added.posted_at), added && added.posted_at);
    t('the stored clock is not truncated to 10 chars', !!added && added.posted_at.length > 10);
    t('the write landed in the SCRATCH file', readFileSync(scratchPosts, 'utf8').includes(base.id));
  } catch (e) { fail('addPost threw: ' + e.message); }
  finally {
    try { PS.removePost(scratchRepo, ID, base.id, base.id); } catch {}
    writeFileSync(scratchPosts, scratchBefore);
  }

  console.log('\n-- a MALFORMED SIBLING must never lock removal --');
  const sibling = { id: 'zz-bad-sibling', kind: 'video', title: 'Bad sibling', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: 'not-a-date' };
  const target = { id: 'zz-remove-target', kind: 'video', title: 'Remove target', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: DATE };
  try {
    writeFileSync(scratchPosts, JSON.stringify([target, sibling], null, 2) + '\n');
    let removed = null; let removeErr = '';
    try { removed = PS.removePost(scratchRepo, ID, target.id, target.id); } catch (e) { removeErr = String(e.message || e); }
    t('removal survives a malformed sibling stamp', Array.isArray(removed) && !removed.some(x => x.id === target.id), removeErr);
    t('the malformed survivor is PRESERVED, not coerced',
      Array.isArray(removed) && removed.some(x => x.id === sibling.id && x.posted_at === 'not-a-date'));
    t('a NEW write still refuses that stamp', /posted_at/.test(refusal(sibling)));
  } catch (e) { fail('removal probe threw: ' + e.message); }
  finally { writeFileSync(scratchPosts, scratchBefore); }

  console.log('\n-- the RENDERER emits datetime and the right label --');
  writeFileSync(scratchPosts, JSON.stringify([
    { id: 'zz-legacy', kind: 'video', title: 'Legacy date', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: DATE },
    { id: 'zz-instant', kind: 'video', title: 'Full instant', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: INST },
    { id: 'zz-bad', kind: 'video', title: 'Bad stamp', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: 'not-a-date' }
  ], null, 2) + '\n');
  const outDir = join(box, 'out');
  await renderSite(scratchSite, outDir);
  const feed = readFileSync(join(outDir, 'posts.html'), 'utf8');
  const times = [...feed.matchAll(/<time[^>]*>[^<]*<\/time>/g)].map(m => m[0]);
  t('two time elements render, the malformed one emits none', times.length === 2, String(times.length));
  t('EVERY time element carries datetime', times.length > 0 && times.every(x => /datetime="[^"]+"/.test(x)));
  t('the legacy datetime is the date', feed.includes('<time datetime="' + DATE + '">'));
  t('the instant datetime is the instant', feed.includes('<time datetime="' + INST + '">'));
  t('the legacy label invents no clock', !/<time datetime="\d{4}-\d{2}-\d{2}">[^<]*\d{2}:\d{2}/.test(feed));
  t('the instant label names the site zone', /<time datetime="[^"]*T[^"]*">[^<]*Asia\/Kolkata/.test(feed));
  t('no raw ISO instant is shown as the label', !/<time[^>]*>\s*2027-01-02T/.test(feed));
  t('the malformed stamp is never echoed', !feed.includes('not-a-date'));

  console.log('\n-- the LIVE site was never written --');
  t('the live posts.json is byte-identical, untouched', readFileSync(livePosts, 'utf8') === liveBefore);
  t('no probe id reached the live file', !/zz-time-probe|zz-bad-sibling|zz-remove-target|zz-legacy|zz-instant/.test(readFileSync(livePosts, 'utf8')));
} catch (e) { fail('probe threw: ' + e.message); }
finally { try { rmSync(box, { recursive: true, force: true }); } catch {} }
console.log(bad === 0 ? '\nPOST TIME OK' : '\nPOST TIME BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
