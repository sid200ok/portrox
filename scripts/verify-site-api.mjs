/**
 * The intake controls are ROUTED and GUARDED, and the row cannot lie.
 *
 *   node scripts/verify-site-api.mjs
 *
 * TWO CORRECTIONS, both mine:
 *  1. The gate expected 401 from a POST with NO CSRF header. CSRF is checked
 *     BEFORE session, so 403 was correct. (R20: assert the guard that fires.)
 *  2. The replacement then proved the session guard TRANSITIVELY by source
 *     position, using indexOf("req.method === 'GET'"). That substring matches the
 *     HEALTH route at line 287 - eight lines ABOVE the POST block - so the
 *     comparison was meaningless and failed on a collision, not a defect.
 *
 * Both are the same mistake: inferring a property from a proxy. The token is in
 * state.json and verify-daemon already uses it. So this gate now MEASURES both
 * guards directly, per route:
 *
 *   POST without CSRF        -> 403   route exists, CSRF guard covers it
 *   POST with token, no sess -> 401   route exists, SESSION guard covers it
 *
 * 404 means unrouted. 200 or 400 on the second probe means the handler RAN
 * without a session - a real hole, and a loud failure.
 *
 * Division of proof: this gate proves routing and guards. verify-site-state.mjs
 * proves the EFFECT against the live RPCs. Neither proves the app renders; that
 * is docs/LAUNCH.md section 8, by hand.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pxHome } from '../packages/core/paths.mjs';
import { rfetch } from './lib/rpc-retry.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);

const HOME = pxHome();
let st = null;
try { st = JSON.parse(readFileSync(join(HOME, 'state.json'), 'utf8')); } catch {}

const ROUTES = ['/api/site/state', '/api/site/pause', '/api/site/resume'];
const post = async (url, token) => {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['x-portrox-token'] = token;
  const r = await rfetch(url, { method: 'POST', headers: h, body: '{}' });
  return r.status;
};

if (!st || !st.url) {
  note('daemon not running - skipping HTTP checks');
} else {
  console.log('-- guard 1: CSRF (no token sent) --');
  for (const p of ROUTES) {
    let c = 0;
    try { c = await post(st.url + p, null); } catch (e) { fail(p + ' fetch threw: ' + e.message); continue; }
    if (c === 404) fail('POST ' + p + ' -> 404 : route NOT registered');
    else if (c === 403) ok('POST ' + p + ' without CSRF -> 403 (routed, CSRF-guarded)');
    else fail('POST ' + p + ' without CSRF -> ' + c + ' (expected 403)');
  }

  console.log('\n-- guard 2: SESSION (valid token, no cookie) --');
  if (!st.token) {
    fail('state.json has no CSRF token - cannot probe the session guard');
  } else {
    for (const p of ROUTES) {
      let c = 0;
      try { c = await post(st.url + p, st.token); } catch (e) { fail(p + ' fetch threw: ' + e.message); continue; }
      if (c === 401) ok('POST ' + p + ' with token, no session -> 401 (routed, session-guarded)');
      else if (c === 404) fail('POST ' + p + ' -> 404 : route NOT registered');
      else if (c === 403) fail('POST ' + p + ' -> 403 with the CURRENT token - guard order or token changed');
      else fail('POST ' + p + ' -> ' + c + ' : handler ran WITHOUT a session - SECURITY HOLE');
    }
  }
  note('Both guards measured directly. The earlier source-position argument is gone:');
  note('indexOf("req.method === GET") matched the health route above the POST block.');
}

console.log('\n-- the UI carries the controls (SOURCE presence, not rendering) --');
const ui = readFileSync('packages/cli/studio-ui.mjs', 'utf8');
const UI_CHECKS = [
  ['pause action', "a==='sitepause'"],
  ['resume action', "a==='siteresume'"],
  ['pause button', 'data-act="sitepause"'],
  ['resume button', 'data-act="siteresume"'],
  ['db-aware pill', 'function statePill(c,db)'],
  ['pill receives db', 'statePill(c,s.db)'],
  ['paused badge', 'Intake paused'],
  ['pause calls the route', "'/api/site/pause'"],
  ['resume calls the route', "'/api/site/resume'"],
  ['confirm is the site id', 'confirm:id'],
  ['edit action', "a==='siteedit'"],
  ['edit button', 'data-act="siteedit"'],
  ['edit loads the content list', "'/api/content/'+encodeURIComponent(id)"],
  ['edit opens the content tab', "S.sub='content'"],
  ['edit marks the dropdown sync', 'S.ct.pending=true'],
  ['bind applies the dropdown sync', 'cs.value=S.ct.site'],
  ['publish confirms when paused', "intake==='paused'&&!confirm"],
  ['editor validate', 'data-act="ctvalidate"'],
  ['editor format', 'data-act="ctformat"'],
  ['editor form mode', 'data-act="ctform"'],
  ['editor form apply', 'data-act="ctjson"'],
  ['editor preview link', '/preview/'],
  ['form builder', 'var jform=function'],
  ['edits captured before re-render', "if(t)S.ct.text=t.value"],
  ['save guarded in form mode', "if(!te){toast('Apply the form to text first"],
  ['dotted keys refused', "if(String(k).indexOf('.')>=0) return false;"],
  ['empty number refused', "Number field is empty at"],
  ['boolean strictly validated', 'must be exactly true or false'],
  ['details handler exists', "a==='detail'"],
  ['about list is truthful', 'fill-in-the-blank form mode'],
  ['templates tab registered', "['templates','palette','Templates']"],
  ['templates panel', "S.sub==='templates'"],
  ['templates load action', "a==='tplload'"],
  ['templates apply action', 'tplapply'],
  ['apply uses the guarded content write', "api('/api/content/write',{site:sid,file:'site.json'"],
  ['templates branch is IN the chain', "} else if(S.sub==='account'){"],
  ['login footer licence', 'Portrox · Apache-2.0'],
  ['template control in the sites row', 'data-act="sitetpl"'],
  ['row control routes to the picker', "a==='sitetpl'"],
  ['skills label matches the real cap', 'comma or newline separated, up to 60'],
  ['skills is a textarea', 'id="iw-skills" rows="3"'],
  ['seeking is a textarea', 'id="iw-seeking" rows="4"'],
  ['skills reader accepts newlines', "new RegExp('[,'+String.fromCharCode(10)+']')"],
  ['media purpose selector', 'id="md-kind"'],
  ['purpose reaches the upload', "kind:($('md-kind')"],
  ['template upload control', 'id="tpl-file"'],
  ['template upload action', "a==='tplup'"],
  ['template upload calls the save route', "api('/api/templates/save'"],
  ['posts caption field', 'id="ps-caption"'],
  ['posts file input', 'id="ps-file"'],
  ['posts upload action', "a==='psup'"],
  ['upload goes through the media store', "api('/api/media/upload',{site:sid,name:f.name"]
];
for (const pair of UI_CHECKS) {
  ui.includes(pair[1]) ? ok(pair[0]) : fail('MISSING ' + pair[0] + ' (' + pair[1] + ')');
}

console.log('\n-- the list cannot lie about being live --');
const d = readFileSync('packages/cli/studio-daemon.mjs', 'utf8');
d.includes('r.db = await SS.readState(r.id)')
  ? ok('/api/sites merges the DB intake state')
  : fail('/api/sites still returns only site.json');
d.includes("intake: 'unknown'")
  ? ok('degrades to unknown when no account token')
  : fail('no graceful degradation');
for (const p of ROUTES) {
  d.includes("'" + p + "'") ? ok('daemon route ' + p) : fail('daemon route missing ' + p);
}

note('the EFFECT of pause/resume is proven by verify-site-state.mjs against the live RPCs.');
note('rendering and clicking are proven only by hand in docs/LAUNCH.md section 8.');
note('Publish sets is_published=true, so it REOPENS intake by design.');
note('Edit sets S.ct.pending and bind() syncs ct-site once, so the right site is');
note('selected even with several sites. Publish confirms when intake is paused.');
note('UNVERIFIED: whether the pill refreshes after Publish. That is a section 8 check.');
console.log('\n-- the cli build refreshes the card, and BEFORE it renders --');
// This assertion belongs against portrox.mjs. It was previously appended to
// UI_CHECKS, which reads studio-ui.mjs, so it looked for the string in the wrong
// file and failed. A checklist must name the file that holds the property.
const cli = readFileSync('packages/cli/portrox.mjs');
cli.includes('share card refreshed for')
  ? ok('cmdBuild refreshes the share card')
  : fail('cmdBuild does not refresh the share card');
const iOg = cli.indexOf("'make-og.mjs'");
const iRender = cli.indexOf('await renderSite(');
iOg >= 0 && iRender >= 0 && iOg < iRender
  ? ok('the card is generated BEFORE renderSite, so dist ships the fresh card')
  : fail('the card is generated AFTER renderSite - dist ships the PREVIOUS card');

console.log(bad === 0 ? '\nSITE API OK' : '\nSITE API BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
