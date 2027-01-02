/**
 * Post timestamps: the clock survives the write, no clock is invented, and a
 * malformed sibling can never lock removal.
 *   node scripts/verify-post-time.mjs
 *
 * THREE OF MY ERRORS, recorded:
 *  1. isStamp used regex + Date.parse. The runtime NORMALISED 2027-02-31 instead
 *     of refusing it, so an impossible day was accepted. Now round-tripped.
 *  2. Validating stamps on the removal path reintroduced the lockout the media
 *     check was relaxed to prevent. Removal is lenient; a new write is not.
 *  3. MAX_STAMP was 32 while the longest legal shape is 24, so the bound was
 *     unreachable and the 'oversize' label named the wrong mechanism. It is now
 *     an asserted invariant, and the refusal tests check the FIELD named.
 *
 * NOTE the store round-trip writes the live posts.json and restores it, the same
 * pattern verify-media uses. The renderer half is sandboxed. Isolating the store
 * half too is outstanding, named rather than churned alongside these fixes.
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
  for (const s of ['2027-02-31', '2027-01-32', '2027-13-01', '2027-00-10', '2027-02-30']) {
    t('impossible date refused: ' + s, !PT.isStamp(s));
  }
  t('a rolled-over clock is refused', !PT.isStamp('2027-01-02T18:45:60Z'));
  t('a real leap day IS accepted', PT.isStamp('2028-02-29'));
  t('a non-leap 29 Feb is refused', !PT.isStamp('2027-02-29'));

  console.log('\n-- MAX_STAMP is an invariant, not an unreachable guard --');
  t('MAX_STAMP equals the longest legal shape', PT.MAX_STAMP === LONGEST.length, PT.MAX_STAMP + ' vs ' + LONGEST.length);
  t('the longest legal shape is accepted', PT.isStamp(LONGEST));

  console.log('\n-- a legacy date invents NO clock --');
  const d = PT.stamp(DATE, ZONE);
  t('date-only has no time flag', !!d && d.hasTime === false);
  t('date-only datetime stays the DATE', !!d && d.datetime === DATE, d && d.datetime);
  t('date-only label carries no clock', !!d && !/\d{2}:\d{2}/.test(d.label), d && d.label);
  t('date-only is NOT shifted to 05:30', !!d && !d.label.includes('05:30'), d && d.label);

  console.log('\n-- a full instant renders in the SITE zone --');
  const s = PT.stamp(INST, ZONE);
  t('instant has a time flag', !!s && s.hasTime === true);
  t('datetime is the machine instant', !!s && s.datetime === INST);
  t('the label names the zone', !!s && s.label.includes(ZONE), s && s.label);
  t('the clock is the SITE clock, not UTC', !!s && s.label.includes('00:15'), s && s.label);

  console.log('\n-- midnight is 00, never 24 --');
  const mid = PT.stamp(MID, ZONE);
  t('midnight renders 00:00', !!mid && mid.label.includes('00:00'), mid && mid.label);
  t('no hour 24 anywhere', !!mid && !/\b24:/.test(mid.label), mid && mid.label);

  console.log('\n-- an unknown zone degrades, it does not throw --');
  t('safeZone falls back to UTC', PT.safeZone('Not/AZone') === 'UTC');
  let threw = false; let z = null;
  try { z = PT.stamp(INST, 'Not/AZone'); } catch { threw = true; }
  t('stamp survives a bad zone', !threw && !!z);
  t('the fallback names UTC', !!z && z.label.includes('UTC'), z && z.label);
  t('empty and invalid render nothing', PT.stamp('', ZONE) === null && PT.stamp('nope', ZONE) === null);

  console.log('\n-- the STORE refuses a bad stamp, and names the field --');
  const pf = join(REPO, 'sites', ID, 'data', 'posts.json');
  const orig = readFileSync(pf, 'utf8');
  const base = { id: 'zz-time-probe', kind: 'video', title: 'Time probe', url: 'https://youtu.be/dQw4w9WgXcQ' };
  const refusal = o => { try { PS.validatePost(o, REPO, ID); return ''; } catch (e) { return String(e && e.message || e); } };
  t('a prose stamp is refused AS a stamp', /posted_at/.test(refusal({ ...base, posted_at: '23 Dec 2026' })));
  t('an impossible day is refused AS a stamp', /posted_at/.test(refusal({ ...base, posted_at: '2027-02-31' })));
  t('an oversize stamp is refused AS a stamp', /posted_at/.test(refusal({ ...base, posted_at: 'x'.repeat(200) })));
  t('a legacy date is accepted', refusal({ ...base, posted_at: DATE }) === '');
  t('an instant is accepted', refusal({ ...base, posted_at: INST }) === '');

  try {
    const list = PS.addPost(REPO, ID, base);
    const added = list.find(x => x.id === base.id);
    t('addPost stores a FULL INSTANT, not a date', !!added && PT.INSTANT.test(added.posted_at), added && added.posted_at);
    t('the stored clock is not truncated to 10 chars', !!added && added.posted_at.length > 10);
  } catch (e) { fail('addPost threw: ' + e.message); }
  finally {
    try { PS.removePost(REPO, ID, base.id, base.id); } catch {}
    writeFileSync(pf, orig);
    t('posts.json restored byte-identical (add)', readFileSync(pf, 'utf8') === orig);
  }

  console.log('\n-- a MALFORMED SIBLING must never lock removal --');
  const sibling = { id: 'zz-bad-sibling', kind: 'video', title: 'Bad sibling', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: 'not-a-date' };
  const target = { id: 'zz-remove-target', kind: 'video', title: 'Remove target', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: DATE };
  try {
    writeFileSync(pf, JSON.stringify([target, sibling], null, 2) + '\n');
    let removed = null; let rerr = '';
    try { removed = PS.removePost(REPO, ID, target.id, target.id); } catch (e) { rerr = String(e.message || e); }
    t('removal survives a malformed sibling stamp', Array.isArray(removed) && !removed.some(x => x.id === target.id), rerr);
    t('the malformed survivor is PRESERVED, not coerced',
      Array.isArray(removed) && removed.some(x => x.id === sibling.id && x.posted_at === 'not-a-date'));
    t('a NEW write still refuses that stamp', /posted_at/.test(refusal(sibling)));
  } catch (e) { fail('removal probe threw: ' + e.message); }
  finally {
    writeFileSync(pf, orig);
    t('posts.json restored byte-identical (removal)', readFileSync(pf, 'utf8') === orig);
  }

  console.log('\n-- the RENDERER emits datetime and the right label --');
  const dst = join(box, 'sites', ID);
  mkdirSync(join(box, 'sites'), { recursive: true });
  cpSync(join(REPO, 'sites', ID), dst, { recursive: true });
  writeFileSync(join(dst, 'data', 'posts.json'), JSON.stringify([
    { id: 'zz-legacy', kind: 'video', title: 'Legacy date', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: DATE },
    { id: 'zz-instant', kind: 'video', title: 'Full instant', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: INST },
    { id: 'zz-bad', kind: 'video', title: 'Bad stamp', provider: 'youtube', videoId: 'dQw4w9WgXcQ', posted_at: 'not-a-date' }
  ], null, 2) + '\n');
  const out = join(box, 'out');
  await renderSite(dst, out);
  const feed = readFileSync(join(out, 'posts.html'), 'utf8');
  const times = [...feed.matchAll(/<time[^>]*>[^<]*<\/time>/g)].map(m => m[0]);
  t('two time elements render, the malformed one emits none', times.length === 2, String(times.length));
  t('EVERY time element carries datetime', times.length > 0 && times.every(x => /datetime="[^"]+"/.test(x)));
  t('the legacy datetime is the date', feed.includes('<time datetime="' + DATE + '">'));
  t('the instant datetime is the instant', feed.includes('<time datetime="' + INST + '">'));
  t('the legacy label invents no clock', !/<time datetime="\d{4}-\d{2}-\d{2}">[^<]*\d{2}:\d{2}/.test(feed));
  t('the instant label names the site zone', /<time datetime="[^"]*T[^"]*">[^<]*Asia\/Kolkata/.test(feed));
  t('no raw ISO instant is shown as the label', !/<time[^>]*>\s*2027-01-02T/.test(feed));
  t('the malformed stamp is never echoed', !feed.includes('not-a-date'));
} catch (e) { fail('probe threw: ' + e.message); }
finally { try { rmSync(box, { recursive: true, force: true }); } catch {} }
console.log(bad === 0 ? '\nPOST TIME OK' : '\nPOST TIME BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
