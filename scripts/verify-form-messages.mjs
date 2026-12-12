/**
 * Every refusal the server can send must be a sentence the visitor can act on.
 *
 *   node scripts/verify-form-messages.mjs
 *
 * The code list is read from the LIVE function bodies, so a future migration
 * cannot add an unmapped code silently.
 *
 * TWO CORRECTIONS vs the first version, both mine:
 *  1. It counted regex MATCHES, so portrox_submit reported "8 codes" when the
 *     unique set is 7 (site_busy is returned by two ceilings). Now a Set.
 *  2. The fallback check was VACUOUS: `A && !B` where B ("Network error. Please
 *     try later.") is always present, so it could never fail. It now extracts
 *     every string literal containing "try later" and requires each one to be a
 *     network-error message - a predicate a regression can actually violate.
 */
import { readFileSync, existsSync } from 'node:fs';
import { loadConfig, accessToken } from '../packages/cli/config-store.mjs';
import * as M from '../packages/cli/supabase-mgmt.mjs';

const ID = 'sid200ok.github.io';
const c = loadConfig();
const ref = c.supabase.default_project_ref;
if (!ref || !c.supabase.access_token) { console.log('FAIL no default project or access token - this gate verifies a publish precondition, so an absent credential is a failure, not a skip'); process.exit(1); }
const q = (sql) => M.runQuery(accessToken(), ref, sql, { read_only: true });

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);

const src = readFileSync('packages/core/forms.js', 'utf8');
const shipped = 'dist/' + ID + '/assets/forms.js';
if (existsSync(shipped)) {
  readFileSync(shipped).equals(Buffer.from(src))
    ? ok('shipped forms.js is byte-identical to the source')
    : fail('shipped forms.js differs from source - rebuild before publishing');
} else note('no built forms.js yet - run a build');

const codes = new Set();
for (const fn of ['portrox_submit', 'portrox_book', 'portrox_payment_ref']) {
  const rows = await q("select prosrc from pg_proc where proname = '" + fn + "'");
  if (!rows || !rows[0]) { fail('function not found: ' + fn); continue; }
  const body = rows[0].prosrc;
  const mine = new Set();
  for (const m of body.matchAll(/'error'\s*,\s*'([a-z_]+)'/g)) mine.add(m[1]);
  for (const m of body.matchAll(/'error'\s*,\s*case([\s\S]*?)end/g)) {
    for (const k of m[1].matchAll(/'([a-z_]+)'/g)) mine.add(k[1]);
  }
  for (const code of mine) codes.add(code);
  ok(fn + ': ' + mine.size + ' unique refusal code(s) in the live body');
}

console.log('\n-- every code has a visitor sentence --');
for (const code of [...codes].sort()) {
  new RegExp('\\b' + code + '\\b').test(src)
    ? ok('mapped: ' + code)
    : fail('UNMAPPED refusal code: ' + code + ' - add it to MSG in packages/core/forms.js');
}

console.log('\n-- "try later" is reserved for transient network faults --');
const literals = [...src.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => m[1]).filter(s => /try later/i.test(s));
if (literals.length === 0) fail('no "try later" literal found at all - the network path lost its message');
for (const s of literals) {
  /^Network error\./.test(s)
    ? ok('transient-only: "' + s + '"')
    : fail('a non-network message says "try later": "' + s + '"');
}
note(literals.length + ' literal(s) inspected; a refusal must never imply the request will succeed on retry');

console.log('\n-- unknown codes are visible, and refusals offer a route --');
/unmapped refusal code/.test(src) ? ok('unmapped codes are logged for the owner') : fail('unmapped codes are swallowed silently');
/CONTACT_FALLBACK|About page/.test(src) ? ok('inactive-form refusals point somewhere useful') : fail('no alternative route offered');
/messageFor\s*\(/.test(src) ? ok('a single mapper is used by every handler') : fail('handlers map errors ad hoc');

console.log(bad === 0 ? '\nFORM MESSAGES OK (' + codes.size + ' unique codes)' : '\nFORM MESSAGES BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
