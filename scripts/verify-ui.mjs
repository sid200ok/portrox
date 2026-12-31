/**
 * Verify the EMITTED browser script (node --check is authoritative) and assert
 * the REAL surface. No substring heuristics; no assertions on dead code.
 */
import { renderApp, renderLogin } from '../packages/cli/studio-ui.mjs';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pxTmp } from '../packages/core/paths.mjs';

// Portrox scratch must never land in another project's tree. os.PORTROX_TMP_BASE
// honours TMPDIR, which a different project's environment may set to its own
// working directory. Prefer a Portrox-owned base, and create it 0700.
const PORTROX_TMP_BASE = pxTmp();
mkdirSync(PORTROX_TMP_BASE, { recursive: true, mode: 0o700 });

console.log('NOTE this gate proves the emitted script PARSES and that the expected ids, tabs and endpoint calls are PRESENT in the source. It does not render the app or click anything. Rendering and interaction are accepted by hand in docs/LAUNCH.md section 8.');

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const box = mkdtempSync(join(PORTROX_TMP_BASE, 'portrox-ui-'));

const auth = {
  username: 'admin', weakPassword: true, passwordRotated: false, rotated: false,
  usingDefaults: true, promptDismissed: false, recoveryConfigured: false,
  recoveryQuestions: [], recoveryRequired: 2, recoveryKeySet: false,
  questionBank: [{ id: 'nickname', label: 'Childhood nickname' }]
};
const csrf = 'a'.repeat(48);
const pages = {
  app: renderApp({ csrf, auth, port: 45000, pid: 1234, version: '0.5.1' }),
  login: renderLogin({ csrf, state: auth, port: 45000 })
};

