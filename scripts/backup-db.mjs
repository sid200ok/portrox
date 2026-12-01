/**
 * Application-level logical backup of every public table.
 *   node scripts/backup-db.mjs [project_ref]
 * WHY: Supabase Free has no PITR. submissions holds real leads and appointments
 * holds bookings. clean-probes.mjs already DELETEs in production. Schema is
 * recoverable from supabase/migrations; DATA is not, until now.
 * Uses the account PAT via the Management API, so no DB password is needed.
 * Output contains PII: directory 0700, files 0600, and backups/ gitignored.
 * Restore = re-apply migrations, then INSERT the JSON rows.
 *
 * FAIL-CLOSED, and that is the whole point of this rewrite. Everything is read
 * into memory FIRST; nothing touches disk until every table AND the migration
 * list has been read. Three holes are closed:
 *   1. the manifest was written even when a table query failed, so a 13-of-14
 *      snapshot became the newest local one - exactly what backup-offsite ships
 *   2. an unsafely named table was SKIPped without incrementing bad, producing
 *      an incomplete snapshot with a green BACKUP OK verdict
 *   3. mkdirSync ran before tables were listed, so any early failure left an
 *      empty snapshot directory behind
 * A partial backup labelled as a backup is worse than no backup.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, accessToken } from '../packages/cli/config-store.mjs';
import * as M from '../packages/cli/supabase-mgmt.mjs';

const c = loadConfig();
const ref = process.argv[2] || c.supabase.default_project_ref;
if (!ref || !c.supabase.access_token) { console.error('FAIL no project or account token'); process.exit(1); }
const T = () => accessToken();
const die = m => {
  console.error('FAIL ' + m);
  console.log('BACKUP BAD=1 (nothing written)');
  process.exit(1);
};

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = join(process.cwd(), 'backups', ref, stamp);

const TABLES_SQL = "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name";
let tables = [];
try {
  const r = await M.runQuery(T(), ref, TABLES_SQL, { read_only: true });
  tables = (Array.isArray(r) ? r : []).map(x => String(x.table_name || '')).filter(Boolean);
} catch (e) { die('cannot list tables: ' + String(e.message).split('\n')[0].slice(0, 160)); }
if (tables.length === 0) die('no public tables found');

// An unsafely named table is a FAILURE, never a silent skip. Omitting it would
// hand backup-offsite an incomplete snapshot with a green verdict.
const unsafe = tables.filter(t => /^[a-z_][a-z0-9_]*$/.test(t) === false);
if (unsafe.length) die('unsafe table name(s), refusing a partial backup: ' + unsafe.join(', '));

console.log('project ' + ref + ' | ' + tables.length + ' tables -> ' + dir);

const payload = {};
const manifest = { project: ref, taken_at: new Date().toISOString(), tables: {} };
for (const t of tables) {
  const sql = 'select coalesce(json_agg(x), \'[]\'::json)::text as data from public."' + t + '" x';
  let rows = null;
  try {
    const r = await M.runQuery(T(), ref, sql, { read_only: true });
    const raw = (Array.isArray(r) && r[0] && r[0].data) || '[]';
    rows = JSON.parse(raw);
  } catch (e) { die(t + ': ' + String(e.message).split('\n')[0].slice(0, 160)); }
  if (Array.isArray(rows) === false) die(t + ': expected an array of rows');
  payload[t] = rows;
  manifest.tables[t] = rows.length;
  console.log('OK   ' + t + ': ' + rows.length + ' rows');
}

// Migration versions are part of the manifest's promise. A silent catch here
// would ship a backup that cannot tell you which schema to restore onto.
try {
  const migs = await M.listMigrations(T(), ref);
  manifest.migrations = (Array.isArray(migs) ? migs : []).map(x => String(x.version || ''));
} catch (e) { die('cannot list migrations: ' + String(e.message).split('\n')[0].slice(0, 160)); }

// Complete in memory. Write once, and remove the directory if ANY write fails:
// a half-written snapshot is the same lie as a half-read one. ENOSPC or a
// permission change mid-loop must not leave a directory behind for offsite or
// the integrity gate to trip over.
try {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const gi = join(process.cwd(), '.gitignore');
  const cur = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
  if (!/^backups\/$/m.test(cur)) appendFileSync(gi, (cur.endsWith('\n') || !cur ? '' : '\n') + 'backups/\n');
  for (const t of tables) {
    writeFileSync(join(dir, t + '.json'), JSON.stringify(payload[t], null, 2) + '\n', { mode: 0o600 });
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
} catch (e) {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  die('write failed, directory removed: ' + String(e.message).split('\n')[0].slice(0, 160));
}
const total = Object.values(manifest.tables).reduce((a, b) => a + b, 0);
console.log('\ntotal rows: ' + total + ' | manifest written | backups/ gitignored');
console.log(tables.length + '/' + tables.length + ' tables, ' + manifest.migrations.length + ' migration versions');
console.log('BACKUP OK');
process.exit(0);
