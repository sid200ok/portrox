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
