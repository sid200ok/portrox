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
console.log('-- coverage and capability --');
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

console.log('\n-- the off-machine signal exists --');
const w = spawnSync('gh', ['api', 'repos/sid200ok/sid200ok.github.io/contents/.github/workflows/supabase-keepalive.yml', '--jq', '.content'], { encoding: 'utf8' });
if (w.status !== 0) fail('cannot read the site workflow: ' + String(w.stderr || '').slice(0, 120));
else {
  const y = Buffer.from(w.stdout, 'base64').toString('utf8');
  t('the site workflow is DAILY, not twice weekly', /cron:\s*'0 3 \* \* \*'/.test(y));
  t('it pings a bootstrap table, not tenant data', y.includes('system_pages'));
}
console.log(bad === 0 ? '\nKEEPALIVE GATE OK' : '\nKEEPALIVE GATE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
