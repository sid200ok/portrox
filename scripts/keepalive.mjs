/**
 * Keep every bound Supabase project ACTIVE. Owned by Portrox, not by a hand-made
 * workflow in one site repo.
 *
 *   node scripts/keepalive.mjs                 # check, unpause if needed, ping
 *   node scripts/keepalive.mjs --install-timer # daily systemd user timer
 *   node scripts/keepalive.mjs --remove-timer
 *
 * WHY: a free project pauses after 7 days of inactivity. The site workflow only
 * PINGED, and when the project was already paused its hostname stopped resolving
 * (curl 6), so it reported a failure it could not fix. It also covered one project
 * and ran twice a week with GitHub delaying runs by up to a day.
 *
 * This covers EVERY project in the config plus every site binding, RESTORES an
 * inactive project via the Management API, waits for health, then pings REST so
 * the activity is real. The management PAT stays in ~/.portrox at 0600 - it is
 * NOT copied into a site repo's Actions secrets.
 *
 * A failure here is a FAILURE, not a skip: an unreachable project is the exact
 * condition this exists to prevent.
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import * as C from '../packages/cli/config-store.mjs';
import * as M from '../packages/cli/supabase-mgmt.mjs';

const argv = process.argv.slice(2);
const UNIT = 'portrox-keepalive';
const dir = join(homedir(), '.config', 'systemd', 'user');

function installTimer() {
  const node = process.execPath;
  const script = join(process.cwd(), 'scripts', 'keepalive.mjs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, UNIT + '.service'),
    '[Unit]\nDescription=Portrox Supabase keepalive (unpause + activity ping)\n\n[Service]\nType=oneshot\nWorkingDirectory=' + process.cwd() + '\nExecStart=' + node + ' ' + script + '\n');
  writeFileSync(join(dir, UNIT + '.timer'),
    '[Unit]\nDescription=Daily Portrox Supabase keepalive\n\n[Timer]\nOnCalendar=daily\nPersistent=true\nRandomizedDelaySec=1800\n\n[Install]\nWantedBy=timers.target\n');
  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'inherit' });
  const r = spawnSync('systemctl', ['--user', 'enable', '--now', UNIT + '.timer'], { stdio: 'inherit' });
  if (r.status !== 0) { console.log('FAIL could not enable the timer - is systemd --user reachable?'); process.exit(1); }
  console.log('OK   daily timer installed: ' + UNIT + '.timer');
  spawnSync('systemctl', ['--user', 'list-timers', UNIT + '.timer'], { stdio: 'inherit' });
  process.exit(0);
}
function removeTimer() {
  spawnSync('systemctl', ['--user', 'disable', '--now', UNIT + '.timer'], { stdio: 'ignore' });
  for (const s of ['.service', '.timer']) { try { unlinkSync(join(dir, UNIT + s)); } catch {} }
  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
  console.log('OK   timer removed'); process.exit(0);
}
// The workflow Portrox VERIFIES must also be one Portrox can CREATE. A second
// site would otherwise fail the gate with no way to fix it from here. Idempotent:
// a workflow already daily and pinging a bootstrap table is left alone.
const WF_PATH = '.github/workflows/supabase-keepalive.yml';
const WF = [
  'name: supabase-keepalive',
  '# Provisioned by Portrox (scripts/keepalive.mjs --install-workflow).',
  '# A free Supabase project pauses after 7 days of inactivity. Any REST query',
  '# counts as activity. system_pages is anon-readable by policy, part of the',
  '# bootstrap schema so it exists in EVERY project, and holds no tenant data.',
  '# This is the ONLY signal that runs when the author machine is off. The',
  '# Portrox-local keepalive can UNPAUSE but only fires while WSL is running.',
  '# GitHub disables scheduled workflows after 60 days of repo inactivity; any',
  '# push re-enables them.',
  'on:',
  "  schedule: [{ cron: '0 3 * * *' }]",
  '  workflow_dispatch:',
  'permissions: {}',
  'jobs:',
  '  ping:',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 5',
  '    steps:',
  '      - name: Ping Supabase REST',
  '        env:',
  '          URL: ${{ secrets.SUPABASE_URL }}',
  '          KEY: ${{ secrets.SUPABASE_ANON_KEY }}',
  '        run: |',
  '          set -euo pipefail',
  '          [ -n "$URL" ] && [ -n "$KEY" ] || { echo "::error::missing SUPABASE_URL / SUPABASE_ANON_KEY"; exit 1; }',
'          code="$(curl -sS -o /tmp/ka.json -w "%{http_code}" -H "apikey: $KEY" -H "Authorization: Bearer $KEY" "$URL/rest/v1/system_pages?select=slug&limit=1")"',
  '          echo "HTTP $code"; head -c 200 /tmp/ka.json; echo',
  '          [ "$code" = "200" ] || { echo "::error::keepalive failed ($code)"; exit 1; }',
  ''
].join('\n');

function ghJson(args, input) {
  const r = spawnSync('gh', args, { encoding: 'utf8', input });
  return { ok: r.status === 0, out: String(r.stdout || ''), err: String(r.stderr || '') };
}
async function installWorkflow() {
  let n = 0, bad = 0;
  if (!existsSync('sites')) { console.log('FAIL no sites/'); process.exit(1); }
  for (const id of readdirSync('sites')) {
    const f = join('sites', id, 'site.json');
    if (!existsSync(f)) continue;
    const sj = JSON.parse(readFileSync(f, 'utf8'));
    const repo = sj.pages && sj.pages.repo;
    const ref = sj.database && sj.database.project_ref;
    if (!repo || !ref) { console.log('FAIL ' + id + ': needs pages.repo and database.project_ref'); bad++; continue; }
    console.log('\n-- ' + id + ' -> ' + repo + ' (' + ref + ') --');
    const pub = C.publicSupabaseFor(ref);
    const key = pub.anon_key || pub.publishable_key;
    if (!pub.url || !key) { console.log('FAIL no publishable key for ' + ref); bad++; continue; }
    // Secrets via STDIN, never argv: a key in process args is visible to ps.
    for (const [name, val] of [['SUPABASE_URL', pub.url], ['SUPABASE_ANON_KEY', key]]) {
      const r = ghJson(['secret', 'set', name, '-R', repo], val);
      r.ok ? console.log('OK   secret ' + name + ' set (value never printed)') : (console.log('FAIL secret ' + name + ': ' + r.err.trim().slice(0, 120)), bad++);
    }
    const cur = ghJson(['api', 'repos/' + repo + '/contents/' + WF_PATH, '--jq', '.content']);
    const sha = ghJson(['api', 'repos/' + repo + '/contents/' + WF_PATH, '--jq', '.sha']).out.trim();
    if (cur.ok) {
      const y = Buffer.from(cur.out, 'base64').toString('utf8');
      if (/cron:\s*'0 3 \* \* \*'/.test(y) && y.includes('system_pages')) { console.log('OK   workflow already daily and correct'); n++; continue; }
    }
    const args = ['api', '--method', 'PUT', 'repos/' + repo + '/contents/' + WF_PATH,
      '-f', 'message=ci(keepalive): provisioned by Portrox - daily activity ping',
      '-f', 'content=' + Buffer.from(WF, 'utf8').toString('base64'), '-f', 'branch=main'];
    if (cur.ok && sha) args.push('-f', 'sha=' + sha);
    const w = ghJson(args);
    if (!w.ok) { console.log('FAIL write: ' + w.err.trim().slice(0, 160)); bad++; continue; }
    // VERIFY by reading back. A write that returned 200 is not proof of content.
    const back = ghJson(['api', 'repos/' + repo + '/contents/' + WF_PATH, '--jq', '.content']);
    const y2 = back.ok ? Buffer.from(back.out, 'base64').toString('utf8') : '';
    if (/cron:\s*'0 3 \* \* \*'/.test(y2) && y2.includes('system_pages')) { console.log('OK   provisioned and verified daily'); n++; }
    else { console.log('FAIL read-back did not confirm a daily ping'); bad++; }
  }
  console.log('\n' + (bad === 0 ? 'WORKFLOWS OK (' + n + ' site(s))' : 'WORKFLOWS BAD=' + bad));
  process.exit(bad === 0 ? 0 : 1);
}
if (argv.includes('--install-workflow')) { await installWorkflow(); }
if (argv.includes('--install-timer')) installTimer();
if (argv.includes('--remove-timer')) removeTimer();

const cfg = C.loadConfig();
const T = () => C.accessToken();
const refs = new Set();
if (cfg.supabase && cfg.supabase.default_project_ref) refs.add(cfg.supabase.default_project_ref);
for (const k of Object.keys((cfg.supabase && cfg.supabase.projects) || {})) refs.add(k);
if (existsSync('sites')) {
  for (const id of readdirSync('sites')) {
    const p = join('sites', id, 'site.json');
    if (!existsSync(p)) continue;
    try {
      const s = JSON.parse(readFileSync(p, 'utf8'));
      const r = s.database && s.database.project_ref;
      if (r) refs.add(r);
    } catch {}
  }
}
if (!refs.size) { console.log('FAIL no bound project found - bind one in the Studio first'); process.exit(1); }
if (!T()) { console.log('FAIL no Supabase access token - Studio -> Settings -> Supabase account'); process.exit(1); }

let bad = 0;
console.log('projects covered: ' + [...refs].join(', '));
for (const ref of refs) {
  process.stdout.write('\n-- ' + ref + ' --\n');
  try {
    const p = await M.getProject(T(), ref);
    const status = String(p && p.status || 'UNKNOWN');
    console.log('status: ' + status);
    if (status !== 'ACTIVE_HEALTHY' && status !== 'ACTIVE') {
      console.log('inactive - requesting restore');
      await M.restoreProject(T(), ref);
      await M.waitHealthy(T(), ref, { timeoutMs: 240000, intervalMs: 6000, onTick: s => process.stdout.write('  ' + s + '\n') });
      console.log('OK   restored');
    }
    const pub = C.publicSupabaseFor(ref);
    const key = pub.anon_key || pub.publishable_key;
    if (!pub.url || !key) { console.log('FAIL no publishable key for ' + ref); bad++; continue; }
    const r = await fetch(pub.url + '/rest/v1/system_pages?select=slug&limit=1', {
      headers: { apikey: key, Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(20000)
    });
    const body = (await r.text()).slice(0, 120);
    if (r.status === 200) console.log('OK   activity ping HTTP 200 ' + body);
    else { console.log('FAIL activity ping HTTP ' + r.status + ' ' + body); bad++; }
  } catch (e) {
    console.log('FAIL ' + ref + ': ' + e.message); bad++;
  }
}
console.log(bad === 0 ? '\nKEEPALIVE OK (' + refs.size + ' project(s))' : '\nKEEPALIVE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
