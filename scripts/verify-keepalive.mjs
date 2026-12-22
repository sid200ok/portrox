/**
 * The keepalive must cover every bound project, be able to UNPAUSE, fail loudly,
 * and actually be scheduled. Shipping it and asserting nothing is the pattern
 * that let nine gates skip-as-pass.
 *
 *   node scripts/verify-keepalive.mjs
 *
 * The local timer only fires while WSL is running. The site workflow is the only
 * signal that runs when the machine is off. This gate checks BOTH exist.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c) => c ? ok(l) : fail(l);

const src = readFileSync('scripts/keepalive.mjs', 'utf8');
// TEXT PRESENCE CANNOT SEE A SYNTAX ERROR. This gate passed while keepalive.mjs
// had an unterminated string and could not execute - so the daily timer would
// have thrown every night while the gate said OK. Parse it, then prove --help-ish
// execution reaches the coverage line. A grep is not a run.
console.log('-- it must actually execute --');
{
  const chk = spawnSync(process.execPath, ['--check', 'scripts/keepalive.mjs'], { encoding: 'utf8' });
  t('keepalive.mjs parses', chk.status === 0);
  if (chk.status !== 0) console.log(String(chk.stderr || '').split('\n').slice(0, 4).join('\n'));
  const run = spawnSync(process.execPath, ['scripts/keepalive.mjs'], { encoding: 'utf8', timeout: 180000 });
  t('it runs and reports coverage', run.status === 0 && /projects covered:/.test(String(run.stdout || '')));
  t('it ends with a verdict, not a crash', /KEEPALIVE (OK|BAD=)/.test(String(run.stdout || '')));
  if (run.status !== 0) console.log(String(run.stdout || '') + String(run.stderr || '').split('\n').slice(0, 4).join('\n'));
}
console.log('\n-- coverage and capability --');
t('covers the config default project', src.includes('cfg.supabase.default_project_ref'));
t('covers every config project', src.includes('cfg.supabase.projects'));
t('covers every site binding', src.includes("s.database && s.database.project_ref"));
t('can UNPAUSE, not just ping', src.includes('M.restoreProject('));
t('waits for health after a restore', src.includes('M.waitHealthy('));
t('pings REST so the activity is real', src.includes('/rest/v1/system_pages'));
t('an unreachable project is a failure', /bad\+\+/.test(src) && src.includes('process.exit(bad === 0 ? 0 : 1)'));
t('no credential precondition exits zero', !/exit\(0\)/.test(src.split('let bad')[1] || ''));

console.log('\n-- it is actually scheduled --');
const en = spawnSync('systemctl', ['--user', 'is-enabled', 'portrox-keepalive.timer'], { encoding: 'utf8' });
const state = String(en.stdout || en.stderr || '').trim();
t('the daily timer is enabled (' + state + ')', en.status === 0 && state === 'enabled');
const unit = join(process.env.HOME || '', '.config', 'systemd', 'user', 'portrox-keepalive.timer');
if (existsSync(unit)) {
  const u = readFileSync(unit, 'utf8');
  t('the timer is daily', /OnCalendar=daily/.test(u));
  t('it catches up after downtime', /Persistent=true/.test(u));
} else fail('the timer unit is missing: ' + unit);

console.log('\n-- the off-machine signal exists for EVERY bound site --');
// The first version hardcoded one repo while keepalive.mjs covers every binding.
// A second site with no workflow would have passed this gate. That is the same
// covers-one-claims-all error the script was written to fix, reintroduced in the
// check that verifies it. Derive the repos from the bindings.
const repos = new Set();
if (existsSync('sites')) {
  for (const id of readdirSync('sites')) {
    const f = join('sites', id, 'site.json');
    if (!existsSync(f)) continue;
    try {
      const sj = JSON.parse(readFileSync(f, 'utf8'));
      const r = sj.pages && sj.pages.repo;
      if (r) repos.add(String(r));
    } catch (e) { fail(id + ': site.json unreadable - ' + e.message); }
  }
}
if (!repos.size) fail('no bound site repo found - cannot claim an off-machine signal exists');
console.log('site repos: ' + [...repos].join(', '));
for (const repo of repos) {
  const w = spawnSync('gh', ['api', 'repos/' + repo + '/contents/.github/workflows/supabase-keepalive.yml', '--jq', '.content'], { encoding: 'utf8' });
  if (w.status !== 0) { fail(repo + ': no keepalive workflow, or unreadable - ' + String(w.stderr || '').trim().slice(0, 100)); continue; }
  const y = Buffer.from(w.stdout, 'base64').toString('utf8');
  t(repo + ': daily, not twice weekly', /cron:\s*'0 3 \* \* \*'/.test(y));
  t(repo + ': pings a bootstrap table, not tenant data', y.includes('system_pages'));
}
console.log(bad === 0 ? '\nKEEPALIVE GATE OK' : '\nKEEPALIVE GATE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
