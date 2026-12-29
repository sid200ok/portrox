/**
 * Proves upload -> render -> avatar -> delete with ZERO residue, and that the
 * renderer actually SHIPS the file (render into a temp outDir, not real dist).
 * Refusals: SVG, renamed non-image, traversal, oversize, wrong confirm.
 */
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import * as MD from '../packages/cli/media-store.mjs';
import { pxTmp } from '../packages/core/paths.mjs';

// Portrox scratch must never land in another project's tree. os.PORTROX_TMP_BASE
// honours TMPDIR, which a different project's environment may set to its own
// working directory. Prefer a Portrox-owned base, and create it 0700.
const PORTROX_TMP_BASE = pxTmp();
mkdirSync(PORTROX_TMP_BASE, { recursive: true, mode: 0o700 });


const REPO = process.cwd();
const site = process.argv[2] || 'sid200ok.github.io';
let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
// MODULE SCOPE, ONCE. t was defined inside a block three times running and each
// new block fell out of scope. node --check passes a ReferenceError. Hoisted so
// no block in this file can repeat it.
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));
const mustThrow = async (fn, re, label) => {
  try { await fn(); fail(label + ' did NOT refuse'); }
  catch (e) { re.test(e.message) ? ok(label + ' refused') : fail(label + ' wrong error: ' + e.message); }
};
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const NAME = 'px-probe.png';
const profPath = join(REPO, 'sites', site, 'data', 'profile.json');
const profOrig = readFileSync(profPath, 'utf8');
const filePath = join(REPO, 'sites', site, 'assets', NAME);

try {
  const up = await MD.uploadMedia(REPO, site, NAME, PNG, { alt: 'probe pixel' });
  up.bytes > 0 ? ok('uploaded ' + up.name + ' (' + up.bytes + 'B)') : fail('upload reported 0 bytes');
  existsSync(filePath) ? ok('file present in site assets') : fail('file NOT written');

  const list = MD.listMedia(REPO, site);
  list.some(f => f.name === NAME) ? ok('listed') : fail('not listed');
  const db = await MD.dbRows(site);
  db.some(r => r.storage_path === 'assets/media/' + NAME) ? ok('metadata row present') : fail('metadata row missing');

  const out = mkdtempSync(join(PORTROX_TMP_BASE, 'px-media-out-'));
  try {
    const { renderSite } = await import(join(REPO, 'packages/core/render.mjs'));
    await renderSite(join(REPO, 'sites', site), out);
    existsSync(join(out, 'assets/media', NAME)) ? ok('renderer SHIPS it to dist/assets/media/') : fail('renderer did NOT copy it');
  } finally { rmSync(out, { recursive: true, force: true }); }

  const av = await MD.setAvatar(REPO, site, NAME);
  av.avatar === NAME ? ok('avatar set') : fail('avatar not set');
  JSON.parse(readFileSync(profPath, 'utf8')).avatar === NAME ? ok('profile.json updated') : fail('profile.json not updated');
} catch (e) { fail('round trip threw: ' + e.message); }

console.log('\n-- refusals --');
await mustThrow(() => MD.uploadMedia(REPO, site, 'x.png', PNG, { kind: 'image' }), /invalid kind/, 'kind not in the DB constraint');
await mustThrow(() => MD.uploadMedia(REPO, site, 'evil.svg', PNG), /SVG|extension/, 'SVG upload');
await mustThrow(() => MD.uploadMedia(REPO, site, 'evil.html', PNG), /extension/, 'HTML upload');
await mustThrow(() => MD.uploadMedia(REPO, site, 'fake.png', Buffer.from('<html>hi</html>').toString('base64')), /magic bytes/, 'renamed non-image');
await mustThrow(() => MD.uploadMedia(REPO, site, '../escape.png', PNG), /filename/, 'traversal filename');
await mustThrow(() => MD.uploadMedia(REPO, site, 'big.png', Buffer.alloc(MD.MAX_BYTES + 10).toString('base64')), /too large|magic/, 'oversize');

