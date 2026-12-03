/**
 * A recorded version is not a live effect. Replay transactionally, then PROVE.
 *
 *   node scripts/repair-schema-effects.mjs --check
 *   node scripts/repair-schema-effects.mjs --apply
 *
 * WHY: portrox_init.sql contains CREATE OR REPLACE FUNCTION for portrox_submit
 * and portrox_book. applySchema had no recorded-version guard, so a Bootstrap
 * click replayed init and reverted ten migrations' EFFECTS while every version
 * stayed recorded and every parity gate passed.
 *
 * THREE CORRECTIONS, all mine:
 *  1. I asserted the availability markers live in portrox_submit. They live in
 *     portrox_book, and verify-availability reads exactly that. This gate now
 *     SEARCHES every live function and NAMES the holder instead of assuming.
 *  2. applySqlSmart routes SQL without dollar-quotes through /database/migrations,
 *     which ASSIGNS ITS OWN VERSION. My first replay created orphan 20261202050623
 *     that way. The replay now always uses BEGIN/COMMIT via runQuery with
 *     sanitizeForTransport - no endpoint, no new version.
 *  3. Version drift was reported as a count. A count cannot tell a DUPLICATE
 *     record of a known migration from an UNKNOWN one. The ledger section below
 *     classifies each orphan by NAME against the local files: a match is a
 *     duplicate and is named; no match is a FAIL. Measurement, not an allowlist.
 *
 * Bootstrap files (init, studio_owner, harden_definer) are deliberately EXCLUDED
 * from the replay. Replaying them is the bug this script exists to undo.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, accessToken } from '../packages/cli/config-store.mjs';
import { sanitizeForTransport } from '../packages/cli/sql-sanitize.mjs';
import * as M from '../packages/cli/supabase-mgmt.mjs';

const APPLY = process.argv.includes('--apply');
const c = loadConfig();
const ref = c.supabase.default_project_ref;
if (!ref || !c.supabase.access_token) { console.log('NOTE no project/token - skipping'); process.exit(0); }
const T = () => accessToken();
const q = sql => M.runQuery(T(), ref, sql, { read_only: true });

const REPLAY = [
  '20261119080000_perf_rls_fk.sql',
  '20261119090000_legacy_lockdown.sql',
  '20261119100000_drop_legacy_policies.sql',
  '20261123210000_inbox_triage.sql',
  '20261123220000_media_unique.sql',
  '20261126010000_payment_ref.sql',
  '20261126020000_payment_ref_guard.sql',
  '20261126030000_book_validate_first.sql',
  '20261127010000_availability_enforce.sql',
  '20261127020000_intake_limit_no_ip.sql'
];

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);

const bodyOf = async fn => {
  const r = await q("select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
    + "where n.nspname='public' and p.proname=$m$" + fn + "$m$");
  if (!Array.isArray(r) || r.length === 0) return null;
  if (r.length > 1) note(fn + ' has ' + r.length + ' overloads');
  return r.map(x => x.prosrc).join('\n');
};
const holdersOf = async marker => {
  const r = await q("select n.nspname||'.'||p.proname as fn from pg_proc p "
    + 'join pg_namespace n on n.oid=p.pronamespace '
    + "where n.nspname in ('public','portrox_private') "
    + 'and p.prosrc like $m$%' + marker + '%$m$ order by 1');
  return (Array.isArray(r) ? r : []).map(x => x.fn);
};

async function effects() {
  console.log('\n-- intake ceilings must be in portrox_submit --');
  const sub = await bodyOf('portrox_submit');
  if (!sub) fail('portrox_submit is absent');
  else {
    for (const k of ['v_email_recent', 'v_site_hour', 'v_site_day', 'site_busy']) {
      sub.includes(k) ? ok('submit has ' + k) : fail('submit MISSING ' + k);
    }
    /ip\s*=\s*v_ip/.test(sub) ? fail('submit still trusts the stored client IP') : ok('no ceiling depends on the stored IP');
  }

  console.log('\n-- booking must validate before it writes, and honour the paid flag --');
  const book = await bodyOf('portrox_book');
  if (!book) fail('portrox_book is absent');
  else {
    const iPast = book.indexOf('past_slot'), iSub = book.indexOf('portrox_submit(');
    iPast >= 0 && iSub >= 0 && iPast < iSub
      ? ok('past-slot check precedes the submit call')
      : fail('book writes before validating (past ' + iPast + ', submit ' + iSub + ')');
    book.includes('paid_booking') ? ok('honours sites.flags.paid_booking') : fail('ignores paid_booking');
    book.includes("'pending'") ? ok('has a pending branch') : fail('no pending branch');
  }

  console.log('\n-- availability enforcement: locate it, do not assume a home --');
  for (const k of ['outside_availability', 'off_grid', 'bad_duration', 'too_many_pending']) {
    const holders = await holdersOf(k);
    holders.length ? ok(k + ' is live in ' + holders.join(', '))
                   : fail(k + ' is absent from EVERY live function');
  }
  const trig = await q("select count(*)::int as n from pg_trigger where tgname='portrox_appt_guard' and not tgisinternal");
  Number(trig[0].n) > 0 ? ok('overlap trigger portrox_appt_guard present') : fail('overlap trigger absent');
}

async function ledger() {
  console.log('\n-- ledger: a duplicate is not an unknown migration --');
  const files = readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).map(f => f.replace(/\.sql$/, ''));
  const versions = new Set(files.map(f => f.split('_')[0]));
  // Names are recorded under two conventions: bare ('studio_owner') and full
  // ('20261118230000_studio_owner'). Normalise both sides to the suffix.
  const norm = s => String(s || '').replace(/\.sql$/, '').replace(/^[0-9]+_/, '');
  const bySuffix = new Map(files.map(f => [norm(f), f]));
  let rows = [];
  try { rows = await q('select version, name from supabase_migrations.schema_migrations order by version'); }
  catch (e) { fail('cannot read the ledger: ' + e.message); return; }
  const remote = (Array.isArray(rows) ? rows : []).map(r => ({ v: String(r.version || ''), n: String(r.name || '') }));
  ok(remote.length + ' remote version(s), ' + files.length + ' local file(s)');

  const unknown = [], dupes = [];
  for (const r of remote) {
    if (versions.has(r.v)) continue;
    const match = bySuffix.get(norm(r.n));
    if (match) dupes.push(r.v + ' -> ' + match + '.sql');
    else unknown.push(r.v + ' (name "' + r.n + '")');
  }
  for (const d of dupes) ok('duplicate record of a known migration: ' + d);
  for (const u of unknown) fail('UNKNOWN applied migration with no local file: ' + u);
  const missing = files.filter(f => !remote.some(r => r.v === f.split('_')[0]));
  for (const f of missing) fail('local migration never recorded remotely: ' + f + '.sql');
  if (!missing.length) ok('every local migration is recorded remotely');
  note('duplicates arise because /database/migrations assigns its own timestamp.');
  note('the replay above never uses that endpoint, so it creates no new ones.');
}

if (APPLY) {
  console.log('-- replaying post-bootstrap migrations, each atomic, no endpoint --');
  for (const f of REPLAY) {
    const p = join('supabase', 'migrations', f);
    if (!existsSync(p)) { fail('missing file ' + f); continue; }
    try {
      await M.runQuery(T(), ref, 'begin;\n' + sanitizeForTransport(readFileSync(p, 'utf8')) + '\ncommit;');
      ok(f + ' applied transactionally');
    } catch (e) {
      try { await M.runQuery(T(), ref, 'rollback;'); } catch {}
      fail(f + ' did NOT apply (rolled back): ' + String(e.message).split('\n')[0].slice(0, 220));
    }
  }
}
await effects();
await ledger();
note('applySchema skips recorded versions, so Bootstrap can no longer revert these.');
console.log(bad === 0 ? '\nSCHEMA EFFECTS OK' : '\nSCHEMA EFFECTS BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
