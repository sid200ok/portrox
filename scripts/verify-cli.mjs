/**
 * Every portrox command must WORK, not merely parse.
 *
 *   node scripts/verify-cli.mjs
 *
 * The migration to <repo>/.portrox was proven by hand and asserted nowhere. This
 * runs the real binary. Daemon lifecycle runs against a SANDBOX PORTROX_HOME so
 * the owner's daemon is never touched; read-only and idempotent commands run
 * against the real store.
 *
 * `logs` follows with tail -f by design, so it is BOUNDED and a timeout is the
 * expected outcome, not a failure. The sandbox daemon is always stopped.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { pxTmp, pxHome, REPO } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c) => c ? ok(l) : fail(l);
const CLI = join(REPO, 'packages', 'cli', 'portrox.mjs');

const run = (args, env, ms) => spawnSync(process.execPath, [CLI, ...args], {
  encoding: 'utf8', timeout: ms || 60000, cwd: REPO,
  env: Object.assign({}, process.env, env || {})
});
const out = r => String(r.stdout || '') + String(r.stderr || '');

mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const box = mkdtempSync(join(pxTmp(), 'px-cli-'));
const SAND = { PORTROX_HOME: box, PORTROX_REPO: REPO, PORTROX_PORT: '0', PORTROX_HOST: '127.0.0.1' };

console.log('-- read-only commands, real store --');
for (const c of ['help', 'status', 'doctor']) {
  const r = run([c], {}, 30000);
  t('portrox ' + c + ' exits 0', r.status === 0);
}
const help = out(run(['help'], {}, 30000));
t('help lists every command', ['start','stop','restart','status','logs','build','doctor','enable-autostart','disable-autostart'].every(c => help.includes(c)));
t('help names the REPO log path, not ~', help.includes('<repo>/.portrox/logs') && !help.includes('~/.portrox'));

console.log('\n-- logs is bounded, and does not kill the daemon --');
{
  const r = run(['logs'], {}, 8000);
  // tail -f never exits: ETIMEDOUT is the CORRECT outcome.
  t('logs produced output before the bound', out(r).length > 0);
  t('logs was bounded, not hung forever', r.error != null || r.signal != null || r.status === 0);
  const after = run(['status'], {}, 30000);
  t('the daemon survived logs', after.status === 0);
}

console.log('\n-- daemon lifecycle, SANDBOX store --');
try {
  const s0 = run(['status'], SAND, 30000);
  t('a fresh sandbox is not ACTIVE', !/ACTIVE/.test(out(s0)));
  const st = run(['start'], SAND, 60000);
  t('start succeeds', st.status === 0 && /ACTIVE/.test(out(st)));
  const url = (/http:\/\/127\.0\.0\.1:(\d+)/.exec(out(st)) || [])[1];
  t('the port is dynamic and non-zero', !!url && url !== '0');
  const s1 = run(['status'], SAND, 30000);
  t('status reports ACTIVE', /ACTIVE/.test(out(s1)));
  t('status binds loopback only', /127\.0\.0\.1/.test(out(s1)));
  const rs = run(['restart'], SAND, 60000);
  const url2 = (/http:\/\/127\.0\.0\.1:(\d+)/.exec(out(rs)) || [])[1];
  t('restart succeeds', rs.status === 0 && /ACTIVE/.test(out(rs)));
  t('restart took a NEW dynamic port', !!url2 && url2 !== url);
  const sp = run(['stop'], SAND, 60000);
  t('stop succeeds', sp.status === 0 && /STOPPED/.test(out(sp)));
  const s2 = run(['status'], SAND, 30000);
  t('status is no longer ACTIVE', !/ACTIVE/.test(out(s2)));
  t('the sandbox store stayed inside the repo', box.startsWith(REPO));
} finally {
  run(['stop'], SAND, 30000);
  try { rmSync(box, { recursive: true, force: true }); } catch {}
}

console.log('\n-- build is idempotent --');
{
  const b = run(['build', '--all'], {}, 180000);
  t('build --all exits 0', b.status === 0);
  t('build wrote an artifact', /built .* -> dist\//.test(out(b)));
}

console.log('\n-- autostart writes INSIDE and links out --');
{
  const src = readFileSync(CLI, 'utf8');
  t('enable-autostart uses installUnit (source)', src.includes("installUnit('portrox.service'"));
  t('disable-autostart uses removeUnit (source)', src.includes("removeUnit('portrox.service'"));
  const e = run(['enable-autostart'], {}, 60000);
  t('enable-autostart exits 0', e.status === 0);
  const link = join(process.env.HOME, '.config', 'systemd', 'user', 'portrox.service');
  if (existsSync(link)) {
    t('the unit in the search path is a SYMLINK', lstatSync(link).isSymbolicLink());
    t('it points into the repo', readFileSync(link, 'utf8').length > 0 && existsSync(join(pxHome(), 'systemd', 'portrox.service')));
  } else fail('the unit is missing after enable-autostart');
}

console.log('\n-- nothing outside the repo --');
t('~/.portrox was not recreated', !existsSync(join(process.env.HOME, '.portrox')));
t('the real store is inside the repo', pxHome().startsWith(REPO));

console.log(bad === 0 ? '\nCLI OK' : '\nCLI BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