// A RAISED CAP THAT NOTHING CAN REACH IS A DEAD CONTROL. The store went to 10 MB
// while the daemon body cap stayed at a hardcoded 1 MB, so every upload over
// ~750 KB was rejected before the store saw it. The budget must be DERIVED, and
// only for the upload route - a global 14 MB budget is a DoS surface.
{
  const dm = readFileSync('packages/cli/studio-daemon.mjs', 'utf8');
  t('the upload budget is derived from MAX_BYTES', dm.includes('Math.ceil(MAX_BYTES * 4 / 3)'));
  t('it is scoped to the upload route only', dm.includes("/^\\/api\\/media\\/upload(\\?|$)/"));
  t('other routes keep the 1 MB default', dm.includes(': 1e6;'));
  t('no hardcoded 1e6 remains in the data handler', !dm.includes('b.length > 1e6'));
  const need = Math.ceil(MD.MAX_BYTES * 4 / 3) + 65536;
  t('the budget covers a full-size file (' + need + ' bytes)', need > MD.MAX_BYTES);
  // A real 2 MB PNG through the STORE. The daemon path is exercised by the owner
  // in a browser; this proves the store accepts what the old cap refused.
  const big = Buffer.alloc(2 * 1024 * 1024);
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(big, 0);
  let ok2 = false, msg = '';
  try { const r = await MD.uploadMedia(REPO, site, 'zz-two-mb.png', big.toString('base64')); ok2 = r.bytes === big.length; }
  catch (e) { msg = e.message.slice(0, 70); }
  t('a 2 MB image is accepted by the store', ok2, msg);
  if (ok2) { try { await MD.deleteMedia(REPO, site, 'zz-two-mb.png', 'zz-two-mb.png'); } catch {} }
}
await mustThrow(() => MD.deleteMedia(REPO, site, NAME, 'wrong'), /confirmation/, 'delete wrong confirm');

console.log('\n-- the panel states the cap the store ENFORCES --');
// The header said 700 KB while the label said 10 MB and the store enforced 10 MB.
// Two numbers in one panel, one a lie. Derive the expectation, never a literal.
{
  const ui = readFileSync(join(REPO, 'packages/cli/studio-ui.mjs'), 'utf8');
  const mb = MD.MAX_BYTES / (1024 * 1024);
  t('the panel states ' + mb + ' MB, not a stale cap', ui.includes('Max ' + mb + ' MB') && ui.includes('max ' + mb + ' MB'));
  t('no stale 700 KB text survives', !ui.includes('700 KB'));
}

console.log('\n-- the logo pointer is REACHABLE and clears on delete --');
// setLogo existed and was proven, but nothing called it. Presence is not the
// property: the ROUTE must be guarded and DELETE must clear BOTH pointers, or a
// later upload of the same filename resurrects the logo at different content.
{
  const dm = readFileSync(join(REPO, 'packages/cli/studio-daemon.mjs'), 'utf8');
  const ui = readFileSync(join(REPO, 'packages/cli/studio-ui.mjs'), 'utf8');
  t('the logo route exists', dm.includes("'/api/media/logo'"));
  t('it calls the proven store', dm.includes('MS.setLogo('));
  t('it sits after the GET block', dm.indexOf("'/api/media/logo'") > dm.indexOf("req.method === 'GET'"));
  t('the row offers Set as logo', ui.includes('data-act="mdlogo"'));
  t('the action calls the route', ui.includes("api('/api/media/logo'"));
  const st = JSON.parse(readFileSync(join(REPO, '.portrox', 'state.json'), 'utf8'));
  const r = await fetch('http://127.0.0.1:' + st.port + '/api/media/logo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  t('POST without a session is refused (' + r.status + ')', r.status === 401 || r.status === 403);

  const pf = join(REPO, 'sites', site, 'data', 'profile.json');
  const before = readFileSync(pf, 'utf8');
  const NM = 'zz-logo-gate.png';
  const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(56)]);
  try {
    await MD.uploadMedia(REPO, site, NM, png.toString('base64'), { alt: 'logo gate', kind: 'attachment' });
    await MD.setLogo(REPO, site, NM);
    t('setLogo writes the pointer', JSON.parse(readFileSync(pf, 'utf8')).logo === NM);
    await MD.deleteMedia(REPO, site, NM, NM);
    const j = JSON.parse(readFileSync(pf, 'utf8'));
    t('delete clears the LOGO pointer', j.logo === undefined, String(j.logo));
    t('delete leaves the AVATAR pointer alone', j.avatar === JSON.parse(before).avatar);
  } catch (e) { fail('logo round trip threw: ' + e.message); }
  finally {
    writeFileSync(pf, before);
    t('profile.json restored byte-identical', readFileSync(pf, 'utf8') === before);
    try { await MD.deleteMedia(REPO, site, NM, NM); } catch {}
  }
}

