/**
 * Creation is a boundary, so it gets a gate - not an ad-hoc probe.
 *
 *   node scripts/verify-content-create.mjs
 *
 * WHY: createContent widened the allowlist from eight exact paths to a pattern.
 * That is a security-relevant change, and the existing content gate caught it
 * immediately: its 'non-allowlisted' probe name fell inside the new pattern.
 * The boundary moved legitimately, so that fixture was repointed - but the NEW
 * boundary needs its own permanent coverage, which is this file.
 *
 * Every refusal asserts the REASON, not just the outcome. An earlier probe passed
 * a duplicate-path case for the wrong reason: it failed on the write, not on the
 * 409. Outcome-only assertions hide bugs.
 *
 * Cleans up after itself, including the archive, and never touches a real file.
 */
import { existsSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as C from '../packages/cli/content-store.mjs';

const REPO = process.cwd();
const sites = existsSync('sites') ? readdirSync('sites') : [];
const ID = sites.find(s => existsSync(join('sites', s, 'site.json')));
if (!ID) { console.log('FAIL no sites - the creation boundary cannot be proven without one'); process.exit(1); }

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const MADE = ['content/zz-probe.md', 'data/zz-probe.json'];
const cleanup = () => {
  for (const f of MADE) { try { rmSync(join('sites', ID, f)); } catch {} }
  try { rmSync(join('sites', ID, '.content-history'), { recursive: true, force: true }); } catch {}
};
cleanup();

const want = (label, fn, accept, reason) => {
  try {
    const r = fn();
    accept ? ok(label + ' -> ' + JSON.stringify(r)) : fail(label + ' was ACCEPTED');
  } catch (e) {
    const m = String(e.message);
    if (!accept && m.includes(reason)) ok(label + ' refused: ' + m.slice(0, 70));
    else fail(label + ' -> ' + m.slice(0, 110));
  }
};

console.log('-- creation accepts only the two patterns --');
want('create content/zz-probe.md', () => C.createContent(REPO, ID, 'content/zz-probe.md'), true);
want('create data/zz-probe.json', () => C.createContent(REPO, ID, 'data/zz-probe.json'), true);

console.log('\n-- refusals, each with its reason --');
want('the same path twice', () => C.createContent(REPO, ID, 'content/zz-probe.md'), false, 'already exists');
want('an .html file', () => C.createContent(REPO, ID, 'content/page.html'), false, 'not a creatable path');
want('a root path', () => C.createContent(REPO, ID, 'evil.md'), false, 'not a creatable path');
want('traversal', () => C.createContent(REPO, ID, 'content/../../evil.md'), false, 'not a creatable path');
want('site.json', () => C.createContent(REPO, ID, 'site.json'), false, 'not a creatable path');
want('data/profile.json', () => C.createContent(REPO, ID, 'data/profile.json'), false, 'not a creatable path');
want('an uppercase name', () => C.createContent(REPO, ID, 'content/Notes.md'), false, 'not a creatable path');
want('a .yaml file', () => C.createContent(REPO, ID, 'data/secrets.yaml'), false, 'not a creatable path');

console.log('\n-- the eight exact shapes are unchanged --');
C.resolveSpec('data/profile.json').shape === 'profile' ? ok('profile keeps its profile shape') : fail('profile shape drifted');
C.resolveSpec('site.json').shape === 'siteSettings' ? ok('site.json keeps its contract') : fail('siteSettings shape drifted');
C.resolveSpec('data/zz-probe.json').shape === 'list' ? ok('a new json gets the list shape') : fail('new json shape wrong');

console.log('\n-- a created file is readable, writable and LISTED --');
const rd = C.readContent(REPO, ID, 'content/zz-probe.md');
rd.kind === 'markdown' && rd.text.length > 0 ? ok('the new markdown reads back') : fail('the new markdown did not read back');
C.writeContent(REPO, ID, 'data/zz-probe.json', JSON.stringify([{ label: 'x' }], null, 2));
ok('the new json accepts a valid list');
const listed = C.listContent(REPO, ID).map(r => r.file);
MADE.every(f => listed.includes(f)) ? ok('both created files appear in listContent') : fail('a created file is missing from listContent');

console.log('\n-- a created file is NOT shipped to the artifact --');
const dist = join('dist', ID, 'assets');
const leaked = existsSync(dist) && readdirSync(dist).some(f => f.includes('zz-probe'));
leaked ? fail('a created file reached dist/assets') : ok('no created file in dist/assets');

cleanup();
const residue = MADE.filter(f => existsSync(join('sites', ID, f)));
residue.length ? fail('probe residue: ' + residue.join(', ')) : ok('zero residue');
console.log(bad === 0 ? '\nCONTENT CREATE OK' : '\nCONTENT CREATE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
