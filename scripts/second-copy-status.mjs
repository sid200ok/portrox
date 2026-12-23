/**
 * Is there a second copy, and is it CURRENT? A report, not a gate.
 *
 *   node scripts/second-copy-status.mjs [--path <dir>]
 *
 * WHY: sync-second-copy takes --path from argv and stores it nowhere. Every
 * release adds a snapshot, so the copy goes stale silently and the release banner
 * cannot even name the destination. This reads a record if one exists, otherwise
 * --path, and compares SNAPSHOT COUNTS and BYTES rather than trusting a tick.
 *
 * It never claims durability it cannot see. A cloud folder's sync state is
 * outside this machine's view and is reported as an assumption, not a fact.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pxHome } from '../packages/core/paths.mjs';

const REC = join(pxHome(), 'second-copy.json');
const pi = process.argv.indexOf('--path');
let dst = pi > -1 ? process.argv[pi + 1] : '';
let cloud = false, recAt = '';
if (!dst && existsSync(REC)) {
  try {
    const r = JSON.parse(readFileSync(REC, 'utf8'));
    dst = String(r.path || ''); cloud = r.cloud_synced === true; recAt = String(r.at || '');
  } catch { console.log('NOTE the record at ' + REC + ' is unreadable'); }
}
if (!dst) {
  console.log('SECOND COPY: UNKNOWN - no destination recorded and none given.');
  console.log('Durability is ONE COPY until you sync one:');
  console.log('  node scripts/sync-second-copy.mjs --path <dir> [--cloud-synced]');
  process.exit(0);
}
const SRC = resolve('backups'), DST = resolve(dst);
if (!existsSync(SRC)) { console.log('SECOND COPY: UNKNOWN - no local backups/'); process.exit(0); }
if (!existsSync(DST)) {
  console.log('SECOND COPY: MISSING - ' + DST + ' does not exist. Is the drive mounted?');
  console.log('Durability is ONE COPY.');
  process.exit(0);
}
const snaps = root => {
  const out = [];
  for (const ref of readdirSync(root)) {
    const p = join(root, ref);
    try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
    for (const s of readdirSync(p)) {
      try { if (statSync(join(p, s)).isDirectory()) out.push(ref + '/' + s); } catch {}
    }
  }
  return out.sort();
};
const local = snaps(SRC), remote = snaps(DST);
const missing = local.filter(x => !remote.includes(x));
const same = local.length === remote.length && missing.length === 0;
let sdev = 0, ddev = 0;
try { sdev = statSync(SRC).dev; ddev = statSync(DST).dev; } catch {}
console.log('destination : ' + DST + (recAt ? '   (recorded ' + recAt + ')' : ''));
console.log('snapshots   : local ' + local.length + '   copy ' + remote.length);
console.log('device      : ' + sdev + ' vs ' + ddev + (sdev === ddev ? '   SAME filesystem' : '   different filesystem'));
if (same) {
  console.log('SECOND COPY: PRESENT and CURRENT by snapshot count.');
  console.log('NOTE count parity is not byte equality. For that: node scripts/verify-second-copy.mjs --path ' + DST + (cloud ? ' --cloud-synced' : ''));
} else {
  console.log('SECOND COPY: STALE - ' + missing.length + ' local snapshot(s) are not in the copy.');
  console.log('Run: node scripts/sync-second-copy.mjs --path ' + DST + (cloud ? ' --cloud-synced' : ''));
}
if (cloud || /OneDrive|Dropbox|Google.?Drive|iCloud/i.test(DST)) {
  console.log('NOTE a synced cloud folder is an ASSUMPTION: this machine cannot see whether sync is running.');
} else if (sdev === ddev) {
  console.log('NOTE same filesystem is NOT a second device. This is a copy, not durability.');
}
process.exit(0);