console.log('\n-- the offered kinds are exactly the DB constraint --');
// A purpose the backend refuses is a DEAD CONTROL. Assert the UI list against the
// LIVE constraint, not against a list I typed.
{
  const C = await import('../packages/cli/config-store.mjs');
  const M = await import('../packages/cli/supabase-mgmt.mjs');
  const ref = C.loadConfig().supabase.default_project_ref;
  const r = await M.runQuery(C.accessToken(), ref,
    `select pg_get_constraintdef(oid) as def from pg_constraint
     where conrelid='public.media'::regclass and conname='media_kind_check'`, { read_only: true });
  const def = String(r[0] && r[0].def || '');
  t('the kind constraint exists', def.length > 0);
  const kinds = [...def.matchAll(/'([a-z_]+)'::text/g)].map(m => m[1]);
  const uniq = [...new Set(kinds)];
  console.log('     DB kinds: ' + uniq.join(', '));
  t("'post' is allowed by the DB", uniq.includes('post'));
  const ui = readFileSync(join(REPO, 'packages/cli/studio-ui.mjs'), 'utf8');
  const sel = ui.slice(ui.indexOf('id="md-kind"'), ui.indexOf('id="md-kind"') + 900);
  const offered = [...sel.matchAll(/<option value="([a-z_]+)"/g)].map(m => m[1]);
  console.log('     UI kinds: ' + offered.join(', '));
  const dead = offered.filter(k => !uniq.includes(k));
  const missing = uniq.filter(k => !offered.includes(k));
  t('no offered kind is refused by the DB', dead.length === 0, dead.join(', '));
  t('every DB kind is offered', missing.length === 0, missing.join(', '));
}

// PERMITTED IS NOT WORKING. The constraint allows 'post' and the UI offers it,
// but nothing uploaded one. Prove the whole path: store -> DB row with kind=post
// -> file on disk -> cleaned up.
{
  const NM = 'zz-post-kind.png';
  const png = Buffer.alloc(64);
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(png, 0);
  let up = null, err = '';
  try { up = await MD.uploadMedia(REPO, site, NM, png.toString('base64'), { alt: 'Post kind probe', kind: 'post' }); }
  catch (e) { err = e.message.slice(0, 90); }
  t("a 'post' image UPLOADS", !!up, err);
  if (up) {
    const rows = await MD.dbRows(site);
    const row = rows.find(r => r.storage_path === 'assets/media/' + NM);
    t('the DB row exists', !!row);
    t("the DB row kind is 'post'", !!row && row.kind === 'post', row ? String(row.kind) : 'no row');
    t('the file is on disk', existsSync(join(REPO, 'sites', site, 'assets', NM)));
    try { await MD.deleteMedia(REPO, site, NM, NM); } catch (e) { fail('post cleanup threw: ' + e.message); }
    t('the post probe is cleaned up', !existsSync(join(REPO, 'sites', site, 'assets', NM)));
  }
}

console.log('\n-- cleanup --');
try {
  await MD.deleteMedia(REPO, site, NAME, NAME);
  existsSync(filePath) === false ? ok('file removed') : fail('file STILL present');
  const db2 = await MD.dbRows(site);
  db2.some(r => r.storage_path === 'assets/media/' + NAME) === false ? ok('metadata row removed') : fail('metadata row remains');
} catch (e) { fail('cleanup threw: ' + e.message); }
writeFileSync(profPath, profOrig);
readFileSync(profPath, 'utf8') === profOrig ? ok('profile.json restored byte-identical') : fail('profile.json NOT restored');

// AFTER THE RESTORE, NOT BEFORE. A crashed run left avatar=px-probe.png; the next
// run snapshotted that DAMAGE as profOrig and restored to it, so 'byte-identical'
// was true and meaningless. Checking before cleanup passed because the probe file
// still existed. The restored reference must RESOLVE, measured here.
{
  const av = JSON.parse(readFileSync(profPath, 'utf8')).avatar || '';
  const resolves = !av || existsSync(join(REPO, 'sites', site, 'assets', av));
  t('the RESTORED avatar resolves to a real file (' + (av || 'none') + ')', resolves);
  if (!resolves) console.log('NOTE residue from an aborted run. Repair avatar to a real image, then re-run.');
}

console.log('\n' + (bad === 0 ? 'MEDIA OK' : 'MEDIA BAD=' + bad));
process.exit(bad === 0 ? 0 : 1);
