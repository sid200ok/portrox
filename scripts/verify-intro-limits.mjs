/**
 * The intro limits are a contract, so they get a gate.
 *
 *   node scripts/verify-intro-limits.mjs
 *
 * WHY: the 6-of-52 skills cap was lifted and Seeking gained paragraph support,
 * proven by eight assertions run once in a shell. Nothing re-ran them. A probe
 * that is not a gate is a memory, not a control - the same lesson the content
 * creation boundary taught.
 *
 * The cap existed in TWO places, compose and defaultsFromProfile. Lifting one
 * would have left the loader silently truncating, and a compose-only test would
 * have passed. Both are asserted here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as IW from '../packages/cli/intro-wizard.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (label, cond) => cond ? ok(label) : fail(label);

const many = Array.from({ length: 52 }, (_, i) => 'Skill' + (i + 1));
const md = IW.composeIntro({ name: 'Probe', headline: 'Engineer', years: '5', skills: many, seeking: 'First para.\n\nSecond para.' }, { heading: true });

console.log('-- many skills are kept, and stay readable --');
t('all 52 skills survive compose', many.every(s => md.includes('- ' + s)));
t('rendered as a markdown list, not a run-on sentence', (md.match(/^- /gm) || []).length === 52);
t('exactly one h1 with heading on', (md.match(/^# /gm) || []).length === 1);
t('zero h1 with heading off', (IW.composeIntro({ name: 'P', headline: 'E', skills: ['A'] }, { heading: false }).match(/^# /gm) || []).length === 0);

console.log('\n-- few skills stay a sentence --');
const few = IW.composeIntro({ name: 'Probe', headline: 'Engineer', skills: ['A', 'B'] }, { heading: true });
t('two skills render inline', few.includes('across A, B.'));
t('no list bullets for two skills', (few.match(/^- /gm) || []).length === 0);

console.log('\n-- Seeking keeps structure, never raw HTML --');
t('paragraph break preserved', md.includes('First para.\n\nSecond para.'));
const inj = IW.composeIntro({ name: 'Probe', headline: 'Engineer', skills: ['A'], seeking: '<script>x</script>\n\nok' }, { heading: true });
t('angle brackets stripped', !/[<>]/.test(inj));
const long = IW.composeIntro({ name: 'P', headline: 'E', skills: ['A'], seeking: 'x'.repeat(2000) }, { heading: true });
t('Seeking is bounded', long.length < 2000);

console.log('\n-- the LOADER is lifted too, not just compose --');
const sites = existsSync('sites') ? readdirSync('sites').filter(d => existsSync(join('sites', d, 'site.json'))) : [];
if (!sites.length) console.log('NOTE no sites - loader check skipped');
for (const id of sites) {
  const p = join('sites', id, 'data', 'profile.json');
  if (!existsSync(p)) continue;
  const prof = JSON.parse(readFileSync(p, 'utf8'));
  const n = Array.isArray(prof.skills) ? prof.skills.length : 0;
  const d = IW.defaultsFromProfile(process.cwd(), id);
  const got = Array.isArray(d.skills) ? d.skills.length : 0;
  t(id + ': loader keeps ' + got + ' of ' + n + ' profile skills', got === Math.min(n, 60));
}

console.log('\n-- determinism still holds --');
const a1 = IW.composeIntro({ name: 'P', headline: 'E', skills: many }, { heading: true });
const a2 = IW.composeIntro({ name: 'P', headline: 'E', skills: many }, { heading: true });
t('same answers, identical bytes', a1 === a2);

console.log(bad === 0 ? '\nINTRO LIMITS OK' : '\nINTRO LIMITS BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
