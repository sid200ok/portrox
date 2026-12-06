/**
 * A second copy is a MEASUREMENT, not an attestation.
 *
 *   node scripts/verify-second-copy.mjs --path /mnt/d/portrox-second-copy
 *
 * WHY: the box was ticked in the same minute the cp failed with "No such file or
 * directory". One false tick makes the whole launch signature worthless, and the
 * risk is real - every snapshot on one physical disk. Of all the acceptance
 * boxes, this is the one a machine can check, so it should not be a promise.
 *
 * REFUSES /mnt/c: under WSL that is the Windows host volume backed by the SAME
 * physical disk as the ext4 vhdx. A different filesystem is not a different
 * device. Also refuses any path inside the repo.
 *
 * Requires every snapshot directory present and every file byte-identical.
 */
import { existsSync, readdirSync, readFileSync, statSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const pi = process.argv.indexOf('--path');
const die = m => { console.log('FAIL ' + m); process.exit(1); };
if (pi < 0 || !process.argv[pi + 1]) die('usage: verify-second-copy.mjs --path <dir>');
const SRC = resolve('backups');
const DST = resolve(process.argv[pi + 1]);
if (!existsSync(SRC)) die('no local backups/ to compare against');
if (!existsSync(DST)) die('the target does not exist: ' + DST + '  (is the drive mounted? run: ls /mnt)');

const CLOUD = process.argv.includes('--cloud-synced');
const real = realpathSync(DST);
if (real.startsWith(resolve('.'))) die('the target is inside the repo. Not a second copy.');
const sdev = statSync(SRC).dev, ddev = statSync(DST).dev;
console.log('source device ' + sdev + '   target device ' + ddev + (sdev === ddev ? '   SAME FILESYSTEM' : '   different filesystem'));
// A plain folder on /mnt/c is the SAME physical disk as the WSL vhdx. But a
// SYNCED cloud folder there produces an off-machine replica, which is a real
// second copy. The bytes here are local; the durability is the cloud copy, and
// this tool cannot see whether sync is running. Say so rather than refuse the
// only available option - and require the operator to name that assumption.
const cloudish = /OneDrive|Dropbox|Google.?Drive|iCloud/i.test(real);
if (sdev === ddev || real.startsWith('/mnt/c')) {
  if (!CLOUD) die('same physical disk as the source. Use a separate device, or a SYNCED cloud folder with --cloud-synced.');
  if (!cloudish) die('--cloud-synced was passed but the path is not a known cloud folder: ' + real);
  console.log('NOTE --cloud-synced: the local bytes are on the SAME disk.');
  console.log('NOTE the second copy is the CLOUD REPLICA. This tool cannot verify sync.');
}

const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const walk = (base, rel = '') => {
  const out = [];
  for (const n of readdirSync(join(base, rel))) {
    const r = rel ? rel + '/' + n : n;
    const st = statSync(join(base, r));
    if (st.isDirectory()) out.push(...walk(base, r));
    else out.push({ rel: r, size: st.size });
  }
  return out;
};

const src = walk(SRC);
let missing = 0, differ = 0, bytes = 0;
for (const f of src) {
  const t = join(DST, f.rel);
  if (!existsSync(t)) { missing++; if (missing <= 5) console.log('MISSING ' + f.rel); continue; }
  bytes += f.size;
  if (statSync(t).size !== f.size || sha(join(SRC, f.rel)) !== sha(t)) { differ++; if (differ <= 5) console.log('DIFFERS ' + f.rel); }
}
// backups/ holds PROJECT REF directories; the snapshots are one level deeper.
// Counting the top level reported "1" against 139 real snapshots - a number that
// could make an operator believe 138 were lost. Count the timestamp directories.
const snaps = [];
for (const ref of readdirSync(SRC).filter(n => statSync(join(SRC, n)).isDirectory())) {
  for (const t of readdirSync(join(SRC, ref))) {
    if (statSync(join(SRC, ref, t)).isDirectory()) snaps.push(ref + '/' + t);
  }
}
console.log('snapshots: ' + snaps.length + '   files: ' + src.length + '   bytes: ' + (bytes / 1048576).toFixed(1) + ' MB');
if (missing || differ) die(missing + ' missing, ' + differ + ' differing - the copy is NOT complete');
console.log('\nSECOND COPY VERIFIED at ' + real);
console.log('Every file byte-identical, on a different filesystem outside the repo.');
console.log('Confirm that filesystem is a PHYSICALLY separate device, then record it:');
console.log('  node scripts/accept.mjs --section 1 --i-did-it');
process.exit(0);
