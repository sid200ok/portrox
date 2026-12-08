/**
 * Keep the second copy in step with a source that grows every release.
 *
 *   node scripts/sync-second-copy.mjs --path <dir> [--cloud-synced]
 *
 * WHY: backups/ gains a snapshot on EVERY release. A copy made before a release
 * is stale the moment the release finishes, so a one-time cp followed by a
 * verifier fails forever. The box was ticked twice against a failing measurement
 * because there was no way to keep the two in step. That is a design gap, not an
 * operator error.
 *
 * This copies only what is missing or differs, never deletes anything at the
 * target, and then RUNS the verifier. It exits with the verifier's status, so
 * "synced" can never mean "copied but unchecked".
 *
 * Run it AFTER a release, then attest. Attestation before a passing verify is
 * the thing that went wrong.
 */
import { existsSync, readdirSync, readFileSync, statSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const pi = process.argv.indexOf('--path');
const die = m => { console.log('FAIL ' + m); process.exit(1); };
if (pi < 0 || !process.argv[pi + 1]) die('usage: sync-second-copy.mjs --path <dir> [--cloud-synced]');
const SRC = resolve('backups');
const DST = resolve(process.argv[pi + 1]);
if (!existsSync(SRC)) die('no local backups/');
if (realpathUnder(DST)) die('the target is inside the repo');
function realpathUnder(p) { return resolve(p).startsWith(resolve('.')); }

const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const walk = (base, rel = '') => {
  const out = [];
  for (const n of readdirSync(join(base, rel))) {
    const r = rel ? rel + '/' + n : n;
    if (statSync(join(base, r)).isDirectory()) out.push(...walk(base, r));
    else out.push(r);
  }
  return out;
};

mkdirSync(DST, { recursive: true });
const files = walk(SRC);
let copied = 0, same = 0, bytes = 0;
for (const rel of files) {
  const s = join(SRC, rel), t = join(DST, rel);
  const need = !existsSync(t) || statSync(t).size !== statSync(s).size || sha(s) !== sha(t);
  if (!need) { same++; continue; }
  mkdirSync(dirname(t), { recursive: true });
  copyFileSync(s, t);
  copied++; bytes += statSync(s).size;
}
console.log('source files: ' + files.length + '   already identical: ' + same + '   copied: ' + copied + '   ' + (bytes / 1048576).toFixed(2) + ' MB');
console.log('nothing at the target was deleted');

console.log('\n-- verifying, because "copied" is not "verified" --');
const args = ['scripts/verify-second-copy.mjs', '--path', DST];
if (process.argv.includes('--cloud-synced')) args.push('--cloud-synced');
const v = spawnSync(process.execPath, args, { stdio: 'inherit' });
if (v.status !== 0) {
  console.log('\nSYNC DID NOT VERIFY. Do not attest.');
  process.exit(v.status || 1);
}
console.log('\nSynced AND verified. Now, and only now:');
console.log('  node scripts/accept.mjs --section 1 --i-did-it');
console.log('\nNOTE: the next release adds a snapshot. Run this again after it.');
process.exit(0);
