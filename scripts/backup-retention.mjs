/**
 * Prune local backup snapshots on a schedule, never by accident.
 *
 *   node scripts/backup-retention.mjs                 # PLAN ONLY, deletes nothing
 *   node scripts/backup-retention.mjs --apply --confirm <project_ref>
 *
 * WHY: every release adds a snapshot. 101 local dirs against 6 offsite bundles,
 * growing without bound. Offsite never mirrored every release and does not need
 * to; local does not need every release either.
 *
 * KEEP RULES, in order:
 *   1. the newest snapshot, always - it is what offsite ships
 *   2. the newest snapshot per calendar day for the last 14 days
 *   3. the newest snapshot per ISO week beyond that
 *   4. any snapshot with no manifest is NOT a backup and is always prunable
 *
 * SAFETY: dry-run is the default. --apply requires --confirm equal to the project
 * ref, matching the convention used for every other destructive action here.
 * Nothing offsite is touched. Nothing outside backups/<ref> is touched.
 */
import { readdirSync, existsSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../packages/cli/config-store.mjs';

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const ci = argv.indexOf('--confirm');
const CONFIRM = ci > -1 ? argv[ci + 1] : '';
const c = loadConfig();
const ref = c.supabase.default_project_ref;
if (!ref) { console.log('FAIL no default project ref'); process.exit(1); }

const dir = join('backups', ref);
if (!existsSync(dir)) { console.log('FAIL no local backup directory at ' + dir); process.exit(1); }

const stampOf = n => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(n);
  return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`) : NaN;
};
const isoWeek = ms => {
  const d = new Date(ms);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((t - y0) / 86400000 + 1) / 7);
  return t.getUTCFullYear() + '-W' + String(wk).padStart(2, '0');
};
const bytesOf = p => {
  let n = 0;
  for (const f of readdirSync(p)) { try { const st = statSync(join(p, f)); if (st.isFile()) n += st.size; } catch {} }
  return n;
};

const all = readdirSync(dir).filter(n => { try { return statSync(join(dir, n)).isDirectory(); } catch { return false; } })
  .map(n => ({ n, ms: stampOf(n), manifest: existsSync(join(dir, n, 'manifest.json')), bytes: bytesOf(join(dir, n)) }))
  .sort((a, b) => (a.ms || 0) - (b.ms || 0));
if (all.length === 0) { console.log('FAIL no snapshots at all'); process.exit(1); }

const newest = all[all.length - 1];
const cutoff = Date.now() - 14 * 86400000;
const keep = new Set([newest.n]);
const byDay = new Map(), byWeek = new Map();
for (const s of all) {
  if (!s.manifest || !Number.isFinite(s.ms)) continue;
  const bucket = s.ms >= cutoff ? byDay : byWeek;
  const key = s.ms >= cutoff ? new Date(s.ms).toISOString().slice(0, 10) : isoWeek(s.ms);
  bucket.set(key, s.n);
}
for (const n of byDay.values()) keep.add(n);
for (const n of byWeek.values()) keep.add(n);

const prune = all.filter(s => !keep.has(s.n));
const freed = prune.reduce((a, s) => a + s.bytes, 0);
console.log('project ' + ref);
console.log('snapshots: ' + all.length + ' | keep ' + keep.size + ' | prune ' + prune.length);
console.log('newest (always kept): ' + newest.n + (newest.manifest ? '' : '  [NO MANIFEST]'));
console.log('reclaimable: ' + (freed / 1048576).toFixed(2) + ' MB');
const broken = all.filter(s => !s.manifest);
if (broken.length) console.log('NOTE ' + broken.length + ' snapshot(s) have no manifest and are not backups');
for (const s of prune.slice(0, 12)) console.log('  would prune ' + s.n + (s.manifest ? '' : '  [no manifest]'));
if (prune.length > 12) console.log('  ... and ' + (prune.length - 12) + ' more');

if (!APPLY) {
  console.log('\nPLAN ONLY - nothing deleted. To apply:');
  console.log('  node scripts/backup-retention.mjs --apply --confirm ' + ref);
  process.exit(0);
}
if (CONFIRM !== ref) { console.log('\nFAIL --apply requires --confirm ' + ref); process.exit(1); }
let removed = 0;
for (const s of prune) {
  try { rmSync(join(dir, s.n), { recursive: true, force: true }); removed++; }
  catch (e) { console.log('FAIL could not remove ' + s.n + ': ' + e.message); }
}
console.log('\nremoved ' + removed + ' of ' + prune.length + ' | kept ' + keep.size);
console.log(removed === prune.length ? 'RETENTION OK' : 'RETENTION PARTIAL');
process.exit(removed === prune.length ? 0 : 1);