try {
  for (const [name, html] of Object.entries(pages)) {
    const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    blocks.length > 0 ? ok(name + ': ' + blocks.length + ' script block(s), ' + html.length + 'B') : fail(name + ': no script block');
    blocks.forEach((src, i) => {
      const f = join(box, name + '-' + i + '.js');
      writeFileSync(f, src);
      const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
      r.status === 0 ? ok(name + ' script[' + i + '] parses (' + src.length + 'B)')
        : fail(name + ' script[' + i + '] SYNTAX ERROR: ' + String(r.stderr).split('\n').slice(0, 6).join(' | '));
    });
    html.includes('</script></body>') ? ok(name + ': script closed before body end') : fail(name + ': script/body closure wrong');
    /<script[^>]*src=/.test(html) ? fail(name + ': external script tag (CDN)') : ok(name + ': no external script tags');
  }

  const app = pages.app;
  for (const id of ['view', 'ttl', 'crumb', 'navtoggle', 'scrim', 'sb', 'secwarn', 'sync', 'refresh', 'signout', 'fixcreds', 'toasts', 'modalroot'])
    app.includes('id="' + id + '"') ? ok('app has #' + id) : fail('app missing #' + id);
// PRESENCE CANNOT SEE SHADOWING. The chat handler reused a==='aiclear' and sat
// above the provider's Clear provider branch, so a destructive action became
// unreachable while this gate passed on the string being present. Assert that the
// chat branch claims NONE of the provider's action names.
{
  const m = /if\(a==='aichatload'[^)]*\)/.exec(app);
  if (!m) fail('the chat handler condition is missing');
  else {
    const claimed = m[0];
    const provider = ['aiclear', 'aisave', 'aivalidate', 'aiselect', 'aitest', 'aitasks'];
    const stolen = provider.filter(x => claimed.includes("'" + x + "'"));
    stolen.length ? fail('the chat handler shadows provider actions: ' + stolen.join(', '))
                  : ok('the chat handler claims no provider action');
  }
  // OCCURRENCES ARE NOT HANDLERS. One handler names an action twice: in its
  // dispatch condition and in its inner branch. Counting matches reported two
  // handlers where there was one. Count TOP-LEVEL conditions inside act() - the
  // codebase indents handler conditions two spaces and inner branches four - and
  // print what was found, not a bare number.
  const ai = app.indexOf('function act(a,id,btn){');
  const actBody = ai < 0 ? '' : app.slice(ai);
  const conds = (actBody.match(/^  if\(a===[^\n]*/gm) || []);
  const claimers = conds.filter(c => c.includes("'aiclear'"));
  claimers.length === 1
    ? ok('exactly one top-level handler claims aiclear: ' + claimers[0].trim().slice(0, 70))
    : fail(claimers.length + ' top-level handlers claim aiclear: ' + claimers.map(c => c.trim().slice(0, 50)).join(' | '));
  app.includes('S.chat') ? ok('the chat has its own state object') : fail('the chat writes onto the provider state');
}

  for (const r of ['dashboard', 'studio', 'posts', 'ai', 'settings', 'about']) {
    app.includes('data-nav="' + r + '"') ? ok('nav item ' + r) : fail('nav item ' + r + ' missing');
    app.includes('function v' + r.charAt(0).toUpperCase() + r.slice(1)) ? ok('view builder v' + r) : fail('view builder v' + r + ' missing');
  }
  for (const m of ['navcollapsed', 'navright', 'navopen', 'toggleNav', 'portrox.nav', 'portrox.side', 'String.fromCharCode(10)'])
    app.includes(m) ? ok('marker ' + m) : fail('missing marker ' + m);
  for (const t of ['account', 'supabase', 'github', 'security', 'appearance'])
    app.includes("'" + t + "'") ? ok('settings tab ' + t) : fail('settings tab ' + t + ' missing');

  // Real surface, not dead code.
  app.includes('PORTROX_PROJECT_TAB') ? ok('project-binding tab present') : fail('project-binding tab missing (dead tab still shipped)');
  app.includes('PORTROX_GH_TAB') ? ok('GitHub ops tab present') : fail('GitHub ops tab missing');
  app.includes("'ghops'") ? ok('ghops settings tab registered') : fail('ghops tab not registered');
  app.includes('ghNewRepo') ? ok('create-repo modal present') : fail('create-repo modal missing');
  for (const ep of ['/api/github/repos','/api/github/pages/status','/api/github/pages/enable','/api/github/workflows','/api/github/runs','/api/github/secrets']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  app.includes('gh-repo') ? ok('repository selector present') : fail('repository selector missing');
  app.includes('PORTROX_GH_CONN') ? ok('GitHub connection panel present') : fail('connection panel missing');
  app.includes('PORTROX_CONTENT_TAB') ? ok('content editor tab present') : fail('content editor tab missing - backend-only module');
  app.includes('PORTROX_INBOX_TAB') ? ok('inbox tab present') : fail('inbox tab missing - backend-only module');
  app.includes('PORTROX_MEDIA_TAB') ? ok('media tab present') : fail('media tab missing - backend-only module');
  app.includes('PORTROX_INTRO_TAB') ? ok('intro wizard tab present') : fail('intro tab missing - backend-only module');
  app.includes('PORTROX_BACKUP_TAB') ? ok('backup key tab present') : fail('backup tab missing');
  app.includes('PORTROX_AI_TAB') ? ok('AI provider tab present') : fail('AI tab missing - backend-only module');
  app.includes('/api/ai/run') ? ok('UI calls /api/ai/run') : fail('assigned tasks have no UI executor');
  app.includes('ibdraft') ? ok('Inbox draft action present') : fail('no draft button in the Inbox');
  for (const ep of ['/api/checkout/status','/api/checkout/clear']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  app.includes('ibpaid') && app.includes('ibconfirm') ? ok('appointment payment actions present') : fail('no way to mark an appointment paid');
  app.includes('ibclearref') ? ok('clear-reference action present') : fail('clear endpoint has no UI action');
  app.includes('PORTROX_PAY_TAB') ? ok('payments tab present') : fail('payments tab missing - backend-only module');
  app.includes('data-secret') ? ok('payment fields marked secret vs public') : fail('no secret marker - public fields cannot be cleared');
  app.includes('pay-inst-') ? ok('instance id input present') : fail('no way to add a second local gateway');
  for (const ep of ['/api/pay','/api/pay/save','/api/pay/enable','/api/pay/default','/api/pay/order','/api/pay/remove','/api/pay/route']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  for (const act of ['paysave','paytoggle','paydefault','payorder','payroute','payremove']) {
    app.includes(act) ? ok('payment action ' + act) : fail('payment action ' + act + ' missing');
  }
  for (const id of ['pay-order','pay-cc','pay-cu']) {
    app.includes(id) ? ok('payment control ' + id) : fail('payment control ' + id + ' missing');
  }
  for (const ep of ['/api/ai','/api/ai/save','/api/ai/validate','/api/ai/select','/api/ai/test','/api/ai/tasks','/api/ai/clear','/api/ai/models','/api/ai/models/scan']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  for (const id of ['ai-url','ai-key','ai-model','ai-model-working','ai-temp','ai-prompt']) {
    app.includes(id) ? ok('AI control ' + id) : fail('AI control ' + id + ' missing');
  }
  for (const act of ['aisave','aivalidate','aiselect','aitest','aitasks','aiclear','aiscan','aiapplyworking']) {
    app.includes(act) ? ok('AI action ' + act) : fail('AI action ' + act + ' missing');
  }
  app.includes('type="password" id="ai-key"') ? ok('AI key field is masked') : fail('AI key field is not masked');
  // The Working list must be an INTERSECTION, not the raw scan. selectModel refuses
  // any id outside the validated catalogue, so a raw list would offer ids Apply
  // rejects - a control that looks live and fails.
  // MEASURED, not string-matched, and never vacuous. The old version matched my
  // exact formatting (a reformat would fail a working feature) and its timer check
  // sliced from indexOf === -1, which is EMPTY, so it passed when the action was
  // absent. Extract the shipped expression and RUN it against hostile data.
  {
    const t3 = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));
    const wx = /var workOpts=([^;]+);/.exec(app);
    t3('the working-option expression exists', !!wx);
    if (wx) {
      // GUARDED. new Function executes a regex-extracted span; a malformed
      // capture or a new free variable THROWS, and this try has NO catch, so
      // the gate died with a stack trace instead of naming what failed.
      // Compute inside, assert outside, and make every assertion non-throwing.
      let fn = null;
      let got = null;
      let emptyScan = null;
      let emptyCat = null;
      let ran = false;
      let fault = '';
      try {
        fn = new Function('ms', 'scWork', 'return ' + wx[1]);
        got = fn(['alpha', 'beta'], ['beta', 'ghost']);
        emptyScan = fn(['alpha'], []);
        emptyCat = fn([], ['beta']);
        ran = true;
      } catch (e) { fault = String(e && e.message || e); }
      t3('the shipped expression RUNS', ran, fault);
      t3('working options are a SUBSET of the catalogue', Array.isArray(got) && got.length === 1 && got[0] === 'beta', JSON.stringify(got));
      t3('an id outside the catalogue cannot reach Apply', Array.isArray(got) && !got.includes('ghost'));
      t3('an empty scan yields no working options', Array.isArray(emptyScan) && emptyScan.length === 0);
      t3('an empty catalogue yields no working options', Array.isArray(emptyCat) && emptyCat.length === 0);
    }
    t3('the working select exists', app.includes('id="ai-model-working"'));
    t3('the working select has its OWN Apply', app.includes('data-act="aiapplyworking"'));
    const ai = app.indexOf("a==='aiscan'");
    t3('the scan action exists BEFORE the timer window is measured', ai >= 0);
    if (ai >= 0) t3('the scan arms no timer', !/setInterval|setTimeout/.test(app.slice(ai, ai + 700)));
    t3('the panel names usable and probe-passing separately', app.includes('usable · ') && app.includes('pass the probe · '));
  }
  app.includes('/api/backup/run') ? ok('UI calls /api/backup/run') : fail('UI never calls /api/backup/run');
  app.includes('bk-key') ? fail('UI still renders the raw key in the DOM') : ok('UI never renders the raw key');
  app.includes('/api/backup/key/copy') ? ok('UI calls /api/backup/key/copy') : fail('UI never calls /api/backup/key/copy');
  app.includes('S.bk.fresh') ? fail('backup panel still holds a raw key in state') : ok('backup panel never holds a raw key');
  for (const act of ['bkrun','bkreplace']) {
    app.includes(act) ? ok('backup action ' + act) : fail('backup action ' + act + ' missing');
  }
  for (const ep of ['/api/backup/key','/api/backup/key/generate','/api/backup/key/confirm','/api/backup/key/clear']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  for (const act of ['bkgen','bkcopy','bkconfirm','bkclear','bkstatus']) {
    app.includes(act) ? ok('backup action ' + act) : fail('backup action ' + act + ' missing');
  }
  for (const ep of ['/api/intro/','/api/intro/preview','/api/intro/save']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  for (const id of ['iw-site','iw-name','iw-headline','iw-skills','iw-seeking']) {
    app.includes(id) ? ok('intro control ' + id) : fail('intro control ' + id + ' missing');
  }
  for (const act of ['iwload','iwpreview','iwsave']) {
    app.includes(act) ? ok('intro action ' + act) : fail('intro action ' + act + ' missing');
  }
  for (const ep of ['/api/media/','/api/media/upload','/api/media/delete','/api/media/avatar','/api/media/logo']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  for (const id of ['md-site','md-file','md-alt']) {
    app.includes(id) ? ok('media control ' + id) : fail('media control ' + id + ' missing');
  }
  for (const act of ['mdload','mdup','mdavatar','mdlogo','mddel']) {
    app.includes(act) ? ok('media action ' + act) : fail('media action ' + act + ' missing');
  }
  for (const ep of ['/api/inbox/','/api/inbox/triage','/api/inbox/delete']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  for (const id of ['ib-site','ib-kind','ib-triage']) {
    app.includes(id) ? ok('inbox control ' + id) : fail('inbox control ' + id + ' missing');
  }
  for (const act of ['ibload','ibtri','ibdel']) {
    app.includes(act) ? ok('inbox action ' + act) : fail('inbox action ' + act + ' missing');
  }
  app.includes("'content'") ? ok('content settings tab registered') : fail('content tab not registered');
  for (const ep of ['/api/content/','/api/content/write']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  for (const id of ['ct-site','ct-file','ct-text']) {
    app.includes(id) ? ok('editor control ' + id) : fail('editor control ' + id + ' missing');
  }
  for (const act of ['ctload','ctopen','ctsave','ctsavebuild']) {
    app.includes(act) ? ok('editor action ' + act) : fail('editor action ' + act + ' missing');
  }
  for (const ep of ['/api/gh/auth/status','/api/gh/auth/connect','/api/gh/auth/system','/api/gh/auth/disconnect','/api/github/secret/set','/api/gh/console','/api/supabase/advisors']) {
    app.includes(ep) ? ok('UI calls ' + ep) : fail('UI never calls ' + ep);
  }
  app.includes('ghc-tok') ? ok('PAT field present') : fail('PAT field missing');
  app.includes('sbadv') ? ok('advisor load action present') : fail('advisor action missing');
  app.includes('/api/config/test-db') ? fail('dead endpoint /api/config/test-db still referenced') : ok('no dead test-db endpoint');
  app.includes('/api/config/supabase') ? fail('dead endpoint /api/config/supabase still referenced') : ok('no dead config/supabase endpoint');
  app.includes('db_configured') ? fail('removed field db_configured still read') : ok('no removed db_configured field');
  app.includes('sb.account&&sb.account.configured') ? ok('checklist uses account state') : fail('checklist not re-pointed at account');
  app.includes('sb.schema_complete') ? ok('checklist uses schema_complete') : fail('checklist missing schema step');
  app.includes("a==='pboot'") ? ok('bootstrap action present') : fail('bootstrap action missing');
  app.includes('sb-tok') ? ok('account token field present') : fail('account token field missing');
  app.includes('db-ref') ? ok('per-site project selector present') : fail('per-site project selector missing');
  app.includes('newProjectModal') ? ok('create-project modal present') : fail('create-project modal missing');
  app.includes('free_limit') ? ok('free project cap surfaced') : fail('free project cap not surfaced');
  app.includes('AUTH.weakPassword') ? ok('warning gated on weakPassword') : fail('warning not gated on weakPassword');
  app.includes('recoveryAnswers') ? ok('atomic credentials+recovery payload') : fail('recovery not atomic');
  app.includes('f-sbin') ? fail('obsolete Supabase Auth sign-in form present') : ok('Supabase Auth sign-in removed');
  (app.includes('cdn.tailwindcss.com') || app.includes('unpkg.com')) ? fail('runtime CDN present') : ok('zero CDN');
} finally {
  try { rmSync(box, { recursive: true, force: true }); } catch {}
}

// The guide belongs to the STUDIO, not the published site - it was asserted in
// verify-template-fill with a literal `true`, which cannot fail and measured the
// wrong artifact. Here it is measured where it lives, and the nesting is checked:
// the first attempt closed .grid.g2 early and left a div open.
{
  const ui = readFileSync('packages/cli/studio-ui.mjs', 'utf8');
  const t2 = (l, c) => c ? ok(l) : fail(l);
  t2('the ratio guide is present', ui.includes('Ratio guide.'));
  t2('it states a ratio per purpose', /Post image 16:10/.test(ui) && /Avatar 1:1/.test(ui) && /Cover \/ background 16:9/.test(ui));
  t2('no unbalanced grid insert survives', !ui.includes('</div><div class="grid"><p class="note">'));
}

console.log('\n' + (bad === 0 ? 'UI OK' : 'UI BAD=' + bad));
process.exit(bad === 0 ? 0 : 1);
