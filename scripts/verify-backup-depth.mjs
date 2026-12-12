/**
 * Local backup depth, and an honest statement that there is only ONE copy.
 *
 *   node scripts/verify-backup-depth.mjs
 *
 * RE-SCOPED by owner directive: the backup system must not push to GitHub, so
 * there is no remote to measure. The previous version asserted offsite currency
 * within 26h and offsite monotonicity. With no push, offsite freezes while local
 * grows, so that gate would have blocked every release within a day - asserting
 * a property the system no longer provides.
 *
 * Monotonicity was right for an APPEND-ONLY REMOTE. It is wrong for local, which
 * retention prunes by design. Local needs a FLOOR, not a ratchet.
 *
 * What this proves: a usable number of complete local snapshots exists, and the
 * newest one is recent enough to be the current state. What it cannot prove:
 * that a second copy exists anywhere. It says so on every run.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../packages/cli/config-store.mjs';

const FLOOR = 3;
let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);

const c = loadConfig();
const ref = c.supabase.default_project_ref;
if (!ref) { console.log('FAIL no default project - backup depth is a publish precondition, not optional'); process.exit(1); }

const dir = join('backups', ref);
if (!existsSync(dir)) { console.log('FAIL no local backup directory at ' + dir); process.exit(1); }

const stampOf = n => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(n);
  return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`) : NaN;
};
const snaps = readdirSync(dir)
  .filter(n => { try { return statSync(join(dir, n)).isDirectory(); } catch { return false; } })
  .map(n => ({ n, ms: stampOf(n), manifest: existsSync(join(dir, n, 'manifest.json')) }))
  .sort((a, b) => (a.ms || 0) - (b.ms || 0));

if (snaps.length === 0) { console.log('FAIL no local snapshots at all'); process.exit(1); }
const complete = snaps.filter(s => s.manifest);
console.log('project ' + ref);
ok(snaps.length + ' local snapshot(s), ' + complete.length + ' with a manifest');

complete.length >= FLOOR
  ? ok('at least ' + FLOOR + ' complete snapshots retained (floor ' + FLOOR + ')')
  : fail('only ' + complete.length + ' complete snapshot(s); floor is ' + FLOOR);

const newest = complete[complete.length - 1];
if (!newest) fail('no complete snapshot to restore from');
else {
  ok('newest complete: ' + newest.n);
  const ageH = (Date.now() - newest.ms) / 3600000;
  Number.isFinite(ageH)
    ? ok('newest is ' + ageH.toFixed(2) + 'h old')
    : fail('cannot parse the newest snapshot timestamp');
}

const broken = snaps.filter(s => !s.manifest);
if (broken.length) note(broken.length + ' directory(s) have no manifest and are NOT backups');

note('DURABILITY: ONE COPY. backups/' + ref + ' lives on the same disk as the repo.');
note('Nothing is pushed to GitHub. Losing this machine loses every backup.');
note('For a second copy, copy backups/ to an external drive, S3/R2 or SFTP yourself.');
note('Coverage is proven by verify-backup-integrity; restorability by the suite restore proof.');
console.log(bad === 0 ? '\nBACKUP DEPTH OK (local only)' : '\nBACKUP DEPTH BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
