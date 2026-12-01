/**
 * Offsite backups must be CURRENT and must never go BACKWARDS.
 *
 *   node scripts/verify-backup-depth.mjs
 *
 * WHY: a release printed "created PRIVATE repo", then "cloned existing backup
 * repo (history preserved)", then "repo now has 1 commits" - down from 43. The
 * repo had been deleted and recreated. Historical restore points were destroyed
 * and nothing detected it.
 *
 * CORRECTION, mine: the first version failed whenever offsite held fewer bundles
 * than local. That is count PARITY - a proxy. Offsite never mirrored local (43
 * commits against ~95 snapshots). The properties that matter are:
 *
 *   1. CURRENCY    - offsite holds a bundle within 26h of the newest local
 *                    snapshot, so the current database is recoverable offsite.
 *   2. MONOTONICITY - offsite depth never decreases against the remembered ledger.
 *
 * The depth gap is reported as a NOTE. Losing history is worth knowing, but it
 * does not make the current state unrecoverable, and a gate must not conflate the
 * two. Bundle names use the seal clock, not the snapshot dir name, so timestamps
 * are compared with a tolerance rather than by string equality.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';

const HOME = process.env.PORTROX_HOME || join(homedir(), '.portrox');
const LEDGER = join(HOME, 'backup-depth.json');
const TOLERANCE_H = 26;
let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);

// 2026-12-01T03-08-33-897Z -> epoch ms
const stamp = s => {
  const m = /(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(String(s || ''));
  return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`) : NaN;
};

let owner = null, ref = null;
try {
  for (const id of readdirSync('sites')) {
    const p = join('sites', id, 'site.json');
    if (!existsSync(p)) continue;
    const c = JSON.parse(readFileSync(p, 'utf8'));
    if (c.pages && c.pages.repo && c.pages.repo.includes('/')) owner = c.pages.repo.split('/')[0];
    if (c.database && c.database.project_ref) ref = c.database.project_ref;
    if (owner && ref) break;
  }
} catch {}
if (!owner || !ref) { console.log('FAIL cannot determine owner/project from sites/*/site.json'); process.exit(1); }
const REPO = owner + '/portrox-backups';

console.log('-- local snapshots --');
const dir = join('backups', ref);
let local = 0, newestLocal = NaN;
if (!existsSync(dir)) fail('no local backup directory at ' + dir);
else {
  const names = readdirSync(dir).filter(n => { try { return statSync(join(dir, n)).isDirectory(); } catch { return false; } }).sort();
  local = names.length;
  if (local === 0) fail('local backup directory is EMPTY');
  else {
    newestLocal = stamp(names[names.length - 1]);
    ok(local + ' local snapshot(s), newest ' + names[names.length - 1]);
    if (!Number.isFinite(newestLocal)) fail('cannot parse the newest local snapshot timestamp');
  }
}

console.log('\n-- offsite currency --');
const files = spawnSync('gh', ['api', 'repos/' + REPO + '/contents', '--jq', '.[].name'], { encoding: 'utf8' });
let newestRemote = NaN;
if (files.status !== 0) {
  fail('cannot read ' + REPO + ' - deleted, renamed, or gh unauthenticated: ' + String(files.stderr || '').trim().slice(0, 160));
} else {
  const bundles = String(files.stdout).split('\n').map(x => x.trim()).filter(x => x.endsWith('.pxb')).sort();
  if (bundles.length === 0) fail('offsite HEAD contains NO .pxb bundle - nothing to restore from');
  else {
    newestRemote = stamp(bundles[bundles.length - 1]);
    ok('offsite HEAD holds ' + bundles.length + ' bundle(s), newest ' + bundles[bundles.length - 1]);
    if (!Number.isFinite(newestRemote)) fail('cannot parse the newest offsite bundle timestamp');
    else if (Number.isFinite(newestLocal)) {
      const lagH = (newestLocal - newestRemote) / 3600000;
      if (lagH > TOLERANCE_H) fail('OFFSITE IS STALE: newest bundle is ' + lagH.toFixed(1) + 'h behind the newest local snapshot (limit ' + TOLERANCE_H + 'h)');
      else ok('offsite is current with local (lag ' + lagH.toFixed(2) + 'h) - the current database IS recoverable offsite');
    }
  }
}

console.log('\n-- offsite depth never shrinks --');
const cnt = spawnSync('gh', ['api', 'repos/' + REPO + '/commits?per_page=100', '--jq', 'length'], { encoding: 'utf8' });
if (cnt.status !== 0) fail('cannot count offsite commits');
else {
  const remote = Number(String(cnt.stdout).trim());
  if (!Number.isFinite(remote)) fail('unreadable commit count: ' + String(cnt.stdout).trim());
  else {
    ok(REPO + ' history: ' + remote + ' commit(s)' + (remote === 100 ? ' (probe caps at 100)' : ''));
    let prev = null;
    try { prev = JSON.parse(readFileSync(LEDGER, 'utf8')); } catch {}
    if (!prev || typeof prev.remote !== 'number') note('no remembered depth - recording ' + remote + ' as the baseline');
    else if (remote < prev.remote) {
      fail('OFFSITE HISTORY WENT BACKWARDS: ' + prev.remote + ' -> ' + remote + '. ' + (prev.remote - remote) + ' restore point(s) destroyed.');
      note('do NOT delete or force-push ' + REPO + '. Local snapshots are the only deep history.');
    } else ok('depth did not decrease (was ' + prev.remote + ', now ' + remote + ')');
    if (local > remote) note('depth gap: ' + local + ' local vs ' + remote + ' offsite. Advisory - offsite never mirrored every release.');
    if (!prev || remote >= prev.remote) {
      try { writeFileSync(LEDGER, JSON.stringify({ repo: REPO, remote, local, at: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 }); }
      catch (e) { note('could not record depth: ' + e.message); }
    }
  }
}

note('this gate proves CURRENCY and DEPTH, not decryptability - restore is proven by the suite restore proof.');
note('the offsite key lives in the Studio key store AND your password manager; without it every bundle is unreadable.');
console.log(bad === 0 ? '\nBACKUP DEPTH OK' : '\nBACKUP DEPTH BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
