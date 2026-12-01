/**
 * A snapshot must cover EVERY public table, or it is not a backup.
 *
 *   node scripts/verify-backup-integrity.mjs
 *
 * WHY: backup-db caught a per-table query failure, printed FAIL, set bad=1 - and
 * still wrote the directory and its manifest. That partial snapshot became the
 * NEWEST local one, which is exactly what backup-offsite picks. It would have
 * been encrypted, pushed, and called "current" by the depth gate. The restore
 * proof iterates the manifest, so it would restore 13 tables and report OK,
 * never noticing the 14th was missing.
 *
 * The expected table list comes from pg_tables, not from a hardcoded list and
 * not from the manifest itself - a manifest cannot be its own authority.
 *
 * Only the NEWEST snapshot is a FAIL target, because that is what offsite ships.
 * Older incomplete snapshots are reported as advisory.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, accessToken } from '../packages/cli/config-store.mjs';
import * as M from '../packages/cli/supabase-mgmt.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);

const c = loadConfig();
const ref = c.supabase.default_project_ref;
if (!ref || !c.supabase.access_token) { console.log('NOTE no project/token - skipping'); process.exit(0); }

const dir = join('backups', ref);
if (!existsSync(dir)) { console.log('FAIL no local backup directory at ' + dir); process.exit(1); }
const snaps = readdirSync(dir).filter(n => { try { return statSync(join(dir, n)).isDirectory(); } catch { return false; } }).sort();
if (snaps.length === 0) { console.log('FAIL no local snapshots at all'); process.exit(1); }

const rows = await M.runQuery(accessToken(), ref,
  "select tablename from pg_tables where schemaname = 'public' order by tablename", { read_only: true });
const tables = rows.map(r => r.tablename);
if (tables.length === 0) { console.log('FAIL pg_tables returned nothing - cannot judge completeness'); process.exit(1); }
ok(tables.length + ' public tables expected in every snapshot');

const missingOf = (name) => {
  const p = join(dir, name, 'manifest.json');
  if (!existsSync(p)) return { err: 'no manifest.json' };
  let raw;
  try { raw = readFileSync(p, 'utf8'); JSON.parse(raw); }
  catch (e) { return { err: 'manifest unreadable: ' + e.message }; }
  return { missing: tables.filter(t => raw.indexOf(t) < 0) };
};

const newest = snaps[snaps.length - 1];
console.log('\n-- newest snapshot is what offsite ships --');
const r = missingOf(newest);
if (r.err) fail(newest + ': ' + r.err);
else if (r.missing.length) fail(newest + ' is INCOMPLETE, missing: ' + r.missing.join(', ') + ' - quarantine it before any offsite run');
else ok(newest + ' covers all ' + tables.length + ' tables');

console.log('\n-- older snapshots (advisory) --');
let partial = 0;
for (const n of snaps.slice(0, -1)) {
  const x = missingOf(n);
  if (x.err || (x.missing && x.missing.length)) { partial++; console.log('     ' + n + ' :: ' + (x.err || x.missing.join(', '))); }
}
partial === 0 ? ok('all ' + (snaps.length - 1) + ' older snapshots cover every table')
              : note(partial + ' older snapshot(s) incomplete - they predate tables or failed; not shipped by offsite');

note('this gate proves COVERAGE, not decryptability or restorability.');
const mg = readFileSync('packages/cli/supabase-mgmt.mjs', 'utf8');
mg.includes('const attempts = read_only ? 4 : 1;')
  ? ok('transport retries reads (SOURCE assertion, not an induced failure)')
  : fail('runQuery has no read retry - one transient blip fails a whole backup');
mg.includes('if (st === 401 || st === 403 || st === 402) throw e;')
  ? ok('credential and quota errors are never retried')
  : fail('retry does not exclude 401/403/402');
"note('backup-db must write nothing on a per-table failure. A partial manifest is a lie.');"
console.log(bad === 0 ? '\nBACKUP INTEGRITY OK' : '\nBACKUP INTEGRITY BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
