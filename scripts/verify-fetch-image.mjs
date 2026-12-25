/**
 * Photo-by-link is an SSRF surface. The guard is the feature.
 *   node scripts/verify-fetch-image.mjs
 *
 * THE PROPERTY IS REFUSAL, NOT "SOME ERROR". net.connect skips the lookup option
 * for IP literals, so a pinned lookup alone left https://127.0.0.1/ attempted and
 * only "refused" by a 20s timeout. That is a bypass. Each literal must be refused
 * with 403 and FAST, and a real public image must still fetch and store.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as F from '../packages/core/fetch-image.mjs';
import * as MD from '../packages/cli/media-store.mjs';
import { REPO } from '../packages/core/paths.mjs';
import { rfetch } from './lib/rpc-retry.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));
const site = 'sid200ok.github.io';

console.log('-- address classification --');
for (const a of ['127.0.0.1','10.1.2.3','172.16.0.1','172.31.255.255','192.168.1.1','169.254.169.254','0.0.0.0','::1','fd00::1','fe80::1','224.0.0.1'])
  t('private: ' + a, F.isPrivate(a));
for (const a of ['8.8.8.8','1.1.1.1','172.32.0.1','93.184.216.34'])
  t('public: ' + a, !F.isPrivate(a));

console.log('\n-- scheme and shape --');
for (const u of ['http://example.com/a.png','file:///etc/passwd','data:image/png;base64,AA','ftp://x/a.png','not a url','https://u:p@example.com/a.png']) {
  let e = null; try { F.parseHttpsUrl(u); } catch (x) { e = x; }
  t('refused: ' + u.slice(0, 40), !!e);
}

console.log('\n-- literals REFUSED before the socket, not by a timeout --');
for (const [u, label] of [['https://127.0.0.1/a.png','loopback'],['https://169.254.169.254/latest/','cloud metadata'],
  ['https://10.0.0.5/a.png','rfc1918'],['https://192.168.1.1/a.png','home net'],['https://[::1]/a.png','ipv6 loopback']]) {
  const t0 = Date.now(); let e = null;
  try { await F.fetchImageToMedia(REPO, site, u, { name: 'zz-should-not-exist' }); } catch (x) { e = x; }
  const ms = Date.now() - t0;
  t('403 and fast: ' + label, !!e && e.code === 403 && ms < 2000, e ? e.code + ' in ' + ms + 'ms' : 'ACCEPTED');
}
t('no probe file was written', !existsSync(join(REPO, 'sites', site, 'assets', 'zz-should-not-exist.png')));

console.log('\n-- content is judged by magic bytes, not content-type --');
{
  let e = null;
  try { await F.fetchImageToMedia(REPO, site, 'https://sid200ok.github.io/index.html', { name: 'zz-html' }); } catch (x) { e = x; }
  t('HTML refused as an image', !!e && /magic bytes/.test(e.message), e ? e.message.slice(0, 60) : 'ACCEPTED');
}

console.log('\n-- a real public image fetches, stores, and cleans up --');
{
  let up = null, err = '';
  try { up = await F.fetchImageToMedia(REPO, site, 'https://sid200ok.github.io/assets/media/covers/og-card.png', { name: 'zz-linked-probe', alt: 'Linked probe', kind: 'post' }); }
  catch (x) { err = x.message.slice(0, 90); }
  t('fetched and STORED through the guarded store', !!up, err);
  if (up) {
    const p = join(REPO, 'sites', site, 'assets', up.name);
    t('the file is on disk', existsSync(p));
    t('the bytes match the live card', existsSync(p) && readFileSync(p).length === up.bytes);
    const rows = await MD.dbRows(site);
    const row = rows.find(r => r.storage_path === 'assets/media/' + up.name);
    t("the DB row kind is 'post'", !!row && row.kind === 'post');
    try { await MD.deleteMedia(REPO, site, up.name, up.name); } catch (x) { fail('cleanup threw: ' + x.message); }
    t('cleaned up', !existsSync(p));
  }
}
console.log('\n-- the feature is REACHABLE, not just built --');
// A guarded module with no route and no field is not a feature. The core existed
// and was gated while nothing could call it.
{
  const dm = readFileSync(join(REPO, 'packages/cli/studio-daemon.mjs'), 'utf8');
  t('the route exists', dm.includes("'/api/media/fetch'"));
  t('it calls the guarded core', dm.includes('FI.fetchImageToMedia('));
  const gi = dm.indexOf("req.method === 'GET'");
  const ri = dm.indexOf("'/api/media/fetch'");
  t('it sits in the POST block, after the GET block', ri > gi);
  const ui = readFileSync(join(REPO, 'packages/cli/studio-ui.mjs'), 'utf8');
  t('the panel has a link field', ui.includes('id="md-url"'));
  t('the panel has a fetch action', ui.includes("a==='mdfetch'") && ui.includes('data-act="mdfetch"'));
  t('the action calls the route', ui.includes("api('/api/media/fetch'"));
  // LIVE: the route must be session-gated, not merely present in source.
  const st = JSON.parse(readFileSync(join(REPO, '.portrox', 'state.json'), 'utf8'));
  const r = await rfetch('http://127.0.0.1:' + st.port + '/api/media/fetch', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  });
  t('POST without a session is refused (' + r.status + ')', r.status === 401 || r.status === 403);
}

console.log(bad === 0 ? '\nFETCH IMAGE OK' : '\nFETCH IMAGE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
