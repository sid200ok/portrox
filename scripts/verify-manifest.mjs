/**
 * Every shipped module is enumerated in the preflight manifest, and every
 * enumerated module exists.
 *   node scripts/verify-manifest.mjs
 *
 * WHY THIS EXISTS: five modules shipped without a manifest entry, so the gate
 * whose whole job is "the required files are present" did not check them.
 *
 * FOUR OF MY ERRORS, recorded so the next reader does not repeat them:
 *  1. The coverage predicate was a SUBSTRING. 'verify-hero-bg.mjs' contains
 *     'hero-bg.mjs', so a grep counted 1 and read as coverage. paths.mjs scored
 *     as present because its bare text appears in an import line. The property
 *     is the QUOTED ENTRY.
 *  2. The repair anchor assumed one entry per line; the file has six. Shape is
 *     discovered from the file, never remembered.
 *  3. The "substring trap" control was `!X || X` - a TAUTOLOGY, true for every
 *     input. The predicate is now a pure function fed synthetic sources, so the
 *     negative case is real.
 *  4. The scan was TWO dirs, NON-RECURSIVE, and omitted scripts/lib entirely -
 *     so css-rule.mjs and rpc-retry.mjs, the two libraries that exist precisely
 *     to stop copy-drift, were themselves unenumerated. Measured, then widened.
 *     The reverse regex only matched packages/, so it had to widen too.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));

const MF = 'scripts/preflight.mjs';
const src = readFileSync(MF, 'utf8');
const DIRS = ['packages/core', 'packages/cli', 'scripts/lib'];

/** PURE, so the controls below can feed it sources that do not exist on disk. */
const entry = (text, f) => text.includes("'" + f + "'");

/** RECURSIVE. A shared library one level down is still a shipped module. */
const shipped = [];
const walk = d => {
  for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(mjs|js)$/.test(e.name)) shipped.push(p);
  }
};
for (const d of DIRS) if (existsSync(d)) walk(d);

console.log('-- the predicate has a real NEGATIVE case --');
const M = 'packages/core/hero-bg.mjs';
t('a quoted entry is recognised', entry("const F = ['" + M + "'];", M));
t('a gate filename does NOT satisfy the module', !entry("const G = ['scripts/verify-hero-bg.mjs'];", M));
t('a bare import path does NOT satisfy the module', !entry("import { pxHome } from '../packages/core/paths.mjs';", 'packages/core/paths.mjs'));
t('an absent path is reported absent', !entry(src, 'packages/core/zz-not-a-module.mjs'));
t('modules were discovered', shipped.length > 0, String(shipped.length));

console.log('\n-- the scan is RECURSIVE, not two flat dirs --');
t('a nested shared library is discovered', shipped.includes('scripts/lib/rpc-retry.mjs'));
t('the other shared library is discovered', shipped.includes('scripts/lib/css-rule.mjs'));

console.log('\n-- every shipped module is enumerated --');
const missing = shipped.filter(f => !entry(src, f));
t('no shipped module is missing from the manifest', missing.length === 0, missing.join(', '));

console.log('\n-- every enumerated module exists --');
const listed = [...new Set([...src.matchAll(/'((?:packages\/(?:core|cli)|scripts\/lib)\/[A-Za-z0-9._\/-]+\.(?:mjs|js))'/g)].map(m => m[1]))];
t('the manifest lists modules', listed.length > 0, String(listed.length));
t('the reverse scan SEES the libraries too', listed.includes('scripts/lib/rpc-retry.mjs'));
const stale = listed.filter(f => !existsSync(f));
t('no manifest entry points at a deleted file', stale.length === 0, stale.join(', '));
t('every listed module is also on disk in the scanned dirs', listed.every(f => shipped.includes(f)),
  listed.filter(f => !shipped.includes(f)).join(', '));

console.log(bad === 0 ? '\nMANIFEST OK' : '\nMANIFEST BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
