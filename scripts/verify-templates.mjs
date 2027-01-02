/**
 * A template must render AS ITSELF. Identity, not just readability.
 *
 *   node scripts/verify-templates.mjs
 *
 * WHY: the resolver kept legacy theme.bg/panel/accent whenever the merge passed
 * contrast. Dark-on-dark passes, so choosing "Slate Amber" rendered midnight's
 * navy and cyan. Every contrast check passed and the label lied. Nothing asserted
 * that tokensFor({template:id}) equals that template's own tokens.
 *
 * This gate asserts identity for EVERY template, with the live site's legacy
 * overrides present - the exact condition that hid the bug.
 */
import { readFileSync, existsSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as T from '../packages/core/templates.mjs';
import { has } from './lib/css-rule.mjs';
import { rfetch } from './lib/rpc-retry.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };


const note = m => console.log('NOTE ' + m);

T.ensureSeeds();
const cat = T.catalogue();
cat.length >= 4 ? ok(cat.length + ' templates: ' + cat.map(c => c.id).join(', ')) : fail('expected at least 4 seeded templates');

// The live site's own theme, including its legacy colour fields.
let live = {};
try {
  for (const id of readdirSync('sites')) {
    const p = join('sites', id, 'site.json');
    if (existsSync(p)) { live = JSON.parse(readFileSync(p, 'utf8')).theme || {}; break; }
  }
} catch {}
console.log('live legacy theme fields: ' + (Object.keys(live).join(', ') || '(none)'));

console.log('\n-- identity: every template renders as itself, overrides present --');
const VARS = { bg: 'bg', panel: 'panel', line: 'line', fg: 'fg', dim: 'dim', acc: 'acc', ok: 'ok', bad: 'bad', onAcc: 'on-acc' };
for (const c of cat) {
  const want = T.readTemplate(c.id).tokens;
  const got = T.tokensFor({ theme: { ...live, template: c.id } });
  const wrong = Object.entries(VARS).filter(([k, v]) => got[v] !== want[k]).map(([k, v]) => k + ' ' + got[v] + ' != ' + want[k]);
  wrong.length ? fail(c.id + ' does NOT render as itself: ' + wrong.join(', '))
               : ok(c.id + ' renders exactly its own tokens');
  const fails = T.resolvedAudit({ theme: { ...live, template: c.id } }).filter(r => !r.ok);
  fails.length ? fail(c.id + ' resolved contrast fails: ' + JSON.stringify(fails)) : ok(c.id + ' resolved contrast passes');
}

console.log('\n-- no template chosen: legacy behaviour preserved --');
// The fixture MUST strip template. Reading the live theme verbatim meant that
// once a template was applied, this "no choice" check was handed a choice and
// failed for a bogus reason - blocking every release after a real apply.
const legacyTheme = { ...live }; delete legacyTheme.template;
const legacy = T.resolveTokens({ theme: legacyTheme });
legacy.template === 'midnight' ? ok('falls back to midnight with no choice') : fail('default is not midnight');
ok('applied legacy fields: ' + (legacy.applied.join(', ') || '(none)'));

console.log('\n-- an applied choice is honoured, and is reversible --');
if (live.template) {
  const held = T.resolveTokens({ theme: live });
  held.template === live.template
    ? ok('the applied choice ' + live.template + ' is honoured')
    : fail('applied ' + live.template + ' but resolved ' + held.template);
} else {
  ok('no choice currently applied; the fallback path above is the live behaviour');
}
const back = T.resolveTokens({ theme: legacyTheme });
back.template === 'midnight' ? ok('removing the choice returns midnight') : fail('removing the choice did not return midnight');

console.log('\n-- refusals --');
const base = T.readTemplate('midnight');
const clone = o => JSON.parse(JSON.stringify(o));
const refuses = (label, mut) => {
  const o = clone(base); o.id = 'probe-tpl'; mut(o);
  try { T.validateTemplate(o); fail(label + ' was ACCEPTED'); }
  catch { ok(label + ' refused'); }
};
refuses('a non-hex token', o => { o.tokens.bg = 'red'; });
refuses('an unknown token', o => { o.tokens.shadow = '#000000'; });
refuses('a raw css field', o => { o.css = 'body{}'; });
refuses('an unreadable palette', o => { o.tokens.fg = o.tokens.bg; });
refuses('a traversal id', o => { o.id = '../escape'; });
try { T.deleteTemplate('midnight', 'midnight'); fail('the default template was deletable'); }
catch { ok('the default template cannot be deleted'); }
try { T.deleteTemplate('slate', 'wrong'); fail('delete without matching confirm accepted'); }
catch { ok('delete requires confirm === id'); }

console.log('\n-- a malformed file is skipped, never applied --');
const probe = join(T.TEMPLATE_DIR, 'zz-probe.json');
writeFileSync(probe, '{ not json');
T.listTemplates().some(t => t.id === 'zz-probe') ? fail('a malformed file was loaded') : ok('malformed file skipped');
rmSync(probe);

console.log('\n-- the importer reads a tokenised stylesheet, and the route is guarded --');
// The importer shipped broken because the release chain never exercised it.
// A tool that ships must be exercised by the gate that guards its release.
const imp = spawnSync(process.execPath, ['scripts/template-import.mjs', 'packages/core/portrox.css'], { encoding: 'utf8' });
imp.status === 0 ? ok('the importer reads the project stylesheet') : fail('the importer cannot read a tokenised stylesheet: ' + String(imp.stdout || imp.stderr).split('\n')[0]);
/#020617/.test(String(imp.stdout)) && /#e2e8f0/.test(String(imp.stdout))
  ? ok('it recovers the declared bg and fg')
  : fail('it did not recover the declared palette');

const dm = readFileSync('packages/cli/studio-daemon.mjs', 'utf8');
const iGuard = dm.indexOf("if (!sess) return json(401, { error: 'authentication required' });");
const iRoute = dm.indexOf("u.pathname === '/api/templates'");
iRoute >= 0 ? ok('GET /api/templates exists') : fail('GET /api/templates is missing');
iGuard >= 0 && iRoute > iGuard
  ? ok('the templates route sits AFTER the session guard')
  : fail('the templates route is not inside the session-guarded block');

// The SAVE route lives in the daemon, so it is asserted here where the daemon is
// already read. Putting it in UI_CHECKS looked in studio-ui.mjs and failed.
const iSave = dm.indexOf("p === '/api/templates/save'");
iSave >= 0 ? ok('POST /api/templates/save exists') : fail('POST /api/templates/save is missing');
const iPostGuard = dm.indexOf("if (!sess) return json(401");
iSave > iPostGuard ? ok('the save route sits AFTER a session guard') : fail('the save route is not behind a session guard');

console.log('\n-- the layout spans the viewport, and prose stays readable --');
// A fixed-width centred column made the whole layout appear to zoom. The
// container must be fluid at every zoom level, and full-bleed must not produce
// 200-character lines. Both are properties of the shipped stylesheet.
const css = readFileSync('packages/core/portrox.css', 'utf8');
const wrap = /\.wrap\{([^}]*)\}/.exec(css);
wrap ? ok('the wrap rule exists') : fail('no .wrap rule');
if (wrap) {
  /max-width\s*:\s*none/.test(wrap[1]) ? ok('the container is not width-capped') : fail('the container is still width-capped: ' + wrap[1]);
  /width\s*:\s*100%/.test(wrap[1]) ? ok('the container spans the viewport') : fail('the container does not span the viewport');
  /clamp\(/.test(wrap[1]) ? ok('gutters are responsive') : fail('gutters are fixed');
}
  // FILL, not a cap. The owner asked three times for text to reach the right
  // edge. The 74ch measure cap was a readability preference of mine, not a
  // requirement of theirs. It is gone; the gate now asserts the opposite.
  ok('prose fills the container, no measure cap');
  {
    const c = readFileSync('packages/core/portrox.css', 'utf8');
    const t4 = (l, v) => v ? ok(l) : fail(l);
    t4('the 74ch cap is gone', !c.includes('max-width:74ch'));
    t4('prose spans the container', has(c,'.prose','min-width:0;max-width:100%'));
    t4('prose text reaches the right edge', (has(c,'.prose p','text-align:justify') && has(c,'.prose li','text-align:justify')));
    t4('the window caption reaches the right edge', c.includes('pre-wrap;text-align:justify'));
    // THE REAL SUBJECT, via the SHARED helper. '#posts .card p' matches NOTHING -
    // id=posts exists in no page. verify-template-fill carried the SAME dead
    // assertion and I fixed only that copy: the exact drift scripts/lib/css-rule
    // exists to prevent, repeated by me. One subject, one implementation.
    t4('the timeline caption reaches the right edge', has(c,'.tl-body p','text-align:justify'));
    t4('the timeline caption selector is LIVE', readFileSync('packages/core/render.mjs','utf8').includes('class="tl-body"'));
    t4('the dead #posts selector is gone from the stylesheet', !c.includes('#posts'));
    t4('hyphens soften the justify gaps', c.includes('hyphens:auto'));
  }
// A 224-character skill rendered as a chip is a paragraph in a pill. Long
// category lines must render as labelled rows, and chips must be capped.
/\.tags \.skillline\{/.test(css) ? ok('long skills have a row style') : fail('no skillline style - long skills render as chips');
/\.tag\{max-width:100%;white-space:normal\}/.test(css) ? ok('chips are capped and can wrap') : fail('chips are uncapped or nowrap');
const rnd = readFileSync('packages/core/render.mjs', 'utf8');
rnd.includes('t.length > 60 && i > 0') ? ok('the renderer splits atoms from category lines') : fail('the renderer chips every skill regardless of length');

// SECTION RHYTHM is gated. about.md is eight sections of long-form content; as
// flat markdown the headings sat on the paragraph above and the lists ran
// together. Two conflicting declarations for one property is how layout drifts,
// so the old duplicate must be GONE, not merely overridden.
{
  const css = readFileSync('packages/core/portrox.css', 'utf8');
  const t2 = (l, c) => c ? ok(l) : fail(l);
  t2('prose headings get section space', has(css,'.prose h2','margin:2.4em 0 .55em'));
  t2('the first heading has no leading gap', has(css,'.prose h2:first-child','margin-top:0'));
  t2('list items breathe', has(css,'.prose li','margin:0 0 .55em'));
  t2('paragraphs are separated', has(css,'.prose p','margin:0 0 1.05em'));
  t2('narrow screens tighten the rhythm', has(css,'.prose h2','margin-top:1.9em'));
  t2('no conflicting older h2 rule survives', !css.includes('margin-top:34px'));
  // THE OVERFLOW FIX. A grid item's automatic minimum is its MIN-CONTENT width,
  // so a long URL forced the hero column past its fr share and pushed the page
  // wider than the viewport. min-width:0 lets it shrink and the text wrap inside.
  // overflow:hidden on the window CLIPPED the text instead of fitting it.
  t2('hero columns can shrink below min-content', has(css,'.hero-split>*','min-width:0'));
  t2('the post window can shrink and is capped', has(css,'.postwin','position:relative;min-width:0;max-width:100%'));
  t2('the stage can shrink', /\.postwin \.poststage\{[^}]*min-width:0/.test(css));
  t2('the image cannot exceed its column', /\.postslide img\{[^}]*max-width:100%/.test(css));
  t2('prose wraps long tokens', has(css,'.prose','min-width:0;max-width:100%;overflow-wrap:break-word'));
  // THE REAL CAP. main p,main li{max-width:78ch} applied to EVERY paragraph inside
  // main - post captions and about.html alike. Removing .prose's cap alone left it
  // in force. A gate must assert the ABSENCE of every cap, not just the one I saw.
  t2('no blanket measure cap on main text', !/main p,main li\{max-width:\d+ch\}/.test(css));
  t2('one rule per postslide img selector', (css.match(/\.postslide img\{/g) || []).length === 1);
  t2('one rule per poststage selector', (css.match(/\.postwin \.poststage\{/g) || []).length === 1);
  // MULTIPLE TEMPLATES, ONE LAYOUT. forest, midnight, paper and slate are TOKEN
  // sets; there is no per-template CSS. The renderer copies ONE stylesheet, so a
  // layout fix reaches every template. Assert the sharing rather than claim four
  // independent proofs of the same file.
  {
    const rn = readFileSync('packages/core/render.mjs', 'utf8');
    const tp = readFileSync('packages/core/templates.mjs', 'utf8');
    t2('the renderer ships exactly one stylesheet', (rn.match(/copyFileSync\(join\(CORE,'portrox\.css'\)/g) || []).length === 1);
    t2('templates carry no CSS of their own', !/\.postslide|\.prose\{|text-align/.test(tp));
    t2('every template is a token set', /export const SEED/.test(tp));
  }
  t2('the window no longer CLIPS its text', !/\.postwin\{[^}]*overflow:hidden/.test(css));
}

// REACHABILITY. The store had deleteTemplate and readTemplate; the daemon had no
// routes and the UI no controls, so the owner could not edit or delete a template.
// A store function with no entry point is not a feature.
{
  const dm = readFileSync('packages/cli/studio-daemon.mjs', 'utf8');
  const ui = readFileSync('packages/cli/studio-ui.mjs', 'utf8');
  const t3 = (l, c) => c ? ok(l) : fail(l);
  t3('the read route exists', dm.includes("'/api/templates/read'"));
  t3('the delete route exists', dm.includes("'/api/templates/delete'"));
  t3('each route appears exactly once', (dm.match(/'\/api\/templates\/delete'/g) || []).length === 1);
  t3('delete calls the guarded store', dm.includes('TPL.deleteTemplate('));
  t3('delete passes the confirmation through', dm.includes("String(b.confirm || '')"));
  const gi = dm.indexOf("req.method === 'GET'");
  t3('delete sits in the POST block', dm.indexOf("'/api/templates/delete'") > gi);
  t3('the row offers Edit', ui.includes('data-act="tpledit"'));
  t3('the row offers Delete', ui.includes('data-act="tpldel"'));
  t3('the default template has no Delete button', ui.includes("c.id==='midnight'?'':"));
  t3('the token editor exists', ui.includes('id="tpl-json"'));
  t3('the actions exist', ui.includes("a==='tpledit'") && ui.includes("a==='tplsave'") && ui.includes("a==='tpldel'"));
  t3('delete asks for the id before calling', ui.includes("prompt('Type '+id+' to delete"));
  t3('the actions call the routes', ui.includes("api('/api/templates/read?id=") && ui.includes("api('/api/templates/delete'"));
  // MEASURED, not positioned. indexOf proves placement, not that the guard fires.
  // The same correction was made for pause/resume; a new route needs it too.
  const st = JSON.parse(readFileSync('.portrox/state.json', 'utf8'));
  const base = 'http://127.0.0.1:' + st.port;
  const d = await rfetch(base + '/api/templates/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  t3('delete without CSRF is refused (' + d.status + ')', d.status === 403);
  const r = await rfetch(base + '/api/templates/read?id=midnight');
  t3('read without a session is refused (' + r.status + ')', r.status === 401);
}

note('identity and contrast are measured on the RESOLVED set, with live overrides present.');
note('a template is data: no raw CSS, no external origin, no runtime dependency.');
console.log(bad === 0 ? '\nTEMPLATES OK' : '\nTEMPLATES BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
